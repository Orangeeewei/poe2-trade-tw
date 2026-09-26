'use strict';
/* =========================================================================
 * PART I — copy-en.js(結果卡「複製物品」改成純英文)
 * 物品 JSON 是交易站 api/trade2/fetch 的真實回應(拿掉圖示),中文文字照網站複製鈕
 * 在擴充翻譯後實際吐出來的樣子:名稱/底材/屬性標籤是中文、詞綴是「中文 + 英文」成對、
 * 少數詞綴只有中文(result.js 放棄、engine.js 翻的)、混合詞綴被漏印。
 * ========================================================================= */
const fs = require('fs');
const PROJ = require('path').join(__dirname, '..');

let pass = 0, fail = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? 'PASS ' : 'FAIL ') + name);
  if (!ok) {
    console.log('   want: ' + JSON.stringify(want));
    console.log('   got : ' + JSON.stringify(got));
    fail++;
  } else pass++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = (s) => s.split('\n');

// ---- 物品 JSON ----
// 使用者貼上的那件(交易站已下架,照截圖的 6 條詞綴組回來;名稱是示意)
const STORM = {
  id: 'storm-call', name: 'Storm Call', typeLine: 'Sinister Quarterstaff', baseType: 'Sinister Quarterstaff',
  rarity: 'Rare', ilvl: 81, identified: true, fractured: true, note: '~b/o 85 divine',
  properties: [
    { name: '[Quarterstaff]', values: [], type: 109 },
    { name: '[Quality]', values: [['+20%', 1]], type: 6 },
    { name: '[Physical] Damage', values: [['66-109', 1]], type: 9 },
    { name: '[ElementalDamage|Elemental] Damage', values: [['59-104', 4], ['89-160', 5]], type: 10 },
    { name: '[Critical|Critical Hit] Chance', values: [['16.90%', 1]], type: 12 },
    { name: 'Attacks per Second', values: [['1.75', 1]], type: 13 },
  ],
  requirements: [
    { name: 'Level', values: [['67', 0]] }, { name: '[Dexterity|Dex]', values: [['104', 0]] },
    { name: '[Intelligence|Int]', values: [['41', 0]] },
  ],
  runeMods: [
    { description: '40% increased [ElementalDamage|Elemental Damage] with [Attack|Attacks]', domain: 'rune' },
    { description: 'Gain 5% of Damage as Extra Damage of all [ElementalDamage|Elements]', domain: 'rune' },
    { description: '[ShamanOnlyMods|Bonded]: 8% chance to gain an additional random [Charges|Charge] when you gain a [Charges|Charge]', domain: 'rune' },
  ],
  explicitMods: [
    { description: '+4.9% to [Critical|Critical Hit] Chance', domain: 'fractured', flags: { fractured: true } },
    { description: '25% increased [Attack] Speed', domain: 'explicit' },
    { description: '+3 to Level of all [Attack] Skills', domain: 'explicit' },
    { description: 'Adds 59 to 104 [Fire|Fire] Damage', domain: 'explicit' },
    { description: '133% increased [ElementalDamage|Elemental Damage] with [Attack|Attacks]', domain: 'explicit' },
    { description: 'Adds 89 to 160 [Cold|Cold] Damage', domain: 'desecrated', flags: { desecrated: true } },
  ],
};
// 以下兩件是交易站 2026-09-26 的真實回應
const GOLEM = {"realm": "poe2", "verified": true, "w": 2, "h": 4, "league": "Forbidden Rites", "id": "707f3498ebbf3a4da62cdb1d5aba4eea532610268311c2ac0a14873aa1b6a067", "fractured": true, "sockets": [{"group": 0, "type": "rune"}, {"group": 1, "type": "rune"}], "name": "Golem Pile", "typeLine": "Sinister Quarterstaff", "baseType": "Sinister Quarterstaff", "rarity": "Rare", "ilvl": 81, "identified": true, "note": "~b/o 100000 mirror", "corrupted": true, "properties": [{"name": "[Quarterstaff]", "values": [], "displayMode": 0, "type": 109}, {"name": "[Quality]", "values": [["+30%", 1]], "displayMode": 0, "type": 6}, {"name": "[Physical] Damage", "values": [["159-267", 1]], "displayMode": 0, "type": 9}, {"name": "[ElementalDamage|Elemental] Damage", "values": [["48-59", 4], ["1-30", 6]], "displayMode": 0, "type": 10}, {"name": "[Critical|Critical Hit] Chance", "values": [["17.00%", 1]], "displayMode": 0, "type": 12}, {"name": "Attacks per Second", "values": [["1.75", 1]], "displayMode": 0, "type": 13}], "requirements": [{"name": "Level", "values": [["67", 0]], "displayMode": 0, "type": 62}, {"name": "[Dexterity|Dex]", "values": [["104", 0]], "displayMode": 1, "type": 64}, {"name": "[Intelligence|Int]", "values": [["41", 0]], "displayMode": 1, "type": 65}], "runeMods": [{"description": "+1 Suffix Modifier allowed", "domain": "rune", "hash": "stat.rune.stat_718638445"}, {"description": "Adds 1 to 30 [Lightning|Lightning] Damage", "domain": "rune", "hash": "stat.rune.stat_3336890334"}, {"description": "[ShamanOnlyMods|Bonded]: 30% increased [BuffMagnitude|Magnitude] of [Shock|Shock] you inflict", "domain": "rune", "hash": "stat.rune.stat_2430860292"}], "explicitMods": [{"description": "25% increased [Attack] Speed", "flags": {"fractured": true, "crafted": true}, "domain": "fractured", "hash": "stat.fractured.stat_210067635"}, {"description": "49% increased [Physical] Damage", "domain": "explicit", "hash": "stat.explicit.stat_1509134228"}, {"description": "Adds 27 to 47 [Physical|Physical] Damage", "domain": "explicit", "hash": "stat.explicit.stat_1940865751"}, {"description": "Adds 48 to 59 [Fire|Fire] Damage", "domain": "explicit", "hash": "stat.explicit.stat_709508406"}, {"description": "+119 to [Accuracy|Accuracy] Rating", "domain": "explicit", "hash": "stat.explicit.stat_691932474"}, {"description": "+5% to [Critical|Critical Hit] Chance", "domain": "explicit", "hash": "stat.explicit.stat_518292764"}, {"description": "Grants 5 Life per Enemy [Hit]", "domain": "explicit", "hash": "stat.explicit.stat_821021828"}, {"description": "24% chance to gain [Onslaught|Onslaught] on Killing [Hit|Hits] with this Weapon", "flags": {"crafted": true}, "domain": "crafted", "hash": "stat.crafted.stat_210067635"}], "frameType": 2, "frameTypeId": "Rare"};
const COIL = {"realm": "poe2", "verified": true, "w": 2, "h": 3, "league": "Forbidden Rites", "id": "d482b1bbcb5d68983e4d9af71d5c7b96aa4a77a7bd1dfcbfef067372ed04e6b8", "sockets": [{"group": 0, "type": "rune"}, {"group": 1, "type": "rune"}], "name": "Lightning Coil", "typeLine": "Ancestral Mail", "baseType": "Ancestral Mail", "rarity": "Unique", "ilvl": 80, "identified": true, "note": "~b/o 9999999 mirror", "corrupted": true, "properties": [{"name": "Body Armour", "values": [], "displayMode": 0, "type": 109}, {"name": "[Quality]", "values": [["+20%", 1]], "displayMode": 0, "type": 6}, {"name": "[Armour]", "values": [["560", 1]], "displayMode": 0, "type": 16}, {"name": "[Evasion|Evasion Rating]", "values": [["508", 1]], "displayMode": 0, "type": 17}], "requirements": [{"name": "Level", "values": [["50", 0]], "displayMode": 0, "type": 62}, {"name": "[Strength|Str]", "values": [["44", 0]], "displayMode": 1, "type": 63}, {"name": "[Dexterity|Dex]", "values": [["44", 0]], "displayMode": 1, "type": 64}], "grantedSkills": [{"name": "Grants Skill", "values": [["Level 18 Valako's Charge", 25]], "displayMode": 0, "domain": "skill", "hash": "stat.skill.valakos_charge"}], "enchantMods": [{"description": "+36 to maximum Life", "domain": "enchant", "hash": "stat.enchant.stat_3299347043"}], "explicitMods": [{"description": "118% increased [Armour|Armour] and [Evasion|Evasion]", "domain": "explicit", "hash": "stat.explicit.stat_2451402625"}, {"description": "+84 to maximum Life", "domain": "explicit", "hash": "stat.explicit.stat_3299347043"}, {"description": "+26 to [Dexterity|Dexterity]", "domain": "explicit", "hash": "stat.explicit.stat_3261801346"}, {"description": "-36% to [Resistances|Lightning Resistance]", "domain": "explicit", "hash": "stat.explicit.stat_1671376347"}, {"description": "36% of [Physical] damage from [Hit|Hits] taken as [Lightning] damage", "domain": "explicit", "hash": "stat.explicit.stat_425242359"}], "flavourText": ["The world churned during the Great Wasting.\r", "Tawhoa may have stilled the rioting earth,\r", "but it was Valako that tamed the broken sky."], "veiledMods": [{"description": "Suffix01"}], "frameType": 3, "frameTypeId": "Unique"};

// 使用者第二次回報的獵首:交易站真實回應,數值換成使用者那件的(附魔是使用者那件才有的)
const HH = {"realm": "poe2", "verified": true, "w": 2, "h": 1, "league": "Forbidden Rites", "id": "hh-user", "name": "Headhunter", "typeLine": "Heavy Belt", "baseType": "Heavy Belt", "rarity": "Unique", "ilvl": 80, "identified": true, "note": "~b/o 300 divine", "properties": [{"name": "Belt", "values": [], "displayMode": 0, "type": 109}], "requirements": [{"name": "Level", "values": [["50", 0]], "displayMode": 0, "type": 62}], "enchantMods": [{"description": "+14 to [Strength|Strength]", "domain": "enchant"}, {"description": "+21% to [Resistances|Lightning Resistance]", "domain": "enchant"}], "implicitMods": [{"description": "21% increased [StunThreshold|Stun Threshold]", "domain": "implicit", "hash": "stat.implicit.stat_680068163"}, {"description": "Has 3 [Charm] Slots", "domain": "implicit", "hash": "stat.implicit.stat_1416292992"}], "explicitMods": [{"description": "+48 to maximum Life", "domain": "explicit", "hash": "stat.explicit.stat_3299347043"}, {"description": "+30 to [Strength|Strength]", "domain": "explicit", "hash": "stat.explicit.stat_4080418644"}, {"description": "+39 to [Dexterity|Dexterity]", "domain": "explicit", "hash": "stat.explicit.stat_3261801346"}, {"description": "When you kill a [Rarity|Rare] monster, you gain its [MonsterModifiers|Modifiers] for 60 seconds", "domain": "explicit", "hash": "stat.explicit.stat_2913235441"}], "flavourText": ["\"A man's soul rules from a cavern of bone, learns and\r", "judges through flesh-born windows. The heart is meat.\r", "The head is where the Man is.\"\r", "- Lavianga, Advisor to Kaom"], "frameType": 3, "frameTypeId": "Unique"};

// 使用者第二次貼上的原文,一字不改
const HH_ZH = `Rarity: Unique
獵首
重革腰帶
腰帶
--------
Requires: Level 50
--------
物品等級：80
--------
+14 點力量
+14 to Strength (enchant)
+21% 閃電抗性
+21% to Lightning Resistance (enchant)
--------
增加 21% 暈眩門檻
21% increased Stun Threshold (implicit)
有 3 個護符欄位
Has 3 Charm Slots (implicit)
--------
+48 最大生命
+48 to maximum Life
+30 點力量
+30 to Strength
+39 點敏捷
+39 to Dexterity
當你殺死一個稀有怪物時，獲得其詞綴，持續 60 秒
When you kill a Rare monster, you gain its Modifiers for 60 seconds
--------
Note: 300 divine`;

const HH_EN = `Rarity: Unique
Headhunter
Heavy Belt
--------
Requires: Level 50
--------
Item Level: 80
--------
+14 to Strength (enchant)
+21% to Lightning Resistance (enchant)
--------
21% increased Stun Threshold (implicit)
Has 3 Charm Slots (implicit)
--------
+48 to maximum Life
+30 to Strength
+39 to Dexterity
When you kill a Rare monster, you gain its Modifiers for 60 seconds
--------
Note: 300 divine`;

// ---- 網站複製鈕吐出來的文字(擴充翻譯後)----
// 使用者貼上的原文,一字不改
const STORM_ZH = `Rarity: Rare
風暴呼喚
邪惡細杖
細杖
--------
品質：+20% (augmented)
物理傷害：66-109 (augmented)
暴擊率：16.90% (augmented)
每秒攻擊次數：1.75 (augmented)
--------
Requires: Level 67, 104 Dex, 41 Int
--------
物品等級：81
--------
Sockets: S S
--------
增加 40% 攻擊元素傷害
40% increased Elemental Damage with Attacks (rune)
獲得等同於 5% 傷害的全元素額外傷害
Gain 5% of Damage as Extra Damage of all Elements (rune)
命定: 當你獲得充能時，有 8% 機率獲得額外一顆隨機能量球
Bonded: 8% chance to gain an additional random Charge when you gain a Charge (rune)
--------
+4.9% 暴擊率
+4.9% to Critical Hit Chance (fractured)
附加 59 至 104 火焰傷害
Adds 59 to 104 Fire Damage
增加 133% 攻擊元素傷害
133% increased Elemental Damage with Attacks
附加 89 至 160 冰冷傷害
Adds 89 to 160 Cold Damage (desecrated)
--------
Fractured Item
--------
Note: 85 divine`;

const STORM_EN = `Rarity: Rare
Storm Call
Sinister Quarterstaff
--------
Quality: +20% (augmented)
Physical Damage: 66-109 (augmented)
Critical Hit Chance: 16.90% (augmented)
Attacks per Second: 1.75 (augmented)
--------
Requires: Level 67, 104 Dex, 41 Int
--------
Sockets: S S
--------
Item Level: 81
--------
40% increased Elemental Damage with Attacks (rune)
Gain 5% of Damage as Extra Damage of all Elements (rune)
Bonded: 8% chance to gain an additional random Charge when you gain a Charge (rune)
--------
+4.9% to Critical Hit Chance (fractured)
25% increased Attack Speed
+3 to Level of all Attack Skills
Adds 59 to 104 Fire Damage
133% increased Elemental Damage with Attacks
Adds 89 to 160 Cold Damage (desecrated)
--------
Fractured Item
--------
Note: 85 divine`;

// 真實物品:有只剩中文的詞綴(帶/不帶標註)、多值屬性、網站漏印的製作詞綴
const GOLEM_ZH = `Rarity: Rare
石魔堆
邪惡細杖
細杖
--------
品質：+30% (augmented)
物理傷害：159-267 (augmented)
元素傷害：48-59, 1-30
暴擊率：17.00% (augmented)
每秒攻擊次數：1.75 (augmented)
--------
Requires: Level 67, 104 Dex, 41 Int
--------
物品等級：81
--------
Sockets: S S
--------
允許 +1 後綴詞綴
+1 Suffix Modifier allowed (rune)
附加 1 至 30 閃電傷害 (rune)
命定: 增加 30% 你施加的感電幅度
Bonded: 30% increased Magnitude of Shock you inflict (rune)
--------
增加 25% 攻擊速度
25% increased Attack Speed (fractured)
增加 49% 物理傷害
49% increased Physical Damage
附加 27 至 47 物理傷害
Adds 27 to 47 Physical Damage
附加 48 至 59 火焰傷害
+119 命中值
+119 to Accuracy Rating
+5% 暴擊率
+5% to Critical Hit Chance
擊中每個敵人獲得 5 生命
--------
Corrupted
--------
Note: ~b/o 100000 mirror`;

const GOLEM_EN = `Rarity: Rare
Golem Pile
Sinister Quarterstaff
--------
Quality: +30% (augmented)
Physical Damage: 159-267 (augmented)
Elemental Damage: 48-59, 1-30
Critical Hit Chance: 17.00% (augmented)
Attacks per Second: 1.75 (augmented)
--------
Requires: Level 67, 104 Dex, 41 Int
--------
Sockets: S S
--------
Item Level: 81
--------
+1 Suffix Modifier allowed (rune)
Adds 1 to 30 Lightning Damage (rune)
Bonded: 30% increased Magnitude of Shock you inflict (rune)
--------
25% increased Attack Speed (fractured)
49% increased Physical Damage
Adds 27 to 47 Physical Damage
Adds 48 to 59 Fire Damage
+119 to Accuracy Rating
+5% to Critical Hit Chance
Grants 5 Life per Enemy Hit
24% chance to gain Onslaught on Killing Hits with this Weapon (crafted)
--------
Corrupted
--------
Note: ~b/o 100000 mirror`;

// 傳奇:賦予技能的值也被翻成中文、附魔段、說明文字整段中文
const COIL_ZH = `Rarity: Unique
雷霆之環
先祖鎖甲
胸甲
--------
品質：+20% (augmented)
護甲值：560 (augmented)
閃避值：508 (augmented)
--------
Requires: Level 50, 44 Str, 44 Dex
--------
物品等級：80
--------
Sockets: S S
--------
賦予技能：等級 18 瓦拉科的衝鋒
--------
+36 最大生命
+36 to maximum Life (enchant)
--------
增加 118% 護甲與閃避
118% increased Armour and Evasion
+84 最大生命
+84 to maximum Life
+26 敏捷
+26 to Dexterity
-36% 閃電抗性
-36% to Lightning Resistance
承受的擊中物理傷害 36% 視為閃電傷害
36% of Physical damage from Hits taken as Lightning damage
--------
世界在大荒蕪時期翻騰。
陶沃亞或許平息了動盪的大地，
但馴服破碎天空的是瓦拉科。
--------
Corrupted
--------
Note: ~b/o 9999999 mirror`;

const COIL_EN = `Rarity: Unique
Lightning Coil
Ancestral Mail
--------
Quality: +20% (augmented)
Armour: 560 (augmented)
Evasion Rating: 508 (augmented)
--------
Requires: Level 50, 44 Str, 44 Dex
--------
Sockets: S S
--------
Item Level: 80
--------
Grants Skill: Level 18 Valako's Charge
--------
+36 to maximum Life (enchant)
--------
118% increased Armour and Evasion
+84 to maximum Life
+26 to Dexterity
-36% to Lightning Resistance
36% of Physical damage from Hits taken as Lightning damage
--------
The world churned during the Great Wasting.
Tawhoa may have stilled the rioting earth,
but it was Valako that tamed the broken sky.
--------
Corrupted
--------
Note: ~b/o 9999999 mirror`;

// ---- 樁 ----
class FakeResponse {
  constructor(body) { this._body = body; }
  clone() { return new FakeResponse(this._body); }
  async json() { return JSON.parse(this._body); }
}
function boot() {
  const written = [];
  const win = {};
  win.fetch = (input) => Promise.resolve(new FakeResponse(JSON.stringify({ result: [
    { id: GOLEM.id, item: GOLEM }, { id: STORM.id, item: STORM }, { id: COIL.id, item: COIL }, { id: HH.id, item: HH },
  ] })));
  win.XMLHttpRequest = function () {};
  win.XMLHttpRequest.prototype.open = function () {};
  win.XMLHttpRequest.prototype.send = function () {};
  win.Clipboard = function () {};
  win.Clipboard.prototype.writeText = function (t) { written.push(t); return Promise.resolve(); };
  win.DataTransfer = function () { this.data = {}; };
  win.DataTransfer.prototype.setData = function (type, t) { this.data[type] = t; };
  win.Clipboard.prototype.write = function (items) { written.push(items); return Promise.resolve(); };
  win.Blob = class { constructor(parts, opt) { this.parts = parts; this.type = opt && opt.type; } async text() { return this.parts.join(''); } };
  win.ClipboardItem = class {
    constructor(parts) { this._p = parts; this.types = Object.keys(parts); }
    async getType(t) { return this._p[t]; }
  };
  win.Document = function () {};
  win.Document.prototype.execCommand = function (cmd) { written.push('exec:' + cmd + ':' + this.activeElement.value); return true; };
  win.__listeners = {};
  win.addEventListener = (type, fn) => { (win.__listeners[type] = win.__listeners[type] || []).push(fn); };
  const quiet = { warn: () => {}, log: () => {}, info: () => {} };
  const src = fs.readFileSync(PROJ + '/js/copy-en.js', 'utf8');
  new Function('window', 'console', src)(win, quiet);
  return { win, written };
}

(async () => {
  const { win, written } = boot();
  const api = win.__p2tCopyEn;

  console.log('=== PART I1: 抓 /api/trade2/fetch/ 的回應記下原始 JSON ===');
  await win.fetch('https://www.pathofexile.com/api/trade2/search/poe2/x');
  await sleep(5);
  check('非 fetch 端點不記', api.items.size, 0);
  await win.fetch('https://www.pathofexile.com/api/trade2/fetch/a,b,c?query=q&realm=poe2');
  await sleep(5);
  check('fetch 端點的物品都記下', [...api.items.keys()], [GOLEM.id, STORM.id, COIL.id, HH.id]);

  console.log('=== PART I2: 認得是哪一件 ===');
  check('使用者那件', api.identify(STORM_ZH).id, STORM.id);
  check('真實稀有武器', api.identify(GOLEM_ZH).id, GOLEM.id);
  check('真實傳奇', api.identify(COIL_ZH).id, COIL.id);

  console.log('=== PART I3: 換成英文(整份逐字比對)===');
  check('使用者貼的那件 → 全英文、插槽排回物品等級前、網站漏印的兩條詞綴補回來', lines(api.convert(STORM_ZH)), lines(STORM_EN));
  check('只剩中文的詞綴、多值屬性、漏印的製作詞綴', lines(api.convert(GOLEM_ZH)), lines(GOLEM_EN));
  check('傳奇:賦予技能、附魔、說明文字', lines(api.convert(COIL_ZH)), lines(COIL_EN));
  const cjk = /[　-〿㐀-鿿豈-﫿＀-￯]/;
  check('三件輸出都沒有任何中文字或全形符號',
    [STORM_ZH, GOLEM_ZH, COIL_ZH].map((t) => cjk.test(api.convert(t))), [false, false, false]);
  check('CRLF 換行照留', api.convert(STORM_ZH.replace(/\n/g, '\r\n')), STORM_EN.replace(/\n/g, '\r\n'));

  console.log('=== PART I4: 不該動的不動 ===');
  check('本來就是英文的物品文字原樣', api.convert(STORM_EN), STORM_EN);
  const whisper = '@Bath_Salty#3167 你好，我想購買你的 風暴呼喚 邪惡細杖';
  check('密語(不是物品文字)原樣', api.convert(whisper), whisper);
  check('非字串原樣', api.convert(undefined), undefined);
  const unknown = STORM_ZH.replace(/Storm|85 divine/g, 'x').replace('40% increased', '41% increased').replace('增加 40%', '增加 41%')
    .replace(/59 to 104|59 至 104/g, (m) => m.replace('59', '58')).replace(/\+4\.9%/g, '+4.8%').replace(/133%/g, '132%').replace(/89 (to|至) 160/g, '88 $1 160')
    .replace(/5% (傷害|of)/g, '6% $1').replace(/8% (機率|chance)/g, '9% $1').replace(/物品等級：81/, '物品等級：77');
  const out = api.convert(unknown);
  check('對不到原始資料 → 至少拿掉有英文對照的中文詞綴行', /增加 41%/.test(out), false);
  check('對不到原始資料 → 英文詞綴行都還在', /41% increased Elemental Damage with Attacks \(rune\)/.test(out), true);

  console.log('=== PART I5: 攔住三條寫剪貼簿的路 ===');
  await new win.Clipboard().writeText(STORM_ZH);
  check('navigator.clipboard.writeText', written.pop(), STORM_EN);
  const dt = new win.DataTransfer();
  dt.setData('text/plain', STORM_ZH);
  dt.setData('text/html', '<b>中文</b>');
  check('copy 事件的 setData(text/plain)', dt.data['text/plain'], STORM_EN);
  check('setData 其他格式不動', dt.data['text/html'], '<b>中文</b>');
  const doc = new win.Document();
  let selected = false;
  doc.activeElement = { tagName: 'TEXTAREA', value: STORM_ZH, select() { selected = true; } };
  doc.execCommand('copy');
  check('execCommand(copy) 前先把文字方塊換成英文並重選', [written.pop(), selected], ['exec:copy:' + STORM_EN, true]);

  console.log('=== PART I6: 使用者第二次回報的獵首 ===');
  check('獵首整份換成英文', lines(api.convert(HH_ZH)), lines(HH_EN));
  {
    // 物品等級對不上 JSON(例如同名另一件)→ 標籤查表換英文,不能整行丟掉
    const other = HH_ZH.replace('物品等級：80', '物品等級：79');
    check('物品等級值對不上 → 標籤照表換成 Item Level', /^Item Level: 79$/m.test(api.convert(other)), true);
  }
  {
    // 對不到任何原始資料(例如頁面載入前就在的結果)→ 查表後備,保證沒有中文
    const orphan = HH_ZH.replace(/48|30 |39|300/g, (m) => m.replace(/\d/, '1')).replace('21%', '11%').replace('+14', '+17');
    const out = api.convert(orphan);
    check('對不到原始資料 → 輸出一個中文字都沒有', cjk.test(out), false);
    check('對不到原始資料 → 屬性標籤照表換', /^Item Level: 80$/m.test(out), true);
    check('對不到原始資料 → 英文詞綴行都留著', /^When you kill a Rare monster/m.test(out), true);
    check('對不到原始資料 → 不留連續的空分隔線', /--------\n--------/.test(out), false);
  }

  console.log('=== PART I7: clipboard.js 這類隱藏 textarea(有選取、沒 focus)===');
  {
    const doc = new win.Document();
    const box = { tagName: 'TEXTAREA', value: HH_ZH, selectionStart: 0, selectionEnd: HH_ZH.length,
      select() { this.selectionStart = 0; this.selectionEnd = this.value.length; },
      setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; } };
    doc.activeElement = { tagName: 'BUTTON' };
    doc.querySelectorAll = () => [box];
    doc.execCommand('copy');
    check('execCommand(copy) 找到被選取的隱藏 textarea 並換成英文', written.pop(), 'exec:copy:undefined');
    check('textarea 內容已換成英文、整段重新選好', [box.value, box.selectionStart, box.selectionEnd], [HH_EN, 0, HH_EN.length]);
  }

  console.log('=== PART I8: copy 事件本身(沒人呼叫 setData 時由擴充放英文)===');
  {
    const listeners = win.__listeners.copy || [];
    check('有掛 copy 事件(capture)', listeners.length, 1);
    const box = { tagName: 'TEXTAREA', value: HH_ZH, selectionStart: 0, selectionEnd: HH_ZH.length };
    win.document = { activeElement: box, querySelectorAll: () => [box] };
    const dtData = {};
    let prevented = false;
    listeners[0]({ clipboardData: { setData: (t, v) => { dtData[t] = v; } }, preventDefault() { prevented = true; } });
    check('copy 事件放入英文並擋掉預設複製', [dtData['text/plain'], prevented], [HH_EN, true]);
    const plain = { tagName: 'INPUT', value: 'hello', selectionStart: 0, selectionEnd: 5 };
    win.document = { activeElement: plain, querySelectorAll: () => [plain] };
    prevented = false;
    listeners[0]({ clipboardData: { setData() {} }, preventDefault() { prevented = true; } });
    check('一般文字的 copy 不動', prevented, false);
  }

  console.log('=== PART I9: navigator.clipboard.write(ClipboardItem)===');
  {
    const item = new win.ClipboardItem({ 'text/plain': new win.Blob([HH_ZH], { type: 'text/plain' }) });
    await new win.Clipboard().write([item]);
    const sent = written.pop();
    const text = await (await sent[0].getType('text/plain')).text();
    check('write() 送出的 text/plain 是英文', text, HH_EN);
  }

  console.log('=== PART I10: 直接從 JSON 組英文(遊戲內 Ctrl+C 的格式)===');
  const HH_FMT = [
    'Rarity: Unique', 'Headhunter', 'Heavy Belt', '--------', 'Requires: Level 50', '--------', 'Item Level: 80', '--------',
    '+14 to Strength (enchant)', '+21% to Lightning Resistance (enchant)', '--------',
    '21% increased Stun Threshold (implicit)', 'Has 3 Charm Slots (implicit)', '--------',
    '+48 to maximum Life', '+30 to Strength', '+39 to Dexterity',
    'When you kill a Rare monster, you gain its Modifiers for 60 seconds', ''];
  check('獵首', lines(api.formatItem(HH)), HH_FMT);
  check('稀有武器:插槽在物品等級前、多值屬性、各來源標註、腐化',
    lines(api.formatItem(GOLEM)),
    ['Rarity: Rare', 'Golem Pile', 'Sinister Quarterstaff', '--------',
      'Quality: +30% (augmented)', 'Physical Damage: 159-267 (augmented)', 'Elemental Damage: 48-59, 1-30',
      'Critical Hit Chance: 17.00% (augmented)', 'Attacks per Second: 1.75 (augmented)', '--------',
      'Requires: Level 67, 104 Dex, 41 Int', '--------', 'Sockets: S S ', '--------', 'Item Level: 81', '--------',
      '+1 Suffix Modifier allowed (rune)', 'Adds 1 to 30 Lightning Damage (rune)',
      'Bonded: 30% increased Magnitude of Shock you inflict (rune)', '--------',
      '25% increased Attack Speed (fractured)', '49% increased Physical Damage', 'Adds 27 to 47 Physical Damage',
      'Adds 48 to 59 Fire Damage', '+119 to Accuracy Rating', '+5% to Critical Hit Chance', 'Grants 5 Life per Enemy Hit',
      '24% chance to gain Onslaught on Killing Hits with this Weapon (crafted)', '--------', 'Corrupted', '']);
  check('傳奇:賦予技能、附魔;veiledMods 的佔位字不收',
    lines(api.formatItem(COIL)).slice(12, 18),
    ['Item Level: 80', '--------', "Grants Skill: Level 18 Valako's Charge", '--------', '+36 to maximum Life (enchant)', '--------']);
  check('未鑑定:沒有名稱行,留 Unidentified 讓 PoB 知道第二行是底材',
    lines(api.formatItem({ rarity: 'Rare', name: '', typeLine: 'Sapphire Ring', identified: false, ilvl: 80 })),
    ['Rarity: Rare', 'Sapphire Ring', '--------', 'Item Level: 80', '--------', 'Unidentified', '']);
  check('輸出沒有任何中文', [STORM, GOLEM, COIL, HH].map((x) => cjk.test(api.formatItem(x))), [false, false, false, false]);

  console.log('=== PART I11: 其他擴充的「Copy Item」鈕 → 寫完之後用英文蓋掉 ===');
  {
    const clip = [];
    win.navigator = { clipboard: { writeText: (t) => { clip.push(t); return Promise.resolve(); } } };
    const click = (win.__listeners.click || [])[0];
    check('有掛 click(冒泡階段,比按鈕自己的 onclick 晚)', typeof click, 'function');
    const makeBtn = (title, { inLeft = true, id = 'hh-user', cls = [] } = {}) => {
      const row = { getAttribute: (k) => (k === 'data-id' ? id : null) };
      const btn = {
        getAttribute: (k) => (k === 'title' ? title : null),
        classList: { contains: (c) => cls.indexOf(c) >= 0 },
        closest: (sel) => (sel === '.left' ? (inLeft ? {} : null) : sel === '[data-id]' ? row : sel === 'button, .copy' ? btn : null),
      };
      return btn;
    };
    click({ target: makeBtn('Copy Item') });
    check('點下去當下還沒寫(等對方先寫完)', clip.length, 0);
    await sleep(150);
    check('稍後寫入 JSON 組的英文', clip.pop(), api.formatItem(HH));
    click({ target: makeBtn('複製 Item') });
    await sleep(150);
    check('title 被本擴充翻成中文也認得', clip.length, 1);
    clip.length = 0;
    click({ target: makeBtn('Copy Item HTML') });
    click({ target: makeBtn('Copy Item', { inLeft: false }) });
    click({ target: makeBtn('Copy Item', { id: 'nope' }) });
    click({ target: makeBtn('Search by') });
    await sleep(150);
    check('Copy Item HTML、不在左欄、沒抓到資料、其他按鈕 → 都不動', clip.length, 0);
    click({ target: makeBtn('', { cls: ['copy'] }) });
    await sleep(150);
    check('網站自己左欄的 .copy 鈕也蓋成英文', clip.pop(), api.formatItem(HH));
  }

  console.log(`\nPART I: ${pass} pass, ${fail} fail`);
  if (process.argv.includes('--dump')) {
    fs.writeFileSync(process.argv[process.argv.indexOf('--dump') + 1],
      JSON.stringify({ storm: api.convert(STORM_ZH), golem: api.convert(GOLEM_ZH), coil: api.convert(COIL_ZH),
        stormZh: STORM_ZH }));
  }
  process.exit(fail ? 1 : 0);
})();
