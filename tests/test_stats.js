// fillStatText:台服同 id → 同 hash 其他分類 → stat-templates 模板 → 維持英文。
// 選用:node tests/test_stats.js <國際服 stats.json> <台服 stats.json> 會多印真實資料的覆蓋率。
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const PROJ = path.join(__dirname, '..');
const noop = { addListener: () => {} };
const chrome = { storage: { onChanged: noop, local: {} }, runtime: { getURL: (p) => p, onInstalled: noop, onStartup: noop, onMessage: noop } };
const src = fs.readFileSync(path.join(PROJ, 'js/background.js'), 'utf8') + '\nreturn { fillStatText, overlayFilters };';
const { fillStatText, overlayFilters } = new Function('chrome', 'fetch', src)(chrome, () => { throw new Error('no net'); });

// 規則:清單只能是國際服的。篩選器結構照國際服,台服只換文字,台服多的不能進來。
{
  const en = { result: [{ id: 'type_filters', title: 'Type Filters', filters: [
    { id: 'rarity', text: 'Item Rarity', option: { options: [{ id: null, text: 'Any' }, { id: 'magic', text: 'Magic' }, { id: 'new10', text: 'New In 1.0' }] } },
    { id: 'ilvl', text: 'Item Level' },
  ] }] };
  const tw = { result: [
    { id: 'type_filters', title: '類別過濾', filters: [
      { id: 'rarity', text: '物品稀有度', option: { options: [{ id: null, text: '任何' }, { id: 'magic', text: '魔法' }, { id: 'tw_only', text: '台服才有' }] } },
      { id: 'tw_only_filter', text: '台服才有的篩選' },
    ] },
    { id: 'tw_only_group', title: '台服才有的群組', filters: [] },
  ] };
  overlayFilters(en, tw);
  const g = en.result;
  assert.strictEqual(g.length, 1, '台服多的群組不進來');
  assert.strictEqual(g[0].title, '類別過濾');
  assert.deepStrictEqual(g[0].filters.map((f) => f.id), ['rarity', 'ilvl'], '台服多的篩選不進來');
  assert.deepStrictEqual(g[0].filters[0].option.options.map((o) => o.text), ['任何', '魔法', 'New In 1.0'], '選項照國際服,沒中文留英文');
  assert.strictEqual(g[0].filters[1].text, 'Item Level');
  console.log('PASS overlayFilters 只留國際服');
}

const us = { result: [
  { id: 'explicit', entries: [{ id: 'explicit.stat_1', text: '+# to maximum Life' }] },
  { id: 'crafted', entries: [{ id: 'crafted.stat_1', text: '+# to maximum Life' }] },
  { id: 'explicit2', entries: [{ id: 'explicit.stat_2', text: '#% increased Spell Damage' }] },
  { id: 'explicit3', entries: [{ id: 'explicit.stat_3', text: 'Brand new 1.0 thing' }] },
] };
const tw = { result: [{ id: 'explicit', entries: [{ id: 'explicit.stat_1', text: '+# 最大生命' }] }] };
const tpl = { '{}% increased spell damage': [{ en: '{0}% increased Spell Damage', zh: '法術傷害增加 {0}%' }] };

const count = fillStatText(us, tw, tpl);
const texts = us.result.map((c) => c.entries[0].text);
assert.strictEqual(texts[0], '+# 最大生命 (+# to maximum Life)', '同 id');
assert.strictEqual(texts[1], '+# 最大生命 (+# to maximum Life)', '同 hash 不同分類');
assert.strictEqual(texts[2], '法術傷害增加 #% (#% increased Spell Damage)', '模板(大小寫不同)');
assert.strictEqual(texts[3], 'Brand new 1.0 thing', '查不到維持英文');
assert.deepStrictEqual(count, { total: 4, translated: 3 });
console.log('PASS fillStatText 4/4');

if (process.argv[3]) {
  const rd = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
  const templates = rd(path.join(PROJ, 'data/stat-templates.json')).templates;
  const c = fillStatText(rd(process.argv[2]), rd(process.argv[3]), templates);
  console.log('真實資料詞綴中文化', c.translated + '/' + c.total);
}
