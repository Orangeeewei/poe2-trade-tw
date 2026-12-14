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
