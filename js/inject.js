/**
 * inject.js — 頁面層資料攔截(由 app.js 注入到網頁本身的執行環境,非 content script)
 *
 * 背景:舊做法只把翻譯後的資料寫進 localStorage 的 lscache-trade2* 這幾把 key,
 * 靠官方網站自己的快取機制去讀。網站一改快取 key 或改成不看 localStorage,
 * 搜尋介面(詞綴下拉、進階過濾、道具分類)就整片退回英文,結果卡卻正常
 * (結果卡由 result.js / engine.js 另外翻)。
 *
 * 做法:攔截網站對 /api/trade2/data/{items,stats,static,filters} 的請求
 * (fetch 與 XMLHttpRequest 都接),直接回傳 app.js 已寫進 localStorage 的翻譯資料。
 * 網站之後用什麼 key 快取都無所謂:它拿到的本來就是中文。
 * 資料還沒寫好時最多等 DATA_WAIT_MS,等不到就放行原本的請求,不會卡住網站。
 */
(() => {
  'use strict';
  if (window.__p2tInjected) return;
  window.__p2tInjected = true;

  const API_RE = /\/api\/trade2\/data\/(items|stats|static|filters)(?:[?#].*)?$/;
  // API 端點名 → app.js 寫入的 localStorage key 尾字(static 歷來存成 data)
  const KEY_OF = { items: 'items', stats: 'stats', static: 'data', filters: 'filters' };
  const DATA_WAIT_MS = 2500;
  const READY_EVENT = 'p2t-data-ready';

  const endpointOf = (url) => {
    if (typeof url !== 'string') {
      if (url && typeof url.url === 'string') url = url.url; // Request 物件
      else if (url && typeof url.href === 'string') url = url.href; // URL 物件
      else return null;
    }
    const m = url.match(API_RE);
    return m ? m[1] : null;
  };

  // 讀 localStorage 裡的翻譯資料;lscache 存的是 result 本體,回傳時包回 API 形狀 {result: ...}
  const readData = (endpoint) => {
    let raw = null;
    try { raw = localStorage.getItem('lscache-trade2' + KEY_OF[endpoint]); } catch (e) { return null; }
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed === null || parsed === undefined) return null;
      return JSON.stringify({ result: parsed });
    } catch (e) { return null; }
  };

  // 資料還沒寫好 → 等 app.js 發出 ready 事件(或逾時)後再讀一次
  let readyPromise = null;
  const waitReady = () => {
    if (readyPromise) return readyPromise;
    readyPromise = new Promise((resolve) => {
      // app.js 已經跑完(事件可能在本腳本載入前就發過了)→ 不必等
      if (document.documentElement && document.documentElement.getAttribute('data-p2t-ready')) return resolve();
      const done = () => { document.removeEventListener(READY_EVENT, done); resolve(); };
      document.addEventListener(READY_EVENT, done);
      setTimeout(done, DATA_WAIT_MS);
    });
    return readyPromise;
  };
  const getData = async (endpoint) => {
    let body = readData(endpoint);
    if (body) return body;
    await waitReady();
    return readData(endpoint);
  };

  // ---- fetch ----
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      const endpoint = endpointOf(input);
      if (!endpoint) return origFetch.apply(this, arguments);
      const args = arguments;
      return getData(endpoint).then((body) => {
        if (!body) return origFetch.apply(window, args);
        return new Response(body, {
          status: 200,
          statusText: 'OK',
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-P2T-Translated': '1' },
        });
      });
    };
  }

  // ---- XMLHttpRequest ----
  const XHR = window.XMLHttpRequest;
  if (XHR && XHR.prototype) {
    const origOpen = XHR.prototype.open;
    const origSend = XHR.prototype.send;
    XHR.prototype.open = function (method, url) {
      this.__p2tEndpoint = (String(method).toUpperCase() === 'GET') ? endpointOf(url) : null;
      return origOpen.apply(this, arguments);
    };
    XHR.prototype.send = function () {
      const endpoint = this.__p2tEndpoint;
      if (!endpoint) return origSend.apply(this, arguments);
      const xhr = this;
      const args = arguments;
      getData(endpoint).then((body) => {
        if (!body) return origSend.apply(xhr, args);
        const define = (name, value) => {
          try { Object.defineProperty(xhr, name, { configurable: true, get: () => value }); } catch (e) { /* 唯讀就算了 */ }
        };
        const wantJson = xhr.responseType === 'json';
        define('readyState', 4);
        define('status', 200);
        define('statusText', 'OK');
        define('responseText', wantJson ? undefined : body);
        define('response', wantJson ? JSON.parse(body) : body);
        define('responseURL', typeof args[0] === 'string' ? args[0] : '');
        xhr.getResponseHeader = (h) => (String(h).toLowerCase() === 'content-type' ? 'application/json; charset=utf-8' : null);
        xhr.getAllResponseHeaders = () => 'content-type: application/json; charset=utf-8\r\n';
        const fire = (type) => {
          try { xhr.dispatchEvent(new Event(type)); } catch (e) { /* ignore */ }
        };
        fire('readystatechange');
        fire('load');
        fire('loadend');
      });
    };
  }
})();
