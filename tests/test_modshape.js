'use strict';
/* =========================================================================
 * PART G — result.js sameModShape:同一詞綴編號多種文字變體時不可硬套編號譯文
 * 案例:貝雷克三戒指「疾風技能視為受到 冰緩/感電/點燃 地面強化」共用 stat_2626360934,
 * 官方 API 與台服只收冰緩那句,舊版把三個都翻成冰緩。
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

// ---- 載入真正的 result.js(chrome 樁:storage 不回呼,不會啟動 DOM 流程) ----
let src = fs.readFileSync(PROJ + '/js/result.js', 'utf8');
src += '\nreturn { sameModShape, modShape };';
const chrome = {
  runtime: { sendMessage: () => Promise.resolve(), getURL: (p) => p },
  storage: { local: { get: () => {} } },
};
const mod = new Function('chrome', 'fetch', 'document', 'window', src)(chrome, () => Promise.reject(new Error('no net')), {}, {});

const WIND = (g, sep) => 'Wind Skills which can be boosted by Elemental Ground Surfaces count' + (sep || ' ') + 'as being boosted by ' + g;

console.log('=== PART G1: sameModShape ===');
check('冰緩 vs 感電 → 不同變體', mod.sameModShape(WIND('Chilled Ground'), WIND('Shocked Ground')), false);
check('冰緩 vs 點燃 → 不同變體', mod.sameModShape(WIND('Chilled Ground'), WIND('Ignited Ground')), false);
check('冰緩 vs 冰緩(API 換行 / 網頁空白)→ 相同', mod.sameModShape(WIND('Chilled Ground', '\n'), WIND('Chilled Ground', ' ')), true);
check('單複數 + 冠詞 + 數字差異 → 相同(沿用舊行為)', mod.sameModShape('Bow Attacks fire an additional Arrow', 'Bow Attacks fire 2 additional Arrows'), true);
check('只有數字不同 → 相同', mod.sameModShape('Regenerate 1% of maximum Life per second while Ignited', 'Regenerate 1.9% of maximum Life per second while Ignited'), true);
check('大小寫差異 → 相同', mod.sameModShape('Adds 20 to 30 Fire Damage', 'adds 25 to 40 fire damage'), true);
check('不同詞綴 → 不同', mod.sameModShape('Cannot be Frozen', 'Cannot be Chilled'), false);

// ---- engine.js 接手後能翻出正確變體(真 engine.js + 真資料) ----
console.log('=== PART G2: engine.js 翻出三個變體 ===');
let esrc = fs.readFileSync(PROJ + '/js/engine.js', 'utf8');
esrc = esrc.replace(
  /if \(document\.readyState === 'loading'\) \{[\s\S]*?\n  \}\n\}\)\(\);\s*$/,
  'Object.assign(__hook, { buildIndexes, translateLine });\n})();'
);
const hook = {};
new Function('__hook', esrc)(hook);
const J = (p) => JSON.parse(fs.readFileSync(PROJ + p, 'utf8'));
hook.buildIndexes(J('/data/dict.json'), J('/json/ui-labels.trade.json'), J('/json/translate.zh_TW.json'), J('/data/stat-templates.json'), J('/json/mod-names.zh_TW.json'));
check('感電地面', hook.translateLine(WIND('Shocked Ground')), '可被元素地面強化的疾風技能視為 受到感電地面強化');
check('冰緩地面', hook.translateLine(WIND('Chilled Ground')), '可被元素地面強化的疾風技能視為 受到冰緩地面強化');
check('點燃地面', hook.translateLine(WIND('Ignited Ground')), '可被元素地面強化的疾風技能視為 受到點燃地面強化');
check('元素之章三合一', hook.translateLine(WIND('Ignited, Shocked, and Chilled Ground')), '可被元素地面強化的疾風技能視為 受到點燃、感電、和冰緩地面強化');

console.log('\n===== ' + pass + ' passed, ' + fail + ' failed =====');
process.exit(fail ? 1 : 0);
