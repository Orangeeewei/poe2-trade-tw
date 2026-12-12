// 由遊戲資料匯出(pathofexile-dat,English + Traditional Chinese)產生 json/item-affix-names.zh_TW.json:
//   magicPrefix / magicSuffix:Mods.Name(Domain 1 = 物品,GenerationType 1 前綴、2 後綴)
//   rarePrefix / rareSuffix:Words.Text2(Wordlist 1 前、2 後;後字英文開頭有空白,鍵去掉空白,中文保留)
// 用法:node tools/build-affix-names.js <tables 資料夾>(底下要有 English/、Traditional Chinese/ 的 Mods.json、Words.json)
const fs = require('fs');
const path = require('path');

const dir = process.argv[2];
if (!dir) { console.error('用法:node tools/build-affix-names.js <tables 資料夾>'); process.exit(1); }
const rd = (lang, t) => JSON.parse(fs.readFileSync(path.join(dir, lang, t + '.json'), 'utf8'));
const CJK = /[一-鿿]/;

// 同一個英文名可能對到不同中文(很少見),取出現最多次的
function pick(pairs) {
  const count = {};
  for (const [en, zh] of pairs) {
    if (!en || !zh || !CJK.test(zh)) continue;
    (count[en] = count[en] || {})[zh] = (count[en][zh] || 0) + 1;
  }
  const out = {};
  for (const en of Object.keys(count).sort()) {
    out[en] = Object.entries(count[en]).sort((a, b) => b[1] - a[1])[0][0];
  }
  return out;
}

const me = rd('English', 'Mods'), mt = rd('Traditional Chinese', 'Mods');
const we = rd('English', 'Words'), wt = rd('Traditional Chinese', 'Words');
if (me.length !== mt.length || we.length !== wt.length) throw new Error('中英表列數不同');

const mods = (gen) => pick(me.map((r, i) => [r, mt[i]]).filter(([r]) => r.Domain === 1 && r.GenerationType === gen).map(([r, z]) => [r.Name, z.Name]));
const words = (list) => pick(we.map((r, i) => [r, wt[i]]).filter(([r]) => r.Wordlist === list).map(([r, z]) => [r.Text2.trim(), z.Text2.replace(/^\s+/, list === 2 ? ' ' : '')]));

const out = {
  _source: 'pathofexile-dat 匯出 Mods.Name 與 Words.Text2(英文 + 繁中逐列對照);組字規則照 ClientStrings 的 MagicName* / RareNameFormat*',
  magicPrefix: mods(1),
  magicSuffix: mods(2),
  rarePrefix: words(1),
  rareSuffix: words(2),
};
const file = path.join(__dirname, '..', 'json', 'item-affix-names.zh_TW.json');
fs.writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
console.log(file, Object.fromEntries(Object.entries(out).filter(([k]) => k[0] !== '_').map(([k, v]) => [k, Object.keys(v).length])));
