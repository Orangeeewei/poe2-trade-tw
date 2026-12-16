'use strict';
/* =========================================================================
 * PART F — inject.js(頁面層 API 攔截)與 app.js(localStorage 寫入/自我修復)
 * 用最小的 window / document / localStorage 樁跑真正的檔案。
 * ========================================================================= */
const fs = require('fs');
const PROJ = require('path').join(__dirname, '..');

let pass = 0, fail = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? 'PASS ' : 'FAIL ') + name);
  if (!ok) { console.log('   want: ' + JSON.stringify(want)); console.log('   got : ' + JSON.stringify(got)); fail++; }
  else pass++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- 共用樁 ----
function makeLocalStorage(init, failKey) {
  const store = Object.assign({}, init || {});
  const ls = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { if (failKey && k === failKey) throw new Error('QuotaExceededError'); store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
    key: (i) => Object.keys(store)[i] || null,
    get length() { return Object.keys(store).length; },
    _store: store,
  };
  // app.js 用 localStorage['x'] 形式讀寫 local-updated → 用 Proxy 讓屬性存取也走 store
  return new Proxy(ls, {
    get: (t, p) => (p in t ? t[p] : store[p]),
    set: (t, p, v) => { store[p] = String(v); return true; },
  });
}
function makeDocument() {
  const listeners = {};
  const attrs = {};
  return {
    documentElement: {
      getAttribute: (k) => attrs[k] || null,
      setAttribute: (k, v) => { attrs[k] = v; },
      appendChild: () => {},
    },
    head: null,
    createElement: () => ({ set src(v) { this._src = v; }, remove() {} }),
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener: (type, fn) => { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); },
    dispatchEvent: (ev) => { (listeners[ev.type] || []).slice().forEach((f) => f(ev)); return true; },
    _attrs: attrs,
  };
}
class FakeEvent { constructor(type) { this.type = type; } }
class FakeResponse {
  constructor(body, init) { this._body = body; this.status = init.status; this.headers = init.headers; }
  async json() { return JSON.parse(this._body); }
  async text() { return this._body; }
}
class FakeXHR {
  constructor() { this._l = {}; this.responseType = ''; this.readyState = 0; this.status = 0; }
  addEventListener(t, f) { (this._l[t] = this._l[t] || []).push(f); }
  dispatchEvent(ev) { (this._l[ev.type] || []).forEach((f) => f(ev)); if (this['on' + ev.type]) this['on' + ev.type](ev); }
  open(m, u) { this._url = u; FakeXHR.opened.push(u); }
  send() { FakeXHR.sent.push(this._url); }
}
FakeXHR.opened = []; FakeXHR.sent = [];

const STATS_ZH = [{ id: 'pseudo', label: '偽屬性', entries: [{ id: 'pseudo.x', text: '+#% 冰冷抗性 (+#% total to Cold Resistance)' }] }];

function bootInject(lsInit, doc) {
  const win = {};
  const realFetchCalls = [];
  win.fetch = function (input) { realFetchCalls.push(typeof input === 'string' ? input : input.url); return Promise.resolve('REAL'); };
  win.XMLHttpRequest = FakeXHR;
  const ls = makeLocalStorage(lsInit);
  const src = fs.readFileSync(PROJ + '/js/inject.js', 'utf8');
  new Function('window', 'document', 'localStorage', 'Response', 'Event', 'setTimeout', src)(win, doc, ls, FakeResponse, FakeEvent, setTimeout);
  return { win, ls, realFetchCalls };
}
// 指定真正的 fetch,回傳被 inject.js 包過的 window
function bootInjectWith(lsInit, doc, realFetch) {
  const win = { fetch: realFetch, XMLHttpRequest: FakeXHR };
  const src = fs.readFileSync(PROJ + '/js/inject.js', 'utf8');
  new Function('window', 'document', 'localStorage', 'Response', 'Event', 'setTimeout', src)(win, doc, makeLocalStorage(lsInit), FakeResponse, FakeEvent, setTimeout);
  return win;
}

(async () => {
  console.log('=== PART F1: inject.js fetch 攔截 ===');
  {
    const doc = makeDocument();
    const { win, realFetchCalls } = bootInject({ 'lscache-trade2stats': JSON.stringify(STATS_ZH) }, doc);
    const res = await win.fetch('https://www.pathofexile.com/api/trade2/data/stats');
    const body = await res.json();
    check('stats 端點回傳 localStorage 的中文資料(包成 {result})', body, { result: STATS_ZH });
    check('stats 端點未打到真正的 fetch', realFetchCalls, []);
    check('回應帶 JSON content-type', res.headers['Content-Type'], 'application/json; charset=utf-8');

    const r2 = await win.fetch('https://www.pathofexile.com/api/trade2/data/stats?realm=poe2');
    check('帶 query string 也攔', (await r2.json()).result[0].label, '偽屬性');

    const r3 = await win.fetch({ url: 'https://www.pathofexile.com/api/trade2/data/stats' });
    check('Request 物件(有 .url)也攔', (await r3.json()).result[0].label, '偽屬性');

    const r3b = await win.fetch('https://pathofexile2.com/api/trade/data/stats');
    check('pathofexile2.com 的 /api/trade/data 也攔', (await r3b.json()).result[0].label, '偽屬性');

    const r4 = await win.fetch('https://www.pathofexile.com/api/trade2/search/poe2');
    check('非資料端點放行到真正的 fetch', r4, 'REAL');
    check('放行的 URL 正確', realFetchCalls, ['https://www.pathofexile.com/api/trade2/search/poe2']);
  }

  console.log('=== PART F1b: 網站介面文字(gettext 目錄)===');
  {
    globalThis.location = { origin: 'https://www.pathofexile.com' };
    const doc = makeDocument();
    doc.documentElement.lang = 'en';
    doc.documentElement.setAttribute('data-p2t-base', 'chrome-extension://abc/');
    const calls = [];
    const inj = bootInjectWith({}, doc, (u) => { calls.push(u); return Promise.resolve({ json: async () => ({ 'Search Items...': '搜尋道具...' }) }); });
    check('<html lang> 改成 zh-TW', doc.documentElement.lang, 'zh-TW');
    const sources = [];
    inj.localeContext = { addTranslationSource: (s) => sources.push(s) };
    check('網站建立 localeContext 時加上擴充字典來源', sources, [{ zh_TW: 'https://www.pathofexile.com/__p2t/ui.zh_TW.json' }]);
    const cat = await (await inj.fetch(sources[0].zh_TW)).json();
    check('字典來源讀擴充內的 translate.zh_TW.json', calls, ['chrome-extension://abc/json/translate.zh_TW.json']);
    check('轉成 gettext 目錄格式', cat.translations[''][ 'Search Items...'], { msgid: 'Search Items...', msgstr: ['搜尋道具...'] });
    check('目錄 charset 與官方一致', cat.charset, 'utf-8');

    const inj2 = bootInjectWith({}, doc, (u, init) => { calls.push(init.headers); return Promise.resolve('REAL'); });
    await inj2.fetch('/api/trade2/fetch/abc', { headers: { 'Accept-Language': 'zh-TW', Accept: 'application/json' } });
    check('API 請求的 Accept-Language 改回 en-US', calls[calls.length - 1], { 'Accept-Language': 'en-US', Accept: 'application/json' });
  }
  {
    // 使用者選「還原英文」→ 不動網站語系
    const doc = makeDocument();
    doc.documentElement.lang = 'en';
    bootInject({ 'p2t-lang': 'us' }, doc);
    check('還原英文時 <html lang> 不動', doc.documentElement.lang, 'en');
  }

  console.log('=== PART F2: inject.js 資料未就緒時等待 ready 事件 ===');
  {
    const doc = makeDocument();
    const { win, ls, realFetchCalls } = bootInject({}, doc);
    const p = win.fetch('https://www.pathofexile.com/api/trade2/data/filters');
    await sleep(20);
    check('資料未就緒 → 尚未放行', realFetchCalls, []);
    ls.setItem('lscache-trade2filters', JSON.stringify([{ id: 'type_filters', title: '類別過濾' }]));
    doc.dispatchEvent(new FakeEvent('p2t-data-ready'));
    const res = await p;
    check('ready 後回傳剛寫入的中文 filters', (await res.json()).result[0].title, '類別過濾');
    check('全程沒打真正的 fetch', realFetchCalls, []);
  }
  {
    // app.js 已標記 ready 但沒有資料(語言為 us / translation 不完整)→ 立刻放行,不等逾時
    const doc = makeDocument();
    doc.documentElement.setAttribute('data-p2t-ready', '1');
    const { win, realFetchCalls } = bootInject({}, doc);
    const t0 = Date.now();
    const res = await win.fetch('https://www.pathofexile.com/api/trade2/data/items');
    check('已 ready 但無資料 → 放行原請求', res, 'REAL');
    check('放行不需等逾時(<500ms)', Date.now() - t0 < 500, true);
    check('放行 URL', realFetchCalls, ['https://www.pathofexile.com/api/trade2/data/items']);
  }
  {
    // static 端點對應 localStorage key 是 lscache-trade2data(歷史命名)
    const doc = makeDocument();
    const { win } = bootInject({ 'lscache-trade2data': JSON.stringify([{ id: 'Currency', label: '通貨' }]) }, doc);
    const res = await win.fetch('https://www.pathofexile.com/api/trade2/data/static');
    check('static 端點讀 lscache-trade2data', (await res.json()).result[0].label, '通貨');
  }

  console.log('=== PART F3: inject.js XMLHttpRequest 攔截 ===');
  {
    const doc = makeDocument();
    const { win } = bootInject({ 'lscache-trade2stats': JSON.stringify(STATS_ZH) }, doc);
    FakeXHR.sent = [];
    const xhr = new win.XMLHttpRequest();
    let loaded = null;
    xhr.onload = () => { loaded = { status: xhr.status, readyState: xhr.readyState, body: JSON.parse(xhr.responseText) }; };
    xhr.open('GET', 'https://www.pathofexile.com/api/trade2/data/stats');
    xhr.send();
    await sleep(10);
    check('XHR onload 收到 200 / readyState 4', loaded && [loaded.status, loaded.readyState], [200, 4]);
    check('XHR responseText 為中文資料', loaded && loaded.body.result[0].label, '偽屬性');
    check('XHR 未真正送出', FakeXHR.sent, []);

    const xhr2 = new win.XMLHttpRequest();
    xhr2.responseType = 'json';
    let resp2 = null;
    xhr2.addEventListener('load', () => { resp2 = xhr2.response; });
    xhr2.open('GET', 'https://www.pathofexile.com/api/trade2/data/stats');
    xhr2.send();
    await sleep(10);
    check('responseType=json 時 response 為物件', resp2 && resp2.result[0].label, '偽屬性');

    const xhr3 = new win.XMLHttpRequest();
    xhr3.open('POST', 'https://www.pathofexile.com/api/trade2/search/poe2');
    xhr3.send();
    check('非資料端點 XHR 照常送出', FakeXHR.sent, ['https://www.pathofexile.com/api/trade2/search/poe2']);
  }

  console.log('=== PART F4: app.js 寫入 / 自我修復 / 失敗不記 local-updated ===');
  const TRANSLATION = {
    items: { result: [{ id: 'accessory', label: '飾品' }] },
    stats: { result: STATS_ZH },
    static: { result: [{ id: 'Currency', label: '通貨' }] },
    filters: { result: [{ id: 'type_filters', title: '類別過濾' }] },
  };
  function bootApp(store, lsInit, opts) {
    opts = opts || {};
    const doc = makeDocument();
    const ls = makeLocalStorage(lsInit, opts.failKey);
    const injected = [];
    const chrome = {
      runtime: { getURL: (p) => { injected.push(p); return p; } },
      storage: { local: { get: (keys, cb) => { const o = {}; keys.forEach((k) => { o[k] = store[k]; }); cb(o); } } },
    };
    const warns = [];
    const cons = { warn: (...a) => warns.push(a.join(' ')) };
    const src = fs.readFileSync(PROJ + '/js/app.js', 'utf8');
    new Function('chrome', 'document', 'localStorage', 'console', 'CustomEvent', src)(chrome, doc, ls, cons, FakeEvent);
    return { doc, ls, injected, warns };
  }
  {
    const { doc, ls, injected } = bootApp({ updated: 1000, translation: TRANSLATION }, {});
    check('記下擴充網址給 inject.js', doc._attrs['data-p2t-base'], '');
    check('記下語系給 inject.js', ls.getItem('p2t-lang'), 'zh_tw');
    const manifest = JSON.parse(fs.readFileSync(PROJ + '/manifest.json', 'utf8'));
    const main = manifest.content_scripts.find((c) => c.world === 'MAIN');
    check('頁面層腳本由 manifest 以 MAIN world 在 document_start 載入',
      main && [main.run_at, main.js], ['document_start', ['js/inject.js', 'js/copy-en.js', 'js/translate.zh_TW.js']]);
    check('app.js 不再用 <script> 注入', injected, ['']);
    check('stats 寫入 localStorage', JSON.parse(ls.getItem('lscache-trade2stats')), STATS_ZH);
    check('static 寫到 lscache-trade2data', JSON.parse(ls.getItem('lscache-trade2data'))[0].label, '通貨');
    check('local-updated 記為 updated', ls.getItem('local-updated'), '1000');
    check('標記 data-p2t-ready', doc._attrs['data-p2t-ready'], '1');
  }
  {
    // 資料沒更新但 key 被清掉(網站清快取)→ 自我修復重寫
    const { ls } = bootApp({ updated: 1000, translation: TRANSLATION }, { 'local-updated': '1000' });
    check('key 缺失時即使 updated 未變也重寫', !!ls.getItem('lscache-trade2filters'), true);
  }
  {
    // 都在 → 不重寫,但仍標 ready
    const { doc, ls } = bootApp({ updated: 1000, translation: TRANSLATION }, {
      'local-updated': '1000',
      'lscache-trade2items': '[1]', 'lscache-trade2stats': '[1]', 'lscache-trade2data': '[1]', 'lscache-trade2filters': '[1]',
    });
    check('資料齊全且未更新 → 不重寫', ls.getItem('lscache-trade2stats'), '[1]');
    check('不重寫也標 ready', doc._attrs['data-p2t-ready'], '1');
  }
  {
    // 網站自己用別的 lscache-trade2* key 存了英文 → 重寫時清掉
    const { ls } = bootApp({ updated: 2000, translation: TRANSLATION }, {
      'local-updated': '1000',
      'lscache-trade2stats-v2': '["EN"]', 'lscache-trade2stats-v2-cacheexpiration': '123', 'lscache-other': 'keep',
      'lscache-trade2stats-cacheexpiration': '999',
    });
    check('未知的 lscache-trade2* key 被清掉', ls.getItem('lscache-trade2stats-v2'), null);
    check('其 expiration 也清掉', ls.getItem('lscache-trade2stats-v2-cacheexpiration'), null);
    check('已知 key 的 expiration 清掉', ls.getItem('lscache-trade2stats-cacheexpiration'), null);
    check('非 trade2 的 lscache key 不動', ls.getItem('lscache-other'), 'keep');
  }
  {
    // 寫入失敗(quota)→ 不記 local-updated,下次再試;仍標 ready 不卡網站
    const { doc, ls, warns } = bootApp({ updated: 3000, translation: TRANSLATION }, { 'local-updated': '1000' }, { failKey: 'lscache-trade2stats' });
    check('寫入失敗 → local-updated 不更新', ls.getItem('local-updated'), '1000');
    check('寫入失敗有警告', warns.length > 0, true);
    check('寫入失敗仍標 ready', doc._attrs['data-p2t-ready'], '1');
    check('其他 key 仍寫入', !!ls.getItem('lscache-trade2items'), true);
  }
  {
    // translation 不完整(如 zh_tw API 抓失敗)→ 不寫、不記、標 ready
    const { doc, ls, warns } = bootApp({ updated: 3000, translation: { items: { result: [] } } }, {});
    check('translation 不完整 → 不寫', ls.getItem('lscache-trade2items'), null);
    check('translation 不完整 → 有警告', warns.length, 1);
    check('translation 不完整 → 標 ready', doc._attrs['data-p2t-ready'], '1');
  }

  console.log('\n===== ' + pass + ' passed, ' + fail + ' failed =====');
  process.exit(fail ? 1 : 0);
})();
