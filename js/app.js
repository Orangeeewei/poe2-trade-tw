// app.js — document_start 內容腳本
// 1. 把翻譯資料(background.js 組好的 translation)寫進 localStorage 的 lscache-trade2* key
// 2. 注入頁面層腳本:inject.js(攔截 /api/trade2/data/* 請求直接回傳翻譯資料)、
//    copy-en.js(複製物品一律英文,給 PoB 用)、translate.zh_TW.js(介面字典 __)

const LS_KEYS = { items: 'lscache-trade2items', stats: 'lscache-trade2stats', static: 'lscache-trade2data', filters: 'lscache-trade2filters' }
const READY_EVENT = 'p2t-data-ready'
const LOG = '[POE2 Trade zh]'

// 通知 inject.js 資料已就緒(或確定沒有資料可寫,別再等)
let notifyReady = () => {
  try { document.documentElement.setAttribute('data-p2t-ready', '1') } catch (e) { /* ignore */ }
  try { document.dispatchEvent(new CustomEvent(READY_EVENT)) } catch (e) { /* ignore */ }
}

let hasAllKeys = () => {
  try {
    return Object.keys(LS_KEYS).every((k) => !!localStorage.getItem(LS_KEYS[k]))
  } catch (e) {
    return false
  }
}

let translationValid = (t) =>
  !!t && !!t.items && !!t.items.result && !!t.stats && !!t.stats.result &&
  !!t.static && !!t.static.result && !!t.filters && !!t.filters.result

// 把 translation 寫進 localStorage。全部成功才回 true;任一筆失敗(多半是 quota)回 false,
// 呼叫端不得更新 local-updated,下次載入會再試。
let writeTranslation = (translation) => {
  let ok = true
  Object.keys(LS_KEYS).forEach((k) => {
    try {
      localStorage.setItem(LS_KEYS[k], JSON.stringify(translation[k].result))
      localStorage.removeItem(LS_KEYS[k] + '-cacheexpiration')
    } catch (e) {
      ok = false
      console.warn(LOG, '寫入', LS_KEYS[k], '失敗:', e && e.message)
    }
  })
  // 網站若改用其他 lscache-trade2* key 快取英文資料,一併清掉,強迫它重抓(重抓會被 inject.js 攔下回傳中文)
  try {
    let known = new Set(Object.keys(LS_KEYS).flatMap((k) => [LS_KEYS[k], LS_KEYS[k] + '-cacheexpiration']))
    for (let i = localStorage.length - 1; i >= 0; i--) {
      let key = localStorage.key(i)
      // pathofexile2.com/trade 用 lscache-trade<items|stats|…> 快取
      if (key && !known.has(key) && /^lscache-trade(2|items|stats|data|static|filters)/.test(key)) localStorage.removeItem(key)
    }
  } catch (e) { /* ignore */ }
  return ok
}

let main = () => {
  // inject.js / copy-en.js / translate.zh_TW.js 由 manifest 以 world: MAIN 在 document_start 直接載入。
  // 以前用 <script src> 注入是非同步的,停用快取時會輸給網站自己的程式,搜尋介面整片退回英文。
  // inject.js 要從頁面層抓擴充內的介面字典,這裡告訴它擴充的網址。
  try { document.documentElement.setAttribute('data-p2t-base', chrome.runtime.getURL('')) } catch (e) { /* ignore */ }

  chrome.storage.local.get(['updated', 'language'], ({ updated, language }) => {
    // 給 inject.js 下次載入時同步判斷要不要把網站介面切成中文
    try { localStorage['p2t-lang'] = language || 'zh_tw' } catch (e) { /* ignore */ }
    let localUpdated = 0
    try { localUpdated = +(localStorage['local-updated'] || 0) } catch (e) { /* ignore */ }
    // 資料有更新,或 key 被清掉(網站清快取/使用者清站台資料)→ 重寫
    if (!(+updated > localUpdated) && hasAllKeys()) {
      notifyReady()
      return
    }
    chrome.storage.local.get(['translation'], ({ translation }) => {
      if (!translationValid(translation)) {
        console.warn(LOG, '翻譯資料不完整,略過寫入(請到擴充功能重選語言)')
        notifyReady()
        return
      }
      if (writeTranslation(translation)) {
        try { localStorage['local-updated'] = String(+updated || +new Date()) } catch (e) { /* ignore */ }
      }
      notifyReady()
      translation = null
    })
  })
}

if (location.hash === '#p2t-reload') {
  try { chrome.runtime.sendMessage({ type: 'p2t-dev-reload' }).catch(() => {}) } catch (e) { /* ignore */ }
}
main()
