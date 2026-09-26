'use strict';
/* =========================================================================
 * PART H — background.js translateItems:道具名稱下拉「中文 (English)」
 * 只用 data/dict.json(poe2db + 官方遊戲資料匯出),不用台服 trade 資料。
 * 對照順序:dict.names 精確名 → 前綴詞拆解 → 舊 translate.json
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

let src = fs.readFileSync(PROJ + '/js/background.js', 'utf8');
src += '\nreturn { translateItems, buildPrefixMap };';
const chrome = {
  storage: { onChanged: { addListener: () => {} }, local: { get: (k, cb) => cb({}), set: () => {} } },
  runtime: { getURL: (p) => p, onInstalled: { addListener: () => {} }, onStartup: { addListener: () => {} }, onMessage: { addListener: () => {} } },
};
const bg = new Function('chrome', 'fetch', src)(chrome, () => Promise.reject(new Error('no net')));
const dict = JSON.parse(fs.readFileSync(PROJ + '/data/dict.json', 'utf8'));
const NAMES = dict.names;

const US = () => ({ result: [
  { id: 'accessory', label: 'Accessories', entries: [
    { type: 'Two-Stone Ring' },
    { name: "Berek's Grip", type: 'Two-Stone Ring', text: "Berek's Grip Two-Stone Ring", flags: { unique: true } },
    { name: "Berek's Pass", type: 'Two-Stone Ring', text: "Berek's Pass Two-Stone Ring", flags: { unique: true } },
    { type: 'Runemastered Heavy Belt' },
    { type: 'Runemastered Absent Amulet' },
    { type: 'Zzz Unknown Base' },
    { name: 'Zzz Unknown Unique', type: 'Iron Ring', text: 'Zzz Unknown Unique Iron Ring', flags: { unique: true } },
  ] },
  { id: 'currency', label: 'Currency', entries: [
    { type: 'Essence of Grounding' },
    { type: 'Greater Essence of Grounding', text: 'Greater Essence of Grounding' },
  ] },
  { id: 'gem', label: 'Gems', entries: [
    { type: 'Fireball' },
    { type: 'Already 中文', text: 'Already 中文' },
  ] },
] });

console.log('=== PART H1: buildPrefixMap(真 dict.json) ===');
const pm = bg.buildPrefixMap(NAMES);
check('Runemastered 前綴可自動歸納', typeof pm['Runemastered'] === 'string' && /[一-鿿]/.test(pm['Runemastered']), true);
check('Runeforged 前綴可自動歸納', typeof pm['Runeforged'] === 'string' && /[一-鿿]/.test(pm['Runeforged']), true);

console.log('=== PART H2: translateItems(真 dict.json) ===');
{
  const items = US();
  const st = bg.translateItems(items, NAMES, {});
  const acc = items.result[0].entries;
  check('底材(API 無 text 欄位)→ 補上「中文 (English)」', acc[0].text, '雙玉戒指 (Two-Stone Ring)');
  check('底材 type 不動', acc[0].type, 'Two-Stone Ring');
  check('傳奇:名稱 + 底材', acc[1].text, "貝雷克的冰與雷之曲 雙玉戒指 (Berek's Grip Two-Stone Ring)");
  check('傳奇 name 不動(查詢要用英文)', acc[1].name, "Berek's Grip");
  check('傳奇 type 不動', acc[1].type, 'Two-Stone Ring');
  check('符鍛底材(dict 精確名)', acc[3].text, NAMES['Runemastered Heavy Belt'] + ' (Runemastered Heavy Belt)');
  check('前綴拆解:dict 沒有整名 → 前綴 + 底材', acc[4].text, pm['Runemastered'] + NAMES['Absent Amulet'] + ' (Runemastered Absent Amulet)');
  check('dict 沒有 → 不補 text(網站退回顯示 type)', acc[5].text, undefined);
  check('傳奇名沒有但底材有 → 英文名 + 中文底材', acc[6].text, 'Zzz Unknown Unique ' + NAMES['Iron Ring'] + ' (Zzz Unknown Unique Iron Ring)');
  check('通貨', items.result[1].entries[0].text, NAMES['Essence of Grounding'] + ' (Essence of Grounding)');
  check('高階精髓(API 有 text 的情況也行)', /^[一-鿿].* \(Greater Essence of Grounding\)$/.test(items.result[1].entries[1].text), true);
  check('寶石', items.result[2].entries[0].text, NAMES['Fireball'] + ' (Fireball)');
  check('已含中文的 text 不動', items.result[2].entries[1].text, 'Already 中文');
  check('翻譯筆數統計', st, { total: 11, translated: 9 });
}
{
  // dict 沒有 → 舊 translate.json 後備
  const items = US();
  bg.translateItems(items, {}, { 'Zzz Unknown Base': { zh_tw: '舊字典底材' } });
  check('舊字典後備', items.result[0].entries[5].text, '舊字典底材 (Zzz Unknown Base)');
}
{
  // dict 抓失敗(空)+ 無舊字典 → 全部保留英文,不 throw
  const items = US();
  const st = bg.translateItems(items, {}, {});
  check('無字典 → 不補 text', items.result[0].entries[0].text, undefined);
  check('無字典 → translated 0', st.translated, 0);
  check('items undefined', bg.translateItems(undefined, NAMES, {}), { total: 0, translated: 0 });
}

console.log('\n===== ' + pass + ' passed, ' + fail + ' failed =====');
process.exit(fail ? 1 : 0);
