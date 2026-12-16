// ==UserScript==
// @name         POE2 交易站繁體中文化(油猴版)
// @namespace    https://github.com/Orangeeewei/poe2-trade-tw
// @version      {{VERSION}}
// @updateURL    https://raw.githubusercontent.com/Orangeeewei/poe2-trade-tw/main/userscript/poe2-trade-tw.meta.js
// @downloadURL  https://raw.githubusercontent.com/Orangeeewei/poe2-trade-tw/main/userscript/poe2-trade-tw.user.js
// @description  讓國際版 POE2 交易網站支援繁體中文:道具、詞綴、篩選器中文搜尋,結果中英對照,複製物品一律英文(PoB 可貼)。移植自 Chrome 擴充「PoE2 Trade 中文化」。
// @author       userscript port of Orangeeewei/poe2-trade-tw
{{MATCH}}
// @run-at       document-start
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM.xmlHttpRequest
// @grant        GM_addElement
// @grant        GM_registerMenuCommand
// @connect      www.pathofexile.com
// @connect      pathofexile.com
// @connect      pathofexile.tw
// @connect      pathofexile2.com
// @connect      cdn.jsdelivr.net
// @connect      raw.githubusercontent.com
// ==/UserScript==

/*
 * 架構(對照原擴充 manifest):
 *   頁面層(MAIN world)  inject.js + copy-en.js + translate.zh_TW.js → 以 <script> 注入頁面
 *   背景(service worker) background.js → 在本腳本沙盒內執行,chrome.* 由下方墊片提供
 *   app.js              → 改寫為 syncLocal()(把翻譯資料寫進 localStorage)
 *   內容腳本             result.js + engine.js → 在本腳本沙盒內執行
 * 字典資料(data/*.json、json/*.json)不打包進腳本,執行時從 GitHub(jsDelivr)下載固定版本,
 * 存在本站的 IndexedDB,之後不再重抓。
 */
(function () {
  const LOG = '[POE2 Trade zh 油猴]';
  const REPO = 'Orangeeewei/poe2-trade-tw';
  const REF = '{{REF}}';
  const VERSION = '{{VERSION}}';
  const EXT_BASE = 'p2t-ext://' + REF + '/';
  const FILE_SOURCES = [
    'https://cdn.jsdelivr.net/gh/' + REPO + '@' + REF + '/',
    'https://raw.githubusercontent.com/' + REPO + '/' + REF + '/',
  ];
  const LS_KEYS = { items: 'lscache-trade2items', stats: 'lscache-trade2stats', static: 'lscache-trade2data', filters: 'lscache-trade2filters' };
  const UI_LS_KEY = 'p2t-ui-zh_TW';
  const READY_EVENT = 'p2t-data-ready';
  const FIRST_RUN_WAIT_MS = 120000;

  // ======================================================================
  // 1. 頁面層腳本:越早注入越好(要搶在網站程式抓 /api/trade2/data/* 之前)
  // ======================================================================
  const PAGE_CODE = {{PAGE_CODE}};
  (function injectPage() {
    const parent = document.head || document.documentElement;
    try {
      if (typeof GM_addElement === 'function') {
        const el = GM_addElement(parent, 'script', { textContent: PAGE_CODE });
        if (el && el.remove) el.remove();
        return;
      }
    } catch (e) { /* 退回一般注入 */ }
    try {
      const s = document.createElement('script');
      s.textContent = PAGE_CODE;
      parent.appendChild(s);
      s.remove();
    } catch (e) {
      console.error(LOG, '頁面層腳本注入失敗', e);
    }
  })();

  // ======================================================================
  // 2. 工具:複製、跨網域請求、IndexedDB
  // ======================================================================
  const clone = (v) => {
    if (v === undefined || v === null || typeof v !== 'object') return v;
    try { return structuredClone(v); } catch (e) { return JSON.parse(JSON.stringify(v)); }
  };

  const gmRequest = (url) => new Promise((resolve, reject) => {
    const xhr = (typeof GM_xmlhttpRequest === 'function')
      ? GM_xmlhttpRequest
      : (typeof GM !== 'undefined' && GM.xmlHttpRequest ? GM.xmlHttpRequest : null);
    if (!xhr) return reject(new Error('GM_xmlhttpRequest 不可用'));
    xhr({
      method: 'GET',
      url,
      responseType: 'text',
      headers: { Accept: 'application/json', 'Accept-Language': 'en-US' },
      timeout: 120000,
      onload: (r) => {
        if (r.status >= 200 && r.status < 300) resolve(r.responseText);
        else reject(new Error('HTTP ' + r.status + ' ' + url));
      },
      onerror: () => reject(new Error('網路錯誤 ' + url)),
      ontimeout: () => reject(new Error('逾時 ' + url)),
    });
  });

  // 給移植過來的程式用的最小 Response
  const fakeResponse = (text) => ({
    ok: true,
    status: 200,
    text: () => Promise.resolve(text),
    json: () => Promise.resolve().then(() => JSON.parse(text)),
  });

  const DB_NAME = 'p2t-userscript';
  let dbPromise = null;
  const openDb = () => {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch((e) => {
      console.warn(LOG, 'IndexedDB 無法使用,資料只存在本次頁面', e);
      return null;
    });
    return dbPromise;
  };
  const idb = (store, mode, fn) => openDb().then((db) => {
    if (!db) return undefined;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }).catch((e) => { console.warn(LOG, 'IndexedDB 操作失敗', e); return undefined; });
  const idbGet = (store, key) => idb(store, 'readonly', (s) => s.get(key));
  const idbPut = (store, key, value) => idb(store, 'readwrite', (s) => s.put(value, key));
  const idbDel = (store, key) => idb(store, 'readwrite', (s) => s.delete(key));
  const idbClear = (store) => idb(store, 'readwrite', (s) => s.clear());

  // ======================================================================
  // 3. 擴充檔案(data/*.json、json/*.json):記憶體 → IndexedDB → 網路
  // ======================================================================
  const fileMem = new Map();
  const getFile = (path) => {
    if (fileMem.has(path)) return fileMem.get(path);
    const key = REF + '/' + path;
    const p = idbGet('files', key).then(async (cached) => {
      if (typeof cached === 'string') return cached;
      let lastErr = null;
      for (const base of FILE_SOURCES) {
        try {
          const text = await gmRequest(base + path);
          JSON.parse(text); // 確認是完整 JSON 才存
          idbPut('files', key, text);
          return text;
        } catch (e) { lastErr = e; }
      }
      throw lastErr || new Error('下載失敗 ' + path);
    });
    p.catch(() => fileMem.delete(path));
    fileMem.set(path, p);
    return p;
  };

  // 移植程式用的 fetch:擴充內檔案走 getFile,其他網址走 GM_xmlhttpRequest
  // (不用頁面的 fetch:它被 inject.js 攔過,抓 data API 會拿到翻譯後的資料)
  const p2tFetch = (input) => {
    const url = typeof input === 'string' ? input : (input && input.url) || String(input);
    if (url.indexOf(EXT_BASE) === 0) return getFile(url.slice(EXT_BASE.length)).then(fakeResponse);
    return gmRequest(url).then(fakeResponse);
  };

  // ======================================================================
  // 4. chrome.* 墊片(storage.local 存 IndexedDB;get 一律回傳複本,與擴充行為一致)
  // ======================================================================
  const kvMem = new Map();
  const changeListeners = [];
  const messageListeners = [];
  const installedListeners = [];

  const kvLoad = async (key) => {
    if (kvMem.has(key)) return kvMem.get(key);
    const v = await idbGet('kv', key);
    if (!kvMem.has(key)) kvMem.set(key, v);
    return kvMem.get(key);
  };
  const normKeys = (keys) => {
    if (keys === null || keys === undefined) return null;
    if (typeof keys === 'string') return [keys];
    if (Array.isArray(keys)) return keys;
    return Object.keys(keys);
  };
  const storageGet = async (keys) => {
    let list = normKeys(keys);
    if (list === null) {
      const all = await idb('kv', 'readonly', (s) => s.getAllKeys());
      list = Array.from(new Set([...(all || []), ...kvMem.keys()]));
    }
    const out = {};
    for (const k of list) {
      const v = await kvLoad(k);
      if (v !== undefined) out[k] = clone(v);
      else if (keys && typeof keys === 'object' && !Array.isArray(keys) && k in keys) out[k] = keys[k];
    }
    return out;
  };
  const storageSet = async (items) => {
    const changes = {};
    for (const k of Object.keys(items)) {
      const oldValue = await kvLoad(k);
      const v = clone(items[k]);
      kvMem.set(k, v);
      await idbPut('kv', k, v);
      changes[k] = { oldValue: clone(oldValue), newValue: clone(v) };
    }
    setTimeout(() => changeListeners.slice().forEach((fn) => {
      try { fn(changes, 'local'); } catch (e) { console.error(LOG, e); }
    }), 0);
  };
  const storageClear = async () => {
    kvMem.clear();
    await idbClear('kv');
  };
  const withCb = (p, cb) => {
    if (typeof cb === 'function') { p.then((r) => cb(r), (e) => console.error(LOG, e)); return undefined; }
    return p;
  };
  const chromeShim = {
    storage: {
      local: {
        get: (keys, cb) => withCb(storageGet(keys), cb),
        set: (items, cb) => withCb(storageSet(items), cb),
        remove: (keys, cb) => withCb(Promise.all(normKeys(keys).map((k) => { kvMem.delete(k); return idbDel('kv', k); })), cb),
        clear: (cb) => withCb(storageClear(), cb),
      },
      onChanged: { addListener: (fn) => changeListeners.push(fn) },
    },
    runtime: {
      getURL: (p) => EXT_BASE + String(p || '').replace(/^\//, ''),
      getManifest: () => ({ version: VERSION, update_url: 'userscript' }),
      sendMessage: (msg) => {
        // result.js 每次載入都會要求檢查快取;啟動時已檢查過,略過避免重複重組
        if (msg && msg.type === 'p2t-cache-check') return Promise.resolve();
        setTimeout(() => messageListeners.slice().forEach((fn) => { try { fn(msg, {}, () => {}); } catch (e) { console.error(LOG, e); } }), 0);
        return Promise.resolve();
      },
      reload: () => location.reload(),
      onMessage: { addListener: (fn) => messageListeners.push(fn) },
      onInstalled: { addListener: (fn) => installedListeners.push(fn) },
      onStartup: { addListener: () => {} },
    },
  };

  // 等某個 storage key 被寫入(逾時回 false)
  const waitForKey = (key, ms) => new Promise((resolve) => {
    let done = false;
    const fn = (changes) => {
      if (done || !(key in changes)) return;
      done = true;
      resolve(true);
    };
    changeListeners.push(fn);
    setTimeout(() => { if (!done) { done = true; resolve(false); } }, ms);
  });

  // ======================================================================
  // 5. 提示訊息
  // ======================================================================
  let toastEl = null;
  const toast = (text, ms) => {
    const show = () => {
      if (!document.body) return setTimeout(show, 50);
      if (!toastEl) {
        toastEl = document.createElement('div');
        toastEl.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;padding:10px 14px;' +
          'background:#1e1e1e;color:#e8d8a8;border:1px solid #8a6d3b;border-radius:6px;font:14px/1.5 sans-serif;' +
          'box-shadow:0 2px 10px rgba(0,0,0,.5);max-width:360px';
      }
      toastEl.textContent = text;
      if (!toastEl.isConnected) document.body.appendChild(toastEl);
      clearTimeout(toastEl.__t);
      if (ms) toastEl.__t = setTimeout(() => toastEl && toastEl.remove(), ms);
    };
    show();
  };
  const hideToast = () => { if (toastEl) toastEl.remove(); };

  // ======================================================================
  // 6. 背景程式(原 background.js)
  // ======================================================================
  (function (chrome, fetch) {
{{BACKGROUND}}
  }).call(window, chromeShim, p2tFetch);

  // ======================================================================
  // 7. 原 app.js:把翻譯資料寫進 localStorage,通知頁面層 inject.js
  // ======================================================================
  const notifyReady = () => {
    try { document.documentElement.setAttribute('data-p2t-ready', '1'); } catch (e) { /* ignore */ }
    try { document.dispatchEvent(new CustomEvent(READY_EVENT)); } catch (e) { /* ignore */ }
  };
  const hasAllKeys = () => {
    try { return Object.keys(LS_KEYS).every((k) => !!localStorage.getItem(LS_KEYS[k])); } catch (e) { return false; }
  };
  const translationValid = (t) =>
    !!t && !!t.items && !!t.items.result && !!t.stats && !!t.stats.result &&
    !!t.static && !!t.static.result && !!t.filters && !!t.filters.result;
  const writeTranslation = (translation) => {
    let ok = true;
    Object.keys(LS_KEYS).forEach((k) => {
      try {
        localStorage.setItem(LS_KEYS[k], JSON.stringify(translation[k].result));
        localStorage.removeItem(LS_KEYS[k] + '-cacheexpiration');
      } catch (e) {
        ok = false;
        console.warn(LOG, '寫入', LS_KEYS[k], '失敗:', e && e.message);
      }
    });
    try {
      const known = new Set(Object.keys(LS_KEYS).flatMap((k) => [LS_KEYS[k], LS_KEYS[k] + '-cacheexpiration']));
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        // 新版網站(pathofexile2.com/trade)用 lscache-trade<items|stats|…> 快取,一併清掉強迫它重抓(會被攔下回傳中文)
        if (key && !known.has(key) && (key.indexOf('lscache-trade2') === 0 || /^lscache-trade(items|stats|data|static|filters)/.test(key))) localStorage.removeItem(key);
      }
    } catch (e) { /* ignore */ }
    return ok;
  };
  // 介面字典(json/translate.zh_TW.json)給頁面層 inject.js 組 gettext 目錄
  const writeUiDict = async (language) => {
    try {
      if (language === 'us') { localStorage.removeItem(UI_LS_KEY); return; }
      if (localStorage.getItem(UI_LS_KEY) && localStorage.getItem(UI_LS_KEY + '-ref') === REF) return;
      const text = await getFile('json/translate.zh_TW.json');
      localStorage.setItem(UI_LS_KEY, text);
      localStorage.setItem(UI_LS_KEY + '-ref', REF);
    } catch (e) {
      console.warn(LOG, '介面字典載入失敗', e && e.message);
    }
  };

  const syncLocal = async () => {
    let { updated, language } = await storageGet(['updated', 'language']);
    try { localStorage['p2t-lang'] = language || 'zh_tw'; } catch (e) { /* ignore */ }
    // 第一次使用要先下載字典:提示要在任何下載之前出現,不然畫面會停住卻沒有任何說明
    if (!hasAllKeys()) toast('POE2 繁中:第一次使用,正在下載翻譯資料(約 10 MB),網頁會先停住,請稍候…');
    await writeUiDict(language);
    let localUpdated = 0;
    try { localUpdated = +(localStorage['local-updated'] || 0); } catch (e) { /* ignore */ }
    if (!(+updated > localUpdated) && hasAllKeys()) return true;
    let { translation } = await storageGet(['translation']);
    if (!translationValid(translation)) {
      // 第一次使用(或清過快取):等背景程式下載、組好翻譯資料
      toast('POE2 繁中:第一次使用,正在下載翻譯資料(約 10 MB),網頁會先停住,請稍候…');
      const got = await waitForKey('translation', FIRST_RUN_WAIT_MS);
      ({ translation, updated } = await storageGet(['translation', 'updated']));
      if (!got || !translationValid(translation)) {
        toast('POE2 繁中:翻譯資料下載失敗,請稍後重新整理,或從油猴選單「清除快取」再試。', 15000);
        return false;
      }
    }
    const ok = writeTranslation(translation);
    if (ok) {
      try { localStorage['local-updated'] = String(+updated || +new Date()); } catch (e) { /* ignore */ }
    }
    return ok;
  };

  // 背景重組(24 小時過期刷新、改語系)完成後,下次載入就生效;這裡先寫進 localStorage
  changeListeners.push((changes) => {
    if (!('translation' in changes)) return;
    const t = changes.translation.newValue;
    if (translationValid(t) && writeTranslation(t)) {
      storageGet(['updated']).then(({ updated }) => {
        try { localStorage['local-updated'] = String(+updated || +new Date()); } catch (e) { /* ignore */ }
      });
    }
  });

  // ======================================================================
  // 8. 內容腳本(原 result.js、engine.js)
  // ======================================================================
  const runContentScripts = () => {
{{CONTENT}}
  };

  // ======================================================================
  // 9. 油猴選單(取代擴充的彈出視窗)
  // ======================================================================
  const setLanguageAndReload = async (language) => {
    toast(language === 'us' ? 'POE2 繁中:切換回英文…' : 'POE2 繁中:套用繁體中文,正在組翻譯資料…');
    const wait = waitForKey('translation', FIRST_RUN_WAIT_MS);
    await storageSet({ status: 'progress', language, uiLanguage: language === 'us' ? 'Us' : 'Zh' });
    await wait;
    location.reload();
  };
  const clearCache = async () => {
    const { language } = await storageGet(['language']);
    await storageClear();
    await idbClear('files');
    if (language) { kvMem.set('language', language); await idbPut('kv', 'language', language); }
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && (key.indexOf('lscache-trade2') === 0 || key === 'local-updated' || key.indexOf(UI_LS_KEY) === 0)) localStorage.removeItem(key);
      }
    } catch (e) { /* ignore */ }
    location.reload();
  };
  if (typeof GM_registerMenuCommand === 'function') {
    try {
      GM_registerMenuCommand('繁體中文化(zh_tw)', () => setLanguageAndReload('zh_tw'));
      GM_registerMenuCommand('還原英文', () => setLanguageAndReload('us'));
      GM_registerMenuCommand('清除快取並重新下載(遊戲改版後用)', clearCache);
    } catch (e) { /* ignore */ }
  }

  // ======================================================================
  // 10. 啟動
  // ======================================================================
  (async () => {
    const { language } = await storageGet(['language']);
    if (!language) {
      // 擴充要手動按「繁體中文化」;油猴版預設直接啟用繁中
      storageSet({ status: 'progress', language: 'zh_tw', uiLanguage: 'Zh', statusUI: 'progress' });
    } else {
      // 對應擴充的 onInstalled/onStartup:快取逾期(24 小時)就重抓
      installedListeners.forEach((fn) => { try { fn({ reason: 'startup' }); } catch (e) { console.error(LOG, e); } });
    }
    let ok = false;
    try { ok = await syncLocal(); } catch (e) { console.error(LOG, e); }
    notifyReady();
    if (ok) hideToast();
    const start = () => { try { runContentScripts(); } catch (e) { console.error(LOG, '內容腳本啟動失敗', e); } };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  })();
})();
