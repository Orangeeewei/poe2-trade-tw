// 翻譯資料的組法版本:組法改了(例如道具名稱改用 dict.json 對照)就 +1,
// refreshCacheIfStale 看到存的版本不同會重組一次,不必等 24 小時快取過期。
const TRANSLATION_BUILD = 3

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

let changeLanguage = async (language) => {
  if (language === 'us') {
    getCacheData(language).then(({ items, stats, static, filters }) => {
      chrome.storage.local.set({
        translation: { items, stats, static, filters },
        status: 'done',
        updated: +new Date(),
        translationBuild: TRANSLATION_BUILD,
      })
    })
  }
  if (language === 'zh_tw') {
    getCacheData('us').then(async ({ items, stats, static, filters }) => {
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
      getCacheData('zh_tw').then(({ stats: zh_stats, static: zh_static, filters: zh_filters }) => {
        // items
        let itemStats = translateItems(items, dictNames, translate)
        console.log('[POE2 Trade zh] 道具名稱翻譯', itemStats.translated + '/' + itemStats.total)
        // stats
        let translate_stat = {}
        zh_stats.result.forEach((category) => {
          category.entries.forEach((item) => {
            translate_stat[item.id] = item.text
          })
        })
        stats.result.forEach((category) => {
          category.entries.forEach((item) => {
            let haveTranslate = translate_stat[item.id]
            if (!!haveTranslate) {
              item.text = haveTranslate + ' (' + item.text + ')'
            }
          })
        })
        // filter
        filters = zh_filters;
        // static
        let translate_static = {}
        let translate_label = {}
        Object.keys(zh_static.result).forEach((objectKey) => {
          // 3.9 hotfix
          let rowData = zh_static.result[objectKey]
          if (!!rowData.entries) {
            translate_label[objectKey] = rowData.label
            rowData = rowData.entries
          }
          rowData.forEach((item) => {
            translate_static[item.id] = item.text
          })
        })
        Object.keys(static.result).forEach((objectKey) => {
          // 3.9 hotfix
          let rowData = static.result[objectKey]
          if (!!rowData.entries) {
            rowData.label = translate_label[objectKey]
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
          translation: { items, stats, static, passivesNotable, filters },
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
    let us_url = 'https://www.pathofexile.com/api/trade2/data/'
    let items = await fetch(`${us_url}items`).then((res) => res.json())
    let stats = await fetch(`${us_url}stats`).then((res) => res.json())
    let static = await fetch(`${us_url}static`).then((res) => res.json())
    let filters = await fetch(`${us_url}filters`).then((res) => res.json())
    // cachedAt:getCacheData 判斷過期(超過 24 小時或缺此欄位)用
    let data = { items, stats, static, filters, cachedAt: +new Date() }
    chrome.storage.local.set({ cache_us: data })
    return data
  },
  async zh_tw() {
    let us_url = 'https://pathofexile.tw/api/trade2/data/'
    try {
      let stats = await fetch(`${us_url}stats`).then((res) => res.json())
      let static = await fetch(`${us_url}static`).then((res) => res.json())
      let filters = await fetch(`${us_url}filters`).then((res) => res.json())
      // cachedAt:getCacheData 判斷過期(超過 24 小時或缺此欄位)用
      let data = { stats, static, filters, cachedAt: +new Date() }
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
})
