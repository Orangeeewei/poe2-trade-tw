// ==UserScript==
// @name         POE2 交易站繁體中文化(油猴版)
// @namespace    https://github.com/Orangeeewei/poe2-trade-tw
// @version      0.1.11
// @updateURL    https://raw.githubusercontent.com/Orangeeewei/poe2-trade-tw/main/userscript/poe2-trade-tw.meta.js
// @downloadURL  https://raw.githubusercontent.com/Orangeeewei/poe2-trade-tw/main/userscript/poe2-trade-tw.user.js
// @description  讓國際版 POE2 交易網站支援繁體中文:道具、詞綴、篩選器中文搜尋,結果中英對照,複製物品一律英文(PoB 可貼)。移植自 Chrome 擴充「PoE2 Trade 中文化」。
// @author       userscript port of Orangeeewei/poe2-trade-tw
// @match        https://www.pathofexile.com/trade2/*
// @match        https://pathofexile2.com/trade*
// @match        https://www.pathofexile2.com/trade*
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
  const REF = 'bcf0cea563745a16dd1f99507c4cd895c3bb6d36';
  const VERSION = '0.1.11';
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
  const PAGE_CODE = "/**\n * inject.js — 頁面層資料攔截(由 app.js 注入到網頁本身的執行環境,非 content script)\n *\n * 背景:舊做法只把翻譯後的資料寫進 localStorage 的 lscache-trade2* 這幾把 key,\n * 靠官方網站自己的快取機制去讀。網站一改快取 key 或改成不看 localStorage,\n * 搜尋介面(詞綴下拉、進階過濾、道具分類)就整片退回英文,結果卡卻正常\n * (結果卡由 result.js / engine.js 另外翻)。\n *\n * 做法:攔截網站對 /api/trade2/data/{items,stats,static,filters} 的請求\n * (fetch 與 XMLHttpRequest 都接),直接回傳 app.js 已寫進 localStorage 的翻譯資料。\n * 網站之後用什麼 key 快取都無所謂:它拿到的本來就是中文。\n * 資料還沒寫好時最多等 DATA_WAIT_MS,等不到就放行原本的請求,不會卡住網站。\n */\n(() => {\n  'use strict';\n  if (window.__p2tInjected) return;\n  window.__p2tInjected = true;\n\n  // trade2 = www.pathofexile.com/trade2,trade = pathofexile2.com/trade\n  const API_RE = /\\/api\\/trade2?\\/data\\/(items|stats|static|filters)(?:[?#].*)?$/;\n  // API 端點名 → app.js 寫入的 localStorage key 尾字(static 歷來存成 data)\n  const KEY_OF = { items: 'items', stats: 'stats', static: 'data', filters: 'filters' };\n  const DATA_WAIT_MS = 90000;\n  const READY_EVENT = 'p2t-data-ready';\n\n  const endpointOf = (url) => {\n    if (typeof url !== 'string') {\n      if (url && typeof url.url === 'string') url = url.url; // Request 物件\n      else if (url && typeof url.href === 'string') url = url.href; // URL 物件\n      else return null;\n    }\n    const m = url.match(API_RE);\n    return m ? m[1] : null;\n  };\n\n  // 讀 localStorage 裡的翻譯資料;lscache 存的是 result 本體,回傳時包回 API 形狀 {result: ...}\n  const readData = (endpoint) => {\n    let raw = null;\n    try { raw = localStorage.getItem('lscache-trade2' + KEY_OF[endpoint]); } catch (e) { return null; }\n    if (!raw) return null;\n    try {\n      const parsed = JSON.parse(raw);\n      if (parsed === null || parsed === undefined) return null;\n      return JSON.stringify({ result: parsed });\n    } catch (e) { return null; }\n  };\n\n  // 資料還沒寫好 → 等 app.js 發出 ready 事件(或逾時)後再讀一次\n  let readyPromise = null;\n  const waitReady = () => {\n    if (readyPromise) return readyPromise;\n    readyPromise = new Promise((resolve) => {\n      // app.js 已經跑完(事件可能在本腳本載入前就發過了)→ 不必等\n      if (document.documentElement && document.documentElement.getAttribute('data-p2t-ready')) return resolve();\n      const done = () => { document.removeEventListener(READY_EVENT, done); resolve(); };\n      document.addEventListener(READY_EVENT, done);\n      setTimeout(done, DATA_WAIT_MS);\n    });\n    return readyPromise;\n  };\n  const getData = async (endpoint) => {\n    let body = readData(endpoint);\n    if (body) return body;\n    await waitReady();\n    return readData(endpoint);\n  };\n\n  // ---- 網站介面文字 ----\n  // 1.0 起網站改用 gettext 目錄(window.localeContext),舊的全域 __ 字典沒人讀了,按鈕、欄位名稱都退回英文。\n  // 這個翻譯器在語系等於英文時直接回原文,所以把 <html lang> 改成 zh-TW(網站開機時讀它決定語系,\n  // 會順便載官方的 zh_TW 目錄),再把本擴充的介面字典當成另一份 zh_TW 來源加進去,官方有的以官方為準。\n  // 使用者選「還原英文」時不動(app.js 把選項記在 localStorage 的 p2t-lang)。\n  const UI_SRC = '/__p2t/ui.zh_TW.json';\n  let uiZh = false;\n  // pathofexile2.com 的語系跟著網址與網域走,zh_TW 對應到別的網域;把 <html lang> 改成 zh-TW 會讓它的\n  // 路由卡住、整頁空白。這個網域只翻資料與結果卡,介面文字交給 engine.js。\n  try { uiZh = localStorage.getItem('p2t-lang') !== 'us' && !/(^|\\.)pathofexile2\\.com$/.test(location.hostname); } catch (e) { /* ignore */ }\n  if (uiZh) {\n    try { document.documentElement.lang = 'zh-TW'; } catch (e) { /* ignore */ }\n    let ctx;\n    try {\n      Object.defineProperty(window, 'localeContext', {\n        configurable: true,\n        enumerable: true,\n        get: () => ctx,\n        set: (v) => {\n          ctx = v;\n          try { if (v && v.addTranslationSource) v.addTranslationSource({ zh_TW: location.origin + UI_SRC }); } catch (e) { /* ignore */ }\n        },\n      });\n    } catch (e) { /* ignore */ }\n  }\n\n  // json/translate.zh_TW.json({英文: 中文})→ 網站的 gettext 目錄格式\n  const toCatalog = (dict) => {\n    const t = {};\n    Object.keys(dict || {}).forEach((k) => {\n      if (typeof dict[k] === 'string' && dict[k]) t[k] = { msgid: k, msgstr: [dict[k]] };\n    });\n    return { charset: 'utf-8', headers: { Language: 'zh_TW', 'Plural-Forms': 'nplurals=1; plural=0;' }, translations: { '': t } };\n  };\n  const readUiDict = () => {\n    try { return JSON.parse(localStorage.getItem('p2t-ui-zh_TW') || 'null'); } catch (e) { return null; }\n  };\n  const uiCatalog = () => {\n    const d = readUiDict();\n    if (d) return Promise.resolve(toCatalog(d));\n    return waitReady().then(() => toCatalog(readUiDict() || {}));\n  };\n\n  // 介面語系改成 zh-TW 後,網站打 API 會帶 Accept-Language: zh-TW;改回英文,\n  // 物品資料維持英文原文(copy-en.js、result.js 都靠英文原文比對)。\n  const englishApi = (input, init) => {\n    const url = typeof input === 'string' ? input : (input && input.url) || '';\n    if (!uiZh || url.indexOf('/api/') < 0 || !init || !init.headers) return init;\n    const h = init.headers;\n    if (typeof Headers !== 'undefined' && h instanceof Headers) {\n      const nh = new Headers(h);\n      if (nh.has('Accept-Language')) nh.set('Accept-Language', 'en-US');\n      return Object.assign({}, init, { headers: nh });\n    }\n    if (typeof h === 'object' && !Array.isArray(h)) {\n      const nh = Object.assign({}, h);\n      Object.keys(nh).forEach((k) => { if (k.toLowerCase() === 'accept-language') nh[k] = 'en-US'; });\n      return Object.assign({}, init, { headers: nh });\n    }\n    return init;\n  };\n\n  // ---- fetch ----\n  const origFetch = window.fetch;\n  if (typeof origFetch === 'function') {\n    window.fetch = function (input, init) {\n      const url = typeof input === 'string' ? input : (input && input.url) || '';\n      if (url.indexOf(UI_SRC) >= 0) {\n        return uiCatalog().then((c) => new Response(JSON.stringify(c), {\n          status: 200,\n          statusText: 'OK',\n          headers: { 'Content-Type': 'application/json; charset=utf-8' },\n        }));\n      }\n      const endpoint = endpointOf(input);\n      if (!endpoint) {\n        if (arguments.length > 1) return origFetch.call(this, input, englishApi(input, init));\n        return origFetch.apply(this, arguments);\n      }\n      const args = arguments;\n      return getData(endpoint).then((body) => {\n        if (!body) return origFetch.apply(window, args);\n        return new Response(body, {\n          status: 200,\n          statusText: 'OK',\n          headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-P2T-Translated': '1' },\n        });\n      });\n    };\n  }\n\n  // ---- XMLHttpRequest ----\n  const XHR = window.XMLHttpRequest;\n  if (XHR && XHR.prototype) {\n    const origOpen = XHR.prototype.open;\n    const origSend = XHR.prototype.send;\n    XHR.prototype.open = function (method, url) {\n      this.__p2tEndpoint = (String(method).toUpperCase() === 'GET') ? endpointOf(url) : null;\n      return origOpen.apply(this, arguments);\n    };\n    XHR.prototype.send = function () {\n      const endpoint = this.__p2tEndpoint;\n      if (!endpoint) return origSend.apply(this, arguments);\n      const xhr = this;\n      const args = arguments;\n      getData(endpoint).then((body) => {\n        if (!body) return origSend.apply(xhr, args);\n        const define = (name, value) => {\n          try { Object.defineProperty(xhr, name, { configurable: true, get: () => value }); } catch (e) { /* 唯讀就算了 */ }\n        };\n        const wantJson = xhr.responseType === 'json';\n        define('readyState', 4);\n        define('status', 200);\n        define('statusText', 'OK');\n        define('responseText', wantJson ? undefined : body);\n        define('response', wantJson ? JSON.parse(body) : body);\n        define('responseURL', typeof args[0] === 'string' ? args[0] : '');\n        xhr.getResponseHeader = (h) => (String(h).toLowerCase() === 'content-type' ? 'application/json; charset=utf-8' : null);\n        xhr.getAllResponseHeaders = () => 'content-type: application/json; charset=utf-8\\r\\n';\n        const fire = (type) => {\n          try { xhr.dispatchEvent(new Event(type)); } catch (e) { /* ignore */ }\n        };\n        fire('readystatechange');\n        fire('load');\n        fire('loadend');\n      });\n    };\n  }\n})();\n\n;\n/**\n * copy-en.js — 結果卡「複製物品」一律複製成英文(頁面層腳本,由 app.js 注入,非 content script)\n *\n * 背景:網站原生的複製鈕有一部分是直接讀畫面上的字。詞綴那行讀到 result.js 改寫後的\n * 「中文 + 灰色英文」,名稱、底材、屬性標籤讀到 engine.js 翻好的中文。貼進 PoB 會認不得底材,\n * 每一行中文都變成解析失敗的詞綴,品質與物品等級也一起丟了。\n *\n * 做法:\n *   1. 攔 /api/trade2/fetch/ 的回應,記下每件物品的原始英文 JSON(官方資料,沒被翻過)。\n *   2. 攔寫進剪貼簿的三條路:navigator.clipboard.writeText、copy 事件的 setData、\n *      execCommand('copy') 複製選取的文字方塊。看起來是物品文字又含中文,就對照 JSON 換回英文。\n *\n *   3. 其他擴充(PoE Trade Extension 等)自己加的「Copy Item」鈕:它在自己的隔離環境裡讀畫面上的字、\n *      自己寫剪貼簿,1、2 都攔不到。改成在它寫完之後,用 JSON 照遊戲內 Ctrl+C 的格式組一份英文蓋掉\n *      (formatItem)。實際使用者按的就是這顆。\n *\n * 2 的換法:網站原本的格式(段落、(augmented)/(rune) 標註、Requires/Sockets/Note 行)照留,只動含中文的部分:\n *   - 名稱、底材、類別行:照位置換成 JSON 的 name / typeLine / 沒有數值的屬性名。\n *   - 「標籤:值」的屬性行:用值去對 JSON 的 properties / 物品等級 / 賦予技能,換回英文標籤。\n *   - 詞綴段:整段照 JSON 重排(該段對到的那幾組詞綴,依 JSON 順序)。網站已經印出來的英文行原樣沿用,\n *     只有中文、沒有英文的詞綴用 JSON 的描述補;網站漏印的(例如一個詞綴帶兩條屬性的混合詞綴)也會補上。\n *   - 其他認不出來的中文行直接拿掉:留著 PoB 也只會當成解析失敗的詞綴。\n */\n(() => {\n  'use strict';\n  if (window.__p2tCopyEn) return;\n\n  const SEP = '--------';\n  const MAX_ITEMS = 1000;\n  // 中日韓文字、全形標點(:「」等)\n  const CJK_RE = /[　-〿㐀-鿿豈-﫿＀-￯]/;\n  const SUFFIX_RE = /\\s+\\((rune|fractured|desecrated|implicit|enchant|crafted|augmented|unmet)\\)\\s*$/i;\n  const DOMAIN_SUFFIX = {\n    rune: ' (rune)', fractured: ' (fractured)', desecrated: ' (desecrated)',\n    implicit: ' (implicit)', enchant: ' (enchant)', crafted: ' (crafted)',\n  };\n  // 不走 JSON 也能確定的整行\n  const FIXED_LINES = {\n    '已汙染': 'Corrupted', '已污染': 'Corrupted', '未鑑定': 'Unidentified',\n    '分裂物品': 'Fractured Item', '已分裂': 'Fractured Item',\n  };\n  // 屬性標籤的後備對照(本擴充字典裡的譯法)。值對不到 JSON 時(物品等級對不上之類)\n  // 至少把標籤換回英文、值照留,不要整行丟掉。\n  const LABELS = {\n    '物品等級': 'Item Level', '品質': 'Quality', '物理傷害': 'Physical Damage', '元素傷害': 'Elemental Damage',\n    '混沌傷害': 'Chaos Damage', '火焰傷害': 'Fire Damage', '冰冷傷害': 'Cold Damage', '閃電傷害': 'Lightning Damage',\n    '暴擊率': 'Critical Hit Chance', '暴擊機率': 'Critical Hit Chance', '每秒攻擊次數': 'Attacks per Second',\n    '每秒攻擊速度': 'Attacks per Second', '裝填時間': 'Reload Time', '護甲': 'Armour', '護甲值': 'Armour',\n    '閃避值': 'Evasion Rating', '能量護盾': 'Energy Shield', '格擋機率': 'Block chance', '格擋率': 'Block chance',\n    '堆疊數量': 'Stack Size', '插槽': 'Sockets', '精魂': 'Spirit', '護符插槽': 'Charm Slots',\n    '換界石階級': 'Waystone Tier', '區域等級': 'Area Level', '僅限': 'Limited to', '範圍': 'Radius',\n  };\n\n  const hasCjk = (s) => CJK_RE.test(s);\n  // [Critical|Critical Hit] Chance → Critical Hit Chance;[Quality] → Quality\n  const strip = (s) => String(s == null ? '' : s)\n    .replace(/\\[([^\\]|]*)\\|([^\\]]*)\\]/g, '$2')\n    .replace(/\\[([^\\]]*)\\]/g, '$1');\n  const nums = (s) => (String(s).match(/\\d+(?:\\.\\d+)?/g) || []).join(',');\n  const clean = (line) => line.replace(SUFFIX_RE, '').trim();\n  const looksLikeItem = (t) => typeof t === 'string' && t.indexOf(SEP) >= 0 && /^(Item Class:|Rarity:|稀有度)/m.test(t);\n\n  // ---------------------------------------------------------------- 物品 JSON\n\n  const items = new Map(); // id -> item(新的排後面,超過上限從最舊的丟)\n\n  function remember(data) {\n    const list = data && Array.isArray(data.result) ? data.result : [];\n    for (const r of list) {\n      const it = r && r.item;\n      if (!it) continue;\n      // 結果列的 data-id 是刊登編號(r.id),平常跟物品編號相同,保險起見兩個都記\n      for (const id of new Set([r.id, it.id].filter(Boolean))) {\n        items.delete(id);\n        items.set(id, it);\n      }\n      while (items.size > MAX_ITEMS) items.delete(items.keys().next().value);\n    }\n  }\n\n  // ---------------------------------------------------------------- 直接從 JSON 組英文\n\n  // 屬性:「名稱: 值 (augmented)」;displayMode 3 是把值填進名稱裡的 {0}{1}\n  function propText(p) {\n    if (!p || !p.values || !p.values.length || p.displayMode === 2) return null;\n    const name = strip(p.name);\n    if (p.displayMode === 3) return name.replace(/\\{(\\d+)\\}/g, (m, i) => (p.values[i] ? strip(p.values[i][0]) : m));\n    return name + ': ' + p.values.map((v) => strip(v[0]) + (v[1] === 1 ? ' (augmented)' : '')).join(', ');\n  }\n\n  // 照遊戲內 Ctrl+C 的格式與順序組出英文物品文字(PoB 就是照這個格式解析的)。\n  // 用在其他擴充自己加的複製鈕:它們在自己的隔離環境裡讀畫面上的字、自己寫剪貼簿,攔不到,\n  // 只能在它寫完之後用這份蓋掉。\n  function formatItem(it) {\n    const sections = [];\n    const head = ['Rarity: ' + (it.rarity || 'Normal')];\n    if (it.name) head.push(strip(it.name));\n    head.push(strip(it.typeLine || it.baseType || ''));\n    sections.push(head);\n\n    const props = (it.properties || []).map(propText).filter(Boolean);\n    if (props.length) sections.push(props);\n    if (Array.isArray(it.requirements) && it.requirements.length) {\n      sections.push(['Requires: ' + it.requirements.map((r) => {\n        const name = strip(r.name);\n        const v = r.values && r.values[0] ? r.values[0][0] : '';\n        return name === 'Level' ? 'Level ' + v : v + ' ' + name;\n      }).join(', ')]);\n    }\n    // 插槽要在物品等級前面:PoB 看到物品等級之後的第一段就當成詞綴開始\n    if (Array.isArray(it.sockets) && it.sockets.length) sections.push(['Sockets: ' + it.sockets.map(() => 'S').join(' ') + ' ']);\n    if (it.ilvl != null) sections.push(['Item Level: ' + it.ilvl]);\n    const skills = (it.grantedSkills || []).map(propText).filter(Boolean);\n    if (skills.length) sections.push(skills);\n\n    // 詞綴:附魔、符文、固定、其餘(隨機詞綴與各種變體)各一段,每行帶來源標註\n    const byKey = {};\n    for (const g of modGroups(it)) byKey[g.key] = g.mods.map((m) => m.en + m.suffix);\n    for (const key of ['enchantMods', 'runeMods', 'implicitMods']) {\n      if (byKey[key]) { sections.push(byKey[key]); delete byKey[key]; }\n    }\n    const rest = [].concat(...Object.keys(byKey).map((k) => byKey[k]));\n    if (rest.length) sections.push(rest);\n\n    // 未鑑定的稀有物品沒有名稱行,PoB 要看到這行才知道第二行就是底材\n    if (it.identified === false) sections.push(['Unidentified']);\n    if (it.corrupted) sections.push(['Corrupted']);\n    // 不放賣家備註(Note):PoB 用不到,而且物品沒有隨機詞綴時(白板傳奇)\n    // PoB 會把物品等級後的第一段當成詞綴,備註就變成解析失敗的一行\n    return sections.map((s) => s.join('\\n')).join('\\n' + SEP + '\\n') + '\\n';\n  }\n\n  // 物品上的每一組詞綴(JSON 裡一個 *Mods 陣列一組,對應複製文字裡的一段)\n  // veiledMods 是「Suffix01」這種佔位字,不是真的詞綴文字,不收。\n  function modGroups(it) {\n    const groups = [];\n    for (const key of Object.keys(it)) {\n      if (!/Mods$/.test(key) || key === 'veiledMods' || !Array.isArray(it[key])) continue;\n      const mods = [];\n      it[key].forEach((m) => {\n        const desc = typeof m === 'string' ? m : m && m.description;\n        if (!desc) return;\n        const domain = (m && m.domain) || key.replace(/Mods$/, '');\n        strip(desc).split('\\n').forEach((en) => {\n          en = en.trim();\n          if (en) mods.push({ en, suffix: DOMAIN_SUFFIX[domain] || '', group: key, order: mods.length });\n        });\n      });\n      if (mods.length) groups.push({ key, mods });\n    }\n    return groups;\n  }\n\n  // 同一次複製可能是頁面上任何一件:用文字裡已經是英文的詞綴、物品等級、備註去比分\n  function identify(text) {\n    const lines = text.replace(/\\r\\n/g, '\\n').split('\\n');\n    const english = new Set(lines.filter((l) => !hasCjk(l)).map(clean));\n    const cjkNums = lines.filter(hasCjk).map((l) => nums(clean(l))).filter(Boolean);\n    let best = null;\n    let bestScore = 0;\n    for (const it of items.values()) {\n      let score = 0;\n      for (const g of modGroups(it)) {\n        for (const m of g.mods) {\n          if (english.has(m.en)) score += 3;\n          else if (nums(m.en) && cjkNums.indexOf(nums(m.en)) >= 0) score += 1;\n        }\n      }\n      if (it.ilvl && lines.some((l) => new RegExp('[:：]\\\\s*' + it.ilvl + '\\\\s*$').test(l))) score += 1;\n      const note = it.note && String(it.note).replace(/^~\\S+\\s+/, '');\n      if (note && text.indexOf(note) >= 0) score += 2;\n      if (score >= bestScore && score > 0) { best = it; bestScore = score; } // 同分取最新抓到的\n    }\n    return bestScore >= 3 ? best : null;\n  }\n\n  // ---------------------------------------------------------------- 換成英文\n\n  // 「標籤:值」:用值去對 JSON,對上了就回英文標籤\n  function propertyLine(line, it, usedProps) {\n    const m = line.match(/^(.+?)\\s*[:：]\\s*(.+?)\\s*$/);\n    if (!m) return null;\n    const suffixes = (m[2].match(/\\s*\\((?:augmented|unmet)\\)/gi) || []).join('');\n    const value = m[2].replace(/\\s*\\((?:augmented|unmet)\\)/gi, '').trim();\n    const props = []\n      .concat(it.properties || [], it.additionalProperties || [], it.grantedSkills || [])\n      .filter((p) => p && p.values && p.values.length);\n    const joined = (p) => p.values.map((v) => v[0]).join(', ');\n    let p = props.find((x) => usedProps.indexOf(x) < 0 && joined(x) === value);\n    if (p) {\n      usedProps.push(p);\n      return strip(p.name) + ': ' + value + suffixes;\n    }\n    if (it.ilvl != null && value === String(it.ilvl)) return 'Item Level: ' + value;\n    // 賦予技能的值本身也被翻成中文(「等級 18 ○○」)→ 只在這裡用數字對。\n    // 不能對全部屬性都這樣做:「命定: 當你獲得充能時,有 8% 機率…」也長得像「標籤:值」。\n    const n = nums(value);\n    if (n && /技能|Skill/i.test(m[1])) {\n      p = (it.grantedSkills || []).find((x) => usedProps.indexOf(x) < 0 && x.values && nums(joined(x)) === n);\n      if (p) {\n        usedProps.push(p);\n        return strip(p.name) + ': ' + strip(joined(p)) + suffixes;\n      }\n    }\n    if (/^需求/.test(m[1]) && Array.isArray(it.requirements)) {\n      return 'Requires: ' + it.requirements.map((r) => {\n        const name = strip(r.name);\n        const v = r.values && r.values[0] ? r.values[0][0] : '';\n        return name === 'Level' ? 'Level ' + v : v + ' ' + name;\n      }).join(', ');\n    }\n    return null;\n  }\n\n  // 屬性行最後一道:標籤查表換英文,值本身沒有中文才用\n  function labelLine(line) {\n    const m = line.match(/^(.+?)\\s*[:：]\\s*(.+?)\\s*$/);\n    const en = m && LABELS[m[1].trim()];\n    return en && !hasCjk(m[2]) ? en + ': ' + m[2] : null;\n  }\n\n  function toEnglish(text, it) {\n    const crlf = text.indexOf('\\r\\n') >= 0;\n    const lines = text.replace(/\\r\\n/g, '\\n').split('\\n');\n    if (!lines.some(hasCjk)) return text;\n\n    const sections = [[]];\n    for (const l of lines) {\n      if (l.trim() === SEP) sections.push([]);\n      else sections[sections.length - 1].push(l);\n    }\n\n    // 第一段:稀有度、名稱、底材、類別\n    const head = sections[0];\n    let ri = head.findIndex((l) => /^Rarity:/i.test(l));\n    if (ri < 0) {\n      ri = head.findIndex((l) => /^稀有度/.test(l));\n      if (ri >= 0) head[ri] = 'Rarity: ' + (it.rarity || '');\n    }\n    if (ri >= 0) {\n      // 名稱、底材照位置換;底材後面那行是網站多印的類別(「細杖」),遊戲內複製沒有這行,\n      // PoB 會把它當成解析失敗的詞綴,直接拿掉\n      const names = [];\n      if (it.name) names.push(it.name);\n      if (it.typeLine) names.push(it.typeLine);\n      const keep = names.length;\n      for (const p of it.properties || []) if (!p.values || !p.values.length) names.push(strip(p.name));\n      for (let k = ri + 1, n = 0; k < head.length; k++, n++) {\n        if (n >= keep && names[n] != null) head[k] = null;\n        else if (hasCjk(head[k])) head[k] = names[n] != null ? names[n] : null;\n      }\n    }\n\n    // 其他段:先分類(屬性段 / 詞綴段 / 其他),詞綴段再照 JSON 重排\n    const groups = modGroups(it);\n    const allMods = [].concat(...groups.map((g) => g.mods));\n    const usedProps = [];\n    const plan = sections.map(() => null); // 每段:{ kind:'mods', mods:Set } 或 null\n    const owner = new Map();               // mod -> 段號\n\n    // 整段本來就是英文的不動,但裡面印出來的詞綴要先記上,後面補漏印的才不會重複\n    for (let si = 1; si < sections.length; si++) {\n      if (sections[si].some(hasCjk)) continue;\n      for (const l of sections[si]) {\n        const m = allMods.find((x) => !owner.has(x) && x.en === clean(l));\n        if (m) owner.set(m, si);\n      }\n    }\n\n    for (let si = 1; si < sections.length; si++) {\n      const sec = sections[si];\n      if (!sec.some(hasCjk)) continue;\n      // 屬性段:任何一行對得上 JSON 的屬性值,或是認得的屬性標籤\n      if (sec.some((l) => hasCjk(l) && (propertyLine(l, it, usedProps.slice()) || labelLine(l)))) continue;\n      const claimed = new Set();\n      for (let i = 0; i < sec.length; i++) {\n        const l = sec[i];\n        if (!hasCjk(l)) {\n          const m = allMods.find((x) => !owner.has(x) && !claimed.has(x) && x.en === clean(l));\n          if (m) claimed.add(m);\n          continue;\n        }\n        const next = sec[i + 1];\n        // 「中文 + 英文」成對:英文那行自己會認領,中文這行跳過\n        if (next != null && !hasCjk(next) && nums(clean(l)) === nums(clean(next))) continue;\n        // 只有中文的詞綴(result.js 放棄、engine.js 翻的):用數字對。先找這段已經出現過的那組\n        const n = nums(clean(l));\n        if (!n && !claimed.size) continue; // 沒數字又還不知道是哪組 → 對不準,交給後面補漏\n        const free = (x) => !owner.has(x) && !claimed.has(x) && nums(x.en) === n;\n        const seen = new Set([...claimed].map((x) => x.group));\n        const m = allMods.find((x) => free(x) && seen.has(x.group)) || allMods.find(free);\n        if (m) claimed.add(m);\n      }\n      if (!claimed.size) continue;\n      plan[si] = { kind: 'mods', mods: claimed };\n      claimed.forEach((m) => owner.set(m, si));\n    }\n\n    // 網站漏印的詞綴(沒有任何一段認領)→ 放進同組詞綴最多的那一段\n    for (const g of groups) {\n      const tally = {};\n      g.mods.forEach((m) => { if (owner.has(m)) tally[owner.get(m)] = (tally[owner.get(m)] || 0) + 1; });\n      const home = Object.keys(tally).sort((a, b) => tally[b] - tally[a])[0];\n      if (home == null || !plan[home]) continue; // 那組在全英文段,網站自己印的就算數\n      g.mods.forEach((m) => { if (!owner.has(m)) { owner.set(m, +home); plan[home].mods.add(m); } });\n    }\n\n    for (let si = 1; si < sections.length; si++) {\n      const sec = sections[si];\n      if (plan[si]) {\n        const byEn = new Map();\n        sec.forEach((l) => { if (!hasCjk(l) && !byEn.has(clean(l))) byEn.set(clean(l), l); });\n        sections[si] = allMods\n          .filter((m) => plan[si].mods.has(m))\n          .map((m) => byEn.get(m.en) || m.en + m.suffix);\n        continue;\n      }\n      if (!sec.some(hasCjk)) continue;\n      const allCjk = sec.every((l) => !l.trim() || hasCjk(l));\n      if (allCjk && Array.isArray(it.flavourText) && it.flavourText.length && !sec.some((l) => nums(l))) {\n        // 傳奇的說明文字;官方資料每行尾巴帶 \\r\n        sections[si] = it.flavourText.map((l) => strip(l).replace(/\\r/g, '')).join('\\n').split('\\n');\n        continue;\n      }\n      sections[si] = sec.map((l) => {\n        if (!hasCjk(l)) return l;\n        const fixed = FIXED_LINES[l.trim()];\n        if (fixed) return fixed;\n        return propertyLine(l, it, usedProps) || labelLine(l);\n      });\n    }\n\n    // 網站把「物品等級」印在「插槽」前面,遊戲內是插槽在前。PoB 看到物品等級之後的第一段\n    // 就當成詞綴開始,插槽那行會變成解析失敗的詞綴(插槽數也沒讀到)→ 對調回遊戲內的順序\n    const isOnly = (sec, re) => sec.filter((l) => l != null && l.trim()).length === 1 && sec.some((l) => l != null && re.test(l));\n    for (let si = 1; si + 1 < sections.length; si++) {\n      if (isOnly(sections[si], /^Item Level:/) && isOnly(sections[si + 1], /^Sockets:/)) {\n        [sections[si], sections[si + 1]] = [sections[si + 1], sections[si]];\n        break;\n      }\n    }\n\n    const out = [];\n    sections.forEach((sec, si) => {\n      const kept = sec.filter((l) => l != null && !hasCjk(l));\n      if (si > 0 && !kept.length && sec.length) return; // 整段都換不掉 → 連分隔線一起拿掉\n      if (si > 0) out.push(SEP);\n      out.push(...kept);\n    });\n    const result = out.join('\\n');\n    return crlf ? result.replace(/\\n/g, '\\r\\n') : result;\n  }\n\n  // 只在物品文字含中文時才動;出任何錯都原樣放行,寧可貼出中文也不能讓複製失敗\n  function convert(text) {\n    try {\n      if (!looksLikeItem(text) || !hasCjk(text)) return text;\n      const it = identify(text);\n      if (!it) {\n        console.warn('[POE2 Trade zh] 複製的物品對不到原始資料,改用查表:屬性標籤換英文、其餘中文行拿掉');\n        return scrub(text);\n      }\n      return toEnglish(text, it);\n    } catch (e) {\n      console.warn('[POE2 Trade zh] 英文複製出錯,改用查表:', e);\n      try { return scrub(text); } catch (e2) { return text; }\n    }\n  }\n\n  // 沒有 JSON 可對時的後備:保證不留中文。有英文對照的詞綴本來就有英文那行,\n  // 屬性標籤查表,其餘中文行(名稱、底材、只有中文的詞綴)救不回來只能拿掉\n  function scrub(text) {\n    const crlf = text.indexOf('\\r\\n') >= 0;\n    const out = [];\n    for (const l of text.replace(/\\r\\n/g, '\\n').split('\\n')) {\n      if (!hasCjk(l)) { out.push(l); continue; }\n      const fixed = FIXED_LINES[l.trim()] || labelLine(l);\n      if (fixed) out.push(fixed);\n    }\n    const result = out.join('\\n').replace(/(?:--------\\n)+--------/g, SEP);\n    return crlf ? result.replace(/\\n/g, '\\r\\n') : result;\n  }\n\n  // 複製當下被選起來的文字:先看文字方塊(clipboard.js 這類套件用隱藏的 textarea,\n  // 呼叫 select() 但不一定會 focus,所以不能只看 activeElement),再看一般選取範圍\n  function selectedSource(doc) {\n    const boxes = [];\n    const a = doc && doc.activeElement;\n    if (a) boxes.push(a);\n    if (doc && typeof doc.querySelectorAll === 'function') boxes.push(...doc.querySelectorAll('textarea, input'));\n    for (const el of boxes) {\n      if (!el || (el.tagName !== 'TEXTAREA' && el.tagName !== 'INPUT') || typeof el.value !== 'string') continue;\n      const s = el.selectionStart;\n      const e = el.selectionEnd;\n      const picked = (s != null && e != null && e > s) ? el.value.slice(s, e) : (el === a ? el.value : '');\n      if (looksLikeItem(picked)) return { el, text: picked };\n    }\n    const sel = window.getSelection && window.getSelection();\n    const text = sel ? String(sel) : '';\n    return looksLikeItem(text) ? { el: null, text } : null;\n  }\n\n  // ---------------------------------------------------------------- 攔截\n\n  const FETCH_RE = /\\/api\\/trade2?\\/fetch\\//; // trade2 = www.pathofexile.com,trade = pathofexile2.com\n  const urlOf = (u) => (typeof u === 'string' ? u : (u && (u.url || u.href)) || '');\n\n  const origFetch = window.fetch;\n  if (typeof origFetch === 'function') {\n    window.fetch = function (input) {\n      const p = origFetch.apply(this, arguments);\n      if (FETCH_RE.test(urlOf(input)) && p && typeof p.then === 'function') {\n        p.then((res) => {\n          if (res && typeof res.clone === 'function') res.clone().json().then(remember).catch(() => {});\n        }).catch(() => {});\n      }\n      return p;\n    };\n  }\n\n  const XHR = window.XMLHttpRequest;\n  if (XHR && XHR.prototype) {\n    const origOpen = XHR.prototype.open;\n    const origSend = XHR.prototype.send;\n    XHR.prototype.open = function (method, url) {\n      this.__p2tFetchUrl = FETCH_RE.test(urlOf(url));\n      return origOpen.apply(this, arguments);\n    };\n    XHR.prototype.send = function () {\n      if (this.__p2tFetchUrl && typeof this.addEventListener === 'function') {\n        this.addEventListener('load', () => {\n          try {\n            const body = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);\n            remember(body);\n          } catch (e) { /* 不是 JSON 就算了 */ }\n        });\n      }\n      return origSend.apply(this, arguments);\n    };\n  }\n\n  const Clip = window.Clipboard && window.Clipboard.prototype;\n  if (Clip && typeof Clip.writeText === 'function') {\n    const origWrite = Clip.writeText;\n    Clip.writeText = function (text) {\n      return origWrite.call(this, convert(text));\n    };\n  }\n\n  const DT = window.DataTransfer && window.DataTransfer.prototype;\n  if (DT && typeof DT.setData === 'function') {\n    const origSet = DT.setData;\n    DT.setData = function (type, data) {\n      if (/^text(\\/plain)?$/i.test(String(type))) data = convert(data);\n      return origSet.call(this, type, data);\n    };\n  }\n\n  // navigator.clipboard.write([ClipboardItem]):把 text/plain 那份換掉再交出去\n  if (Clip && typeof Clip.write === 'function' && typeof window.ClipboardItem === 'function') {\n    const origW = Clip.write;\n    Clip.write = function (data) {\n      const self = this;\n      const list = Array.isArray(data) ? data : [];\n      return Promise.all(list.map(async (ci) => {\n        if (!ci || !ci.types || Array.prototype.indexOf.call(ci.types, 'text/plain') < 0) return ci;\n        const text = await (await ci.getType('text/plain')).text();\n        const t = convert(text);\n        if (t === text) return ci;\n        const parts = {};\n        for (const type of ci.types) {\n          parts[type] = type === 'text/plain' ? new window.Blob([t], { type }) : await ci.getType(type);\n        }\n        return new window.ClipboardItem(parts);\n      })).then((items2) => origW.call(self, items2), () => origW.call(self, data));\n    };\n  }\n\n  // execCommand('copy'):瀏覽器複製的是當下選起來的文字 → 先把那個文字方塊換成英文、重新選好\n  const Doc = window.Document && window.Document.prototype;\n  if (Doc && typeof Doc.execCommand === 'function') {\n    const origExec = Doc.execCommand;\n    Doc.execCommand = function (cmd) {\n      if (String(cmd).toLowerCase() === 'copy') {\n        try {\n          const src = selectedSource(this);\n          if (src && src.el) {\n            const t = convert(src.text);\n            if (t !== src.text) {\n              src.el.value = t;\n              if (typeof src.el.select === 'function') src.el.select();\n              if (typeof src.el.setSelectionRange === 'function') src.el.setSelectionRange(0, t.length);\n            }\n          }\n        } catch (e) { /* 換不了就照原本的複製 */ }\n      }\n      return origExec.apply(this, arguments);\n    };\n  }\n\n  // 最後一道:copy 事件(不論是 execCommand、Ctrl+C 或其他方式觸發)。網站自己的處理器如果\n  // 之後又 setData,上面攔的 setData 一樣會換掉;沒人 setData 的話就由這裡把英文放進去\n  if (typeof window.addEventListener === 'function') {\n    window.addEventListener('copy', (e) => {\n      try {\n        const src = selectedSource(window.document);\n        if (!src || !e.clipboardData) return;\n        const t = convert(src.text);\n        if (t === src.text) return;\n        e.clipboardData.setData('text/plain', t);\n        e.preventDefault();\n      } catch (err) { /* 放行 */ }\n    }, true);\n  }\n\n  // 其他擴充(PoE Trade Extension 等)加在結果列左欄的「Copy Item」鈕:它在自己的隔離環境裡\n  // 讀畫面上已經翻成中文的字、自己呼叫 clipboard.writeText,上面所有攔截都碰不到。\n  // 等它寫完(這裡掛在 window 的冒泡階段,一定比按鈕自己的 onclick 晚)再用 JSON 組的英文蓋掉。\n  const COPY_DELAY_MS = 80;\n  function isItemCopyButton(el) {\n    if (!el || typeof el.closest !== 'function' || !el.closest('.left')) return false;\n    const title = String((el.getAttribute && el.getAttribute('title')) || '');\n    if (/html/i.test(title)) return false; // 「Copy Item HTML」是另一個功能\n    return /copy item|複製/i.test(title) || (el.classList && el.classList.contains('copy'));\n  }\n  function onCopyClick(e) {\n    const t = e && e.target;\n    if (!t || typeof t.closest !== 'function') return;\n    const btn = t.closest('button, .copy');\n    if (!isItemCopyButton(btn)) return;\n    const row = btn.closest('[data-id]');\n    const it = row && items.get(row.getAttribute('data-id'));\n    if (!it) {\n      console.warn('[POE2 Trade zh] 這件沒抓到原始資料,沒辦法改成英文(重新整理頁面、重新搜尋後再複製)');\n      return;\n    }\n    const text = formatItem(it);\n    const clip = window.navigator && window.navigator.clipboard;\n    if (!clip || typeof clip.writeText !== 'function') return;\n    setTimeout(() => {\n      clip.writeText(text).then(\n        () => console.info('[POE2 Trade zh] 已改成英文複製:' + (it.name || it.typeLine)),\n        (err) => console.warn('[POE2 Trade zh] 英文複製寫入剪貼簿失敗:', err));\n    }, COPY_DELAY_MS);\n  }\n  if (typeof window.addEventListener === 'function') window.addEventListener('click', onCopyClick, false);\n\n  window.__p2tCopyEn = { remember, identify, toEnglish, convert, scrub, formatItem, onCopyClick, items };\n  console.info('[POE2 Trade zh] 英文複製已啟用(複製物品一律英文,給 PoB 用)');\n})();\n\n;\n\nvar __ = {};\n\n__['Ladder'] = '天梯';\n__['Rank'] = '天梯與排名';\n__['Account'] = '帳號';\n__['Points'] = '黯幣';\n__['Character'] = '角色';\n__['Class'] = '角色';\n__['Level'] = '等級';\n__['Experience'] = '經驗值';\n__['Next'] = '下一頁';\n__['Prev'] = '上一頁';\n__['per page'] = '每頁';\n__['Post Reply'] = '回覆貼文';\n__['Hide Delve Depth'] = '隱藏掘獄深度';\n__['Auto refresh'] = '自動重整';\n__['Refresh'] = '重整';\n__['Export CSV'] = '匯出成 CSV 檔';\n__['Witch'] = '女巫';\n__['Templar'] = '聖騎士';\n__['Scion'] = '貴族';\n__['Shadow'] = '暗影刺客';\n__['Marauder'] = '野蠻人';\n__['Ranger'] = '遊俠';\n__['Duelist'] = '決鬥者';\n__['Ascendant'] = '昇華使徒';\n__['Juggernaut'] = '勇士';\n__['Berserker'] = '暴徒';\n__['Chieftain'] = '酋長';\n__['Warden'] = '守護者';\n__['Deadeye'] = '銳眼';\n__['Pathfinder'] = '追獵者';\n__['Occultist'] = '秘術家';\n__['Elementalist'] = '元素使';\n__['Necromancer'] = '死靈師';\n__['Slayer'] = '處刑者';\n__['Gladiator'] = '衛士';\n__['Champion'] = '冠軍';\n__['Inquisitor'] = '判官';\n__['Hierophant'] = '聖宗';\n__['Guardian'] = '守護者';\n__['Assassin'] = '刺客';\n__['Trickster'] = '詐欺師';\n__['Saboteur'] = '破壞者';\n__['Scavenger'] = '拾荒者';\n__['Ancestral Commander'] = '先祖指揮官';\n__['Behemoth'] = '巨獸';\n__['Antiquarian'] = '古文物家';\n__['Wildspeaker'] = '荒野語者';\n__['Whisperer'] = '細語者';\n__['Daughter of Oshabi'] = '奧莎比之女';\n__['Harbinger'] = '神諭聯盟';\n__['Herald'] = '命運之主';\n__['Bog Shaman'] = '泥沼薩滿';\n__['Aristocrat'] = '名士';\n__['Gambler'] = '賭徒';\n__['Paladin'] = '聖武士';\n__['Architect of Chaos'] = '混沌建師';\n__['Puppeteer'] = '操偶師';\n__['Polytheist'] = '多神教徒';\n__['Servant of Arakaali'] = '艾爾卡莉僕從';\n__['Blind Prophet'] = '盲眼先知';\n__['Surfcaster'] = '海濱釣客';\n__['Starts'] = '開始';\n__['Started'] = '已開始';\n__['Finishes'] = '結束時間';\n__['Finished'] = '已結束';\n__['Ends'] = '結束';\n__['Ended'] = '已結束';\n__['at'] = '在';\n__['Registration open'] = '開啟註冊';\n__['Rules'] = '規則';\n__['Hardcore'] = '專家模式';\n__['A character killed in Hardcore is moved to its parent league.'] = '在專家模式中，角色死亡將會被移動到對應的下層聯盟';\n__['Starts in'] = '開始於';\n__['Ends in'] = '結束於';\n__['Goal'] = '目標';\n__['Dead'] = '死亡';\n__['Retired'] = '退役';\n__['Ineligible'] = '不合格';\n__['Online'] = '線上';\n__['Offline'] = '不在線上';\n__['Loading'] = '載入中';\n__['League'] = '聯盟';\n__['1 Point Left'] = '剩餘 1 天賦點';\n__['{0} Points Left'] = '剩餘 {0} 天賦點';\n__['1 Ascendancy Point Left'] = '剩餘 1 昇華天賦點';\n__['{0} Ascendancy Points Left'] = '剩餘 {0} 昇華天賦點';\n__['Ascendancy'] = '昇華';\n__['SWITCH CHARACTER'] = '切換角色';\n__['Guild Balance'] = '公會黯幣';\n__['Give Microtransaction Points to Guild'] = '貢獻黯幣給公會';\n__['Use this form to send points to your Guild to allow your Guild Leader to purchase Microtransactions. If the Guild Leader accepts your points you can not be kicked out for three months.'] = '你可以貢獻你的黯幣給公會並讓會長購買公會商品。如果公會會長接受你的貢獻，在三個月內你將無法被踢出公會。';\n__['Points Amount'] = '貢獻黯幣數';\n__['Give Points'] = '貢獻';\n__['Transaction History'] = '貢獻紀錄';\n__['Guild Transactions'] = '公會交易';\n__['This is a list of points transfers from members of your Guild. Accept transactions to credit the points to your Guild. You will not be able to kick a player for three months if you accept their points.'] = '下面是你所在公會的公會成員貢獻紀錄。你可以接受貢獻以增加公會黯幣。若是你接受了一位成員的貢獻，三個月內將無法把該成員移出公會。';\n__['Accept'] = '接受';\n__['Reject'] = '拒絕';\n__['Cancelled'] = '已取消';\n__['Rejected'] = '已拒絕';\n__['Complete'] = '完成';\n__['Manual transfer'] = '手動轉移';\n__['from'] = '從';\n__['Transaction created'] = '貢獻已建立';\n__['Amount is not a number'] = '請輸入數字';\n__['Amount must be greater than 0'] = '數字必須大於 0';\n__['Accept transaction'] = '接受貢獻';\n__['Reject transaction'] = '拒絕貢獻';\n__['Cancel transaction'] = '取消貢獻';\n__['points transferred to'] = '黯幣轉移至';\n__['Failed to load history'] = '讀取紀錄失敗';\n__['Added pin'] = '已增加展示';\n__['Deleted pin'] = '已刪除展示';\n__['Moved pin'] = '已被移動展示';\n__['There was an error adding this pin'] = '在增加展示時發生一個錯誤';\n__['There was an error deleting this pin'] = '在刪除展示時發生一個錯誤';\n__['There was an error moving this pin'] = '在移動展示時發生一個錯誤';\n__['Private'] = '私人';\n__['League requires a password to join.'] = '需要輸入密碼來加入此聯盟。';\n__['A character killed in Hardcore is moved to its parent league.'] = '在專家模式中，角色死亡將會被移動到對應的下層聯盟';\n__['Drop equipped items on death.'] = '死亡時會掉落裝備的物品。';\n__['Instance invasion'] = '入侵地圖';\n__['Allows you to select other people\\'s instances in the instance manager.'] = '你可以選擇進入其他流亡者所正在進行的地圖。';\n__['Harsh death experience penalty'] = '超級死亡懲罰';\n__['Increases the death experience penalty by 30% on all difficulty levels.'] = '所有難度下，死亡時的經驗懲罰提升到 30 %。';\n__['Hostile by default'] = '預設敵對';\n__['Non-partymembers are hostile by default when you are not partied.'] = '非在隊伍內的成員將會被預設為敵人。';\n__['Death penalty awarded to slayer'] = '殺人獎勵';\n__['When killing a player, their death penalty is awarded to the player doing the killing.'] = '當殺死一個其他的流亡者時，你會獲得其因死亡所損失的經驗值。';\n__['Increased player caps'] = '增加流亡者上限';\n__['Doubles player capacity in non-town instances. Does not increase the party size.'] = '非城鎮地圖內的流亡者上限提高一倍。隊伍人數上限並不會因此而增加。';\n__['Turbo'] = '加速';\n__['Monsters move, attack and cast 60% faster.'] = '怪物的移動、攻擊及施放速度加快 60 %。';\n__['Solo'] = '單人';\n__['You may not party in this league.'] = '你不能與他人組隊。';\n__['No Ascendancy respecs'] = '無昇華天賦重置';\n__['You cannot change your Ascendancy class once it has been chosen.'] = '你一但選擇昇華職業後就無法改動。';\n__['Ruthless'] = '殘暴';\n__['A significantly different game experience with extreme item scarcity, among other changes.'] = '極端物品稀缺和其它改動會有著非常不一樣的遊戲體驗。';\n__['Requires'] = '需求';\n__['No results found'] = '查無結果';\n__['Time'] = '時間';\n__['hour'] = '小時';\n__['hours'] = '小時';\n__['minute'] = '分';\n__['minutes'] = '分';\n__['second'] = '秒';\n__['seconds'] = '秒';\n__['League has ended'] = '聯盟已經結束';\n__['Monday'] = '星期一';\n__['Tuesday'] = '星期二';\n__['Wednesday'] = '星期三';\n__['Thursday'] = '星期四';\n__['Friday'] = '星期五';\n__['Saturday'] = '星期六';\n__['Sunday'] = '星期日';\n__['Find an account by ID, name or email.'] = 'Find an account by ID, steam ID,  name or email.';\n__['Include related accounts'] = 'Include related accounts';\n__['Connecting...'] = '連線中...';\n__['Searching...'] = 'Searching...';\n__['Bulk Ban'] = 'Bulk Ban';\n__['Put the account ids to ban in the textarea below (one line per account id)'] = 'Put the account ids to ban in the textarea below (one line per account id)';\n__['Ban reason (Visible to Player)'] = '封鎖原因 (玩家可見)';\n__['Ban notes (Moderator Notes)'] = '封鎖備註 (後台)';\n__['Failed to ban'] = 'Failed to ban';\n__['Banned'] = '已停權';\n__['Ban'] = 'Ban';\n__['Incoming'] = 'Incoming';\n__['All Types'] = 'All Types';\n__['Whisper'] = '密語';\n__['Party'] = 'Party';\n__['Local'] = 'Local';\n__['Global'] = '全球';\n__['Exclude incoming'] = 'Exclude incoming';\n__['Character Name'] = 'Character Name';\n__['Filter'] = '篩選條件';\n__['From Character'] = 'From Character';\n__['Message'] = '訊息';\n__['Loading...'] = 'Loading...';\n__['Forum'] = '論壇';\n__['Thread'] = '主題';\n__['View Post'] = '閱讀文章';\n__['Set guild name'] = 'Set guild name';\n__['Save'] = '保存';\n__['Set guild tag'] = 'Set guild tag';\n__['Set guild status message'] = 'Set guild status message';\n__['ID'] = 'ID';\n__['Points'] = '黯幣';\n__['Created'] = 'Created';\n__['Change Member Type'] = 'Change Member Type';\n__['Leader'] = '完成殘酷難度';\n__['Officer'] = '管理員';\n__['Member'] = 'Member';\n__['Waitlist'] = '等待清單';\n__['Applied'] = '已申請';\n__['Removed'] = '已移除';\n__['Initiate'] = '新人';\n__['Change'] = '改變';\n__['Members'] = '成員';\n__['Show All Players'] = '顯示全部玩家';\n__['Elapsed time'] = '經過時間';\n__['Expire in 24 hours'] = '在 24 小時內到期';\n__['No Expiration Time'] = '沒有過期時間';\n__['Name'] = '名稱';\n__['Position'] = 'Position';\n__['Details'] = '詳情';\n__['Garena UID'] = 'Garena UID';\n__['Tencent UID (Legacy)'] = '騰訊 UID（舊版）';\n__['Tencent ID'] = '騰訊 ID';\n__['Steam ID'] = 'Steam ID';\n__['Destroyed Steam Account'] = 'Destroyed Steam Account';\n__['Account name'] = 'Account name';\n__['Change Name'] = 'Change Name';\n__['FLAGS'] = 'FLAGS';\n__['Flag set'] = 'Flag set';\n__['Flag not set'] = 'Flag not set';\n__['Unset'] = 'Unset';\n__['Set'] = 'Set';\n__['Email'] = '電子郵件';\n__['Change Email'] = '變更電子郵件';\n__['Set Random Password'] = 'Set Random Password';\n__['Flag Compromised'] = 'Flag Compromised';\n__['Unflag Compromised'] = 'Unflag Compromised';\n__['Timezone'] = '時區';\n__['Create IP'] = '創建 IP';\n__['Last IP'] = 'Last IP';\n__['Last client IP'] = '最後一個用戶端 IP';\n__['IP Login History'] = 'IP 登錄歷史記錄';\n__['Yes Login IP Check'] = 'Yes Login IP Check';\n__['No Login IP Check'] = 'No Login IP Check';\n__['Verified'] = '已認證';\n__['Set Verified'] = 'Set Verified';\n__['No'] = '否';\n__['Yes'] = '是';\n__['Staff Member'] = '員工';\n__['Moderator'] = 'Moderator';\n__['Unban'] = 'Unban';\n__['Deleted'] = '刪除';\n__['Delete Time'] = '刪除時間';\n__['Undelete'] = 'Undelete';\n__['Locked'] = '鎖定';\n__['Unlock'] = 'Unlock';\n__['Lock'] = 'Lock';\n__['Lock Reason'] = 'Lock Reason';\n__['Confirm Lock'] = 'Confirm Lock';\n__['Probation'] = 'Probation';\n__['Orphaned'] = 'Orphaned';\n__['Unorphan'] = 'Unorphan';\n__['Orphan'] = 'Orphan';\n__['Last Login'] = 'Last Login';\n__['Create Agent'] = 'Create Agent';\n__['Last Agent'] = 'Last Agent';\n__['Hardware hash'] = 'Hardware hash';\n__['Hell Mute Hash'] = 'Hell Mute Hash';\n__['Unban Hash'] = 'Unban Hash';\n__['Hash Login History'] = 'Hash Login History';\n__['Muted until time'] = 'Muted until time';\n__['Muted'] = 'Muted';\n__['Mark as spam bot'] = 'Mark as spam bot';\n__['Unlock code'] = 'Unlock code';\n__['Cursed'] = 'Cursed';\n__['Uncurse'] = 'Uncurse';\n__['Credited Name'] = '感謝者';\n__['Change Credited Name'] = 'Change Credited Name';\n__['Signature'] = 'Signature';\n__['Disable honeypot'] = 'Disable honeypot';\n__['Enable honeypot'] = 'Enable honeypot';\n__['Show email change requests'] = 'Show email change requests';\n__['Custom avatars'] = 'Custom avatars';\n__['Season History'] = 'Season History';\n__['Unlink Steam'] = 'Unlink Steam';\n__['Restore Deleted Steam Account'] = 'Restore Deleted Steam Account';\n__['Show Pending Accounts'] = 'Show Pending Accounts';\n__['Email Change Requests'] = 'Email Change Requests';\n__['Pending Accounts'] = 'Pending Accounts';\n__['Name change history'] = 'Name change history';\n__['by'] = 'by';\n__['Email change history'] = 'Email change history';\n__['Characters'] = '角色';\n__['Microtransactions'] = '商城物品';\n__['Edit Settings'] = 'Edit Settings';\n__['Shipping Address'] = 'Shipping Address';\n__['Address Line 1'] = '地址 1';\n__['Address Line 2'] = '地址 2';\n__['Address Zip / Postal Code'] = '郵遞區號';\n__['City'] = '城市';\n__['State'] = '州份';\n__['Country'] = '國家';\n__['Shirt Size'] = '衣服尺寸';\n__['International Shipping'] = 'International Shipping';\n__['Edit Shipping Address'] = 'Edit Shipping Address';\n__['Open Beta points pack summary'] = 'Open Beta points pack summary';\n__['Points purchased'] = 'Points purchased';\n__['Less unspent points since 24 May'] = 'Less unspent points since 24 May';\n__['Unspent points since 23 Oct 2013'] = 'Unspent points since 23 Oct 2013';\n__['Calculator'] = 'Calculator';\n__['Survivor Pack'] = 'Survivor Pack';\n__['Warrior Pack'] = 'Warrior Pack';\n__['Champion Pack'] = 'Champion Pack';\n__['Payment Transactions'] = 'Payment Transactions';\n__['Honey Potted'] = 'Honey Potted';\n__['Add Points'] = 'Add Points';\n__['Sub Points'] = 'Sub Points';\n__['Undo All'] = 'Undo All';\n__['Default Stripe Customer'] = 'Default Stripe Customer';\n__['Add points amount'] = 'Add points amount';\n__['Notes'] = 'Notes';\n__['Go'] = '前往';\n__['Sub points amount'] = 'Sub points amount';\n__['Give pack'] = 'Give pack';\n__['Amount'] = 'Amount';\n__['Note by'] = 'Note by';\n__['Hash'] = 'Hash';\n__['IP'] = 'IP';\n__['Role Manager'] = 'Role Manager';\n__['Manual'] = 'Manual';\n__['Guild'] = '公會';\n__['Find a guild by ID or Tag.'] = 'Find a guild by ID or Tag.';\n__['Add'] = '新增';\n__['Remove'] = '移除';\n__['Delete'] = '刪除';\n__['Start'] = '開始';\n__['End'] = 'End';\n__['Filter message'] = 'Filter message';\n__['on'] = '在';\n__['Livestream'] = 'Livestream';\n__['Blacklist'] = 'Blacklist';\n__['Current blacklist'] = 'Current blacklist';\n__['Add to blacklist'] = 'Add to blacklist';\n__['Channel name'] = 'Channel name';\n__['Un-Flag Hash'] = 'Un-Flag Hash';\n__['Flag Hash'] = 'Flag Hash';\n__['Unique client IPs used to login'] = 'Unique client IPs used to login';\n__['Unique hardware hashes used to login'] = 'Unique hardware hashes used to login';\n__['Last Logout'] = 'Last Logout';\n__['Transactions'] = 'Transactions';\n__['Ban Account'] = 'Ban Account';\n__['Moderator Notes'] = 'Moderator Notes';\n__['Future Ban'] = 'Future Ban';\n__['Remove Ban'] = 'Remove Ban';\n__['Delete Account'] = '刪除帳號';\n__['Muted until'] = 'Muted until';\n__['hour(s)'] = 'hour(s)';\n__['minute(s)'] = 'minute(s)';\n__['second(s)'] = 'second(s)';\n__['On probation until'] = 'On probation until';\n__['Duration'] = '期間';\n__['Show post content'] = 'Show post content';\n__['View thread'] = 'View thread';\n__['Moved from forum'] = 'Moved from forum';\n__['Events'] = '活動競賽';\n__['Moderation Type'] = 'Moderation Type';\n__['Include System Events'] = 'Include System Events';\n__['Hide System Events'] = 'Hide System Events';\n__['Show Only System Events'] = 'Show Only System Events';\n__['Key Redemptions'] = 'Key Redemptions';\n__['Moderator Stats'] = 'Moderator Stats';\n__['Average Report Response Time'] = 'Average Report Response Time';\n__['Only reports from the last month are included'] = 'Only reports from the last month are included';\n__['Count'] = '總計';\n__['Average'] = '平均';\n__['Add Note'] = '新增註解';\n__['Note'] = '註解';\n__['Nuke Account'] = 'Nuke Account';\n__['Place on probation'] = 'Place on probation';\n__['Probation Reason'] = 'Probation Reason';\n__['Probation Length'] = 'Probation Length';\n__['Probation Length Units'] = 'Probation Length Units';\n__['Seconds'] = '秒';\n__['Minutes'] = '分';\n__['Hours'] = '小時';\n__['Days'] = '天';\n__['Weeks'] = '週';\n__['Months'] = '月';\n__['You have been muted for {TIME} for {REASON}. Please contact support@grindinggear.com if you would like to speak with a GGG staff member directly.'] = '由於{REASON}，你已被禁言，懲處時間為：{TIME}。如欲直接與 GGG 的工作人員溝通，請來信 support@pathofexile.tw。';\n__['Mute'] = 'Mute';\n__['Forum'] = '論壇';\n__['Reports for'] = 'Reports for';\n__['Hell Mute'] = 'Hell Mute';\n__['Send Whisper'] = 'Send Whisper';\n__['Reason'] = 'Reason';\n__['Please select a reason'] = 'Please select a reason';\n__['abuse'] = 'abuse';\n__['harassment'] = 'harassment';\n__['an offensive character name'] = 'an offensive character name';\n__['spam'] = 'spam';\n__['trading in General Chat'] = 'trading in General Chat';\n__['Whisper to be sent to player'] = 'Whisper to be sent to player';\n__['Dismiss All'] = 'Dismiss All';\n__['NEW'] = 'NEW';\n__['DISMISSED'] = 'DISMISSED';\n__['reported by'] = 'reported by';\n__['View'] = '檢視';\n__['Edit'] = '編輯';\n__['Reload'] = 'Reload';\n__['Back'] = '返回';\n__['Roles'] = 'Roles';\n__['Add role'] = 'Add role';\n__['Trophy Name'] = 'Trophy Name';\n__['Trophy Description'] = 'Trophy Description';\n__['Update'] = '更新';\n__['Updated'] = '已更新';\n__['Gifted Microtransactions'] = 'Gifted Microtransactions';\n__['Used'] = 'Used';\n__['Unused'] = 'Unused';\n__['Set as Used'] = 'Set as Used';\n__['Num keys'] = 'Num keys';\n__['Prefix (2 or 3 characters)'] = 'Prefix (2 or 3 characters)';\n__['Generate'] = 'Generate';\n__['Search for a full key, an account ID or use the * character to search for partial keys, eg \"NV*\"'] = 'Search for a full key, an account ID or use the * character to search for partial keys, eg \"NV*\"';\n__['Search...'] = 'Search...';\n__['Total'] = '總共';\n__['Warning! This item is not for sale, are you sure you\\'ve selected the correct item?'] = 'Warning! This item is not for sale, are you sure you\\'ve selected the correct item?';\n__['Quantity'] = 'Quantity';\n__['Add'] = '新增';\n__['Purchase total'] = 'Purchase total';\n__['Site-wide special'] = 'Site-wide special';\n__['Special Cost'] = 'Special Cost';\n__['Image URL'] = 'Image URL';\n__['Start at'] = 'Start at';\n__['End at'] = 'End at';\n__['Description'] = '描述';\n__['Item special'] = 'Item special';\n__['Category special'] = 'Category special';\n__['Set Amount'] = 'Set Amount';\n__['Percentage Amount'] = 'Percentage Amount';\n__['Add special'] = 'Add special';\n__['All'] = 'All';\n__['Upcoming'] = 'Upcoming';\n__['Active'] = 'Active';\n__['Start Date'] = 'Start Date';\n__['End Date'] = '結束時間';\n__['ASC'] = 'ASC';\n__['DESC'] = 'DESC';\n__['Signature Seasons'] = 'Signature Seasons';\n__['Continent code'] = 'Continent code';\n__['Banned from website'] = 'Banned from website';\n__['Ban IP From Website'] = 'Ban IP From Website';\n__['Unban IP From Website'] = 'Unban IP From Website';\n__['Banned from game'] = 'Banned from game';\n__['Banned until'] = 'Banned until';\n__['Extend IP Ban'] = 'Extend IP Ban';\n__['Ban IP From Game'] = 'Ban IP From Game';\n__['Unban IP From Game'] = 'Unban IP From Game';\n__['Result'] = 'Result';\n__['Error'] = 'Error';\n__['Transaction ID'] = 'Transaction ID';\n__['Txn ID'] = 'Txn ID';\n__['Merge'] = 'Merge';\n__['Upgrade'] = '升級';\n__['Merge Into'] = 'Merge Into';\n__['Upgrade to'] = '升級至';\n__['Transfer to account name'] = 'Transfer to account name';\n__['New'] = '新增';\n__['Undone'] = 'Undone';\n__['Payment Pending'] = '待付款項';\n__['Payment Failed'] = 'Payment Failed';\n__['Failed To Reconcile'] = 'Failed To Reconcile';\n__['Charge Back'] = 'Charge Back';\n__['Refunded'] = 'Refunded';\n__['Internal Pending'] = 'Internal Pending';\n__['Internal Unhandled'] = 'Internal Unhandled';\n__['Merged'] = 'Merged';\n__['Upgraded'] = '升級新';\n__['Transferred'] = 'Transferred';\n__['Merged from transaction'] = 'Merged from transaction';\n__['Merged into transaction'] = 'Merged into transaction';\n__['Upgraded to transaction'] = '已更新至交易';\n__['Upgraded from transaction'] = '已從交易更新';\n__['Transferred from transaction'] = 'Transferred from transaction';\n__['Transferred to transaction'] = 'Transferred to transaction';\n__['Undo'] = 'Undo';\n__['Expires'] = 'Expires';\n__['Microtransaction'] = 'Microtransaction';\n__['Gifted from {GIFTER_ACCOUNT} to {GIFTEE_ACCOUNT} ({GIFTEE_ID})'] = '{GIFTER_ACCOUNT} 送禮給 {GIFTEE_ACCOUNT} ({GIFTEE_ID})';\n__['Gifted from {GIFTER_ACCOUNT} ({GIFTER_ID}) to {GIFTEE_ACCOUNT}'] = '{GIFTER_ACCOUNT} ({GIFTER_ID}) 送禮給 {GIFTEE_ACCOUNT}';\n__['Your showcase is empty. Click a {PIN} to pin a notable item here.'] = '你的展示欄是空的。點擊資訊後方的 {PIN} 來展示相關資訊。';\n__['Cancel'] = '取消';\n__['Lifetime Points'] = 'Lifetime Points';\n__['Overall'] = '總覽';\n__['Standard'] = '標準模式';\n__['Hardcore'] = '專家模式';\n__['Overall Points'] = '總點數';\n__['Standard Points'] = '一般模式點數';\n__['Hardcore Points'] = '專家模式點數';\n__['Forum Title'] = '論壇稱號';\n__['Corrupted'] = '已汙染';\n__['Twice Corrupted'] = '雙重腐化';\n__['Unidentified'] = '未鑑定';\n__['Starts in {before}'] = '開始倒數：{before}';\n__['Ends in {before}'] = '結束倒數：{before}';\n__['Starts in {after}'] = '開始倒數：{after}';\n__['Ends in {after}'] = '結束倒數：{after}';\n__['Transfer'] = '轉移';\n__['points to your guild'] = '黯幣至你的公會';\n__['point to your guild'] = '黯幣至你的公會';\n__['Draft out of sync'] = '草稿未同步';\n__['Draft up to date'] = '草稿已更新';\n__['[ Expand ]'] = '[ 展開 ]';\n__['[ Collapse ]'] = '[ 收起 ]';\n__[' Saved at  '] = '上次儲存時間： ';\n__['Saving draft'] = '正在儲存草稿';\n__['You are editing a saved draft. Click here to edit the original.'] = '你正在編輯先前存檔的草稿。點此編輯原文。';\n__['Stack Size'] = '堆疊數量';\n__['Talisman Tier:'] = '魔符階級：';\n__['New Note'] = 'New Note';\n__['Edit Note'] = 'Edit Note';\n__['Slayer'] = '處刑者';\n__['Gladiator'] = '衛士';\n__['Champion'] = '冠軍';\n__['Assassin'] = '刺客';\n__['Saboteur'] = '破壞者';\n__['Trickster'] = '詐欺師';\n__['Juggernaut'] = '勇士';\n__['Berserker'] = '暴徒';\n__['Chieftain'] = '酋長';\n__['Necromancer'] = '死靈師';\n__['Occultist'] = '秘術家';\n__['Elementalist'] = '元素使';\n__['Deadeye'] = '銳眼';\n__['Warden'] = '守護者';\n__['Pathfinder'] = '追獵者';\n__['Inquisitor'] = '判官';\n__['Hierophant'] = '聖宗';\n__['Guardian'] = '守護者';\n__['Ascendant'] = '昇華使徒';\n__['None'] = '無';\n__['Normal'] = '一般';\n__['Cruel'] = '殘酷';\n__['Merciless'] = '無情';\n__['Format not correct'] = '格式不正確';\n__['Upload failed.'] = '檔案上傳失敗。';\n__['Upload successful.'] = '上傳成功。';\n__['Logout successful.'] = '已登出';\n__['Make this image your avatar?'] = '是否要用這張圖片做為頭像？';\n__['The Passive Skill Tree requires a browser that supports canvas.'] = '天賦樹需要瀏覽器支援 canvas。';\n__['You may need to upgrade your browser. Some other browsers that work with the passive skill tree are: '] = '你需要升級你的瀏覽器。其他能運作天賦樹的瀏覽器有：';\n__['and'] = '和';\n__['Full Screen (f)'] = '全螢幕（F）';\n__['Exit Full Screen (f)'] = '離開全螢幕 (f)';\n__['No new posts since you last read this thread'] = '自從上次瀏覽後並無新增討論串';\n__['Account-bound'] = '帳號綁定';\n__['Use Avatar'] = '使用頭像';\n__['Current Avatar'] = '當前頭像';\n__['Choose Avatar'] = '選擇頭像';\n__['Public Avatars'] = '公開頭像';\n__['Custom Avatars'] = '自訂頭像';\n__['Limit reached!'] = '已達到上限！';\n__['You may have up to {MAX} forum supporter titles.'] = '你最多可以同時擁有 {MAX} 個論壇頭銜。';\n__['You may have up to {MAX} forum badges.'] = '你最多可以同時擁有 {MAX} 個論壇徽章。';\n__['CIS Race Season Reward'] = 'CIS Race Season Reward';\n__['SG Race Season Reward'] = 'SG 賽季獎勵';\n__['TH Race Season Reward'] = 'TH Race Season Reward';\n__['Opted out of physical goods'] = '已選擇不接收實體商品';\n__['BDB Banned Until'] = 'BDB Banned Until';\n__['You don\\'t have enough points!'] = '你沒有足夠的黯幣！';\n__['You can give {{POINTS}} more points today.'] = 'You can give {{POINTS}} more points today.';\n__['You get 1 point per 10 in-game achievements completed to give each day.'] = 'You get 1 point per 10 in-game achievements completed to give each day.';\n__['Good job!'] = 'Good job!';\n__['Give this post a point if you think they did a good job.'] = 'Give this post a point if you think they did a good job.';\n__['Add Property Filter'] = '新增屬性過濾';\n__['Add Stat Filter'] = '新增數值過濾';\n__['Add Stat Group Filter'] = '新增數值組合過濾';\n__['Item Stats'] = '道具數值';\n__['Stat Groups'] = '項目群組';\n__['Item Properties'] = '道具屬性';\n__['No Price Set'] = '無定價';\n__['Online'] = '線上';\n__['Offline'] = '不在線上';\n__['Search Items...'] = '搜尋道具...';\n__['Highlight Items...'] = '標記物品...';\n__['Any'] = '任何';\n__['Online Only'] = '只顯示線上';\n__['Listed by'] = '賣家';\n__['No results found'] = '查無結果';\n__['Events Schedule'] = '競賽賽程表';\n__['Please note that the times on this schedule are shown in your local timezone.'] = '請注意，表上的時間是你所在區域的當地時間。';\n__['There are no current events.'] = '沒有進行中的競賽。';\n__['Add to Watchlist'] = '加入關注清單';\n__['Remove from Watchlist'] = '移除關注清單';\n__['Add all to Watchlist'] = '全部加入關注清單';\n\n__['Starred Items'] = '星號標記物品';\n__['Stat Filters'] = '篩選器';\n__['And'] = '和';\n__['Not'] = '不';\n__['If'] = '如果';\n__['Count'] = '總計';\n__['Following {name}...'] = '下面的 {name}...';\n__['Enter name (alphanumeric)'] = '輸入名字';\n__['Search saved!'] = '搜尋已儲存!';\n__['Search failed to save'] = '儲存失敗';\n__['Failed to remove saved search'] = '刪除已保存的搜尋失敗';\n__['Searching in {0}...'] = '搜尋中 {0}...';\n__['An error occurred. Please try again later.'] = '發生錯誤，請稍候再嘗試。';\n__['{i} results'] = '{i} 結果';\n__['No results found'] = '查無結果';\n__['Show my Status (Default)'] = '顯示我的狀態(默認)';\n__['Show my Status on all Leagues'] = '在所有聯盟顯示我的狀態';\n__['Appear Offline'] = '顯示離線';\n__['Fetching...'] = '取回中...';\n__['Orb of Alteration'] = '改造石';\n__['Orb of Fusing'] = '鏈結石';\n__['Orb of Alchemy'] = '點金石';\n__['Chaos Orb Equivalent'] = '與混沌石等值';\n__['Chaos Orb'] = '混沌石';\n__['Gemcutter\\'s Prism'] = '珠寶匠的稜鏡';\n__['Exalted Orb'] = '崇高石';\n__['Chromatic Orb'] = '幻色石';\n__['Jeweller\\'s Orb'] = '工匠石';\n__['Orb of Chance'] = '機會石';\n__['Cartographer\\'s Chisel'] = '製圖釘';\n__['Orb of Scouring'] = '重鑄石';\n__['Blessed Orb'] = '祝福石';\n__['Orb of Regret'] = '後悔石';\n__['Regal Orb'] = '富豪石';\n__['Divine Orb'] = '神聖石';\n__['Vaal Orb'] = '瓦爾寶珠';\n__['Scroll of Wisdom'] = '智慧卷軸';\n__['Portal Scroll'] = '傳送卷軸';\n__['Armourer\\'s Scrap'] = '護甲片';\n__['Blacksmith\\'s Whetstone'] = '磨刀石';\n__['Glassblower\\'s Bauble'] = '玻璃彈珠';\n__['Orb of Transmutation'] = '蛻變石';\n__['Orb of Augmentation'] = '增幅石';\n__['Mirror of Kalandra'] = '卡蘭德魔鏡';\n__['Eternal Orb'] = '永恆珠寶';\n__['Perandus Coin'] = '普蘭德斯金幣';\n__['Silver Coin'] = '銀幣';\n__['Blessing of Xoph'] = '索伏的祝福';\n__['Blessing of Tul'] = '托沃的祝福';\n__['Blessing of Esh'] = '艾許的祝福';\n__['Blessing of Uul-Netol'] = '烏爾尼多的祝福';\n__['Blessing of Chayula'] = '夏烏拉的祝福';\n__['Sacrifice at Dusk'] = '黃昏的奉獻';\n__['Sacrifice at Midnight'] = '午夜的奉獻';\n__['Sacrifice at Dawn'] = '黎明的奉獻';\n__['Sacrifice at Noon'] = '正午的奉獻';\n__['Sacrifice Set'] = '奉獻套組';\n__['Mortal Grief'] = '凡人的哀傷';\n__['Mortal Rage'] = '凡人的憤怒';\n__['Mortal Hope'] = '凡人的希望';\n__['Mortal Ignorance'] = '凡人的無知';\n__['Mortal Set'] = '凡人套組';\n__['Eber\\'s Key'] = '希伯之鑰';\n__['Yriel\\'s Key'] = '伊瑞之鑰';\n__['Inya\\'s Key'] = '茵雅之鑰';\n__['Volkuur\\'s Key'] = '福庫爾之鑰';\n__['Pale Court Set'] = '蒼白議會套組';\n__['Fragment of the Hydra'] = '九頭蛇的斷片';\n__['Fragment of the Phoenix'] = '鳳凰的斷片';\n__['Fragment of the Minotaur'] = '牛頭人的斷片';\n__['Fragment of the Chimera'] = '奇美拉的斷片';\n__['Shaper Set'] = '塑界者套組';\n__['Splinter of Xoph'] = '索伏裂片';\n__['Splinter of Tul'] = '托沃裂片';\n__['Splinter of Esh'] = '艾許裂片';\n__['Splinter of Uul-Netol'] = '烏爾尼多裂片';\n__['Splinter of Chayula'] = '夏烏拉裂片';\n__['Xoph\\'s Breachstone'] = '索伏裂痕石';\n__['Tul\\'s Breachstone'] = '托沃裂痕石';\n__['Esh\\'s Breachstone'] = '艾許裂痕石';\n__['Uul-Netol\\'s Breachstone'] = '烏爾尼多裂痕石';\n__['Chayula\\'s Breachstone'] = '夏烏拉裂痕石';\n__['Offering to the Goddess'] = '女神祭品';\n__['Type Filters'] = '類別過濾';\n__['Item Subcategory'] = '物品類別';\n__['One-Handed Weapon'] = '單手武器';\n__['One-Handed Melee Weapon'] = '單手近戰武器';\n__['Two-Handed Melee Weapon'] = '雙手近戰武器';\n__['Bow'] = '弓';\n__['Claw'] = '爪';\n__['Dagger'] = '匕首';\n__['One-Handed Axe'] = '單手斧';\n__['One-Handed Mace'] = '單手錘';\n__['One-Handed Sword'] = '單手劍';\n__['Sceptre'] = '權杖';\n__['Staff'] = '長杖';\n__['Two-Handed Axe'] = '雙手斧';\n__['Two-Handed Mace'] = '雙手錘';\n__['Two-Handed Sword'] = '雙手劍';\n__['Wand'] = '法杖';\n__['Fishing Rod'] = '釣竿';\n__['Body Armour'] = '胸甲';\n__['Boots'] = '鞋子';\n__['Gloves'] = '手套';\n__['Helmet'] = '頭盔';\n__['Shield'] = '盾';\n__['Quiver'] = '箭袋';\n__['Amulet'] = '項鍊';\n__['Belt'] = '腰帶';\n__['Ring'] = '戒指';\n__['Gem'] = '寶石';\n__['Abyss Jewel'] = '深淵珠寶';\n__['Jewel'] = '珠寶';\n__['Flask'] = '藥劑';\n__['Map'] = '地圖';\n__['Leaguestone'] = '聯盟石';\n__['Captured Beast'] = '已捕獲野獸';\n__['Divination Card'] = '命運卡';\n__['Item Rarity'] = '物品稀有度';\n__['Normal'] = '一般';\n__['Magic'] = '魔法';\n__['Rare'] = '稀有';\n__['Unique'] = '傳奇';\n__['Relic'] = '古典';\n__['Unique (Foil)'] = '傳奇 (貼模)';\n__['Weapon Filters'] = '武器篩選';\n__['Damage'] = '傷害';\n__['APS'] = '每秒攻擊次數';\n__['Attacks per Second'] = '每秒攻擊速度';\n__['Crit.'] = '暴擊';\n__['Critical Chance'] = '暴擊機率';\n__['Damage per Second'] = '每秒傷害';\n__['DPS'] = '每秒造成傷害';\n__['pDPS'] = '每秒物裡傷害';\n__['Physical DPS'] = '物理傷害';\n__['eDPS'] = '每秒元素傷害';\n__['Elemental DPS'] = '元素傷害';\n__['Armour Filters'] = '護甲篩選';\n__['Armour'] = '護甲';\n__['Evasion'] = '閃避';\n__['E. Shield'] = '能量護盾';\n__['Energy Shield'] = '能量護盾';\n__['Block'] = '格擋';\n__['Socket Filters'] = '插槽篩選';\n__['Sockets'] = '插槽';\n__['Links'] = '連結';\n__['Requirements'] = '物品需求';\n__['Level'] = '等級';\n__['Str'] = '力量';\n__['Strength'] = '力量';\n__['Dex'] = '敏捷';\n__['Dexterity'] = '敏捷';\n__['Int'] = '智慧';\n__['Intelligence'] = '智慧';\n__['Miscellaneous'] = '其它';\n__['Quality'] = '品質';\n__['Item Level'] = '物品等級';\n__['Monster Level'] = '怪物等級';\n__['Mod Filters'] = '詞綴篩選';\n__['Empty Prefixes'] = '空前綴';\n__['Empty Suffixes'] = '空後綴';\n__['Minimum Empty Affixes'] = '最少空白詞綴';\n__['Map Filters'] = '地圖篩選';\n__['Map Tier'] = '地圖階級';\n__['Map Packsize'] = '地圖大小';\n__['Map IIQ'] = '地圖物品掉落數量';\n__['Map IIR'] = '地圖物品稀有度';\n__['Map Series'] = '地圖系列';\n__['Blight'] = '凋落禁地';\n__['Legion'] = '戰亂之殤';\n__['War for the Atlas'] = '烽火輿圖';\n__['Atlas of Worlds'] = '異界輿圖';\n__['The Awakening'] = '大覺醒';\n__['Legacy'] = '不朽聯盟';\n__['Shaped Map'] = '塑者之圖';\n__['Elder Map'] = '尊師之圖';\n__['Blighted Map'] = '凋落的地圖';\n__['Captured Beast'] = '已捕獲野獸';\n__['Captured Beast Filters'] = '已捕獲野獸篩選';\n__['Beast Level'] = '野獸等級';\n__['Beast Genus'] = '野獸種類';\n__['Beast Group'] = '野獸屬類';\n__['Beast Family'] = '野獸科類';\n__['Gargantuans'] = '巨人';\n__['Goatmen'] = '羊人';\n__['Goat Shamans'] = '羊人術師';\n__['Hellions'] = '地獄犬';\n__['Wolves'] = '惡狼';\n__['Apes'] = '狂猿';\n__['Rhoas'] = '恐喙鳥';\n__['Sand Spitters'] = '噴沙爪蟹';\n__['Sea Witches'] = '海妖';\n__['Shield Crabs'] = '重盾巨蟹';\n__['Snakes'] = '毒蛇';\n__['Spawn'] = '幼蟲';\n__['Spiders'] = '毒蛛';\n__['Maws'] = '裂齒獸';\n__['Chimerals'] = '龍蜥';\n__['Carrion Queens'] = '食腐蟲后';\n__['Carrion Insects'] = '食腐蟲';\n__['Retches'] = '反芻鳥';\n__['Goliaths'] = '巨獸';\n__['Devourers'] = '吞噬獸';\n__['Watchers'] = '看守者';\n__['Plummeting Ursae'] = '墜落熊';\n__['Vultures'] = '禿鷹';\n__['Leapers'] = '突躍獸';\n__['Karui Hounds'] = '卡魯獵犬';\n__['Pitbulls'] = '鬥牛犬';\n__['Cockerels'] = '野雞';\n__['Bulls'] = '野牛';\n__['Ape Chieftains'] = '大酋長';\n__['Parasites'] = '寄生獸';\n__['Lions'] = '怒獅';\n__['Crabs'] = '巨蟹';\n__['Hounds'] = '獵犬';\n__['Lurchers'] = '奸細';\n__['Arachnoscorpions'] = '蛛網毒蠍';\n__['Rhexes'] = '雛鳥';\n__['Scorpions'] = '毒蠍';\n__['Lynxes'] = '山貓';\n__['Tigers'] = '猛虎';\n__['Spider Crabs'] = '蛛蛛蟹';\n__['Octopuses'] = '章魚';\n__['Gem Frogs'] = '寶石蛙';\n__['Felines'] = '青蛙';\n__['Primates'] = '靈長動物';\n__['Canines'] = '犬科動物';\n__['Ursae'] = '熊類動物';\n__['Unnaturals'] = '非自然';\n__['Avians'] = '飛禽動物';\n__['Reptiles'] = '爬行動物';\n__['Insects'] = '昆蟲';\n__['Arachnids'] = '蜘蛛';\n__['Cephalopods'] = '頭足動物';\n__['Crustaceans'] = '甲殼動物';\n__['Amphibians'] = '兩棲動物';\n__['The Wilds'] = '野性';\n__['The Sands'] = '飛沙';\n__['The Caverns'] = '洞窟';\n__['The Deep'] = '深潭';\n__['Gem Level'] = '寶石等級';\n__['Gem Experience %'] = '寶石經驗 %';\n__['Shaper Item'] = '塑者之物';\n__['Elder Item'] = '尊師之物';\n__['Talisman Tier'] = '魔符階級';\n__['Stored Experience'] = '儲存經驗';\n__['Durability'] = '耐久度';\n__['Alternate Art'] = '特殊造型';\n__['Yes'] = '是';\n__['No'] = '否';\n__['Identified'] = '已鑑定';\n__['Corrupted'] = '已汙染';\n__['Unmodifiable'] = '不可調整';\n__['Crafted'] = '已工藝';\n__['Enchanted'] = '已附魔';\n__['Trade Filters'] = '交易過濾';\n__['Seller Account'] = '賣家帳號';\n__['Enter account name...'] = '輸入帳號名稱...';\n__['Sale Type'] = '販售型式';\n__['Buyout or Fixed Price'] = '直購價或定價';\n__['No Listed Price'] = '無定價';\n__['Buyout Price'] = '直購價';\n__['Unknown'] = '未知';\n__['Copied!'] = '已複製!';\n__['Added {PLAYER} to your ignore list'] = '將{PLAYER}加入黑名單';\n__['Removed {PLAYER} from your ignore list'] = '從黑名單移除 {PLAYER}';\n__['Exact Price:'] = '不二價:';\n__['Asking Price:'] = '報價:';\n__['Current Offer:'] = '當前價格:';\n__['No Price Set'] = '無定價';\n__['Verified'] = '已認證';\n__['(at max Quality)'] = '(最高品質)';\n__['Listed by'] = '賣家';\n__['Item no longer available'] = '物品不存在';\n__['Ignore Player'] = '黑名單流亡者';\n__['Unignore Player'] = '取消黑名單玩家';\n__['Whisper'] = '密語';\n__['PM'] = '私訊';\n__['Save'] = '保存';\n__['Contact...'] = '聯繫...';\n__['Online'] = '線上';\n__['Offline'] = '不在線上';\n__['Selling:'] = '售價:';\n__['For:'] = '給:';\n__['Search Now'] = '馬上搜尋';\n__['View Stream'] = '觀賞實況';\n__['({0} new items)'] = '({0} 新物品)';\n__['(no new items)'] = '(沒有新物品)';\n__['R'] = 'R';\n__['G'] = 'G';\n__['B'] = 'B';\n__['W'] = 'W';\n__['(Inapplicable)'] = '(不適用)';\n__['Toggle'] = '切換';\n__['Remove'] = '移除';\n__['{{LEAGUE}} League'] = '{{LEAGUE}} 聯盟';\n__['Could not initiate Xsolla payment, please try again later or contact support@grindinggear.com'] = 'Could not initiate Xsolla payment, please try again later or contact support@pathofexile.tw';\n__['Failed to create Xsolla transaction, please try again later or contact support@grindinggear.com'] = 'Failed to create Xsolla transaction, please try again later or contact support@pathofexile.tw';\n__['Follow {NAME}'] = 'Follow {NAME}';\n__['Unfollow {NAME}'] = 'Unfollow {NAME}';\n__['Sort Items By:'] = '分類物品:';\n__['Categories'] = '種類';\n__['Theme'] = '主題';\n__['This tree is in read only mode'] = '此天賦樹圍觀察模式';\n__['Class Filter'] = '職業篩選器';\n__['This stat is already being used in this filter'] = '此項目已經在篩選中';\n__['min'] = '最小';\n__['max'] = '最大';\n__['weight'] = '權重';\n__['Items I Want'] = '想要的道具';\n__['Items I Have'] = '持有的道具';\n__['Add Want Entry'] = '增加想要名單';\n__['Add Have Entry'] = '增加持有名單';\n__['Swap Want/Have'] = '轉換想要/持有';\n__['My {{LEAGUE}} Offers'] = '我的 {{LEAGUE}} 提價';\n__['Add Stat Group'] = '新增屬性組合';\n__['Item not found'] = '無發現道具';\n__['Load More'] = '讀取更多';\n__['Activate Live Search'] = '啟動線上搜尋';\n__['Deactivate Live Search'] = '停用線上搜尋';\n__['Show Filters'] = '顯示篩選';\n__['Hide Filters'] = '隱藏篩選';\n__['Clear'] = '清除';\n__['Account Settings'] = '帳號設定';\n__['Online Status'] = '在線狀況';\n__['Search Settings'] = '搜尋設定';\n__['Treat DND Players as Offline'] = '將勿擾玩家判定離線';\n__['Treat AFK Players as Offline'] = '將暫離玩家判定離線';\n__['Track Online Status for Live Search'] = '追蹤搜尋時的在線狀態';\n__['Socket Notches'] = '插槽欄位';\n__['Notification Sound'] = '提示聲';\n__['Notification Volume'] = '提示聲音量';\n__['Cache Settings'] = '暫存設定';\n__['Cached Data'] = '暫存資料';\n__['Clear Cached Data'] = '清除暫存資料';\n__['Ignore List'] = '黑名單';\n__['Remove All'] = '移儲全部';\n__['Clear Filter Group'] = '清除篩選群組';\n__['at max Quality'] = '最高品質';\n__['listed'] = '清單';\n__['Item is outdated'] = '道具已過時';\n__['AFK'] = '暫離';\n__['DND'] = '勿擾';\n__['Unavailable Stat'] = '無法取得的狀態';\n__['Failed to fetch the next set of trade items.'] = '取得下個交易道具失敗。';\n__['Could not refresh trade item.'] = '無法重整交易道具。';\n__['Search form cleared!'] = '已清空搜尋表格.';\n__['Currency'] = '通貨';\n__['Splinters'] = '裂片';\n__['Shards'] = '碎片';\n__['Shards & Splinters'] = '碎片和裂片';\n__['Fragments'] = '碎片';\n__['Fragment Sets'] = '碎片組';\n__['Fragments & Sets'] = '地圖碎片和地圖組';\n__['Misc'] = '其他';\n__['Incubators'] = '培育器';\n__['Nets'] = '捕獸網';\n__['Vials'] = '神殿之罈';\n__['Delve Resonators'] = '掘獄鑄新儀';\n__['Delve Fossils'] = '掘獄化石';\n__['Atlas Memories'] = '輿圖記憶';\n__['Leaguestones'] = '聯盟石';\n__['Essences'] = '精髓';\n__['Cards'] = '命運卡';\n__['Maps'] = '地圖';\n__['Shaped Maps'] = '塑者之圖';\n__['Elder Maps'] = '尊師之圖';\n__['Blighted Maps'] = '凋落的地圖';\n__['Divination Cards'] = '命運卡';\n__['Invalid Currency'] = '無效通貨';\n__['Showing 1 result'] = '顯示 1 筆結果';\n__['Showing {i} results'] = '顯示 {i} 筆結果';\n__['{i} matched'] = '{i} 筆符合';\n__['Your live search has been disabled after 2 hours of inactivity.'] = '啟動 2 小時後，線上搜尋已經停止。';\n__['Your live search is being rate-limited.'] = '你的線上搜尋被限制中。';\n__['Live Search: '] = '線上搜尋:';\n__['Search'] = '搜尋';\n__['Custom: {sound}'] = '客制化: {sound}';\n__['Custom...'] = '客制化...';\n__['The selected file was not recognized as an audio file'] = '選取檔案非音效檔';\n__['An error occurred while loading the selected sound'] = '讀取音效時發生錯誤';\n__['Account status updated!'] = '帳號狀態已更新!';\n__['Failed to update account status.'] = '更新帳號狀態失敗。';\n__['Reloading Page...'] = '重新載入頁面...';\n__['Failed to clear ignore list.'] = '清除黑名單失敗。';\n__['Failed to retrieve ignore list.'] = '取回黑名單失敗。';\n__['just now'] = '僅此一次';\n__['Search Listed Items'] = '搜尋道具';\n__['Item Exchange'] = '道具交易';\n__['Gong'] = 'Gong';\n__['Weighted Sum'] = '權重總計';\n__['Weighted Sum v2'] = '加權總和版本2';\n__['Item Category'] = '道具分類';\n__['Any Weapon'] = '武器';\n__['Any Dagger'] = '任一匕首';\n__['Any Staff'] = '任一長杖';\n__['Any Armour'] = '任意護甲';\n__['Any Accessory'] = '配件';\n__['Any Non-Unique'] = '非傳奇道具';\n__['No elements found. Consider changing the search query.'] = '沒有發現道具。請更換搜尋條件。';\n__['No matches.'] = '無符合道具.';\n__['{i} selected'] = '{i} 選取';\n__['Check out with Credit/Debit Card.'] = '使用信用卡／簽帳金融卡結帳。';\n__['Listed Item Searching'] = '搜尋清單道具';\n__['This website allows you to search through items listed for sale in Shop Forums as well as those listed using Public Premium Stash Tabs in-game.'] = '這個網站可以讓你搜尋列在交易論壇中或是遊戲中公開高級倉庫頁中的道具。';\n__['You can search by an item\\'s name or an item\\'s base type using the \"Search Items\" field.'] = '你可以在\"搜尋道具\"區塊，使用道具的名稱或是道具的基本種類搜尋。';\n__['Players will have their Online/Offline status updated approximately every 5 minutes.'] = '玩家的線上／離線狀態每 5 分鐘左右更新一次。';\n__['While searching is easy, you will still have to contact the player selling the item in order to complete the trade.'] = '雖然搜尋相當簡單，但你還是要聯絡賣方以完成交易步驟。';\n__['The easiest way to contact a player is to use the \"Direct Whisper\" feature. It requires that both you and the seller are online and in-game to use.'] = '與玩家聯繫最簡單的方式是使用“直接密語”功能。這需要你和賣家都在線上且遊戲中才能使用。';\n__['Please note: The whisper message will be translated into the seller\\'s local language.'] = '請注意：密語將會翻譯為賣方當地的語言。';\n__['If for any reason you no longer wish to view a certain player\\'s listings, you can use the \"Ignore Player\" button to remove their listings from your search results.'] = '如果你不想看到某些玩家的物品，可以使用\"黑名單\"功能，從你的搜尋結果中移除他們。';\n__['Please note: This feature requires you to be logged in with your Path of Exile account. Additionally, this ignore list is not tied to your in-game ignore list in any way, and may be managed in the settings panel right here on the trade site.'] = '請注意：此功能需要登入流亡黯道帳號。此外，黑名單功能不與遊戲內黑名單連結，可以在此交易網站設定面板進行管理。';\n__['We also allow you to perform a \"Live Search\" where you will be notified when a new item matching your search criteria is listed or updated.'] = '網站提供\"線上搜尋\"功能，當你設定的搜尋的道具上架或是更新時會通知你。';\n__['Please note: The search only runs while you keep your browser tab or window open (in the background is okay).'] = '請注意：此搜尋僅會在瀏覽器頁面開啟或視窗開啟的情況下運作 (也可放置於背景)。';\n__['Settings'] = '設定';\n__['About'] = '關於';\n__['When logged into this site, you may also choose how your in-game status is used for trade-related searches.'] = '登入此網站時，你也可以設定遊戲中的狀態。';\n__['By default, your status will show for items you have listed in the league that you are currently playing in.'] = '一般來說，你上架的道具會顯示你目前正在遊玩的聯盟。';\n__['You may opt to show your status regardless of what league you are playing if you so choose.'] = '如果你願意，你也可以無視聯盟自行選擇顯示狀態。';\n__['Please note: Players using the Do Not Disturb feature in-game will be treated as Offline for the purposes of this site.'] = '請注意：遊戲中玩家使用勿擾模式時，此網站會判定為離線。';\n__['Bulk Item Exchange'] = '以物易物';\n__['Certain items may be listed for bulk sale (listed below).'] = '某些道具可以同捆販售 (以下為清單)';\n__['Your eligible items will be grouped together under one price, with the total amount of items presented as \"stock\".'] = '符合的道具將會成一組並且制定一個價格，以\"庫存\"呈現道具的總數量。';\n__['In order to list exchange entries, either in-game or on the forum, use the ratio format on the item you wish to offer for the type of item you would like in return.'] = '為了列出交換項目，無論在遊戲中或是論壇，在想提供的物品上使用比率公式可以讓你獲得你想獲得的道具。';\n__['For example:'] = '舉例:';\n__['will list your intent to buy 3 Orbs of Fusing for 1 Chaos Orb each.'] = '代表你想用 1 顆混沌石買 3 顆鏈結石。';\n__['Alternatively:'] = '此外:';\n__['will list your intent to buy 2 Orbs of Chaos for 35 Chromatic Orbs each. This is technically equivalent to selling 17.5 Chromatic Orbs per Chaos Orb, however pricing this way is more appropriate for bulk sets of items.'] = '代表你想用 35 顆幻色石買 2 顆混沌石。實際上你是想要將 17.5 顆幻色石賣 1 顆混沌石，但使用前者的定價會更適合這種交易方式。';\n__['Please note: Stock includes all of the items of that type that are publicly listed (priced or not).'] = '請注意：庫存包含所有公開販售的物品類型 (已標價或未標價)。';\n__['Item Tags'] = '道具標籤';\n__['is worth'] = '價值';\n__['what you get'] = '你得到';\n__['what you pay'] = '你付出';\n__['Stock'] = '庫存';\n__['Contact...'] = '聯繫...';\n__['Not enough stock!'] = '無足夠庫存!';\n__['pseudo'] = '偽屬性';\n__['explicit'] = '隨機屬性';\n__['implicit'] = '固性屬性';\n__['enchant'] = '附魔';\n__['crafted'] = '工藝';\n__['monster'] = '怪物';\n__['Mirrored'] = '已複製';\n__['Listed'] = '標示';\n__['Any Time'] = '任何時間';\n__['Up to an Hour Ago'] = '1 小時前';\n__['Up to 3 Hours Ago'] = '3 小時前';\n__['Up to 12 Hours Ago'] = '12 小時前';\n__['Up to a Day Ago'] = '至多 1 天前';\n__['Up to 3 Days Ago'] = '至多 3 天前';\n__['Up to a Week Ago'] = '至多 1 個禮拜前';\n__['Up to 2 Weeks Ago'] = '至多 2 個禮拜前';\n__['Up to 1 Month Ago'] = '至多 1 個月前';\n__['Up to 2 Months Ago'] = '至多 2 個月前';\n__['{RANGE1} to {RANGE2}'] = '{RANGE1} 至 {RANGE2}';\n__['Item stats have been added to your stat filters.'] = '道具統計已經被增加至你的篩選中。';\n__['Whisper message copied.'] = '密語已複製。';\n__['Item text copied.'] = '道具文字已複製。';\n__['Last Client Language (Default)'] = '最後客戶端語言 (預設)';\n__['English'] = '英文';\n__['Brazilian Portuguese'] = '巴西葡萄牙語';\n__['Russian'] = '俄羅斯語';\n__['Thai'] = '泰語';\n__['German'] = '德語';\n__['French'] = '法語';\n__['Spanish'] = '西班牙語';\n__['Korean'] = 'Korean';\n__['Custom Search'] = '自定義搜尋';\n__['Seller Filters'] = '賣家篩選';\n__['Seller Account'] = '賣家帳號';\n__['Stock Count'] = '庫存總計';\n__['Depth'] = '深度';\n__['Depth (Solo)'] = '深度（單人）';\n__['Log in Required'] = '登入需求';\n__['Any Gem'] = '任何寶石';\n__['Skill Gem'] = '技能寶石';\n__['Support Gem'] = '輔助寶石';\n__['Any Jewel'] = '任何珠寶';\n__['Any Currency'] = '任何通貨';\n__['Unique Fragment'] = '傳奇碎片';\n__['Resonator'] = '鑄新儀';\n__['Fossil'] = '化石';\n__['Delve Sockets'] = '掘獄插槽';\n__['Whisper Language'] = '密語語言';\n__['Veiled Prefix'] = '隱匿前綴';\n__['Veiled Suffix'] = '隱匿後綴';\n__['Veiled'] = '隱匿';\n__['Betrayal'] = '反叛聯盟';\n__['Scarabs'] = '聖甲蟲';\n__['Stash History'] = '倉庫歷程';\n__['Download CSV'] = '下載為 CSV';\n__['Reset'] = '重置';\n__['Date'] = 'Date';\n__['Action'] = 'Action';\n__['Item'] = '物品';\n__['added'] = '已新增';\n__['modified'] = '已調整';\n__['removed'] = '已移除';\n__['Next Page'] = '下一頁';\n__['Today'] = '今日';\n__['fractured'] = '破裂';\n__['Synthesis'] = '尋夢追憶';\n__['Fractured Item'] = '破裂之物';\n__['Synthesised Item'] = '追憶之物';\n__['Can Fulfil Trade'] = '可以滿足交易';\n__['Forever'] = 'Forever';\n__['Locale'] = 'Locale';\n__['Key'] = '序號';\n__['Show All'] = '顯示全部';\n__['Active Settings'] = 'Active Settings';\n__['Enabled'] = 'Enabled';\n__['Disabled'] = 'Disabled';\n__['Image/Source'] = 'Image/Source';\n__['Url'] = 'Url';\n__['Title'] = '標題';\n__['Start Time'] = '開始時間';\n__['Preview'] = '預覽';\n__['Banner Settings'] = 'Banner Settings';\n__['New / Edit Banner'] = 'New / Edit Banner';\n__['Messages have been sent successfully'] = '訊息發送成功';\n__['Failed to send messages'] = '發送訊息失敗';\n__['Add Recipients (ID)'] = '增加收件者 (ID)';\n__['Subject'] = '標題';\n__['Content'] = '內容';\n__['Incubating {ITEM}'] = '培育之 {ITEM}';\n__['Bathing in Blood'] = '沐浴於血';\n__['Level {LEVEL}+ Monster Kills'] = '等級 {LEVEL} + 擊殺怪物';\n__['Failed to load the address.'] = '地址讀取失敗。';\n__['Would you like to proceed with the purchase?'] = '是否要繼續購買？';\n__['Purchase Successful'] = '購買成功';\n__['Login Required'] = '需要登入';\n__['Account Creation Required'] = '需要建立帳號';\n__['Insufficient Balance'] = '餘額不足';\n__['Top Up'] = '儲值';\n__['Country code'] = 'Country code';\n__['Country code 3'] = 'Country code 3';\n__['Country name'] = 'Country name';\n__['Region'] = 'Region';\n__['Postal code'] = '郵遞區號';\n__['Latitude'] = 'Latitude';\n__['Longitude'] = 'Longitude';\n__['Dma code'] = 'Dma code';\n__['Area code'] = 'Area code';\n__['ISP'] = 'ISP';\n__['Organization'] = 'Organization';\n__['(Pending)'] = '(處理中)';\n__['Paid (Completion Pending)'] = '已付款 (完成處理中)';\n__['Unclean Merge'] = 'Unclean Merge';\n__['Out Of Stock'] = '沒有庫存';\n__['Resend'] = '重新寄送';\n__['Backend Message: '] = '後台訊息：';\n__['Invalid character name.'] = '無效角色名稱。';\n__['Submit an account name to search.'] = '提交一個帳號名稱以搜尋。';\n__['An error occurred.'] = '發生錯誤。';\n__['No results found.'] = '沒有發現結果。';\n__['Showing '] = '顯示';\n__[' of '] = '的';\n__[' results'] = '結果';\n__['Draft '] = '草稿';\n__['Thread Bump removed'] = '文章置頂移除';\n__['Thread Bumped'] = '置頂文章';\n__['Failed to Bump Thread'] = '置頂文章失敗';\n__['No new posts'] = '沒有新貼文';\n__['days'] = '天';\n__['day'] = '天';\n__['Cannot be traded or modified'] = '無法交易或修改';\n__['You must be logged in to use the Live Search feature.'] = '你必須登入帳號才可使用線上搜尋功能。';\n__['New live search results!'] = '新線上搜尋結果!';\n__['1 new item has matched your search.'] = '1 件新物品符合你的需求。';\n__['{i} new items have matched your search.'] = '{i} 件新物品符合你的需求。';\n__['Failed to fetch account settings.'] = '獲取帳號設定失敗。';\n__['Account settings updated!'] = '帳號設定已更新！';\n__['Failed to update account settings.'] = '更新帳號設定失敗。';\n__['Please select a valid league to search in.'] = '請選擇一個有效的聯盟搜尋。';\n__['limit reached!'] = '到達上限！';\n__['max: {MAX}'] = '最大: {MAX}';\n__['point'] = '黯幣';\n__['Accept transaction?'] = '接受交易?';\n__['Reject transaction?'] = '駁回交易?';\n__['Cancel transaction?'] = '取消交易?';\n__['Pending'] = '處理中';\n__['Redo'] = '重試';\n__['Dashboard'] = 'Dashboard';\n__['Admin2'] = 'Admin2';\n__['Account Search'] = '搜尋帳號';\n__['View Characters'] = '查看角色';\n__['Character Search'] = '搜尋角色';\n__['Saved!'] = '已保存！';\n__['Failed to save.'] = '保存失敗。';\n__['Purchase'] = '購買';\n__['Hide'] = '隱藏';\n__['Show'] = '顯示';\n__['Exilecon Ticket List'] = 'Exilecon Ticket List';\n__['Reset Selected Tickets'] = 'Reset Selected Tickets';\n__['Account ID'] = 'Account ID';\n__['Account Email'] = 'Account Email';\n__['Ticket Name'] = '票券名稱';\n__['Ticket Email'] = 'Ticket Email';\n__['Ticket ID'] = 'Ticket ID';\n__['Ticket Type'] = 'Ticket Type';\n__['Rune Dagger'] = '符紋匕首';\n__['Warstaff'] = '征戰長杖';\n__['Incubator'] = '培育器';\n__['Oils'] = '油瓶';\n__['Guidebook'] = '引導指南';\n__['Are you sure you want to delete your {{NAME}} item filter?'] = '你確定要刪除你的 {{NAME}} 物品篩選？';\n__['Awakened Support Gem'] = '覺醒輔助寶石';\n__['Shaper Influence'] = '塑界者勢力';\n__['Elder Influence'] = '異界尊師勢力';\n__['Crusader Influence'] = '聖戰軍王勢力';\n__['Redeemer Influence'] = '救贖者勢力';\n__['Hunter Influence'] = '狩獵者勢力';\n__['Warlord Influence'] = '總督軍勢力';\n__['Map Fragment'] = '地圖碎片';\n__['Maven\\'s Invitation'] = '釋界之邀';\n__['Scarab'] = '聖甲蟲';\n__['Watchstone'] = '守望石';\n__['Live Search error'] = '線上搜尋失敗';\n__['An error occurred while connecting'] = '連線時出現異常';\n__['Too many requests.'] = '太多請求。';\n__['Rate-limiting is active for your account'] = '你的帳號啟動限速';\n__['Live Search retry limit exceeded'] = '線上搜尋重試超過上限';\n__['Please refresh the page and try again'] = '請重新整理頁面並稍後再試';\n__['Server is restarting'] = '伺服器正在重啟';\n__['Disconnected from server'] = '從伺服器斷線';\n__['Retrying connection in {{TIMEOUT}} seconds...'] = '{{TIMEOUT}} 秒後重試...';\n__['Reconnecting...'] = '重新連線中...';\n__['Disconnected'] = '斷線';\n__['Authenticating...'] = '驗證中...';\n__['Cluster Jewel'] = '星團珠寶';\n__['This private league starts at {START_TIME}.'] = '此私人聯盟開始於 {START_TIME}。';\n__['The League will start when it is created.'] = '聯盟將在創造時開始。';\n__['after league start, are you sure?'] = '請確認此為在聯盟開始後?';\n__['from now, are you sure?'] = '請確認此為現在開始?';\n__['Now'] = '現在';\n__['Pay Now'] = '立刻付款';\n__['Details'] = '詳情';\n__['Create'] = '建立帳號';\n__['Change'] = '改變';\n__['Set to ASAP'] = '設為盡速';\n__['Cart'] = '清單';\n__['Hide Expired Links'] = '隱藏失效連結';\n__['Show Expired Links'] = '顯示失效連結';\n__['No members.'] = '沒有成員。';\n__['Generate Invitation Link'] = '產生邀請連結。';\n__['Copy'] = '複製';\n__['Generated By:'] = '產生者：';\n__['Expiration Time:'] = '到期時間：';\n__['Members:'] = '成員：';\n__['Invite Account'] = '邀請帳號';\n__['Bulk Invite By Name (Comma separated eg/ AccountName1, AccountName2, AccountName3)'] = '透過名字批量邀請（用逗號區別，例如/ AccountName1, AccountName2, AccountName3）';\n__['Bulk Invite By QQ Number (Comma separated eg/ 111, 222, 333)'] = 'Bulk Invite By QQ Number (Comma separated eg/ 111, 222, 333)';\n__['Stash'] = '倉庫';\n__['Inventory'] = '背包';\n__['Start Time can not be in the past.'] = '開啟時間不能為過去。';\n__['Promote'] = '晉升';\n__['Make Owner'] = '成為擁有者';\n__['Owner'] = '主辦人';\n__['Role'] = '角色';\n__['Update Members'] = '更新成員';\n__['Guild Stash'] = '公會倉庫';\n__['Are you sure you want to change Owner?'] = '你確認要改變持有者?';\n__['Go to Line'] = '前往行數';\n__['Remaining Daum Cash Balance:'] = 'Remaining Daum Cash Balance:';\n__['Pulse'] = '脈搏';\n__['Piano'] = '鋼琴';\n__['Chime'] = '音效';\n__['Base Jewel'] = '基礎珠寶';\n__['Map Region'] = '地圖地區';\n__['Haewark Hamlet'] = '海沃克．哈姆雷特';\n__['Tirn\\'s End'] = '特恩之盡';\n__['Lex Proxima'] = '雷克斯．普拉克斯瑪';\n__['Lex Ejoris'] = '雷克斯．伊喬里斯';\n__['New Vastir'] = '新瓦斯提里';\n__['Glennach Cairns'] = '格倫納許．凱恩斯';\n__['Valdo\\'s Rest'] = '瓦爾多憩地';\n__['Lira Arthain'] = '里拉．奧斯汀';\n__['Current'] = '當前';\n__['Page {PAGE} of {PAGEMAX}'] = '頁數 {PAGE} 的 {PAGEMAX}';\n__['Showing {0}-{1} of {2} (Max 1000)'] = '顯示 {0}-{1} / {2} (最多 1000)';\n__['Base Dagger'] = '基礎匕首';\n__['Base Staff'] = '基礎長杖';\n__['Trinket'] = '飾品';\n__['Any Heist Equipment'] = '任何劫盜裝備';\n__['Heist Gear'] = '劫盜裝備';\n__['Heist Tool'] = '劫盜工具';\n__['Heist Cloak'] = '劫盜披風';\n__['Heist Brooch'] = '劫盜胸針';\n__['Any Heist Mission'] = '任何劫盜任務';\n__['Heist Contract'] = '劫盜契約書';\n__['Heist Blueprint'] = '劫盜藍圖';\n__['Heist Filters'] = '劫盜篩選';\n__['Wings Revealed'] = '已揭露側廂';\n__['Total Wings'] = '總側廂';\n__['Escape Routes Revealed'] = '已揭露逃脫路線';\n__['Total Escape Routes'] = '總逃脫路線';\n__['Reward Rooms Revealed'] = '已揭露暗房';\n__['Total Reward Rooms'] = '總暗房';\n__['Area Level'] = '區域等級';\n__['Lockpicking Level'] = '開鎖等級';\n__['Brute Force Level'] = '蠻力等級';\n__['Perception Level'] = '洞察力等級';\n__['Demolition Level'] = '拆除等級';\n__['Counter-Thaum. Level'] = '解咒師等級';\n__['Trap Disarmament Level'] = '陷阱拆除等級';\n__['Agility Level'] = '靈巧等級';\n__['Deception Level'] = '詐欺等級';\n__['Engineering Level'] = '工程等級';\n__['Gem Quality Type'] = '寶石品質類型';\n__['Superior (Default)'] = '精良的（預設）';\n__['Any Alternate'] = '任何替代';\n__['Anomalous'] = '異常的';\n__['Divergent'] = '相異的';\n__['Phantasmal'] = '幻影的';\n__['Rainbow (Default)'] = '彩虹 (預設)';\n__['Any Voidborn Variant'] = '任何虛塃怪誕種類';\n__['Amethyst'] = '紫晶';\n__['Verdant'] = '翡翠';\n__['Ruby'] = '紅玉';\n__['Cobalt'] = '鈷藍';\n__['Sunset'] = '日落';\n__['Aureate'] = '金光';\n__['Contract Objective Value'] = '契約書標的價值';\n__['Moderate Value'] = '中等價值';\n__['High Value'] = '高等價值';\n__['Precious'] = '珍寶';\n__['Priceless'] = '無價';\n__['Price with Note'] = '標價：';\n__['Price with Note:'] = '標價：';\n__['Search Bar Layout'] = '搜尋欄介面';\n__['Controls at Bottom (Default)'] = '底部控制 (預設)';\n__['Controls on Top and Bottom'] = '頂和底部控制';\n__['Split'] = '分化';\n__['Collapse Listings by Account'] = '透過帳號摺疊名單';\n__['Group by Seller'] = '以賣家分組';\n__['General'] = '一般';\n__['Breach'] = '裂痕聯盟';\n__['Eldritch/Maven'] = '異能 / 釋界';\n__['Heist Target'] = '劫盜目標';\n__['Online In League'] = '聯盟在線';\n__['Ultimatum Filters'] = '最後通牒篩選';\n__['Challenge Type'] = '挑戰類型';\n__['Defeat Waves of Enemies'] = '擊敗數波敵人';\n__['Survive'] = '倖存';\n__['Protect the Altar'] = '保護祭壇';\n__['Stand in the Stone Circles'] = '站在石陣內';\n__['Boss'] = '頭目';\n__['Reward Type'] = '獎勵類型';\n__['Mirrored Rare Item'] = '複製稀有物品';\n__['Unique Item'] = '傳奇物品';\n__['Required Item'] = '需求物品';\n__['Reward Unique'] = '傳奇獎勵';\n__['Character Class'] = '角色';\n__['Sentinel Filters'] = '守望篩選器';\n__['Enemies Empowered'] = '敵人賦予';\n__['Empowerment'] = '賦予';\n__['Max Durability'] = '最大耐久度';\n__['Any Expedition Logbook'] = '任何探險日誌';\n__['Any Sentinel'] = '任何守望';\n__['Stalker Sentinel'] = '潛行守望';\n__['Pandemonium Sentinel'] = '萬劫守望';\n__['Apex Sentinel'] = '巔峰守望';\n__['Heist Target'] = '劫盜目標';\n__['Online In League'] = '聯盟在線';\n__['Searing Exarch Item'] = '灼烙總督物品';\n__['Eater of Worlds Item'] = '吞噬天地物品';\n__['Alternatives Artwork'] = '特殊美術圖';\n__['Scourge Level'] = '災魘等級';\n__['Talisman Level'] = '魔符等級';\n__['Generate Link'] = '產生連結';\n__['You have reached the maximum number of invitation links.'] = '邀請連結數量已達上限。';\n__['Afghanistan'] = 'Afghanistan';\n__['Albania'] = 'Albania';\n__['Algeria'] = 'Algeria';\n__['American Samoa'] = 'American Samoa';\n__['Andorra'] = 'Andorra';\n__['Angola'] = 'Angola';\n__['Anguilla'] = 'Anguilla';\n__['Antarctica'] = 'Antarctica';\n__['Antigua & Barduba'] = 'Antigua & Barduba';\n__['Argentina'] = 'Argentina';\n__['Armenia'] = 'Armenia';\n__['Aruba'] = 'Aruba';\n__['Australia'] = '澳洲';\n__['Austria'] = 'Austria';\n__['Azerbaijan'] = 'Azerbaijan';\n__['Bahamas'] = 'Bahamas';\n__['Bahrain'] = 'Bahrain';\n__['Bangladesh'] = 'Bangladesh';\n__['Barbados'] = 'Barbados';\n__['Belarus'] = 'Belarus';\n__['Belgium'] = 'Belgium';\n__['Belize'] = 'Belize';\n__['Benin'] = 'Benin';\n__['Bermuda'] = 'Bermuda';\n__['Bhutan'] = 'Bhutan';\n__['Bolivia'] = 'Bolivia';\n__['Bosnia-Herzegovina'] = 'Bosnia-Herzegovina';\n__['Botswana'] = 'Botswana';\n__['Bouvet Island'] = 'Bouvet Island';\n__['Brazil'] = 'Brazil';\n__['British Virgin Islands'] = 'British Virgin Islands';\n__['British West Indies'] = 'British West Indies';\n__['Brunei Darussalam'] = 'Brunei Darussalam';\n__['Bulgaria'] = 'Bulgaria';\n__['Burkina'] = 'Burkina';\n__['Burma (Myanmar)'] = 'Burma (Myanmar)';\n__['Burundi'] = 'Burundi';\n__['Cambodia'] = 'Cambodia';\n__['Cameroon'] = 'Cameroon';\n__['Canada'] = 'Canada';\n__['Canary Islands'] = 'Canary Islands';\n__['Cape Verde'] = 'Cape Verde';\n__['Cayman Islands'] = 'Cape Verde';\n__['Chad'] = 'Chad';\n__['Chile'] = 'Chile';\n__['China'] = 'China';\n__['Christmas Islands'] = 'Christmas Islands';\n__['Cocos Island'] = 'Cocos Island';\n__['Colombia'] = 'Colombia';\n__['Comoros'] = 'Comoros';\n__['Congo (Brazzaville)'] = 'Congo (Brazzaville)';\n__['Cook Islands'] = 'Cook Islands';\n__['Costa Rica'] = 'Costa Rica';\n__['Croatia'] = 'Croatia';\n__['Cuba'] = 'Cuba';\n__['Curacoa'] = 'Curacoa';\n__['Cyprus'] = 'Cyprus';\n__['Czech Republic'] = 'Czech Republic';\n__['Denmark'] = 'Denmark';\n__['Djibouti'] = 'Djibouti';\n__['Dominica'] = 'Dominica';\n__['Dominican Republic'] = 'Dominican Republic';\n__['East Timor'] = 'East Timor';\n__['Ecuador'] = 'Ecuador';\n__['Egypt'] = 'Egypt';\n__['El Salvador'] = 'El Salvador';\n__['England'] = 'England';\n__['Equatorial Guinea'] = 'Equatorial Guinea';\n__['Eritrea'] = 'Eritrea';\n__['Estonia'] = 'Estonia';\n__['Ethiopia'] = 'Ethiopia';\n__['Falkland Islands'] = 'Falkland Islands';\n__['Faroe Islands'] = 'Faroe Islands';\n__['Fiji'] = 'Fiji';\n__['Finland'] = 'Finland';\n__['France'] = 'France';\n__['French Guiana'] = 'French Guiana';\n__['French Polynesia'] = 'French Polynesia';\n__['Gabon'] = 'Gabon';\n__['Gambia'] = 'Gambia';\n__['Gaza Strip'] = 'Gaza Strip';\n__['Georgia, Republic of'] = 'Georgia, Republic of';\n__['Germany'] = 'Germany';\n__['Ghana'] = 'Ghana';\n__['Gibraltar'] = 'Gibraltar';\n__['Great Britain'] = 'Great Britain';\n__['Greece'] = 'Greece';\n__['Greenland'] = 'Greenland';\n__['Grenada'] = 'Grenada';\n__['Guadeloupe'] = 'Guadeloupe';\n__['Guam'] = 'Guam';\n__['Guatemala'] = 'Guatemala';\n__['Guernsey'] = 'Guernsey';\n__['Guinea'] = 'Guinea';\n__['Guinea-Bissua'] = 'Guinea-Bissua';\n__['Guyana'] = 'Guyana';\n__['Haiti'] = 'Haiti';\n__['Honduras'] = 'Honduras';\n__['Hong Kong'] = '香港';\n__['Hungary'] = 'Hungary';\n__['Iceland'] = 'Iceland';\n__['India'] = 'India';\n__['Indonesia'] = 'Indonesia';\n__['Iran'] = 'Iran';\n__['Iraq'] = 'Iraq';\n__['Ireland'] = 'Ireland';\n__['Isle of Man'] = 'Isle of Man';\n__['Israel'] = 'Israel';\n__['Italy'] = 'Italy';\n__['Ivory Coast'] = 'Ivory Coast';\n__['Jamaica'] = 'Jamaica';\n__['Japan'] = 'Japan';\n__['Jersey'] = 'Jersey';\n__['Jordan'] = 'Jordan';\n__['Kampuchea'] = 'Kampuchea';\n__['Kazakhstan'] = 'Kazakhstan';\n__['Kenya'] = 'Kenya';\n__['Kiribati'] = 'Kiribati';\n__['Kuwait'] = 'Kuwait';\n__['Kyrgyzstan'] = 'Kyrgyzstan';\n__['laos'] = 'laos';\n__['Latvia'] = 'Latvia';\n__['Lebanon'] = 'Lebanon';\n__['Lesotho'] = 'Lesotho';\n__['Liberia'] = 'Liberia';\n__['Libya'] = 'Libya';\n__['Liechtenstein'] = 'Liechtenstein';\n__['Lithuania'] = 'Lithuania';\n__['Luxembourg'] = 'Luxembourg';\n__['Macau'] = '澳門';\n__['Macedonia'] = 'Macedonia';\n__['Madagascar'] = 'Madagascar';\n__['Malawi'] = 'Malawi';\n__['Malaysia'] = 'Malaysia';\n__['Maldives'] = 'Maldives';\n__['Mali'] = 'Mali';\n__['Malta'] = 'Malta';\n__['Marshall Islands'] = 'Marshall Islands';\n__['Martinique'] = 'Martinique';\n__['Mauritania'] = 'Mauritania';\n__['Mauritius'] = 'Mauritius';\n__['Mayotte'] = 'Mayotte';\n__['Mexico'] = 'Mexico';\n__['Micronesia'] = 'Micronesia';\n__['Moldova'] = 'Moldova';\n__['Monaco'] = 'Monaco';\n__['Mongolia'] = 'Mongolia';\n__['Montenegro, Republic of'] = 'Montenegro, Republic of';\n__['Montserrat'] = 'Montserrat';\n__['Morocco'] = 'Morocco';\n__['Mozambique'] = 'Mozambique';\n__['Myanmar'] = 'Myanmar';\n__['Namibia'] = 'Namibia';\n__['Nauru'] = 'Nauru';\n__['Nepal'] = 'Nepal';\n__['Netherlands'] = 'Netherlands';\n__['Netherlands Antilles'] = 'Netherlands Antilles';\n__['New Caledonia'] = 'New Caledonia';\n__['New Zealand'] = '紐西蘭';\n__['Newfoundland'] = 'Newfoundland';\n__['Nicaragua'] = 'Nicaragua';\n__['Niger'] = 'Niger';\n__['Nigeria'] = 'Nigeria';\n__['Niue'] = 'Niue';\n__['Norfolk Island'] = 'Norfolk Island';\n__['North Korea'] = 'North Korea';\n__['Northern Mariana Islands'] = 'Northern Mariana Islands';\n__['Norway'] = 'Norway';\n__['Oman'] = 'Oman';\n__['Pakistan'] = 'Pakistan';\n__['Palau'] = 'Palau';\n__['Panama'] = 'Panama';\n__['Papua New Guinea'] = 'Papua New Guinea';\n__['Paraguay'] = 'Paraguay';\n__['Peru'] = 'Peru';\n__['Philippines'] = 'Philippines';\n__['Pitcairn Island'] = 'Pitcairn Island';\n__['Poland'] = 'Paraguay';\n__['Portugal'] = 'Portugal';\n__['Puerto Rico'] = 'Puerto Rico';\n__['Qatar'] = 'Qatar';\n__['Reunion'] = 'Reunion';\n__['Romania'] = 'Romania';\n__['Russia'] = 'Russia';\n__['Rwanda'] = 'Rwanda';\n__['Saint Lucia'] = 'Saint Lucia';\n__['Saint Vincent and the Grenadines'] = 'Saint Vincent and the Grenadines';\n__['Samoa'] = 'Samoa';\n__['San Marino'] = 'San Marino';\n__['Sao Tome & Principe'] = 'Sao Tome & Principe';\n__['Saudi Arabia'] = 'Saudi Arabia';\n__['Scotland'] = 'Scotland';\n__['Senegal'] = 'Senegal';\n__['Serbia, Republic of'] = 'Serbia, Republic of';\n__['Seychelles'] = 'Seychelles';\n__['Sierra Leone'] = 'Sierra Leone';\n__['Singapore'] = 'Singapore';\n__['Slovakia'] = 'Slovakia';\n__['Slovenia'] = 'Slovenia';\n__['Solomon Islands'] = 'Solomon Islands';\n__['Somalia'] = 'Somalia';\n__['South Africa'] = 'South Africa';\n__['South Korea'] = 'South Korea';\n__['Spain'] = 'Spain';\n__['Sri Lanka'] = 'Sri Lanka';\n__['St. Christopher'] = 'St. Christopher';\n__['St. Helena'] = 'St. Helena';\n__['St. Pierre and Miquelon'] = 'St. Pierre and Miquelon';\n__['Sudan'] = 'Sudan';\n__['Suriname'] = 'Suriname';\n__['Swaziland'] = 'Swaziland';\n__['Sweden'] = 'Sweden';\n__['Switzerland'] = 'Switzerland';\n__['Syrian Arab Republic'] = 'Syrian Arab Republic';\n__['Taiwan'] = '台灣';\n__['Tajikistan'] = 'Tajikistan';\n__['Tanzania'] = 'Tanzania';\n__['Thailand'] = 'Thailand';\n__['Togo'] = 'Togo';\n__['Tokelau'] = 'Tokelau';\n__['Tonga'] = 'Tonga';\n__['Trinidad And Tobago'] = 'Trinidad And Tobago';\n__['Tunisia'] = 'Tunisia';\n__['Turkey'] = 'Turkey';\n__['Turkmenistan'] = 'Turkmenistan';\n__['Turks and Caicos Islands'] = 'Turks and Caicos Islands';\n__['Tuvalu'] = 'Tuvalu';\n__['Uganda'] = 'Uganda';\n__['Ukraine'] = 'Ukraine';\n__['United Arab Emirates'] = 'United Arab Emirates';\n__['United Kingdom'] = 'United Kingdom';\n__['United States'] = '美國';\n__['Uruguay'] = 'Uruguay';\n__['Uzbekistan'] = 'Uzbekistan';\n__['Vanuatu'] = 'Vanuatu';\n__['Vatican City'] = 'Vatican City';\n__['Venezuela'] = 'Venezuela';\n__['Vietnam'] = 'Vietnam';\n__['Virgin Islands'] = 'Virgin Islands';\n__['Wales, U.K.'] = 'Wales, U.K.';\n__['Wallis and Futuna Islands'] = 'Wallis and Futuna Islands';\n__['West Bank'] = 'West Bank';\n__['Western Sahara'] = 'Western Sahara';\n__['Yemen'] = 'Yemen';\n__['Yugoslavia'] = 'Yugoslavia';\n__['Zaire'] = 'Zaire';\n__['Zambia'] = 'Zambia';\n__['Zimbabwe'] = 'Wallis and Futuna Islands';\n__['Ward'] = '保護';\n__['Failed to load search state. The search is no longer valid.'] = '載入搜尋狀態失敗。此搜尋不再有效。';\n__['Scourged (Tier {TIER})'] = '災魘 (階級 {TIER})';\n__['Level {LEVEL}+ Corruption Absorbed'] = '等級 {LEVEL} + 汙染吸收';\n__['Default'] = '預設';\n__['Small Notches'] = '小插槽';\n__['Large Pattern'] = '大圖示';\n__['Includes base value, local modifiers, and maximum quality'] = '包含基礎值、區域詞綴和最大品質';\n__['Includes base value and local modifiers'] = '包含基礎值和區域詞綴';\n__['Base Percentile'] = '基礎百分比';\n__['The percentile of all base defence rolls, averaged (0-100%)'] = '所有基礎防禦骰出的百分比，平均 (0-100%)';\n__['Blight-ravaged Map'] = '凋落蔓延地圖';\n__['Scourge Tier'] = '災魘階級';\n__['Level {0}'] = '等級 {0}';\n__['Level {0}-{1}'] = '等級 {0}-{1}';\n__['Item Level {0}'] = '物品等級 {0}';\n__['Item Level {0}-{1}'] = '物品等級 {0}-{1}';\n__['Buy'] = '購買';\n__['Buy Points'] = '儲值轉點';\n__['Saves'] = '省下';\n__['x{COUNT} Variations'] = 'x{COUNT} 型態';\n__['You save'] = '你省了';\n__['Select a variant'] = '選擇一個型態';\n__['Select {NAME}'] = '選擇 {NAME}';\n__['Already Owned'] = '已擁有';\n__['Was'] = '原本為';\n__['Your Guild does not have enough points to purchase this item'] = '你的公會沒有足夠的黯幣購買此物品';\n__['You must be a Guild leader to purchase this'] = '你必須是公會會長才能購買這項物品';\n__['GIVE POINTS TO GUILD'] = '給予公會黯幣';\n__['Requires a guild'] = '限定公會';\n__['Purchasing...'] = '購買中...';\n__['Purchase complete.'] = '購買完成';\n__['Do you want to keep this item watchlisted?'] = '你想要保留此物品於關注清單中嗎？';\n__['Failed to purchase.'] = '購買失敗';\n__['Keep'] = '保留';\n__['Remove'] = '移除';\n__['Choose a Friend'] = '選擇一位朋友';\n__['Buy for a friend'] = '買給一位朋友';\n__['Stash tab admin'] = '倉庫頁管理員';\n__['Please check the events tab for prior map tab demotions to ensure the account is not abusing this feature. Try to ensure that this is only done for genuine mistakes, and make sure the player understands not to do this again'] = 'Please check the events tab for prior map tab demotions to ensure the account is not abusing this feature. Try to ensure that this is only done for genuine mistakes, and make sure the player understands not to do this again';\n__['Demote map stash tabs'] = 'Demote map stash tabs';\n__['Stash tab allocations'] = '倉庫頁配置';\n__['Stash type'] = '倉庫類型';\n__['Allocated'] = '分配';\n__['Allocated (Sony)'] = '已分配（Sony）';\n__['Confirm'] = '確認';\n__['Custom'] = 'Custom';\n__['characters left'] = '剩餘角色';\n__['character left'] = '剩餘角色';\n__['Translate'] = 'Translate';\n__['Add to notes'] = 'Add to notes';\n__['You have been muted for {TIME} for breaching our Code of Conduct. If you have any questions about our in game chat rules, or anything else, please contact support@grindinggear.com'] = '你因為違反我們的行為守則被禁言 {TIME}。若你對遊戲內的聊天規則或其它事情有任何疑問，請聯絡 support@grindinggear.com';\n__['You have been muted permanently for breaching our Code of Conduct. If you have any questions about our in game chat rules, or anything else, please contact support@grindinggear.com'] = '你因為違反我們的行為守則被永久禁言。若你對遊戲內的聊天規則或其它事情有任何疑問，請聯絡 support@grindinggear.com';\n__['You have been muted for {TIME} due to the following statement \"{MESSAGE}\" as this breaches our Code of Conduct. If you have any questions about our in game chat rules, or anything else, please contact support@grindinggear.com'] = '你因為下列發言\"{MESSAGE}\"違反我們的行為守則被禁言 {TIME} 。若你對遊戲內的聊天規則或其它事情有任何疑問，請聯絡 support@grindinggear.com';\n__['You have been muted permanently due to the following statement \"{MESSAGE}\" as this breaches our Code of Conduct. If you have any questions about our in game chat rules, or anything else, please contact support@grindinggear.com'] = '你因為下列發言\"{MESSAGE}\"違反我們的行為守則被永久禁言。若你對遊戲內的聊天規則或其它事情有任何疑問，請聯絡 support@grindinggear.com';\n__['You have been muted for {TIME} for trading in the global chat. For future trading, please use the dedicated trade channels. If you have any questions about our in game chat rules, or anything else, please contact support@grindinggear.com'] = '你因為在世界頻道交易被禁言 {TIME}。未來有交易需求，請至對應的交易頻道。若你對遊戲內的聊天規則或其它事情有任何疑問，請聯絡 support@grindinggear.com';\n__['You have been muted permanently for trading in the global chat. For future trading, please use the dedicated trade channels. If you have any questions about our in game chat rules, or anything else, please contact support@grindinggear.com'] = '你因為在世界頻道交易被永久禁言。未來有交易需求，請至對應的交易頻道。若你對遊戲內的聊天規則或其它事情有任何疑問，請聯絡 support@grindinggear.com';\n__['Your character will be renamed shortly for breaching our Code of Conduct. This will log you out of the game client. When you log back in you will need to select a new character name. If you have any questions about our in game chat rules, or anything else, please contact support@grindinggear.com'] = '因違反我們的行為守則，你的角色將被重新命名。此會將你登出遊戲。當你重新登入時，你需要為你的角色重新命名。若你對遊戲內的聊天規則或其它事情有任何疑問，請聯絡 support@grindinggear.com';\n__['Original Cost'] = '原價';\n__['Sale Cost'] = '特價';\n__['Discount'] = '折扣';\n__['Image'] = '圖片';\n__['Priority'] = 'Priority';\n__['Platform'] = '平台';\n__['Start / End'] = '開始/結束';\n__['Could not find new / update special data'] = '無法找到新的/更新特殊資料';\n__['Start and end time are required.'] = '需要開始和結束時間。';\n__['Priority must be greater than or equal to 0.'] = '優先度必須大於0';\n__['Sale Cost must be greater than 0.'] = '特價必須大於0';\n__['Could not update legacy special type.'] = '無法更新不朽特殊類型。';\n__['Export all data'] = 'Export all data';\n__['You have attempted to export your data too many times. If your download did not begin, please contact {SUPPORT_LINK} for assistance'] = 'You have attempted to export your data too many times. If your download did not begin, please contact {SUPPORT_LINK} for assistance';\n__['Your export is being prepared and the download will begin shortly. If it does not begin within the next 30 seconds, {LINK}click here{/LINK} to try again.'] = 'Your export is being prepared and the download will begin shortly. If it does not begin within the next 30 seconds, {LINK}click here{/LINK} to try again.';\n__['You may download a copy of all data that is tracked against your account by pressing the button below. If you would like to remove this information, you may delete your account. 30 days after your account is deleted, the information will be removed.'] = 'You may download a copy of all data that is tracked against your account by pressing the button below. If you would like to remove this information, you may delete your account. 30 days after your account is deleted, the information will be removed.';\n__['You may only periodically download your data. Please contact us at {SUPPORT_LINK} if you would like to download your account data.'] = 'You may only periodically download your data. Please contact us at {SUPPORT_LINK} if you would like to download your account data.';\n__['Delete your account'] = '刪除帳號';\n__['{BOLD}CAUTION{/BOLD}: After deleting your account, there is a 30 day window in which it can be recovered. After this time lapses, it will be impossible for us to recover your account.'] = '{BOLD}CAUTION{/BOLD}: After deleting your account, there is a 30 day window in which it can be recovered. After this time lapses, it will be impossible for us to recover your account.';\n__['When you complete the deletion process below, you will be logged out and your account will immediately be deleted. After 30 days, all your data will be permanently removed. If you change your mind within 30 days and wish to recover your account, please contact us at {SUPPORT_LINK} for assistance with this.'] = 'When you complete the deletion process below, you will be logged out and your account will immediately be deleted. After 30 days, all your data will be permanently removed. If you change your mind within 30 days and wish to recover your account, please contact us at {SUPPORT_LINK} for assistance with this.';\n__['To delete your account, type your account name into the field and click \"{BUTTON}\".'] = 'To delete your account, type your account name into the field and click \"{BUTTON}\".';\n__['Season Reward Points'] = '賽季獎勵點數';\n__['Hover or click to highlight other clusters of the same type'] = '滑鼠移至或點擊提示的其他同類型的天賦群';\n__['Hide Grafts'] = '隱藏接肢';\n__['Show Grafts'] = '顯示接肢';\n__['By choosing this option, players will be able to whisper you for your items outside of your current league.'] = '選擇此選項後，來自其他聯盟的玩家也可以密語求購你的物品';\n__['This would require you to switch leagues in order to complete the trade.'] = '你需要切換聯盟以完成此交易。';\n__['Are you sure this is what you want?'] = '你確定這是你要的物品嗎？';\n__['Note that this setting may be reset from time to time to ensure it is only being set by those willing to switch leagues.'] = '請注意，此設定可能偶爾會重置，以確保只有那些願意切換聯盟的玩家才會啟用它。';\n\n\n__['Path of Exile'] = '《流亡黯道》';\n__['Top'] = '回到頂部';\n__['Latest'] = '最新';\n__['Back to {link}'] = '返回 {link}';\n__['Password'] = '密碼';\n__['Remember me'] = '記住我';\n__['Forgot your password'] = '忘記密碼';\n__['Sign in'] = '登入';\n__['all sign in options'] = '全部登入選項';\n__['Please complete the reCAPTCHA'] = '請完成 reCAPTCHA 驗證';\n__['Sign in instead'] = '改為登入';\n__['Choose how you would like to sign up:'] = '請選擇登入方式：';\n__['Log in'] = '登入';\n__['Loading posts...'] = '載入貼文...';\n__['New post in {category}'] = '新貼文於 {category}';\n__['Text'] = 'Text';\n__['Submit'] = '送出';\n__['Post'] = '貼文';\n__['Video'] = '影片';\n__['Link'] = 'Link';\n__['Poll'] = 'Poll';\n__['Loading post...'] = '載入貼文...';\n__['Create an account'] = '創立帳號';\n__['Create your Path of Exile account'] = '創立你的流亡黯道帳號';\n__['here'] = '這裡';\n__['Steam'] = 'Steam';\n__['Epic Games'] = 'Epic Games';\n__['Xbox Live'] = 'Xbox Live';\n__['Playstation Network'] = 'Playstation Network';\n__['PC'] = 'PC';\n__['Console'] = 'Console';\n__['GGG Icon'] = 'GGG Icon';\n__['Loading categories...'] = '載入分類...';\n__['Loading feed...'] = '載入資源...';\n__['More'] = '更多';\n__['New post'] = '開新文章';\n__['Home'] = '主頁';\n__['Sort by:'] = '排序方式：';\n__['Loading comments...'] = '載入留言...';\n__['Top'] = '回到頂部';\n__['Posted by {author} {date}'] = '由 {author} 發布 {date} ';\n__['Leave a comment...'] = '留言...';\n__['Submit'] = '送出';\n__['Spoiler'] = '折疊';\n__['Just now'] = '只有現在';\n__['Sign in to your Path of Exile account'] = '登入你的流亡黯道帳號';\n__['Posted by {author}'] = '發文者 {author}';\n__['Announcement'] = '公告';\n__['Discussion'] = '討論';\n__['Replying to:'] = '回覆:';\n__['URL'] = 'URL';\n__['Sign in with {provider}'] = '使用{provider}登入';\n__['Create account with {provider}'] = '此用{provider}創立帳號';\n__['Claimed'] = '已取得';\n__['Kirac\\'s Vault'] = '基拉克的秘寶';\n__['Free Track'] = '免費';\n__['Complete Map Bonus Objectives to Unlock'] = '完成地圖特殊條件來解鎖';\n__['Premium Track'] = '進階';\n__['Purchase the Premium Track to be eligible for this reward'] = '購買進階指南可以獲得此獎勵';\n__['Crucible stats are ignored in Weighted Sum groups.'] = '熔火的狀態在權重總合中被無視。';\n__['Select Items to Exchange'] = '選擇道具來交換';\n__['Whisper sent!'] = '發送密語！';\n__['Crucible Passive Tree Path'] = '熔火天賦樹路徑';\n__['Filter by the mods that you want to be able to allocate at once.\\nUse a lower `min` value for partial matches.'] = '透過你想配置的詞綴篩選。\\n使用較\"低\"的值來配對。';\n__['Any One-Handed Mace'] = '任何單手錘';\n__['Base One-Handed Mace'] = '基礎單手錘';\n__['Breachstone'] = '裂痕石';\n__['Memory Line'] = '記憶線';\n__['Foil Variation'] = '貼模種類';\n__['Gold Coin'] = '金幣';\n__['crucible'] = '熔火冥獄';\n__['Crucible Update'] = '熔火更新';\n__['Crucible Passive Trees'] = '熔火天賦樹';\n__['For the purposes of search filters, all items with Crucible Passive Trees are considered unallocated. The allocated effects will still be represented visually on the item.'] = '對於搜尋篩選器，熔火天賦樹在全部物品上都被視為未配置。這些已配置的效果仍然會在物品上以視覺方式表示。';\n__['You can hover over the tree preview to view each node, and expand or collapse each preview\\'s size individually by dragging the handle in the bottom-right corner.'] = '你可以懸停在天賦樹預覽上，查看每個節點，並通過拖曳右下角的把手來個別展開或折疊每個預覽的大小。';\n__['To find items with your preferred Crucible Passive Tree skills, use the \"Crucible Passive Tree Path\" stat group. This group will match trees with a valid path that includes all of the selected skills. The \"min\" field in this stat group can be used to partially match a subset of the selected skills instead. Multiple \"Crucible Passive Tree Path\" groups will be applied together for each path.'] = '若要找到具有所選熔火天賦樹天賦的物品，請使用「熔火天賦樹路徑」屬性群組。此群組將匹配包含所有所選技能的有效路徑的樹。此屬性群組中的「min」欄位可以用於部分匹配所選技能的子集。對於每個路徑，將應用多個「熔火天賦樹路徑」群組。你可以懸停在樹預覽上查看每個節點，並透過拖曳右下角的手把來展開或折疊每個預覽的大小。';\n__['Crucible skills can also be used in And, Not, If, and Count stat groups for basic matching. They are not supported in the Weighted Sum stat group.'] = '熔火天賦也可以在 And、Not、If 和 Count 屬性群組中用於基本匹配。它們不支援權重總和屬性群組。';\n__['Other changes'] = '其它改動';\n__['Added Anomalous, Divergent, and Phantasmal gems to the \"Search Items\" drop-down.'] = '新增異常的、相異的和幻影的寶石至「搜尋物品」的下拉選項。';\n__['Updated the Bulk Exchange to include Crucible items.'] = '更新以物易物，現在有熔火物品';\n__['Fixed a bug where Blood-filled Vessels weren\\'t searchable by area level.'] = '修正浸血碑器無法透過區域等級搜索。';\n__['Thank you for your energy and continued support.'] = '感謝你的支持。';\n__['Crucible Item'] = '熔火物品';\n__['Sanctum Relic'] = '聖域聖物';\n__['Sanctum Filters'] = '聖域篩選器';\n__['Resolve'] = '決心';\n__['Maximum Resolve'] = '最大決心';\n__['Inspiration'] = '啟發';\n__['Aureus'] = '奧瑞厄斯幣';\n__['Chaos or Divine Orbs'] = '混沌或神聖石';\n__['Omen'] = '預兆';\n__['Tattoo'] = '紋身';\n__['Hinekora\\'s Lock allows you to forsee the result of the next Currency Item used on this item. The Lock is removed when this item is modified.'] = '悉妮蔻拉的髮絲讓你可以預見下一個使用於物品上的通貨結果。當物品被調整時，髮絲會被移除。';\n__['Foreseeing'] = '預見';\n__['Direct Whisper'] = '私訊';\n__['Any Tincture'] = '任何萃取物';\n__['Any Charm'] = '任何咒語';\n__['Any Corpse'] = '任何屍體';\n__['Show Wildwood Rucksack'] = '顯示荒林背包';\n__['Hide Wildwood Rucksack'] = '隱藏荒林背包';\n__['Any Celestial Variant'] = '任何眾星類型';\n__['Celestial Quartz'] = '眾星．石英';\n__['Celestial Ruby'] = '眾星．紅玉';\n__['Celestial Emerald'] = '眾星．翠綠';\n__['Celestial Aureate'] = '眾星．金光';\n__['Celestial Pearl'] = '眾星．珍珠';\n__['Celestial Amethyst'] = '眾星．紫晶';\n__['Corpse Type'] = '屍體類型';\n__['Eldritch'] = '異能';\n__['Demon'] = '惡魔';\n__['Construct'] = '生物';\n__['Undead'] = '不死';\n__['Beast'] = '野獸';\n__['Humanoid'] = '人形';\n__['Transfigured Gem'] = '變異寶石';\n__['Vaal Gem'] = '瓦寶寶石';\n__['Any Necropolis Pack'] = '任意魔影墓場包';\n__['Match items that meet each stat\\'s `min` and `max` requirements if the stat is present.'] = '如果該統計資料存在，則對符合每項統計資料的「min」和「max」要求的項目進行配對。';\n__['Count each stat that meets the `min` and `max` (if provided, otherwise existence) requirements.\\nUse the group\\'s `min` and `max` to filter items based on the count of matching stats.'] = '計算每個符合「min」和「max」（除非另外提供數值，否則適用）要求的統計資料。\\n使用組的「min」和「max」來根據配對的統計資料篩選項目。';\n__['Check each stat meets the `min` and `max` (if provided, otherwise existence) requirements before multiplying the stat value by the `weight` and finally summing them together.\\nUse the group\\'s `min` and `max` to filter items based on the total summed value.'] = '在將統計值乘以「weight」並加總前，檢查每個統計資料是否符合「min」和「max」（除非另外提供數值，否則適用）的要求。\\n使用組的「min」和「max」來根據加總總值篩選項目。';\n__['Each stat value that meets the `min` and `max` (if provided, otherwise existence) requirements will be multiplied by the `weight` before being summed together.\\nUse the group\\'s `min` and `max` to filter items based on the total summed value.'] = '符合「min」和「max」（除非另外提供數值，否則適用）要求的每個統計值都將在進行總和之前乘以「weight」。\\n使用組的「min」和「max」來根據加總總值篩選項目。';\n__['Modifiable only with Chaos Orbs, Vaal Orbs, Delirium Orbs and Chisels'] = '僅能使用混沌石、瓦爾寶珠、譫妄玉和圖釘調整';\n__['Our records show that you\\'ve spent {spend} on 1 purchase, note that this may not include some transactions or any requests you\\'ve made to have things modified by support.'] = '我們的記錄顯示你已花費 {spend} 進行 1 次購買，其可能不包括某些交易或你向客服要求變更的任何事項。';\n__['Our records show that you\\'ve spent roughly {spend} across {count} purchases, note that this may not include some transactions or any requests you\\'ve made to have things modified by support.'] = '我們的記錄顯示你已花費大約 {spend } 進行 {count} 次購買，其可能不包括某些交易或你向客服要求變更的任何事項。';\n__['{COUNT} transactions'] = '{COUNT} 次交易';\n__['Total spend: {SPEND} USD'] = '總共花費：{SPEND} 美元';\n__['The Maven'] = '釋界';\n__['The Searing Exarch'] = '灼烙總督';\n__['The Eater of Worlds'] = '吞噬天地';\n__['The Uber Eater of Worlds'] = '終極吞噬天地';\n__['The Uber Searing Exarch'] = '終極灼烙總督';\n__['The Uber Maven'] = '終極釋界';\n__['Uber Sirus'] = '終極賽勒斯';\n__['Uber Venarius'] = '終極維那利斯';\n__['Uber Uber Elder'] = '終極異界尊師';\n__['Uber Shaper'] = '終極塑界者';\n__['Incarnation of Fear'] = '恐懼化身';\n__['Incarnation of Dread'] = '恐慌化身';\n__['Incarnation of Neglect'] = '漠視化身';\n__['Item Probabilities'] = '物品機率';\n__['Show Transferred'] = '顯示已轉移物品';\n__['Hide Transferred'] = '隱藏已轉移物品';\n__['Failed to retrieve merchant history.'] = '無法取得商人紀錄。';\n__['Please try again later.'] = '請稍後再試。';\n__['Unrevealed Prefix'] = '未揭露前綴';\n__['Unrevealed Suffix'] = '未揭露後綴';\n__['If you keep seeing this error, please {START_LINK}contact support{END_LINK}'] = '如果你一直碰上這個錯誤，請{START_LINK}聯絡客服{END_LINK}';\n\n\n";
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
// 翻譯資料的組法版本:組法改了(例如道具名稱改用 dict.json 對照)就 +1,
// refreshCacheIfStale 看到存的版本不同會重組一次,不必等 24 小時快取過期。
const TRANSLATION_BUILD = 7

chrome.storage.onChanged.addListener((changes) => {
  for (let key in changes) {
    let value = changes[key].newValue
    if (key === 'language') {
      changeLanguage(value)
    }
    if (key === 'uiLanguage') {
      changeUILanguage(value)
    }
  }
})

const CJK_RE = /[一-鿿]/

// 從 dict.names 自動歸納「前綴詞 → 中文前綴」:
// 例 'Runemastered Grasping Mail' → '符煉貪婪鎧甲',且 'Grasping Mail' → '貪婪鎧甲' → Runemastered → 符煉。
// 用來補 dict 沒收的同前綴底材(符煉走私者外套 …)。
let buildPrefixMap = (names) => {
  let counts = {}
  Object.keys(names).forEach((en) => {
    let sp = en.indexOf(' ')
    if (sp <= 0) return
    let head = en.slice(0, sp)
    let rest = en.slice(sp + 1)
    let zhRest = names[rest]
    let zh = names[en]
    if (!zhRest || !zh || !zh.endsWith(zhRest) || zh.length <= zhRest.length) return
    let zhHead = zh.slice(0, zh.length - zhRest.length)
    counts[head] = counts[head] || {}
    counts[head][zhHead] = (counts[head][zhHead] || 0) + 1
  })
  let map = {}
  Object.keys(counts).forEach((head) => {
    let best = Object.keys(counts[head]).sort((a, b) => counts[head][b] - counts[head][a])[0]
    if (counts[head][best] >= 2) map[head] = best
  })
  return map
}

// 道具名稱翻譯(items API):text 改成「中文 (English)」(底材原本沒有 text,補上),name/type 不動(查詢要用英文)。
// 只用 data/dict.json(poe2db + 官方遊戲資料匯出,與 engine.js 同源),不用台服 trade 資料(用語與國際服有差)。
// 對照順序:dict.names 精確名 → 前綴詞拆解(Runeforged/Runemastered 等,由 dict 自動歸納)→ 舊版 translate.json。
let translateItems = (items, names, legacy) => {
  names = names || {}
  legacy = legacy || {}
  let prefixMap = buildPrefixMap(names)
  let zhOf = (en) => {
    if (!en) return null
    if (names[en]) return names[en]
    let sp = en.indexOf(' ')
    if (sp > 0) {
      let zhHead = prefixMap[en.slice(0, sp)]
      let zhRest = names[en.slice(sp + 1)]
      if (zhHead && zhRest) return zhHead + zhRest
    }
    return null
  }
  let stats = { total: 0, translated: 0 }
  if (!items || !Array.isArray(items.result)) return stats
  items.result.forEach((category) => {
    ;(category.entries || []).forEach((item) => {
      stats.total++
      // trade2 items API 的底材(非傳奇)項目沒有 text 欄位,網站顯示與搜尋比對都用 text(沒有才退回 type)。
      // 所以底材要自己補一個 text,中文才會出現在下拉、也才搜得到中文。
      let enText = item.text || (item.name ? item.name + ' ' + item.type : item.type)
      if (!enText || CJK_RE.test(enText)) return
      let zhText = null
      if (item.name) {
        // 傳奇:名稱 + 底材,至少一邊翻得出來才改
        let zhName = zhOf(item.name)
        let zhType = zhOf(item.type)
        if (zhName || zhType) zhText = (zhName || item.name) + ' ' + (zhType || item.type)
      } else if (enText === item.type) {
        zhText = zhOf(item.type)
      } else {
        // text 與 type 不同(如變體寶石):整句查,查不到退回 type
        zhText = zhOf(enText)
      }
      if (!zhText) {
        let lg = legacy[enText] || (!item.name && legacy[item.type])
        if (lg && lg.zh_tw) zhText = lg.zh_tw
      }
      if (!zhText || !CJK_RE.test(zhText) || zhText === enText) return
      item.text = zhText + ' (' + enText + ')'
      stats.translated++
    })
  })
  return stats
}

// 篩選器詞綴的中文:台服同 id 優先。台服交易站收的詞綴比國際服少(1.0 開服時少約 3 成,大多是
// crafted/fractured 版本),沒有同 id 就找同一個 stat hash 在其他分類的中文,再沒有就套 stat-templates 的官方模板。
// 篩選器(filters API):結構一律用國際服的,台服只拿來對 id 換文字。
// 以前直接整份換成台服的,台服多出或少掉的篩選、選項會跟著進來 → 規則是清單只能是國際服的。
let overlayFilters = (filters, zh_filters) => {
  let count = { total: 0, translated: 0 }
  if (!filters || !Array.isArray(filters.result)) return count
  let byId = (arr) => new Map((arr || []).map((x) => [String(x.id), x]))
  let zhGroups = byId(zh_filters && zh_filters.result)
  filters.result.forEach((group) => {
    let zg = zhGroups.get(String(group.id))
    if (!zg) return
    if (zg.title) group.title = zg.title
    let zhFilters = byId(zg.filters)
    ;(group.filters || []).forEach((f) => {
      count.total++
      let zf = zhFilters.get(String(f.id))
      if (!zf) return
      if (zf.text) { f.text = zf.text; count.translated++ }
      let zhOpts = byId(zf.option && zf.option.options)
      ;((f.option && f.option.options) || []).forEach((o) => {
        let zo = zhOpts.get(String(o.id))
        if (zo && zo.text) o.text = zo.text
      })
    })
  })
  return count
}

let fillStatText = (stats, zh_stats, templates) => {
  let hashOf = (id) => id.slice(id.indexOf('.') + 1)
  let byId = {}
  let byHash = {}
  let labelOf = {}
  zh_stats.result.forEach((category) => {
    if (category.id && category.label) labelOf[category.id] = category.label
    category.entries.forEach((item) => {
      byId[item.id] = item.text
      if (!(hashOf(item.id) in byHash)) byHash[hashOf(item.id)] = item.text
    })
  })
  let lower = null
  let fromTemplate = (text) => {
    if (!templates) return null
    let key = text.replace(/#/g, '{}')
    let cands = templates[key]
    if (!cands) {
      lower = lower || new Map(Object.keys(templates).map((k) => [k.toLowerCase(), templates[k]]))
      cands = lower.get(key.toLowerCase())
    }
    return cands && cands[0] && cands[0].zh ? cands[0].zh.replace(/\{\d+\}/g, '#') : null
  }
  let count = { total: 0, translated: 0 }
  stats.result.forEach((category) => {
    // 分類標題(Pseudo、Explicit…)用分類 id 對台服的名稱;分類本身照國際服
    if (labelOf[category.id]) category.label = labelOf[category.id]
    category.entries.forEach((item) => {
      count.total++
      let zh = byId[item.id] || byHash[hashOf(item.id)] || fromTemplate(item.text)
      // 台服有些條目本身就是英文,照樣套會變成「English (English)」→ 只有真的有中文才加
      if (zh && /[一-鿿]/.test(zh)) {
        item.text = zh + ' (' + item.text + ')'
        count.translated++
      }
    })
  })
  return count
}

let changeLanguage = async (language) => {
  if (language === 'us') {
    getCacheData(language).then(({ items, stats, static: static_, filters }) => {
      chrome.storage.local.set({
        translation: { items, stats, static: static_, filters },
        status: 'done',
        updated: +new Date(),
        translationBuild: TRANSLATION_BUILD,
      })
    })
  }
  if (language === 'zh_tw') {
    getCacheData('us').then(async ({ items, stats, static: static_, filters }) => {
      const translateFile = chrome.runtime.getURL('json/translate.json')
      let translate = await fetch(translateFile).then((res) => res.json())
      const passivesNotableFile = chrome.runtime.getURL('json/passivesNotable.json')
      let passivesNotable = await fetch(passivesNotableFile).then((res) => res.json())
      // 官方遊戲資料名稱字典(poe2db + 遊戲匯出,與 engine.js 同源);抓不到就只剩舊字典
      let dictNames = {}
      try {
        let dict = await fetch(chrome.runtime.getURL('data/dict.json')).then((res) => res.json())
        dictNames = (dict && dict.names) || {}
      } catch (e) {
        dictNames = {}
      }
      let statTemplates = null
      try {
        // 台服模板把「this Weapon」寫成沒代換的 MartialWeapon 標籤
        let st = await fetch(chrome.runtime.getURL('data/stat-templates.json'))
          .then((res) => res.text())
          .then((t) => JSON.parse(t.replace(/MartialWeapon/g, '武器')))
        statTemplates = (st && st.templates) || null
      } catch (e) {
        statTemplates = null
      }
      getCacheData('zh_tw').then(({ stats: zh_stats, static: zh_static, filters: zh_filters }) => {
        // items
        let itemStats = translateItems(items, dictNames, translate)
        console.log('[POE2 Trade zh] 道具名稱翻譯', itemStats.translated + '/' + itemStats.total)
        // stats
        let statCount = fillStatText(stats, zh_stats, statTemplates)
        console.log('[POE2 Trade zh] 詞綴翻譯', statCount.translated + '/' + statCount.total)
        // filter
        overlayFilters(filters, zh_filters)
        // static
        let translate_static = {}
        let translate_label = {}
        Object.keys(zh_static.result).forEach((objectKey) => {
          // 3.9 hotfix
          let rowData = zh_static.result[objectKey]
          if (!!rowData.entries) {
            // 用分類 id 對,不用陣列位置:兩邊順序不保證一樣
            translate_label[rowData.id || objectKey] = rowData.label
            rowData = rowData.entries
          }
          rowData.forEach((item) => {
            translate_static[item.id] = item.text
          })
        })
        Object.keys(static_.result).forEach((objectKey) => {
          // 3.9 hotfix
          let rowData = static_.result[objectKey]
          if (!!rowData.entries) {
            let zhLabel = translate_label[rowData.id || objectKey]
            if (zhLabel) rowData.label = zhLabel
            rowData = rowData.entries
          }
          rowData.forEach((item) => {
            let haveTranslate = translate_static[item.id]
            if (!!haveTranslate) {
              item.text = haveTranslate + ' (' + item.text + ')'
            }
          })
        })
        // finish
        chrome.storage.local.set({
          translation: { items, stats, static: static_, passivesNotable, filters },
          status: 'done',
          updated: +new Date(),
          statusUI: 'progress',
          translationBuild: TRANSLATION_BUILD,
        })
        chrome.storage.local.get('uiLanguage', ({ uiLanguage }) => {
          changeUILanguage(uiLanguage)
        })
      })
    })
  }
}

let changeUILanguage = async (UILanguage) => {
  let UILanguageJSON = {}
  chrome.storage.local.get('language', ({ language }) => {
    if (language === 'zh_tw') {
      chrome.storage.local.get(['UILanguage_zh_tw'], async ({ UILanguage_zh_tw }) => {
        UILanguageJSON = UILanguage_zh_tw
        if (!!UILanguage_zh_tw === false) {
          let translateFile = chrome.runtime.getURL('json/translate.zh_TW.json')
          let translateText = await fetch(translateFile).then((res) => res.json())
          UILanguageJSON = translateText
          chrome.storage.local.set({ UILanguage_zh_tw: UILanguageJSON })
        }
        setUILanguage(UILanguage, UILanguageJSON)
      })
    }
    if (language === 'zh_cn') {
      chrome.storage.local.get(['UILanguage_zh_cn'], async ({ UILanguage_zh_cn }) => {
        UILanguageJSON = UILanguage_zh_cn
        if (!!UILanguage_zh_cn === false) {
          let translateFile = chrome.runtime.getURL('json/translate.zh_CN.json')
          let translateText = await fetch(translateFile).then((res) => res.json())
          UILanguageJSON = translateText
          chrome.storage.local.set({ UILanguage_zh_cn: UILanguageJSON })
        }
        setUILanguage(UILanguage, UILanguageJSON)
      })
    }
    if (language === 'us') {
      setUILanguage(UILanguage, UILanguageJSON)
    }
  })
}

let setUILanguage = (UILanguage, UILanguageJSON) => {
  if (UILanguage === 'ZhUs') {
    Object.keys(UILanguageJSON).forEach((objectKey) => {
      UILanguageJSON[objectKey] = UILanguageJSON[objectKey] + ' (' + objectKey + ')'
    })
    chrome.storage.local.set({
      UILanguage: UILanguageJSON,
      statusUI: 'done',
      updated: +new Date(),
    })
  }
  if (UILanguage === 'Zh') {
    chrome.storage.local.set({
      UILanguage: UILanguageJSON,
      statusUI: 'done',
      updated: +new Date(),
    })
  }
  if (UILanguage === 'Us') {
    chrome.storage.local.set({
      UILanguage: {},
      statusUI: 'done',
      updated: +new Date(),
    })
  }
}

// 快取超過此毫秒數視為過期,重新抓取以取得新增的 trade 詞綴與台服在地化更新
const CACHE_MAX_AGE = 24 * 60 * 60 * 1000
// cachedAt 缺失 → 舊版使用者既有快取,視為過期刷新一次
const isCacheStale = (cache) =>
  !cache || Object.keys(cache).length === 0 ||
  !cache.cachedAt || +new Date() - cache.cachedAt > CACHE_MAX_AGE
let getCacheData = (language) => {
  return new Promise((resolve, reject) => {
    try {
      chrome.storage.local.get(`cache_${language}`, async (storage) => {
        let cache = storage[`cache_${language}`] || {}
        if (isCacheStale(cache)) {
          let data
          try {
            data = await fetchData[language]()
          } catch (error) {
            data = null
          }
          // 刷新失敗或無資料 → 退回既有快取(空快取則回空物件),不中斷
          resolve(data || cache)
        } else {
          resolve(cache)
        }
      })
    } catch (error) {
      reject(error)
    }
  })
}

let fetchData = {
  async us() {
    // 油猴版跑在網頁裡:在 pathofexile2.com 就抓同網域的 /api/trade/data/(同一份國際服資料)。
    // 擴充的 service worker 的 location 是擴充自己的網址,一律走 www.pathofexile.com。
    let us_url = typeof location !== 'undefined' && /(^|\.)pathofexile2\.com$/.test(location.hostname) ? location.origin + '/api/trade/data/' : 'https://www.pathofexile.com/api/trade2/data/'
    let items = await fetch(`${us_url}items`).then((res) => res.json())
    let stats = await fetch(`${us_url}stats`).then((res) => res.json())
    let static_ = await fetch(`${us_url}static`).then((res) => res.json())
    let filters = await fetch(`${us_url}filters`).then((res) => res.json())
    // cachedAt:getCacheData 判斷過期(超過 24 小時或缺此欄位)用
    let data = { items, stats, static: static_, filters, cachedAt: +new Date() }
    chrome.storage.local.set({ cache_us: data })
    return data
  },
  async zh_tw() {
    let us_url = 'https://pathofexile.tw/api/trade2/data/'
    try {
      let stats = await fetch(`${us_url}stats`).then((res) => res.json())
      let static_ = await fetch(`${us_url}static`).then((res) => res.json())
      let filters = await fetch(`${us_url}filters`).then((res) => res.json())
      // cachedAt:getCacheData 判斷過期(超過 24 小時或缺此欄位)用
      let data = { stats, static: static_, filters, cachedAt: +new Date() }
      chrome.storage.local.set({ cache_zh_tw: data })
      return data
    } catch (error) {
      console.log(error)
    }
  },
}

// 逾期檢查的獨立觸發點:平常瀏覽不會重選語言,onChanged 的 changeLanguage 不會執行,
// 因此擴充重載(onInstalled)、瀏覽器啟動(onStartup)、內容腳本 ping(onMessage)
// 都要能觸發。逾期(或翻譯組法版本不同)時走既有 changeLanguage 流程:getCacheData 重抓並重建 translation。
let refreshCacheIfStale = () => {
  chrome.storage.local.get(['language', 'cache_us', 'cache_zh_tw', 'translationBuild'], ({ language, cache_us, cache_zh_tw, translationBuild }) => {
    // changeLanguage 只維護 us / zh_tw 兩種語言的快取,其他值不動作
    if (language !== 'us' && language !== 'zh_tw') return
    let stale = isCacheStale(cache_us) || (language === 'zh_tw' && isCacheStale(cache_zh_tw))
    if (stale || translationBuild !== TRANSLATION_BUILD) changeLanguage(language)
  })
}

// MV3:事件監聽器必須在 service worker 頂層同步註冊
chrome.runtime.onInstalled.addListener(() => refreshCacheIfStale())
chrome.runtime.onStartup.addListener(() => refreshCacheIfStale())
chrome.runtime.onMessage.addListener((message) => {
  // 不回應(無 sendResponse):傳送端為 fire-and-forget
  if (!!message && message.type === 'p2t-cache-check') refreshCacheIfStale()
  // 開發用:未封裝載入(manifest 沒有 update_url)時,開 trade2 網址加 #p2t-reload 就重新載入擴充,
  // 不用跑到 brave://extensions 按。商店版有 update_url,不會觸發。
  if (!!message && message.type === 'p2t-dev-reload' && !('update_url' in chrome.runtime.getManifest())) chrome.runtime.reload()
})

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
(function (chrome, fetch) {
// 喚醒 service worker 檢查快取是否逾期(fire-and-forget;刷新結果於下次載入頁面生效)。
// worker 休眠/出錯時 MV3 promise 會 reject → 吞掉,避免 unhandled rejection。
try {
  const p = chrome.runtime.sendMessage({ type: 'p2t-cache-check' })
  if (p && p.catch) p.catch(() => {})
} catch (e) { /* 擴充上下文失效時忽略 */ }

const affix_zh = {}
const affix_us = {}
// 無前綴(裸 stat id)後備對照表：key 為 'stat_<編號>'，供補充字典與跨前綴查詢使用
const affix_zh_bare = {}
const affix_us_bare = {}
// 複合詞綴反查表：正規化英文子詞綴模板(含 # 佔位) -> 台服官方中文模板。
// 供「範圍內小型/核心天賦也會賦予 <子詞綴>」這類複合詞綴使用：當台服快取
// 只在地化了外層前綴、內層子詞綴仍是英文時，用它把子詞綴補成官方中文。
const affix_rev = {}

// passives Notable description
let passivesNotable = []
let passives_notable_zh = {}
let passives_notable_us = {}

// language
let lang = ''

// 去除台服/國際服詞綴文字裡的替換括號標記(與主流程 line 內同規則)
// [Attack|Attacks] -> Attacks；[Evasion] -> Evasion
const stripAlt = (s) =>
  s.replace(/\[[a-zA-Z '\-]+?\|(.+?)\]/g, '$1').replace(/\[([a-zA-Z '\-]+?)\]/g, '$1')

// 詞綴數值(僅數字本體，保留 +/-/% 等字面符號)
const NUM_RE = /\d+(?:[.,]\d+)*/g

// 複合詞綴補完：台服快取半中半英時(中文前綴 + 未在地化的英文子詞綴，
// 例：「範圍內小型天賦也會賦予 2% increased Spell Damage」)，取最後一個中文字
// 之後的英文尾段，正規化後查 affix_rev，換成台服官方子詞綴中文並填回數值。
// 查不到(專有名詞/新機制)就原樣返回，不會破壞既有輸出。
const finishGrantedStat = (str) => {
  if (typeof str !== 'string' || !/[A-Za-z]{2,}/.test(str)) return str
  let lastCjk = -1
  for (let i = 0; i < str.length; i++) if (/[一-鿿]/.test(str[i])) lastCjk = i
  if (lastCjk < 0) return str // 全英文 → 非複合詞綴，交給 engine.js
  const head = str.slice(0, lastCjk + 1)
  const tail = str.slice(lastCjk + 1).trim()
  if (!/[A-Za-z]{2,}/.test(tail)) return str
  const key = tail.replace(NUM_RE, '#')
  let innerZh = affix_rev[key]
  if (!innerZh) return str
  const nums = tail.match(NUM_RE) || []
  let k = 0
  innerZh = innerZh.replace(/#/g, () => (k < nums.length ? nums[k++] : '#'))
  return head + ' ' + innerZh
}

// 兩段詞綴文字的「骨架」是否相同:忽略數字、空白/換行、冠詞 a/an、單複數 s。
// 相同 → 只是數值不同,可沿用編號對照的譯文並代入數字;
// 不同 → 是同編號下的另一種文字變體(台服沒收),不能套用。
const modShape = (s) =>
  String(s)
    .toLowerCase()
    .replace(/\d+(?:[.,]\d+)*/g, ' ')
    .split(/[^a-z']+/)
    .filter((w) => w && w !== 'a' && w !== 'an')
    .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w))
    .join(' ')
const sameModShape = (us, original) => modShape(us) === modShape(original)

// 在中文字與相鄰的數字/英數/符號之間補上空格(pangu spacing)
// 例：增加83%法術傷害 -> 增加 83% 法術傷害
const addSpacing = (s) =>
  s
    .replace(/([一-龥])([A-Za-z0-9+\-%（(])/g, '$1 $2')
    .replace(/([A-Za-z0-9+\-%）)])([一-龥])/g, '$1 $2')

chrome.storage.local.get('language', ({ language }) => {
  if (!language || language === 'us') return
  lang = language
  chrome.storage.local.get([`cache_${language}`, 'cache_us'], (storage) => {
    let cache_zh = storage[`cache_${language}`]
    let cache_us = storage['cache_us']
    // 缺 stats 快取就無法翻譯詞綴（避免後面存取 .stats 直接 throw）
    if (!cache_zh || !cache_zh.stats || !cache_us || !cache_us.stats) return
    let stats_zh = cache_zh.stats
    let stats_us = cache_us.stats
    stats_zh.result.forEach((element) => {
      element.entries.forEach((entry) => {
        // 台服尚未在地化的詞綴(文字仍是英文,無任何中文字)視為缺漏,
        // 不收進對照表 → 交給補充字典或 engine.js 處理,避免「英文翻英文」
        if (!/[一-鿿]/.test(entry.text)) return
        affix_zh[entry.id] = entry.text
        affix_zh_bare[entry.id.split('.').pop()] = entry.text
      })
    })
    stats_us.result.forEach((element) => {
      element.entries.forEach((entry) => {
        affix_us[entry.id] = entry.text
        affix_us_bare[entry.id.split('.').pop()] = entry.text
      })
    })
    // 建立子詞綴反查表：只收台服已在地化(affix_zh 皆含中文)的項目，
    // key 為去括號後的英文模板(含 #)。供 finishGrantedStat 補完複合詞綴用。
    Object.keys(affix_zh).forEach((id) => {
      const us = affix_us[id]
      if (!us) return
      const key = stripAlt(us).replace(/\s*\([^)]*\)\s*$/, '').trim()
      if (key && !affix_rev[key]) affix_rev[key] = stripAlt(affix_zh[id])
    })
    chrome.storage.local.get(['translation'], ({ translation }) => {
      passivesNotable = (translation && translation.passivesNotable) || []
      // 載入補充詞綴字典(台服 trade 尚未收錄、可從 POE2DB 等補上的詞綴)，
      // 只補台服沒有的，不覆蓋台服既有翻譯。底線開頭的 key 視為說明欄位略過。
      fetch(chrome.runtime.getURL('json/affix_supplement.zh_TW.json'))
        .then((res) => res.json())
        .then((supp) => {
          Object.keys(supp).forEach((key) => {
            if (key.charAt(0) === '_') return
            let bare = key.split('.').pop()
            if (!affix_zh_bare[bare]) affix_zh_bare[bare] = supp[key]
          })
        })
        .catch(() => {})
        .finally(() => checkLoaded())
    })
  })
})

const checkLoaded = () => {
  // 網站 DOM 結構(class 名、是否用 [data-mod] 包裝)會隨改版變動，
  // 因此不再用精確 class 名比對，改為監聽整個 #app 的任何變化，
  // 每次變化就觸發一次 translate()。translate() 本身有 100ms debounce，
  // 且會跳過已標記 translated 的元素，所以重複呼叫成本很低。
  let targetNode = document.querySelector('#app') || document.body
  let observer = new MutationObserver(() => {
    translate()
  })
  observer.observe(targetNode, { childList: true, subtree: true })
  // 也監聽 document.body，避免結果渲染在 #app 之外或 #app 被整個替換
  if (targetNode !== document.body) {
    observer.observe(document.body, { childList: true, subtree: true })
  }
  // 結果可能在觀察器掛上前就已存在，先主動跑一次
  translate()
}

let timer
const translate = () => {
  if (timer) {
    window.clearTimeout(timer)
  }
  timer = window.setTimeout(() => {
    // mods
    // 新版網站詞綴元素為 <span data-field="stat.<前綴>.stat_NNN">，不再用 [data-mod] 包裝
    let mods = document.querySelectorAll('[data-field^="stat."]')
    Array.prototype.filter
      .call(mods, (elm) => !~elm.className.indexOf('translated'))
      .forEach((elm) => {
        let field = elm.dataset['field']
          .split('.')
          .filter((e, i) => i > 0)
          .join('.')
        let originalString = elm.innerText
        let bareField = field.split('.').pop()
        let usString = affix_us[field] || affix_us_bare[bareField]
        let zhString = affix_zh[field] || affix_zh_bare[bareField]
        // console.log('================')
        // console.log('field', field)
        // console.log('================')
        if (!!usString === false || !!zhString === false) {
          //   console.log('Mismatch', field, usString, zhString)
          elm.dataset.p2tEn = originalString // engine.js 翻好後補回灰色英文
          elm.classList.add('translated')
          return
        }
        // console.log('usString', usString)
        // console.log('zhString', zhString)
        usString = usString.replace(/\[[a-zA-Z '\-]+?\|(.+?)\]/g, '$1').replace(/\[([a-zA-Z '\-]+?)\]/g, '$1')
        zhString = zhString.replace(/\[[a-zA-Z '\-]+?\|(.+?)\]/g, '$1').replace(/\[([a-zA-Z '\-]+?)\]/g, '$1')
        // console.log('usString', usString)
        // console.log('zhString', zhString)
        // wtf
        // # Added Passive Skills are Jewel Sockets
        // 1 Added Passive Skill is a Jewel Socket
        if (originalString === '1 Added Passive Skill is a Jewel Socket') {
          //   console.log('originalString', originalString)
          //   console.log('field', field)
        }
        if (field === 'explicit.stat_4079888060' || field === 'enchant.stat_4079888060') {
          originalString = originalString.replace('Skill is a Jewel Socket', 'Skills are Jewel Sockets')
        }
        // [修正] 魔血詞 最左邊 # 的魔法功能型藥劑持續套用它的藥劑效果至你身上
        if (field === 'explicit.stat_2388347909') {
          // Leftmost # Magic Utility Flasks constantly apply their Flask Effects to you
          // Leftmost # Magic Utility Flask constantly applies its Flask Effect to you
          usString = usString.replace('Flask constantly applies its Flask Effect to you', 'Flasks constantly apply their Flask Effects to you')
        }
        // [修正] "攻擊有 #% 機率造成流血" 被翻成 "攻擊無法造成流血"
        if (field === 'explicit.stat_1923879260') {
          zhString = '攻擊有 #% 機率造成流血'
        }
        // Cluster Jewel - Added Small Passive Skills grant
        if (field === 'enchant.stat_2954116742') {
          // passives Notable
          let passivesNotableString = originalString.split('Allocates ')[1]
          let passivesNotableIndex = Array.isArray(passives_notable_us)
            ? passives_notable_us.findIndex(({ text }) => text === passivesNotableString)
            : -1
          let passivesNotableZh = passives_notable_zh[passivesNotableIndex]
          if (!!passivesNotableZh) {
            zhString = zhString.replace('#', '') + passivesNotableZh.text
          } else {
            zhString = null
          }
        } else if (!!~usString.indexOf('#')) {
          // commom
          // fixed " (Local)"
          usString = usString.split(' (')[0]
          let regExpString = usString
            .replace(/\+/gim, '\\+')
            .replace(/%/gim, '\\%')
            .replace(/#/gim, '(\\S+)')
          let affixRegExp = new RegExp(regExpString, 'igm')
          let match = affixRegExp.exec(originalString)
          // console.log('affixRegExp', affixRegExp)
          // console.log('originalString', originalString)
          // console.log('match', match)
          // increased 增加 reduced 減少 嘗試對調比對
          if (!!match === false) {
            if (originalString.indexOf('increased') >= 0) {
              // 顯示為 increased，但標準模板是 reduced → 對調讓正則對得上
              usString = usString.replace(/reduced/gim, 'increased')
              zhString = zhString.replace(/減少/gim, '增加')
              regExpString = usString
                .replace(/\+/gim, '\\+')
                .replace(/%/gim, '\\%')
                .replace(/#/gim, '(\\S+)')
              affixRegExp = new RegExp(regExpString, 'igm')
              match = affixRegExp.exec(originalString)
            } else if (originalString.indexOf('reduced') >= 0) {
              // 顯示為 reduced，但標準模板是 increased → 對調讓正則對得上
              usString = usString.replace(/increased/gim, 'reduced')
              zhString = zhString.replace(/增加/gim, '減少')
              regExpString = usString
                .replace(/\+/gim, '\\+')
                .replace(/%/gim, '\\%')
                .replace(/#/gim, '(\\S+)')
              affixRegExp = new RegExp(regExpString, 'igm')
              match = affixRegExp.exec(originalString)
            }
          }
          if (match && match.length >= 1) {
            match.shift()
            zhString = zhString.replace(/#/gim, () => match.shift())
          } else {
            // 是否為固定數值（舊版網站用 .lc .d 存放數值範圍；新版多半沒有）
            let numRangeEl = elm.parentNode && elm.parentNode.querySelector('.lc .d')
            let numRange = numRangeEl ? numRangeEl.innerText.replace('&nbsp;', '').trim().slice(1, -1) : ''
            // console.log('numRange', numRange)
            const myArray = numRange.split('—', 2)
            if (numRange && myArray[0] == myArray[1]) {
              zhString = zhString.replace(/#/gim, myArray[0])
            } else if (
              // 顯示文字省略了數值（例：「Grants Skill: Raise Shield」省略了 Level #）。
              // 移除模板的 "Level #" 後若與顯示文字相符，就用移除等級佔位的中文。
              usString.replace(/Level\s*#\s*/i, '').replace(/#%?/g, '').replace(/\s+/g, ' ').trim() ===
              originalString.replace(/\s+/g, ' ').trim()
            ) {
              zhString = zhString.replace(/等級\s*#\s*/g, '').replace(/#%?/g, '').replace(/\s+/g, ' ').trim()
            } else {
              zhString = null
            }
          }
        } else if (usString !== originalString) {
          // 同一個詞綴編號可能對應多種文字變體(例:疾風技能「視為受到 冰緩/感電/點燃 地面強化」
          // 三個戒指共用 stat_2626360934),官方 API 與台服都只收第一種文字。
          // 文字骨架對不上就不能拿編號的譯文硬套,交給 engine.js 用官方模板逐句翻。
          if (!sameModShape(usString, originalString)) {
            zhString = null
          } else {
            // [Bow Attacks fire an additional Arrow]
            // [Bow Attacks fire 2 additional Arrows]
            let numberRegExp = new RegExp('\\d+')
            let originalNumber = numberRegExp.exec(originalString)
            let zhNumber = numberRegExp.exec(zhString)
            if (originalNumber && originalNumber.length > 0) {
              originalNumber = originalNumber.shift()
              if (zhNumber && zhNumber.length > 0) {
                zhNumber = zhNumber.shift()
                zhString = zhString.replace(zhNumber, () => originalNumber)
              } else {
                zhString = zhString.replace(/#/gim, () => originalNumber)
              }
            }
          }
        }
        // 複合詞綴補完：台服快取為半中半英時(中文前綴 + 未在地化的英文子詞綴),
        // 以反查表把英文子詞綴補成台服官方中文,避免「賦予 2% increased Spell Damage」半殘。
        if (zhString) zhString = finishGrantedStat(zhString)
        // 翻不出有效中文(模板對不上 / 暫無譯文)→ 保留原文不改寫,
        // 只標記 translated 讓 engine.js 接手(它會用官方 stat_descriptions 模板再試一次)
        if (!zhString || !/[一-鿿]/.test(zhString)) {
          elm.dataset.p2tEn = originalString // engine.js 翻好後補回灰色英文
          elm.classList.add('translated')
          return
        }
        elm.classList.add('translated')
        elm.classList.add('zh-done') // 已改寫:engine.js 看到此標記就不再碰(保留灰色英文原文)
        zhString = addSpacing(zhString)
        elm.innerHTML = `${zhString}<div style="color: #83838d;font-size: 12px;">${elm.innerText}</div>`
      })

    // passives Notable description
    let passiveNotableDescription = document.querySelectorAll('.notableProperty')
    Array.prototype.filter
      .call(passiveNotableDescription, (elm) => !~elm.className.indexOf('translated'))
      .forEach((elm) => {
        let colourAugmented = elm.querySelector('.colourAugmented')
        if (!colourAugmented) {
          return
        }
        let name = colourAugmented.innerText
        let translate = passivesNotable[name] && passivesNotable[name][lang]
        if (!translate) {
          return
        }
        colourAugmented.innerText = translate.name
        elm.querySelector('.lc').innerHTML = elm
          .querySelector('.lc')
          .innerHTML.split('<br>')
          .map((html, index) => {
            if (index === 0) {
              return html
            }
            return translate.desc[index - 1]
          })
          .join('<br>')
        elm.classList.add('translated')
      })
  }, 100)
}

}).call(window, chromeShim, p2tFetch);
(function (chrome, fetch) {
/**
 * engine.js — 通用文字節點翻譯引擎(移植自 poe-ninja-pob-zh translator.js)
 *
 * result.js 只翻譯詞綴(以 trade stat_id 對照台服官方文字);物品名稱、底材、
 * 藥劑屬性(Recovers # Life over # Seconds)、需求(Requires: Level 60)、
 * 介面標籤(Verified / Travel to Hideout …)都不在它能力範圍 → 由本引擎補上。
 *
 * 字典來源(與 poe.ninja 中文化同源,官方遊戲資料匯出):
 *   data/dict.json              名稱(傳奇/底材/技能/天賦/通貨)+ 整句描述 + 官方 UI 詞
 *   data/stat-templates.json    詞綴模板(stat_descriptions,含 {N} 佔位符)
 *   json/translate.zh_TW.json   本擴充既有的 trade 介面字典(1241 筆)
 *   json/ui-labels.trade.json   trade 結果卡補充標籤(手工)
 *
 * 原理:只改文字節點的「值」,絕不增刪/替換元素節點 → Vue 的 DOM 結構完整保留。
 *
 * 與 result.js 的分工(不互搶):
 *   - 已含中文的文字節點一律跳過(官方台服資料已翻、或刻意的「中文 (English)」雙語標註)。
 *   - [data-field^="stat."] 詞綴元素:result.js 還沒處理(無 translated class)→ 跳過等它;
 *     已改寫(zh-done)→ 跳過(裡面的灰色英文原文是刻意保留的);
 *     只有「result.js 放棄」(translated 而無 zh-done)的才接手(如天賦石詞綴 Vaal Pact)。
 */

(() => {
  'use strict';

  const SKIP_TAGS = new Set(['INPUT', 'TEXTAREA', 'SCRIPT', 'STYLE', 'CODE', 'PRE', 'SELECT', 'OPTION']);

  // 搜尋介面禁區:物品名稱搜尋與詞綴篩選的下拉選單(vue-multiselect)、搜尋列、
  // 進階過濾面板。這些區域的中文由官方台服快取資料(lscache-trade2*)提供,
  // 「中文 (English)」的英文括號是刻意保留的對照標註 → 引擎完全不碰。
  const SKIP_CONTAINER_CLASSES = [
    'multiselect', 'search-bar', 'search-panel', 'search-advanced-pane',
    'filter-group', 'filter-group-body', 'filter', 'filter-title',
  ];
  const SKIP_CONTAINER_SEL = SKIP_CONTAINER_CLASSES.map((c) => '.' + c).join(',');
  function inSkipContainer(el) {
    if (!el || !el.classList) return false;
    for (const c of SKIP_CONTAINER_CLASSES) if (el.classList.contains(c)) return true;
    return false;
  }

  let uiMap = null;          // 小寫標籤 -> 中文
  let leagueMap = null;      // 聯盟選單整串英文 -> 中文(ui-labels 裡「PoE2 - 」開頭的條目)
  let nameMap = null;        // 精確英文名 -> 中文
  let keepNames = null;      // 官方保留英文的名稱(整行)→ 不得翻其中任何片段
  let multiWordRegex = null; // 多字名稱的子字串比對
  let multiWordLookup = null;// 小寫多字名 -> 中文
  let multiWordFirst = null; // 多字名稱「首詞」集合(便宜預過濾)
  let statTemplates = null;  // 詞綴模板:bucketKey -> [{en, zh}]
  let textStats = null;      // 含文字佔位符(技能名等)的模板:已預編 {re, order, zh}
  let descMap = null;        // 整句描述:正規化英文 -> 中文
  let extraMap = null;       // 精確整句(poe2db 精髓詞綴等,官方 .csd 沒有的寫死句)
  let statTemplatesLower = null; // 詞綴模板小寫索引:精確桶落空時的後備(站方字串偶有 Rate/rate 大小寫差異)
  let modNames = null;       // 進階詞綴徽章:詞綴群組英文名 -> 中文
  let modTags = null;        // 進階詞綴徽章:來源標籤英文 -> 中文(Fractured/Desecrated/Crafted)
  let affixNames = null;     // 魔法物品前後綴名、稀有物品隨機名用字(json/item-affix-names.zh_TW.json)
  const statRegexCache = new Map();

  const CJK_RE = /[一-鿿]/;

  // 屬性縮寫與「Level N」(需求/賦予技能的值部分)
  const ATTR_ABBR = { str: '力量', dex: '敏捷', int: '智慧' };
  function translateAttrAbbr(s) {
    return s
      .replace(/\bLevel\s+(?=[\d(])/g, '等級 ')
      .replace(/([+-]?\d+)\s+(Str|Dex|Int)\b/gi, (m, num, a) => num + ' ' + ATTR_ABBR[a.toLowerCase()]);
  }

  // 符文等「物品類型限制: 詞綴」前綴的中文(ClientStrings 官方用詞)
  const RUNE_PREFIX = {
    'martial weapon': '軍用武器', 'wand or staff': '法杖或長杖', 'caster weapon': '施法武器',
    'armour': '護甲', 'martial weapon or focus': '軍用武器或法器', 'focus': '法器',
    'bow': '弓', 'crossbow': '十字弓', 'quiver': '箭袋', 'shield': '盾',
  };

  // 「前綴: 詞綴」的前綴(符文/精髓的物品類型限制):RUNE_PREFIX → UI 字典(含 ClientStrings
  // EssenceCategory*/WeaponClassDisplayName* 官方類別名)→「One/Two Handed + 類別」以官方詞素組合
  // →「A or B」「A, B, C or D」拆開各自翻再以「、」「或」接回。都不行回 null。
  function translatePrefix(p) {
    const one = (x) => {
      const k = x.toLowerCase();
      const d = RUNE_PREFIX[k] || (uiMap && uiMap.get(k));
      if (d) return d;
      const hm = x.match(/^(One|Two) Handed (.+)$/i);
      if (hm) {
        const rest = RUNE_PREFIX[hm[2].toLowerCase()] || (uiMap && uiMap.get(hm[2].toLowerCase()));
        if (rest) return (hm[1].toLowerCase() === 'one' ? '單手' : '雙手') + rest;
      }
      return null;
    };
    const direct = one(p);
    if (direct) return direct;
    const parts = p.split(/\s*,\s*|\s+or\s+/i).filter(Boolean);
    if (parts.length > 1) {
      const zh = parts.map(one);
      if (zh.every(Boolean)) {
        if (!/\s+or\s+/i.test(p)) return zh.join('、');
        return zh.slice(0, -1).join('、') + '或' + zh[zh.length - 1];
      }
    }
    return null;
  }

  // 物品類別行的文化前綴(「Ezomyte Wand」「Kalguuran Flask」「Vaal Spear」)。前綴沒有獨立官方字串,
  // 取官方名稱中一致的固定譯法(Ezomyte Hold→艾茲麥之握、Kalguuran Cuffs→卡爾葛腕帶、Vaal Cuirass→瓦爾胸甲)。
  const CULTURE_PREFIX = { ezomyte: '艾茲麥', kalguuran: '卡爾葛', vaal: '瓦爾' };

  // trade 站方 UI 樣式(整行比對,零誤判)
  const TIME_WORD = { second: '秒', minute: '分鐘', hour: '小時', day: '天', week: '週', month: '個月', year: '年' };
  const SITE_PATTERNS = [
    { re: /^listed\s+(a|an|\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/i,
      zh: (m) => '刊登於 ' + (/^an?$/i.test(m[1]) ? '1' : m[1]) + ' ' + TIME_WORD[m[2].toLowerCase()] + '前' },
    { re: /^(a|an|\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/i,
      zh: (m) => (/^an?$/i.test(m[1]) ? '1' : m[1]) + ' ' + TIME_WORD[m[2].toLowerCase()] + '前' },
    // 用詞照官方目錄「顯示 {i} 筆結果」「{i} 筆符合」;符合數超過上限時網站寫成 10000+
    { re: /^Showing\s+([\d,]+)\s+Results?\s+\(([\d,]+\+?)\s+Matched\)$/i,
      zh: (m) => '顯示 ' + m[1] + ' 筆結果 (' + m[2] + ' 筆符合)' },
    { re: /^([\d,]+)\s+Results?\s+\(([\d,]+\+?)\s+Matched\)$/i,
      zh: (m) => m[1] + ' 筆結果 (' + m[2] + ' 筆符合)' },
  ];

  // 詞綴數值樣式:① 括號範圍 (N-N) / +(N-N) ② 一般單一數字(範圍分支較長,放前面)
  const NUM_PLAIN = '[+-]?\\d+(?:[.,]\\d+)*';
  // 範圍內的數字可帶正負號:「(-10-10) to Maximum Rage」
  const STAT_NUM = '[+-]?\\([+-]?(?:\\d+(?:[.,]\\d+)*)-[+-]?(?:\\d+(?:[.,]\\d+)*)\\)|' + NUM_PLAIN;
  const statNumRe = new RegExp(STAT_NUM, 'g');
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const processed = new WeakSet();

  function setNodeValue(node, val) {
    node.nodeValue = val;
    node.__p2tSet = val;
  }

  function buildIndexes(dict, tradeUi, legacyUi, stats, modn) {
    modNames = new Map();
    modTags = new Map();
    for (const [en, zh] of Object.entries((modn && modn.names) || {})) {
      if (en.startsWith('_') || typeof zh !== 'string') continue;
      modNames.set(en, zh);
    }
    for (const [en, zh] of Object.entries((modn && modn.tags) || {})) {
      if (en.startsWith('_') || typeof zh !== 'string') continue;
      modTags.set(en, zh);
    }
    keepNames = new Set([...((dict && dict.keepNames) || []), ...((tradeUi && tradeUi.keepEnglish) || [])]);
    statTemplates = (stats && stats.templates) || null;
    // 台服模板把「this Weapon」寫成沒代換的 MartialWeapon 標籤
    if (statTemplates) statTemplates = JSON.parse(JSON.stringify(statTemplates).replace(/MartialWeapon/g, '武器'));
    statTemplatesLower = null;
    if (statTemplates) {
      statTemplatesLower = new Map();
      for (const [k, v] of Object.entries(statTemplates)) {
        const l = k.toLowerCase();
        const arr = statTemplatesLower.get(l);
        if (arr) arr.push(...v); else statTemplatesLower.set(l, v.slice());
      }
    }
    textStats = compileTextStats((stats && stats.textTemplates) || []);
    descMap = new Map();
    for (const [en, zh] of Object.entries((dict && dict.descriptions) || {})) {
      descMap.set(en.replace(/\s+/g, ' ').trim(), zh);
    }
    extraMap = new Map();
    for (const [en, zh] of Object.entries((dict && dict.essenceMods) || {})) {
      extraMap.set(en.replace(/\s+/g, ' ').trim(), zh);
    }
    uiMap = new Map();
    // 優先序:官方 uiAuto < 既有 trade 介面字典 < 手工 trade 標籤(後蓋前)
    for (const [en, zh] of Object.entries((dict && dict.uiAuto) || {})) {
      uiMap.set(en.toLowerCase(), zh);
    }
    for (const [en, zh] of Object.entries(legacyUi || {})) {
      if (typeof zh !== 'string' || en.includes('{')) continue; // {i} 佔位符樣式交給 SITE_PATTERNS
      // 「Asking Price:」之類帶冒號的 key:同時登記去冒號版(label:value 路徑用)
      uiMap.set(en.toLowerCase(), zh);
      const stripped = en.replace(/\s*[:：]\s*$/, '');
      if (stripped !== en) uiMap.set(stripped.toLowerCase(), zh.replace(/\s*[:：]\s*$/, ''));
    }
    leagueMap = new Map();
    for (const [en, zh] of Object.entries((tradeUi && tradeUi.labels) || {})) {
      if (en.startsWith('_')) continue;
      uiMap.set(en.toLowerCase(), zh);
      if (en.startsWith('PoE2 - ')) {
        leagueMap.set(en, zh);
        // pathofexile2.com 的聯盟選單不帶「PoE2 - 」
        if (IS_POE2_SITE) leagueMap.set(en.slice(7), zh.replace(/^PoE2 - /, ''));
      }
    }

    nameMap = new Map();
    const multiWord = [];
    for (const [en, zh] of Object.entries(dict.names || {})) {
      nameMap.set(en, zh);
      if (en.includes(' ') && en.length >= 5) multiWord.push(en);
    }
    // 多字名稱:長的優先,避免短名先吃掉長名的一部分
    multiWord.sort((a, b) => b.length - a.length);
    multiWordLookup = new Map(multiWord.map((en) => [en.toLowerCase(), nameMap.get(en)]));
    if (multiWord.length) {
      const escaped = multiWord.map(escapeRe);
      multiWordRegex = new RegExp('(?<![A-Za-z0-9])(' + escaped.join('|') + ')(?![A-Za-z0-9])', 'gi');
      multiWordFirst = new Set();
      for (const en of multiWord) {
        const m = en.toLowerCase().match(/[a-z0-9']+/);
        if (m) multiWordFirst.add(m[0]);
      }
    }
  }

  function mayContainMultiWord(s) {
    if (!multiWordFirst) return false;
    const tokens = s.toLowerCase().match(/[a-z0-9']+/g);
    if (!tokens) return false;
    for (const t of tokens) if (multiWordFirst.has(t)) return true;
    return false;
  }

  // 英文模板(含 {N})→ { re, order }:逐段 escape 字面、{N} 換成數值捕獲。
  function compileStat(en, ci) {
    const cacheKey = ci ? 'i:' + en : en;
    let cached = statRegexCache.get(cacheKey);
    if (cached !== undefined) return cached;
    let pattern = '';
    let last = 0;
    const order = [];
    const phRe = /\{(\d+)\}/g;
    let pm;
    while ((pm = phRe.exec(en))) {
      pattern += escapeRe(en.slice(last, pm.index)) + '(' + STAT_NUM + ')';
      order.push(Number(pm[1]));
      last = pm.index + pm[0].length;
    }
    pattern += escapeRe(en.slice(last));
    let re = null;
    try { re = new RegExp('^' + pattern + '$', ci ? 'i' : ''); } catch (e) { re = null; }
    cached = re ? { re, order } : null;
    statRegexCache.set(cacheKey, cached);
    return cached;
  }

  function compileTextStats(list) {
    const out = [];
    for (const tpl of list) {
      const textIdx = new Set(tpl.text || []);
      let pattern = '';
      let last = 0;
      const order = [];
      const phRe = /\{(\d+)\}/g;
      let pm;
      while ((pm = phRe.exec(tpl.en))) {
        pattern += escapeRe(tpl.en.slice(last, pm.index));
        const idx = Number(pm[1]);
        const isText = textIdx.has(idx);
        pattern += isText ? '(.+?)' : '(' + STAT_NUM + ')';
        order.push({ idx, isText });
        last = pm.index + pm[0].length;
      }
      pattern += escapeRe(tpl.en.slice(last));
      try { out.push({ re: new RegExp('^' + pattern + '$'), order, zh: tpl.zh }); } catch (e) { /* skip */ }
    }
    return out;
  }

  function translateTextStat(line) {
    if (!textStats) return null;
    for (const ts of textStats) {
      const mt = line.match(ts.re);
      if (!mt) continue;
      const values = {};
      ts.order.forEach((o, k) => {
        let v = mt[k + 1];
        if (o.isText) {
          v = (nameMap && nameMap.get(v)) ||
              translateLine(v.replace(/\s+/g, ' ').trim()) ||
              (uiMap && uiMap.get(v.toLowerCase())) || v;
        }
        values[o.idx] = v;
      });
      const zh = ts.zh.replace(/\{(\d+)\}/g, (_, idx) => (idx in values ? values[idx] : '{' + idx + '}'));
      return panguSpace(zh);
    }
    return null;
  }

  // 中文與數字/英數之間補空白:增加 37% 最大生命
  function panguSpace(s) {
    return s
      .replace(/([一-鿿])([A-Za-z0-9+\-(])/g, '$1 $2')
      .replace(/([A-Za-z0-9%％)\]])([一-鿿])/g, '$1 $2');
  }

  // 進階詞綴資訊徽章:`P1 [1—2]Mystic (Fractured)` → `P1 [1—2]神秘的 (破裂)`。
  // 保留 P#/S# 階級標記與 [範圍];只翻譯詞綴群組名與來源標籤。
  // 名稱不在字典 → 該名稱維持英文;標籤不在字典 → 維持英文;無法解析 → 原字串回傳。
  function translateBadge(suffix) {
    const m = suffix.match(/^([PS]\d+)\s*(\[[^\]]*\])\s*(.*)$/);
    if (!m) return suffix;
    const marker = m[1];
    const range = m[2];
    let rest = m[3];
    let tagZh = '';
    const tm = rest.match(/\s*\(([^()]*)\)\s*$/);
    if (tm) {
      const tag = tm[1];
      tagZh = (modTags && modTags.get(tag)) || tag;
      rest = rest.slice(0, tm.index).trim();
    }
    const name = rest.trim();
    const nameZh = name ? ((modNames && modNames.get(name)) || name) : '';
    let out = marker + ' ' + range + nameZh;
    if (tagZh) out += ' (' + tagZh + ')';
    return panguSpace(out);
  }

  function translateStat(line) {
    if (!statTemplates) return null;
    statNumRe.lastIndex = 0;
    const key = line.replace(statNumRe, '{}');
    // 模板字面「+{0}」(蛇巢「Chain +{0} times」):數字正號屬於模板 → 第二把 key 保留正號再試
    statNumRe.lastIndex = 0;
    const keyPlus = line.replace(statNumRe, (mm) => (mm[0] === '+' ? '+{}' : '{}'));
    const keys = keyPlus === key ? [key] : [key, keyPlus];
    for (const k of keys) {
      let cands = statTemplates[k];
      let ci = false;
      if (!cands && statTemplatesLower) { cands = statTemplatesLower.get(k.toLowerCase()); ci = !!cands; }
      if (!cands) continue;
      for (const cand of cands) {
        const c = compileStat(cand.en, ci);
        if (!c) continue;
        const mt = line.match(c.re);
        if (!mt) continue;
        const values = {};
        c.order.forEach((idx, kk) => { values[idx] = mt[kk + 1]; });
        const zh = cand.zh.replace(/\{(\d+)\}/g, (_, idx) => (idx in values ? values[idx] : '{' + idx + '}'));
        return panguSpace(zh);
      }
    }
    return translateTextStat(line);
  }

  // 整行翻譯:① 站方樣式 ② 整句描述 ③ 詞綴模板 ④「前綴: 詞綴」(符文)⑤ [括號] 內層
  function translateLine(norm) {
    for (const p of SITE_PATTERNS) {
      const pm = norm.match(p.re);
      if (pm) return p.zh(pm);
    }
    if (descMap) {
      const d = descMap.get(norm);
      if (d) return d;
    }
    const s = translateStat(norm);
    if (s) return s;
    // 前綴上限 48 字(精髓「Two Handed Melee Weapon or Crossbow: …」35 字)
    const m = norm.match(/^(.{1,48}?):\s+(.+)$/);
    if (m) {
      // 詞綴部分:精確句(poe2db 精髓詞綴)先於模板(「Allocates a random Notable Passive Skill」會被
      // 「Allocates {0}」半命中;「+20% to Maximum Quality」.csd 沒有)
      const stat = (extraMap && extraMap.get(m[2])) || translateStat(m[2]) || null;
      if (stat) return (translatePrefix(m[1]) || m[1]) + '：' + stat;
      // 「標籤: 純數值」(物品屬性行「Physical Damage: (140-208)-(210-311)」拆成關鍵字 span 時只能在整行層翻)
      if (!/[A-Za-z]/.test(m[2])) {
        const label = translatePrefix(m[1]);
        if (label) return label + '：' + m[2];
      }
    }
    if (extraMap) {
      const x = extraMap.get(norm);
      if (x) return x;
    }
    // 文化前綴 + 類別名(整行不是既有名稱時才組合,免得「Vaal Arc」這類官方名被拆)
    const cp = norm.match(/^(\S+)\s+(.+)$/);
    if (cp && CULTURE_PREFIX[cp[1].toLowerCase()] && !(nameMap && nameMap.has(norm))) {
      const rest = (uiMap && uiMap.get(cp[2].toLowerCase())) || RUNE_PREFIX[cp[2].toLowerCase()] || null;
      if (rest) return CULTURE_PREFIX[cp[1].toLowerCase()] + rest;
    }
    // 符文/隱含詞綴括號:[[ … ]] 或 ⟦ … ⟧(U+27E6/27E7)
    const br = norm.match(/^([\[⟦【〚]+)\s*(.+?)\s*([\]⟧】〛]+)$/);
    if (br) {
      const inner = translateLine(br[2]);
      if (inner) return br[1] + ' ' + inner + ' ' + br[3];
    }
    return null;
  }

  // 詞綴元素(result.js 的地盤)判定:
  //   尚未處理(無 translated)→ 跳過等 result.js;已改寫(zh-done)→ 跳過保留灰色原文;
  //   translated 而無 zh-done = result.js 放棄 → 本引擎接手。
  function statFieldBlocks(el) {
    if (!el.dataset || !el.dataset.field || el.dataset.field.indexOf('stat.') !== 0) return false;
    const cls = el.classList;
    return !cls.contains('translated') || cls.contains('zh-done');
  }

  function shouldSkip(node) {
    let el = node.parentElement;
    while (el) {
      if (SKIP_TAGS.has(el.tagName.toUpperCase())) return true;
      if (el.tagName.toUpperCase() === 'SVG') return true;
      if (el.isContentEditable) return true;
      if (statFieldBlocks(el)) return true;
      if (inSkipContainer(el)) return true;
      el = el.parentElement;
    }
    return false;
  }

  // 截斷字串(表格欄寬不夠以「…」收尾)→ 字典前綴唯一命中才翻
  function lookupTruncated(prefix) {
    if (!prefix || prefix.length < 4) return null;
    const p = prefix.toLowerCase();
    const hits = new Set();
    for (const [k, zh] of uiMap) {
      if (k.startsWith(p)) { hits.add(zh); if (hits.size > 1) return null; }
    }
    if (hits.size === 1) return hits.values().next().value;
    for (const [k, zh] of nameMap) {
      if (k.toLowerCase().startsWith(p)) { hits.add(zh); if (hits.size > 1) return null; }
    }
    return hits.size === 1 ? hits.values().next().value : null;
  }

  // 此節點是否位在「官方保留英文的名稱」整行內(往上最多 3 層比對行文字)
  function inKeptName(node) {
    if (!keepNames || !keepNames.size) return false;
    let el = node.parentElement;
    for (let i = 0; el && i < 3; i++, el = el.parentElement) {
      const t = el.textContent.replace(/\s+/g, ' ').trim();
      if (t.length > 60) return false;
      if (keepNames.has(t) && !(nameMap && nameMap.has(t)) && !(uiMap && uiMap.has(t.toLowerCase()))) return true;
    }
    return false;
  }

  // 物品名組字照遊戲 ClientStrings(繁中):
  //   MagicNamePrefix「{前綴}{底材}」、MagicNameSuffix「{底材} {後綴}」、MagicNamePrefixSuffix「{前綴}{後綴}{底材}」
  //   RareNameFormat2Words「{前字}{後字}」(後字的中文本身帶前導空白)
  function setAffixNames(affix) {
    const m = (o) => new Map(Object.entries(o || {}));
    affixNames = affix && affix.magicPrefix ? {
      magicPrefix: m(affix.magicPrefix), magicSuffix: m(affix.magicSuffix),
      rarePrefix: m(affix.rarePrefix), rareSuffix: m(affix.rareSuffix),
    } : null;
  }

  function translateItemName(s) {
    if (!affixNames || !nameMap || s.length > 80) return null;
    const w = s.split(' ');
    if (w.length < 2) return null;
    const A = affixNames;
    // 稀有:前字 + 後字,兩邊都要在隨機名字表
    for (let k = 1; k < w.length; k++) {
      const pre = A.rarePrefix.get(w.slice(0, k).join(' '));
      const suf = pre && A.rareSuffix.get(w.slice(k).join(' '));
      if (suf) return pre + suf;
    }
    // 魔法:底材要是已知名稱,前後綴至少一個,且都在詞綴名稱表
    for (let p = 0; p <= Math.min(3, w.length - 1); p++) {
      const pre = p ? A.magicPrefix.get(w.slice(0, p).join(' ')) : '';
      if (p && !pre) continue;
      for (let q = w.length; q > p; q--) {
        if (!p && q === w.length) continue;
        const suf = q < w.length ? A.magicSuffix.get(w.slice(q).join(' ')) : '';
        if (q < w.length && !suf) continue;
        const base = nameMap.get(w.slice(p, q).join(' '));
        if (!base) continue;
        if (pre && suf) return pre + suf + base;
        return pre ? pre + base : base + ' ' + suf;
      }
    }
    return null;
  }

  // 翻譯單一文字節點。replace 的替換值一律用函式回傳,避免譯文含 $ 被當特殊樣式。
  function translateTextNode(node) {
    const raw = node.nodeValue;
    if (!raw) return false;
    const trimmed = raw.trim();
    if (!trimmed) return false;
    if (!/[A-Za-z]/.test(trimmed)) return false;
    // 已含中文 → 官方資料已翻、或刻意的「中文 (English)」雙語標註,不再動它
    if (CJK_RE.test(trimmed)) return false;

    let kept = null;
    const isKept = () => (kept === null ? (kept = inKeptName(node)) : kept);

    // 0) 進階詞綴資訊徽章(獨立文字節點):`P1 [1—2]Mystic (Fractured)`
    if (/^[PS]\d+\s*\[[\d—–\-]+\]/.test(trimmed)) {
      const badge = translateBadge(trimmed);
      if (badge !== trimmed) {
        if (isKept()) return false;
        setNodeValue(node, raw.replace(trimmed, () => badge));
        return true;
      }
    }

    // 1) UI 標籤:整個節點精確比對(大小寫無關)
    const ui = uiMap.get(trimmed.toLowerCase());
    if (ui) {
      if (isKept()) return false;
      setNodeValue(node, raw.replace(trimmed, () => ui));
      return true;
    }

    // 2) 名稱:整個節點精確比對
    const exact = nameMap.get(trimmed);
    if (exact) {
      if (isKept()) return false;
      setNodeValue(node, raw.replace(trimmed, () => exact));
      return true;
    }

    // 2b) 給予技能的連結文字「Level 5 Shadowstep」,照 result.js 的寫法留 Level、換技能名
    const lv = trimmed.match(/^(Level \d+ )(.+)$/);
    if (lv && nameMap.get(lv[2])) {
      if (isKept()) return false;
      setNodeValue(node, raw.replace(trimmed, () => lv[1] + nameMap.get(lv[2])));
      return true;
    }

    // 2a) 魔法/稀有物品名:「前綴 底材 後綴」或「隨機前字 後字」
    const itemName = translateItemName(trimmed);
    if (itemName) {
      if (isKept()) return false;
      setNodeValue(node, raw.replace(trimmed, () => itemName));
      return true;
    }

    // 2b) 截斷字串(結尾省略號)
    if (/(\.\.\.|…)$/.test(trimmed)) {
      const z = lookupTruncated(trimmed.replace(/(\.\.\.|…)$/, '').trim());
      if (z && !isKept()) {
        setNodeValue(node, raw.replace(trimmed, () => z));
        return true;
      }
    }

    // 3) 詞綴/屬性敘述/整句描述/站方樣式:整行比對
    const line = translateLine(trimmed.replace(/\s+/g, ' '));
    if (line) {
      setNodeValue(node, raw.replace(trimmed, () => line));
      return true;
    }

    // 3b) UI「標籤:值」(Item Level: 81 / Requires: Level 60):標籤須在字典,值翻屬性縮寫
    const cm = trimmed.match(/^([A-Za-z][A-Za-z .'/()-]{0,32}?)\s*([:：])\s*(.*)$/);
    if (cm) {
      const labelZh = uiMap.get(cm[1].toLowerCase());
      if (labelZh) {
        const restRaw = cm[3];
        let rest = '';
        if (restRaw) {
          rest = translateAttrAbbr(restRaw);
          const restUi = uiMap.get(rest.trim().toLowerCase());
          if (restUi) {
            rest = restUi;
          } else if (multiWordRegex && mayContainMultiWord(rest)) {
            multiWordRegex.lastIndex = 0;
            rest = rest.replace(multiWordRegex, (m2) => multiWordLookup.get(m2.toLowerCase()) || m2);
          }
        }
        const out = restRaw ? labelZh + '：' + rest : labelZh + cm[2];
        setNodeValue(node, raw.replace(trimmed, () => out));
        return true;
      }
    }

    // 3c) 屬性需求縮寫:「數字 + Str/Dex/Int」
    if (/\d\s+(?:Str|Dex|Int)\b/i.test(trimmed)) {
      const out = translateAttrAbbr(trimmed);
      if (out !== trimmed) {
        setNodeValue(node, raw.replace(trimmed, () => out));
        return true;
      }
    }

    // 4) 多字名稱:子字串替換(如價格列的通貨名);先做便宜首詞預過濾
    if (multiWordRegex && mayContainMultiWord(trimmed)) {
      multiWordRegex.lastIndex = 0;
      if (isKept()) return false;
      const out = raw.replace(multiWordRegex, (m2) => multiWordLookup.get(m2.toLowerCase()) || m2);
      if (out !== raw) {
        setNodeValue(node, out);
        return true;
      }
    }
    return false;
  }

  const BLOCK_SEL = 'div,p,ul,ol,li,table,thead,tbody,tr,td,th,section,article,header,footer,nav,h1,h2,h3,h4,h5,h6,hr,form,button';

  function depth(el) {
    let d = 0;
    for (let p = el.parentElement; p; p = p.parentElement) d++;
    return d;
  }

  // 收集元素子樹內所有文字節點(整行合併用),排除媒體元素內部
  function lineTextNodes(el) {
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const out = [];
    let n;
    while ((n = tw.nextNode())) {
      let inMedia = false;
      for (let p = n.parentElement; p && p !== el; p = p.parentElement) {
        const tag = p.tagName.toUpperCase();
        if (tag === 'SVG' || tag === 'CANVAS' || tag === 'PICTURE' || tag === 'VIDEO') { inMedia = true; break; }
      }
      if (!inMedia) out.push(n);
    }
    return out;
  }

  // 行文字(整行比對用):文字節點串接、<br> 視為空白、媒體元素內部略過
  function lineText(el) {
    let s = '';
    const visit = (n) => {
      if (n.nodeType === 3) { s += n.nodeValue; return; }
      if (n.nodeType !== 1) return;
      const tag = n.tagName.toUpperCase();
      if (tag === 'BR') { s += ' '; return; }
      if (tag === 'SVG' || tag === 'CANVAS' || tag === 'PICTURE' || tag === 'VIDEO') return;
      for (let c = n.firstChild; c; c = c.nextSibling) visit(c);
    };
    for (let c = el.firstChild; c; c = c.nextSibling) visit(c);
    return s.replace(/\s+/g, ' ').trim();
  }

  const INTERACTIVE_SEL = 'a,button,[data-tooltip-trigger]';

  function lookupTerm(en) {
    let zh = (nameMap && nameMap.get(en)) || (uiMap && uiMap.get(en.toLowerCase()));
    if (zh) return zh;
    const sing = en.replace(/ies$/i, 'y').replace(/s$/i, '');
    if (sing !== en) {
      zh = (nameMap && nameMap.get(sing)) || (uiMap && uiMap.get(sing.toLowerCase()));
      if (zh) return zh;
    }
    return translateLine(en);
  }

  // 多觸發詞行的「分配」:整行中文已知,把各觸發詞(連結/按鈕)的中文分段寫回,
  // 讓互動元素保有自己的文字(hover/點擊不失效)。定位不了 → 回傳 false。
  function distributeLine(nodes, zh, triggerEls) {
    const tset = new Set(triggerEls);
    const ownerOf = (n) => {
      for (let p = n.parentElement; p; p = p.parentElement) if (tset.has(p)) return p;
      return null;
    };
    const groups = [];
    for (const n of nodes) {
      const o = ownerOf(n);
      const last = groups[groups.length - 1];
      if (last && last.trigger === o) last.nodes.push(n);
      else groups.push({ trigger: o, nodes: [n], text: null, start: -1, end: -1 });
    }
    let pos = 0;
    for (const g of groups) {
      if (!g.trigger) continue;
      const en = g.nodes.map((n) => n.nodeValue).join('').replace(/\s+/g, ' ').trim();
      if (!en) { g.text = ''; g.start = g.end = pos; continue; }
      const term = lookupTerm(en);
      if (!term) return false;
      const idx = zh.indexOf(term, pos);
      if (idx === -1) return false;
      g.text = term; g.start = idx; g.end = idx + term.length;
      pos = g.end;
    }
    let cursor = 0;
    let prev = null;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (g.trigger) {
        const gap = zh.slice(cursor, g.start);
        if (gap) { if (prev) prev.text += gap; else g.text = gap + g.text; }
        cursor = g.end;
      } else {
        let next = zh.length;
        for (let j = i + 1; j < groups.length; j++) if (groups[j].trigger) { next = groups[j].start; break; }
        g.text = zh.slice(cursor, next);
        cursor = next;
      }
      prev = g;
    }
    if (cursor < zh.length && prev) prev.text += zh.slice(cursor);
    for (const g of groups) {
      let first = true;
      for (const n of g.nodes) {
        if (first) { setNodeValue(n, g.text); first = false; }
        else if (n.nodeValue && n.nodeValue.trim()) setNodeValue(n, '');
        processed.add(n);
      }
    }
    return true;
  }

  // 整行譯文寫進單一節點(其餘清空),元素骨架原地保留
  function writeWhole(nodes, zh, target) {
    if (!target) {
      for (const n of nodes) if (n.nodeValue && n.nodeValue.trim()) { target = n; break; }
    }
    if (!target) return false;
    setNodeValue(target, zh);
    processed.add(target);
    for (const n of nodes) {
      if (n === target) continue;
      if (n.nodeValue && n.nodeValue.trim()) setNodeValue(n, '');
      processed.add(n);
    }
    return true;
  }

  // 詞綴/屬性整行:一行被拆成多個節點(數值是獨立 span)時,在「整行容器」層級
  // 取英文全文比對模板,命中就把完整中文寫進該行第一個有字的文字節點。
  function statLinePass(root) {
    if (!statTemplates) return;
    // 重掃根節點本身已位於搜尋介面禁區內(下拉選單內部的局部變動)→ 整批跳過
    if (root.nodeType === 1 && root.closest && root.closest(SKIP_CONTAINER_SEL)) return;
    const els = [];
    if (root.nodeType === 1 && !SKIP_TAGS.has(root.tagName.toUpperCase())) els.push(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode(el) {
        if (el.__p2tTx) return NodeFilter.FILTER_REJECT;
        if (SKIP_TAGS.has(el.tagName.toUpperCase())) return NodeFilter.FILTER_REJECT;
        if (statFieldBlocks(el)) return NodeFilter.FILTER_REJECT;
        if (inSkipContainer(el)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let e;
    while ((e = walker.nextNode())) els.push(e);
    els.sort((a, b) => depth(b) - depth(a)); // 最深(最內層的行)優先
    for (const el of els) {
      if (el.__p2tTx || !el.isConnected) continue;
      if (el.childElementCount === 0) continue;  // 單一文字節點的行 → 交給 translateTextNode
      if (el.querySelector(BLOCK_SEL)) continue; // 含區塊子元素 → 不是單行
      // 協調契約: 未處理的詞綴 span 先讓 result.js。容器內若含尚未標 translated 的
      // [data-field^="stat."] span,表示 result.js 尚未接手(或還在 100ms debounce),
      // 此時整行 join 會把詞綴本體與徽章壓成單一節點、破壞灰底原文樣式 → 先跳過。
      // span 本身被上方 walker 的 statFieldBlocks 濾除,此檢查專為「父層行容器」而設;
      // result.js 補上 class 後 MutationObserver 監看 class 會重觸,此行屆時再訪。
      if (el.querySelector('[data-field^="stat."]:not(.translated)')) continue;
      const nodes = lineTextNodes(el);
      const norm = lineText(el);
      if (!norm || !/[A-Za-z]/.test(norm)) continue;
      if (CJK_RE.test(norm)) continue; // 行內已含中文 → 已翻譯或雙語標註,不動
      // 單一詞的多節點小容器(藥劑屬性行把每個字包成 <span><span>Life</span> </span>)→ 不在這層翻,
      // 否則深層先把 Life→生命,外層整行「Recovers 920 生命 over 3 Seconds」對不上模板
      if (!/\s/.test(norm)) continue;
      // 進階詞綴資訊徽章(如 `S1 [5—10]of Unmaking`)被 lineTextNodes 併入整行 →
      // 前段詞綴本體翻不出來。只在階級標記(P#/S# [範圍])上嚴格切分,徽章維持英文。
      const advMatch = norm.match(/\s*([PS]\d+\s*\[\d+(?:\s*[—–-]\s*\d+)?\].*)$/);
      const clean = advMatch ? norm.slice(0, advMatch.index).trim() : norm;
      const suffix = advMatch ? advMatch[1] : '';
      let zh = translateLine(clean) || (nameMap && nameMap.get(clean)) ||
               (uiMap && uiMap.get(clean.toLowerCase())) || null;
      // suffix 仍須切離(讓 clean 能命中模板),但徽章在壓平後只是雜訊、舊樣式從不顯示
      // → 只寫回中文本體,不再回貼 translateBadge(suffix)。standalone 徽章節點另有處理。
      if (zh) {
        const triggers = el.querySelectorAll(INTERACTIVE_SEL);
        let done = false;
        if (triggers.length) done = distributeLine(nodes, zh, triggers);
        if (!done && triggers.length === 1 && norm.length <= 40) {
          let target = null;
          for (const n of nodes) {
            if (n.nodeValue && n.nodeValue.trim() && triggers[0].contains(n)) { target = n; break; }
          }
          if (target) done = writeWhole(nodes, zh, target);
        }
        if (!done) done = writeWhole(nodes, zh, null);
        if (!done) continue;
        el.__p2tTx = true;
      }
    }
  }

  // 顯示屬性(title / placeholder / aria-label / alt)
  const ATTR_LIST = ['title', 'placeholder', 'aria-label', 'alt'];
  const ATTR_SEL = '[title],[placeholder],[aria-label],[alt]';
  function translateElAttrs(el) {
    if (el.closest && el.closest(SKIP_CONTAINER_SEL)) return;
    for (const a of ATTR_LIST) {
      const v = el.getAttribute(a);
      if (!v || !/[A-Za-z]/.test(v) || CJK_RE.test(v)) continue;
      if (el.__p2tAttrDone && el.__p2tAttrDone[a]) continue;
      const t = v.replace(/\s+/g, ' ').trim();
      const zh = uiMap.get(t.toLowerCase()) || nameMap.get(t) || translateLine(t);
      if (zh && zh !== v) {
        el.setAttribute(a, zh);
        if (!el.__p2tAttrSet) el.__p2tAttrSet = {};
        el.__p2tAttrSet[a] = zh;
        if (!el.__p2tAttrDone) el.__p2tAttrDone = {};
        el.__p2tAttrDone[a] = true;
      }
    }
  }
  function translateAttrs(root) {
    if (!root.querySelectorAll) return;
    if (root.nodeType === 1 && root.matches && root.matches(ATTR_SEL)) translateElAttrs(root);
    for (const el of root.querySelectorAll(ATTR_SEL)) translateElAttrs(el);
  }

  // 聯盟選單在 vue-multiselect 禁區裡,上面的流程都不碰;這裡只換整串完全相同的聯盟名。
  // 換的是文字節點本身,Vue 切聯盟時改 nodeValue → characterData 觸發重掃 → 再換一次。
  function leaguePass() {
    if (!leagueMap || !leagueMap.size) return;
    for (const el of document.querySelectorAll('.multiselect__single, .multiselect__option span')) {
      // Vue 3 在文字前後各留一個空字串錨點,所以逐一看直屬文字節點
      for (const n of el.childNodes) {
        if (n.nodeType !== 3) continue;
        const zh = leagueMap.get(n.nodeValue.trim());
        if (zh) { n.__p2tSet = zh; n.nodeValue = zh; }
      }
    }
  }

  // pathofexile2.com 不能切網站語系(見 inject.js),網站自己的介面字(按鈕、標題、提示)就照
  // 舊站官方中文目錄(json/site-ui.zh_TW.json)整句換掉。只認整句完全相同(可帶「+ 」前綴),
  // 搜尋禁區裡也做;下拉選單的選項清單(上千條詞綴)不碰。舊站由網站自己翻,不跑這段。
  const IS_POE2_SITE = typeof location !== 'undefined' && /(^|\.)pathofexile2\.com$/.test(location.hostname);
  let siteUi = null;
  function setSiteUi(labels) { siteUi = labels ? new Map(Object.entries(labels)) : null; }
  function siteZh(s) {
    const t = s.replace(/\s+/g, ' ').trim();
    if (siteUi.has(t)) return siteUi.get(t);
    const plus = t.match(/^\+\s*(.+)$/);
    if (plus && siteUi.has(plus[1])) return '+ ' + siteUi.get(plus[1]);
    for (const p of SITE_PATTERNS) {
      const m = t.match(p.re);
      if (m) return p.zh(m);
    }
    return null;
  }
  const OPTION_LIST = 'multiselect__content-wrapper';
  function sitePass(root) {
    if (!siteUi || !root || root.nodeType !== 1) return;
    if (root.closest('.' + OPTION_LIST)) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 1) {
          return (SKIP_TAGS.has(n.tagName.toUpperCase()) || n.classList.contains(OPTION_LIST))
            ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        }
        return /[A-Za-z]/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    let n;
    while ((n = walker.nextNode())) {
      const zh = siteZh(n.nodeValue);
      if (zh) setNodeValue(n, zh);
    }
    const els = [...root.querySelectorAll(ATTR_SEL)];
    if (root.matches(ATTR_SEL)) els.push(root);
    for (const el of els) {
      for (const a of ATTR_LIST) {
        const v = el.getAttribute(a);
        const zh = v && /[A-Za-z]/.test(v) && siteZh(v);
        if (!zh) continue;
        el.setAttribute(a, zh);
        if (!el.__p2tAttrSet) el.__p2tAttrSet = {};
        el.__p2tAttrSet[a] = zh;
      }
    }
  }

  function walk(root) {
    if (!uiMap) return;
    leaguePass();
    root = root || document.body;
    if (!root) return;
    sitePass(root);
    statLinePass(root);
    translateAttrs(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (processed.has(node)) return NodeFilter.FILTER_REJECT;
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (shouldSkip(node)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) nodes.push(n);
    for (const node of nodes) {
      translateTextNode(node);
      processed.add(node);
    }
    addEnglishLines();
  }

  // result.js 對不到台服的詞綴(1.0 新詞綴)交給本引擎翻,翻好後照 result.js 的樣子補一行灰色英文
  function addEnglishLines() {
    for (const el of document.querySelectorAll('[data-p2t-en]:not(.zh-done)')) {
      if (!CJK_RE.test(el.textContent)) continue;
      const en = document.createElement('div');
      en.style.cssText = 'color: #83838d;font-size: 12px;';
      en.textContent = el.dataset.p2tEn;
      el.classList.add('zh-done');
      el.appendChild(en);
    }
  }

  // SPA:MutationObserver + idle debounce 重掃變動的子樹
  const pendingRoots = new Set();
  let scheduled = false;
  function schedule(target) {
    pendingRoots.add(target || document.body);
    if (scheduled) return;
    scheduled = true;
    const run = () => {
      scheduled = false;
      let roots = Array.from(pendingRoots);
      pendingRoots.clear();
      if (!document.body) return;
      if (roots.length > 24 || roots.indexOf(document.body) !== -1) {
        walk(document.body);
        return;
      }
      roots = roots.filter((r) => r && r.isConnected);
      roots = roots.filter((r) => !roots.some((o) => o !== r && o.contains && o.contains(r)));
      for (const r of roots) walk(r);
    };
    if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 500 });
    else setTimeout(run, 100);
  }

  function resetTxAncestor(node) {
    for (let a = node && node.parentElement; a; a = a.parentElement) {
      if (a.__p2tTx) { a.__p2tTx = false; return; }
    }
    if (node && node.nodeType === 1 && node.__p2tTx) node.__p2tTx = false;
  }

  function startObserver() {
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'characterData') {
          const n = m.target;
          // 自我寫入回音 → 忽略,避免自我循環重掃
          if (n.__p2tSet !== undefined && n.nodeValue === n.__p2tSet) continue;
          n.__p2tSet = undefined;
          processed.delete(n);
          resetTxAncestor(n);
          schedule(n.parentElement || n.parentNode);
        } else if (m.type === 'attributes') {
          const el = m.target;
          const a = m.attributeName;
          if (a === 'class') {
            // result.js 標記 translated / zh-done → 重掃該元素(它放棄的詞綴輪到本引擎)
            schedule(el);
            continue;
          }
          if (el.__p2tAttrSet && el.__p2tAttrSet[a] === el.getAttribute(a)) continue; // 回音
          if (el.__p2tAttrDone) delete el.__p2tAttrDone[a];
          schedule(el);
        } else if (m.addedNodes.length) {
          if (m.target && m.target.__p2tTx) m.target.__p2tTx = false;
          resetTxAncestor(m.target);
          schedule(m.target);
        }
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...ATTR_LIST, 'class'],
    });
  }

  function loadJson(file) {
    return fetch(chrome.runtime.getURL(file)).then((r) => r.json()).catch(() => null);
  }

  async function init() {
    try {
      const { language } = await chrome.storage.local.get('language');
      if (language !== 'zh_tw') return; // 只在台服繁中模式啟用(字典為 zh_TW)
      const [dict, stats, tradeUi, legacyUi, modn, affix] = await Promise.all([
        loadJson('data/dict.json'),
        loadJson('data/stat-templates.json'),
        loadJson('json/ui-labels.trade.json'),
        loadJson('json/translate.zh_TW.json'),
        loadJson('json/mod-names.zh_TW.json'),
        loadJson('json/item-affix-names.zh_TW.json'),
      ]);
      if (!dict || !dict.names) return;
      buildIndexes(dict, tradeUi, legacyUi, stats, modn);
      if (IS_POE2_SITE) {
        const site = await loadJson('json/site-ui.zh_TW.json');
        setSiteUi(site && site.labels);
      }
      setAffixNames(affix);
      walk(document.body);
      startObserver();
      console.log(
        '[POE2 Trade zh] 引擎已載入:名稱 ' + Object.keys(dict.names || {}).length +
        ' 筆、詞綴模板 ' + ((stats && stats.count) || 0) + ' 筆'
      );
    } catch (e) {
      console.error('[POE2 Trade zh] 引擎初始化失敗:', e);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

}).call(window, chromeShim, p2tFetch);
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
