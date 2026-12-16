// 從擴充原始碼組出油猴版:userscript/poe2-trade-tw.user.js(+ 只有標頭的 .meta.js 給更新檢查用)。
//
// 用法:node tools/build-userscript.js
//   改完擴充、commit 之後跑一次,把產出的兩個檔也 commit、push 到 main。
//   Tampermonkey 會照 @updateURL 讀 main 上的 .meta.js,版本號比較新就自己更新。
//
// 程式(js/*.js)整份嵌進腳本;字典(data/、json/)不嵌,執行時照 REF(= 跑這支時的 HEAD commit)
// 從 jsDelivr / GitHub raw 下載,所以 data/、json/ 要先 commit 乾淨,HEAD 也要 push 上去。
// 外殼(chrome.* 墊片、app.js 的改寫、油猴選單)在 userscript/template.user.js。
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
const git = (...args) => execFileSync('git', args, { cwd: ROOT }).toString().trim();
const fail = (msg) => { console.error('build-userscript: ' + msg); process.exit(1); };

const manifest = JSON.parse(read('manifest.json'));
const version = manifest.version;

if (git('status', '--porcelain', '--', 'data', 'json')) fail('data/ 或 json/ 有沒 commit 的改動,腳本執行時下載的是 commit 裡的版本');
const ref = git('rev-parse', 'HEAD');

// 外殼只認得這種分工;manifest 改了分工就要跟著改模板
const cs = manifest.content_scripts;
const isMain = (c) => c.world === 'MAIN';
const startIsolated = cs.filter((c) => !isMain(c) && c.run_at === 'document_start').flatMap((c) => c.js);
if (startIsolated.join() !== 'js/app.js') fail('document_start 內容腳本不再只有 js/app.js(模板裡的 syncLocal 是它的改寫),要更新模板');
const pageFiles = cs.filter(isMain).flatMap((c) => c.js);
const contentFiles = cs.filter((c) => !isMain(c) && c.run_at !== 'document_start').flatMap((c) => c.js);

// 頁面層在油猴版的差異:第一次要下載整份字典,等資料的時間拉長;
// 介面字典不能從擴充網址抓,改讀外殼寫進 localStorage 的那份(UI_LS_KEY)。
const PAGE_PATCHES = [
  ['const DATA_WAIT_MS = 2500;', 'const DATA_WAIT_MS = 90000;'],
  [
    "  const uiCatalog = () => {\n" +
    "    const base = document.documentElement && document.documentElement.getAttribute('data-p2t-base');\n" +
    "    if (!base) return Promise.resolve(toCatalog({}));\n" +
    "    return origFetch(base + 'json/translate.zh_TW.json').then((r) => r.json()).then(toCatalog, () => toCatalog({}));\n" +
    "  };",
    "  const readUiDict = () => {\n" +
    "    try { return JSON.parse(localStorage.getItem('p2t-ui-zh_TW') || 'null'); } catch (e) { return null; }\n" +
    "  };\n" +
    "  const uiCatalog = () => {\n" +
    "    const d = readUiDict();\n" +
    "    if (d) return Promise.resolve(toCatalog(d));\n" +
    "    return waitReady().then(() => toCatalog(readUiDict() || {}));\n" +
    "  };",
  ],
];
let page = pageFiles.map(read).join('\n;\n');
for (const [from, to] of PAGE_PATCHES) {
  if (page.split(from).length !== 2) fail('頁面層找不到要改的片段(原始碼改過了?):\n' + from);
  page = page.split(from).join(to);
}

const wrap = (code) => '(function (chrome, fetch) {\n' + code + '\n}).call(window, chromeShim, p2tFetch);';
const matches = [...new Set(cs.flatMap((c) => c.matches))];
const fill = {
  VERSION: version,
  REF: ref,
  MATCH: matches.map((m) => '// @match        ' + m).join('\n'),
  PAGE_CODE: JSON.stringify(page),
  BACKGROUND: read(manifest.background.service_worker),
  CONTENT: contentFiles.map((f) => wrap(read(f))).join('\n'),
};
// 用函式取代,原始碼裡的 $& 之類不會被當成替換樣式
const out = read('userscript/template.user.js').replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => {
  if (!(k in fill)) fail('模板有不認得的佔位符 ' + m);
  return fill[k];
});

try { new Function(out); } catch (e) { fail('產出的腳本語法錯誤:' + e.message); }
const meta = out.slice(0, out.indexOf('// ==/UserScript==') + '// ==/UserScript=='.length) + '\n';
if (!/@version\s+\d/.test(meta) || !/@downloadURL/.test(meta)) fail('標頭不完整');

fs.writeFileSync(path.join(ROOT, 'userscript/poe2-trade-tw.user.js'), out);
fs.writeFileSync(path.join(ROOT, 'userscript/poe2-trade-tw.meta.js'), meta);
console.log(`userscript ${version}(資料 ${ref.slice(0, 7)}):頁面層 ${pageFiles.length} 支、內容腳本 ${contentFiles.length} 支、${(out.length / 1024).toFixed(0)} KB`);
