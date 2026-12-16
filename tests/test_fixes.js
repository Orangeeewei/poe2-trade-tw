'use strict';
const fs = require('fs');
const PROJ = require('path').join(__dirname, '..'); // 由檔案位置推導(WSL/Windows 皆可)

let pass = 0, fail = 0;
function check(name, got, want) {
  const ok = got === want;
  console.log((ok ? 'PASS ' : 'FAIL ') + name);
  if (!ok) { console.log('   want: ' + JSON.stringify(want)); console.log('   got : ' + JSON.stringify(got)); fail++; }
  else pass++;
}
function checkTrue(name, cond) { check(name, !!cond, true); }

/* =========================================================================
 * PART B — engine.js statLinePass advanced-mod-info suffix strip
 * Load the REAL engine.js module, build indexes from the REAL data/*.json,
 * exercise the string-level pipeline (suffix strip + translateLine).
 * ========================================================================= */
console.log('=== PART B: engine.js advanced-mod-info suffix strip (real engine.js) ===');

let src = fs.readFileSync(PROJ + '/js/engine.js', 'utf8');
src = src.replace(
  /if \(document\.readyState === 'loading'\) \{[\s\S]*?\n  \}\n\}\)\(\);\s*$/,
  'Object.assign(__hook, { buildIndexes, translateTextNode, translateLine, translateBadge, setAffixNames, translateItemName, setSiteUi, siteZh });\n})();'
);
if (!/Object\.assign\(__hook/.test(src)) { console.log('FAIL could not inject hook into engine.js'); fail++; }
const hook = {};
new Function('__hook', src)(hook);

const dict = JSON.parse(fs.readFileSync(PROJ + '/data/dict.json', 'utf8'));
const stats = JSON.parse(fs.readFileSync(PROJ + '/data/stat-templates.json', 'utf8'));
const tradeUi = JSON.parse(fs.readFileSync(PROJ + '/json/ui-labels.trade.json', 'utf8'));
const legacyUi = JSON.parse(fs.readFileSync(PROJ + '/json/translate.zh_TW.json', 'utf8'));
const modn = JSON.parse(fs.readFileSync(PROJ + '/json/mod-names.zh_TW.json', 'utf8'));
hook.buildIndexes(dict, tradeUi, legacyUi, stats, modn);

// 魔法/稀有物品名(json/item-affix-names.zh_TW.json,組字照 ClientStrings)
{
  hook.setAffixNames(JSON.parse(fs.readFileSync(PROJ + '/json/item-affix-names.zh_TW.json', 'utf8')));
  const bow = dict.names['Cultist Bow'] || null;
  checkTrue('Cultist Bow 在名稱字典', bow);
  check('魔法 前綴+後綴 → 前綴後綴底材', hook.translateItemName('Crackling Cultist Bow of the Panther'), '劈哩啪啦的豹之' + bow);
  check('魔法 只有前綴 → 前綴底材', hook.translateItemName('Crackling Cultist Bow'), '劈哩啪啦的' + bow);
  check('魔法 只有後綴 → 底材 後綴', hook.translateItemName('Cultist Bow of the Panther'), bow + ' 豹之');
  check('稀有隨機名', hook.translateItemName('Tranquil Urge'), '寧靜 迅步');
  check('只有底材不當魔法名', hook.translateItemName('Cultist Bow'), null);
  check('不認得的字不動', hook.translateItemName('Crackling Banana of the Panther'), null);
  check('物件內建屬性名不誤判', hook.translateItemName('constructor toString'), null);
}

// pathofexile2.com 網站介面字(json/site-ui.zh_TW.json,官方 zh_TW 目錄)
{
  hook.setSiteUi(JSON.parse(fs.readFileSync(PROJ + '/json/site-ui.zh_TW.json', 'utf8')).labels);
  check('整句:Show Filters', hook.siteZh('Show Filters'), '顯示篩選');
  check('前後空白不影響', hook.siteZh('  Search \n'), '搜尋');
  check('「+ 」前綴照舊站寫法', hook.siteZh('+ Add Stat Filter'), '+ 新增數值過濾');
  check('結果數(符合數帶 +)', hook.siteZh('Showing 100 results (10000+ matched)'), '顯示 100 筆結果 (10000+ 筆符合)');
  check('結果數(一般)', hook.siteZh('Showing 20 results (1,234 matched)'), '顯示 20 筆結果 (1,234 筆符合)');
  check('只認整句,不翻片段', hook.siteZh('Search Items for sale'), null);
  check('不認得的字不動', hook.siteZh('Full release'), null);
}

// EXACT regex + strip logic as edited into engine.js statLinePass
const ADV_RE = /\s*([PS]\d+\s*\[\d+(?:\s*[—–-]\s*\d+)?\].*)$/;
const CJK = /[一-鿿]/;
function statLineStrip(norm) {
  // mirror the statLinePass guards + new suffix strip at string level
  if (!norm || !/[A-Za-z]/.test(norm)) return { skipped: 'no-latin' };
  if (CJK.test(norm)) return { skipped: 'cjk' };
  const m = norm.match(ADV_RE);
  const clean = m ? norm.slice(0, m.index).trim() : norm;
  const suffix = m ? m[1] : '';
  // fix B: suffix still DETACHED so clean matches templates, but engine now writes
  // the translated body ONLY — the badge suffix is dropped from the flattened line.
  let zh = hook.translateLine(clean);
  return { clean, suffix, zh };
}

const cases = [
  { in: 'Small Passive Skills in Radius also grant 2% increased Spell DamageP1 [1—2]Mystic (Fractured)',
    suffix: 'P1 [1—2]Mystic (Fractured)' },
  { in: 'Notable Passive Skills in Radius also grant 7% increased Critical Hit ChanceS1 [3—7]of Annihilation',
    suffix: 'S1 [3—7]of Annihilation' },
  { in: 'Notable Passive Skills in Radius also grant 10% increased Critical Spell Damage BonusS1 [5—10]of Unmaking (Fractured)',
    suffix: 'S1 [5—10]of Unmaking (Fractured)' },
  { in: 'Notable Passive Skills in Radius also grant 1% increased maximum ManaP1 [1]Lightless (Desecrated)',
    suffix: 'P1 [1]Lightless (Desecrated)' },
];

for (let i = 0; i < cases.length; i++) {
  const c = cases[i];
  const r = statLineStrip(c.in);
  const tag = 'mod' + (i + 1);
  check(tag + ' suffix detached', r.suffix, c.suffix);
  checkTrue(tag + ' clean translates (non-null)', r.zh);
  // fix B: final written value IS the translated body — no suffix concatenated
  checkTrue(tag + ' body has CJK', CJK.test(r.zh || ''));
  checkTrue(tag + ' body has NO leftover latin (no increased/grant)', !/[A-Za-z]/.test(r.zh || ''));
  checkTrue(tag + ' body pangu-spaced (space around numbers)', / \d/.test(r.zh) || /\d /.test(r.zh) || !/\d/.test(r.zh));
  check(tag + ' final drops badge suffix (no P#/S# marker)', /[PS]\d+\s*\[/.test(r.zh || ''), false);
  console.log('     -> ' + JSON.stringify(r.zh));
}

console.log('=== PART B regressions ===');
// clean line WITHOUT suffix still translates as before (no suffix appended)
const rNoSuffix = statLineStrip('Notable Passive Skills in Radius also grant 10% increased Critical Spell Damage Bonus');
check('reg no-suffix suffix empty', rNoSuffix.suffix, '');
checkTrue('reg no-suffix translates', rNoSuffix.zh && !/[A-Za-z]/.test(rNoSuffix.zh));
console.log('     -> ' + JSON.stringify(rNoSuffix.zh));

// clean part has NO template → untouched (zh null), even with a valid suffix marker
const rUnknown = statLineStrip('Zzq Wxy Vut nonsense phraseP1 [1]Lightless (Desecrated)');
check('reg unknown-clean stays untouched (zh null)', rUnknown.zh, null);

// CJK-containing line → not processed (guard before strip)
const rCjk = statLineStrip('範圍內核心天賦也會賦予 增加 10% 法術暴擊傷害加成S1 [5—10]of Unmaking');
check('reg cjk line skipped', rCjk.skipped, 'cjk');

// Radius: Very Large label:value path still works (translateTextNode, unchanged code)
function tn(val, parent) { return { nodeValue: val, parentElement: parent || null }; }
let n2 = tn('Radius: Very Large');
hook.translateTextNode(n2);
check('reg "Radius: Very Large" label:value', n2.nodeValue, '範圍：非常大');

/* =========================================================================
 * PART C — advanced-mod-info BADGE translation (translateBadge, both paths)
 * ========================================================================= */
console.log('=== PART C: translateBadge (mod-names.zh_TW.json) ===');

// fix B: statLinePass no longer re-appends translateBadge(suffix) to the flattened
// line — it writes the translated body ONLY. translateBadge itself is unchanged and
// still exercised via the standalone text-node path (badgeNodes) + direct regressions.
function statLineFull(norm) {
  if (!norm || !/[A-Za-z]/.test(norm)) return { skipped: 'no-latin' };
  if (CJK.test(norm)) return { skipped: 'cjk' };
  const m = norm.match(ADV_RE);
  const clean = m ? norm.slice(0, m.index).trim() : norm;
  const suffix = m ? m[1] : '';
  let zh = hook.translateLine(clean);
  return { clean, suffix, zh };
}

// 6 observed joined lines → final must be FULLY Chinese (all 6 names verified)
const full = [
  { in: 'Small Passive Skills in Radius also grant 2% increased Spell DamageP1 [1—2]Mystic (Fractured)',
    badge: 'P1 [1—2] 神秘的 (破裂)' },
  { in: 'Notable Passive Skills in Radius also grant 7% increased Critical Hit ChanceS1 [3—7]of Annihilation',
    badge: 'S1 [3—7] 殲滅之' },
  { in: 'Notable Passive Skills in Radius also grant 7% increased Critical Hit ChanceS1 [3—7]of Annihilating',
    badge: 'S1 [3—7] 殲滅之' },
  { in: 'Notable Passive Skills in Radius also grant 10% increased Critical Spell Damage BonusS1 [5—10]of Unmaking (Fractured)',
    badge: 'S1 [5—10] 奪位之 (破裂)' },
  { in: 'Notable Passive Skills in Radius also grant 1% increased maximum ManaP1 [1]Lightless (Desecrated)',
    badge: 'P1 [1] 黯光的 (褻瀆)' },
];
for (let i = 0; i < full.length; i++) {
  const c = full[i]; const r = statLineFull(c.in); const tag = 'full' + (i + 1);
  checkTrue(tag + ' translates', r.zh);
  // fix B: flattened line is fully Chinese; badge + P#/S# marker dropped entirely
  check(tag + ' fully Chinese (no latin)', /[A-Za-z]/.test(r.zh || ''), false);
  check(tag + ' badge marker dropped (no P#/S# [range])', /[PS]\d+\s*\[/.test(r.zh || ''), false);
  console.log('     -> ' + JSON.stringify(r.zh));
}

// Standalone badge TEXT NODES (translateTextNode path) — all 6 observed strings
const badgeNodes = [
  { in: 'S1 [5—10]of Unmaking (Fractured)', out: 'S1 [5—10] 奪位之 (破裂)' },
  { in: 'S1 [3—7]of Annihilation',          out: 'S1 [3—7] 殲滅之' },
  { in: 'S1 [3—7]of Annihilating',          out: 'S1 [3—7] 殲滅之' },
  { in: 'P1 [1]Lightless (Desecrated)',     out: 'P1 [1] 黯光的 (褻瀆)' },
  { in: 'P1 [1—2]Mystic (Fractured)',       out: 'P1 [1—2] 神秘的 (破裂)' },
  { in: 'P0 [1](Crafted)',                  out: 'P0 [1] (工藝)' },
];
for (let i = 0; i < badgeNodes.length; i++) {
  const c = badgeNodes[i]; const node = tn(c.in);
  const ret = hook.translateTextNode(node);
  checkTrue('node' + (i + 1) + ' processed (returns true)', ret);
  check('node' + (i + 1) + ' "' + c.in + '"', node.nodeValue, c.out);
}

console.log('=== PART C regressions ===');
// name NOT in dict → keep name English, but still translate tag
check('badge unknown name kept, tag translated',
  hook.translateBadge('P1 [1—2]Zzqxyz (Fractured)'), 'P1 [1—2]Zzqxyz (破裂)');
// tag NOT in dict → keep tag English (name still translated)
check('badge unknown tag kept, name translated',
  hook.translateBadge('P1 [1—2]Mystic (Bogus)'), 'P1 [1—2] 神秘的 (Bogus)');
// unparseable suffix (no [range]) → returned unchanged
check('badge unparseable (no range) unchanged',
  hook.translateBadge('P1 garbage no bracket'), 'P1 garbage no bracket');
// unparseable suffix (wrong marker) → returned unchanged
check('badge unparseable (bad marker) unchanged',
  hook.translateBadge('X1 [1]Mystic'), 'X1 [1]Mystic');
// badge-less mod line through full pipeline → no suffix appended, still translates
const rNoBadge = statLineFull('Notable Passive Skills in Radius also grant 10% increased Critical Spell Damage Bonus');
check('reg badge-less suffix empty', rNoBadge.suffix, '');
checkTrue('reg badge-less translates, no latin', rNoBadge.zh && !/[A-Za-z]/.test(rNoBadge.zh));
// CJK-containing badge node → skipped (translateTextNode CJK guard), value untouched
const nCjk = tn('P1 [1—2] 神秘的 (破裂)');
const retCjk = hook.translateTextNode(nCjk);
check('reg CJK badge node not reprocessed (returns false)', retCjk, false);
check('reg CJK badge node value untouched', nCjk.nodeValue, 'P1 [1—2] 神秘的 (破裂)');

/* =========================================================================
 * PART E — 2026-09-04 與 poe-ninja-pob-zh 同步的引擎修正(資料 4.5.4.11)
 *   ⟦ ⟧ 括號、前綴清單/One-Two Handed 組合、負數範圍、模板字面 +{0}、
 *   標籤:純數值、文化前綴類別行、poe2db 精髓句(extraMap)、多行模板整段版本、
 *   .csd 無編號 {} / 區塊空白行(資料側)、寶石段落標題(GrantedEffectLabels)
 * ========================================================================= */
console.log('=== PART E: 2026-09 sync (translateLine / translateTextNode) ===');
const lineCases = [
  { in: '⟦ +300 to maximum Runic Ward ⟧', must: '最大符文保護' },
  { in: '⟦ (30-50)% increased Mana Regeneration Rate ⟧', must: '魔力回復率' },
  { in: 'Boots, Gloves, Helmet or Jewellery: (6-10)% increased Rarity of Items found', must: '鞋子、手套、頭盔或飾品：' },
  { in: 'Two Handed Melee Weapon or Crossbow: Gain (25-33)% of Damage as Extra Fire Damage', must: '雙手近戰武器或十字弓：' },
  { in: 'One Handed Melee Weapon or Bow: Gain (15-20)% of Damage as Extra Fire Damage', must: '單手近戰武器或弓：' },
  { in: 'Jewellery: +20% to Maximum Quality', must: '飾品：+20%最大品質' },
  { in: 'Body Armour: Allocates a random Notable Passive Skill', must: '胸甲：分配一個隨機核心天賦' },
  { in: '(-10-10) to Maximum Rage', must: '層最大盛怒' },
  { in: 'Right ring slot: Projectiles from Spells Chain +1 times', must: '右手戒指欄位：' },
  { in: 'Cannot be used with Trials below level 80', must: '試煉' },
  { in: 'Regenerate (2.5-4.9)% of maximum Runic Ward per second during Effect', must: '符文保護' },
  { in: 'Gain Guard equal to Current Runic Ward for 10 seconds when Effect ends', must: '守護' },
  { in: 'Ezomyte Wand', must: '艾茲麥法杖' },
  { in: 'Kalguuran Flask', must: '卡爾葛藥劑' },
  { in: 'Physical Damage: (140-208)-(210-311)', must: '物理傷害：(140-208)-(210-311)' },
  { in: 'Elemental Damage: 9-15, 13-16, (1-2)-(200-331)', must: '元素傷害：' },
  { in: '100% of Explosion Physical Damage Converted to Cold Damage', must: '爆炸物理傷害轉換為冰冷傷害' },
  { in: 'Breaches in Map have (1-10)% increased Monster density', must: '怪物密度' },
];
for (const c of lineCases) {
  const zh = hook.translateLine(c.in);
  const ok = !!zh && zh.includes(c.must) && !/[A-Za-z]/.test(zh);
  check('E line "' + c.in + '"', ok ? c.must : (zh || null), c.must);
  if (zh) console.log('     -> ' + JSON.stringify(zh));
}
// 寶石段落標題(GrantedEffectLabels → uiAuto)整節點
for (const [en, zh] of [['Explosion', '爆炸'], ['Buff', '增益效果'], ['Projectile', '投射物']]) {
  const node = tn(en);
  hook.translateTextNode(node);
  check('E node "' + en + '"', node.nodeValue, zh);
}
// 給予技能連結文字:台服沒收的 1.0 技能(Shadowstep)
{
  const node = tn('Level 5 Shadowstep');
  hook.translateTextNode(node);
  check('E node "Level 5 Shadowstep"', node.nodeValue, 'Level 5 潛影步伐');
}
// 迴歸:官方整名不得被文化前綴規則拆掉
const vaalArc = hook.translateLine('Vaal Arc');
check('E reg "Vaal Arc" not split by culture prefix', vaalArc === null || vaalArc === '瓦爾．電弧', true);

/* =========================================================================
 * PART D — fix A: statLinePass container guard yields to result.js
 * The real guard `el.querySelector('[data-field^="stat."]:not(.translated)')`
 * must run BEFORE lineTextNodes(el) joins descendant text, so a line container
 * still holding an unprocessed stat span is skipped (revisited when result.js
 * adds the class and the class-watching MutationObserver re-fires).
 * ========================================================================= */
console.log('=== PART D: fix A statLinePass container guard (real engine.js source) ===');

const GUARD_SEL = '[data-field^="stat."]:not(.translated)';
// (a) the guard literal is present in engine.js, ahead of the lineTextNodes join
checkTrue('fix A guard literal present in engine.js source',
  src.indexOf("querySelector('" + GUARD_SEL + "')") !== -1);
checkTrue('fix A guard precedes lineTextNodes(el) join',
  src.indexOf("querySelector('" + GUARD_SEL + "')") < src.indexOf('const nodes = lineTextNodes(el)'));

// (b) execute the real guard condition on minimal fake elements (stubbed querySelector)
const guardSkips = new Function('el', "return !!el.querySelector('" + GUARD_SEL + "');");
const elUnprocessed = { querySelector: (sel) => (sel === GUARD_SEL ? { className: 'stat' } : null) };
const elDone = { querySelector: () => null };
checkTrue('fix A container with unprocessed stat span → guard truthy (skip)', guardSkips(elUnprocessed));
check('fix A container without unprocessed stat span → guard falsy (proceed)', guardSkips(elDone), false);

/* =========================================================================
 * PART A — background.js getCacheData staleness (real background.js module)
 * Stub chrome.storage + override fetchData; prove refresh/fallback behaviour.
 * ========================================================================= */
console.log('=== PART A: background.js getCacheData staleness (real background.js) ===');

let bgSrc = fs.readFileSync(PROJ + '/js/background.js', 'utf8');
// expose the module internals we need to drive/observe
bgSrc += '\nreturn { getCacheData, setFetchData: (f) => { fetchData = f; } };';

function makeChrome(store, listeners) {
  listeners = listeners || {};
  return {
    storage: {
      onChanged: { addListener: () => {} },
      local: {
        get: (key, cb) => {
          const out = {};
          if (typeof key === 'string') out[key] = store[key];
          else if (Array.isArray(key)) key.forEach((k) => { out[k] = store[k]; });
          cb(out);
        },
        set: (obj, cb) => { Object.assign(store, obj); if (cb) cb(); },
      },
    },
    runtime: {
      getURL: (p) => p,
      onInstalled: { addListener: (f) => { listeners.installed = f; } },
      onStartup: { addListener: (f) => { listeners.startup = f; } },
      onMessage: { addListener: (f) => { listeners.message = f; } },
    },
  };
}

// fetch stub: extension json files read from disk; trade API always blocked
// (only the stubbed fetchData can supply API data)
function makeFetch() {
  return (url) => {
    if (/^json\//.test(url)) {
      return Promise.resolve({ json: () => JSON.parse(fs.readFileSync(PROJ + '/' + url, 'utf8')) });
    }
    return Promise.reject(new Error('network blocked in harness: ' + url));
  };
}

const HOUR = 60 * 60 * 1000;

async function scenario(name, cacheObj, fetchImpl, expect) {
  const store = {};
  if (cacheObj !== undefined) store['cache_us'] = cacheObj;
  const chrome = makeChrome(store);
  const noNet = () => Promise.reject(new Error('no network'));
  const mod = new Function('chrome', 'fetch', bgSrc)(chrome, noNet);
  let calls = 0;
  mod.setFetchData({ us: async () => { calls++; return fetchImpl(); } });
  const result = await mod.getCacheData('us');
  check(name + ' — refetched? (' + expect.calls + ')', calls, expect.calls);
  check(name + ' — resolved marker', result && result.marker, expect.marker);
}

(async () => {
  const now = +new Date();
  const FRESH = async () => ({ marker: 'FRESH', cachedAt: +new Date() });

  // 1. fresh cache (cachedAt now) → NO refetch, returns cache
  await scenario('fresh cache', { marker: 'CACHED', cachedAt: now }, FRESH, { calls: 0, marker: 'CACHED' });
  // 2. cachedAt missing → refetch
  await scenario('cachedAt missing', { marker: 'CACHED' }, FRESH, { calls: 1, marker: 'FRESH' });
  // 3. cachedAt 25h old → refetch
  await scenario('25h stale', { marker: 'CACHED', cachedAt: now - 25 * HOUR }, FRESH, { calls: 1, marker: 'FRESH' });
  // 4. refetch failure on stale cache → fall back to stale cache
  await scenario('refetch fail -> stale fallback',
    { marker: 'CACHED', cachedAt: now - 25 * HOUR },
    async () => { throw new Error('boom'); },
    { calls: 1, marker: 'CACHED' });

  /* =======================================================================
   * PART A2 — refreshCacheIfStale triggers (onInstalled/onStartup/onMessage)
   * ======================================================================= */
  console.log('=== PART A2: refreshCacheIfStale triggers (real background.js) ===');

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const FRESH_CACHE = () => ({ items: { result: [] }, stats: { result: [] }, static: { result: {} }, filters: {}, cachedAt: +new Date() });
  const STALE_CACHE = () => ({ items: { result: [] }, stats: { result: [] }, static: { result: {} }, filters: {}, cachedAt: +new Date() - 25 * HOUR });

  // boot a fresh background.js module with given storage contents; count fetchData calls
  function bootBg(storeInit) {
    const store = Object.assign({}, storeInit);
    const listeners = {};
    const chrome = makeChrome(store, listeners);
    const mod = new Function('chrome', 'fetch', bgSrc)(chrome, makeFetch());
    const counts = { us: 0, zh_tw: 0 };
    mod.setFetchData({
      us: async () => { counts.us++; const d = FRESH_CACHE(); store.cache_us = d; return d; },
      zh_tw: async () => { counts.zh_tw++; const d = FRESH_CACHE(); store.cache_zh_tw = d; return d; },
    });
    checkTrue('listeners registered at top level', listeners.installed && listeners.startup && listeners.message);
    return { store, listeners, counts };
  }

  // (a)+(c) each trigger runs the staleness check — stale zh_tw setup → both keys fetched
  {
    const h = bootBg({ language: 'zh_tw', cache_us: STALE_CACHE(), cache_zh_tw: STALE_CACHE() });
    const ret = h.listeners.message({ type: 'p2t-cache-check' });
    check('onMessage handler returns nothing', ret, undefined);
    await sleep(80);
    check('onMessage ping, zh_tw stale — cache_us fetched', h.counts.us, 1);
    check('onMessage ping, zh_tw stale — cache_zh_tw fetched', h.counts.zh_tw, 1);
  }
  {
    const h = bootBg({ language: 'zh_tw', cache_us: STALE_CACHE(), cache_zh_tw: STALE_CACHE() });
    h.listeners.installed();
    await sleep(80);
    check('onInstalled, zh_tw stale — cache_us fetched', h.counts.us, 1);
    check('onInstalled, zh_tw stale — cache_zh_tw fetched', h.counts.zh_tw, 1);
  }
  {
    // cachedAt MISSING (legacy user cache) counts as stale too
    const legacy = { items: { result: [] }, stats: { result: [] }, static: { result: {} }, filters: {} };
    const h = bootBg({ language: 'zh_tw', cache_us: legacy, cache_zh_tw: legacy });
    h.listeners.startup();
    await sleep(80);
    check('onStartup, cachedAt missing — cache_us fetched', h.counts.us, 1);
    check('onStartup, cachedAt missing — cache_zh_tw fetched', h.counts.zh_tw, 1);
  }
  // (b) fresh cachedAt → no fetch on any trigger
  {
    const h = bootBg({ language: 'zh_tw', cache_us: FRESH_CACHE(), cache_zh_tw: FRESH_CACHE() });
    h.listeners.installed(); h.listeners.startup(); h.listeners.message({ type: 'p2t-cache-check' });
    await sleep(80);
    check('fresh caches — no us fetch', h.counts.us, 0);
    check('fresh caches — no zh_tw fetch', h.counts.zh_tw, 0);
  }
  // (d) language unset → no fetch
  {
    const h = bootBg({ cache_us: STALE_CACHE(), cache_zh_tw: STALE_CACHE() });
    h.listeners.installed(); h.listeners.startup(); h.listeners.message({ type: 'p2t-cache-check' });
    await sleep(80);
    check('language unset — no us fetch', h.counts.us, 0);
    check('language unset — no zh_tw fetch', h.counts.zh_tw, 0);
  }
  // language 'us' stale → only cache_us refreshed (mirrors changeLanguage)
  {
    const h = bootBg({ language: 'us', cache_us: STALE_CACHE(), cache_zh_tw: STALE_CACHE() });
    h.listeners.startup();
    await sleep(80);
    check('language us stale — cache_us fetched', h.counts.us, 1);
    check('language us stale — cache_zh_tw NOT fetched', h.counts.zh_tw, 0);
  }
  // unrelated message → no fetch
  {
    const h = bootBg({ language: 'zh_tw', cache_us: STALE_CACHE(), cache_zh_tw: STALE_CACHE() });
    h.listeners.message({ type: 'something-else' });
    await sleep(80);
    check('unrelated message — no fetch', h.counts.us + h.counts.zh_tw, 0);
  }

  console.log('\n===== ' + pass + ' passed, ' + fail + ' failed =====');
  process.exit(fail ? 1 : 0);
})();
