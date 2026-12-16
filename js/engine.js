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
