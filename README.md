# PoE2 Trade 中文化

讓國際版 [Path of Exile 2 交易網站](https://www.pathofexile.com/trade2)支援**繁體中文**:
道具、詞綴、篩選器都能用中文搜尋,搜尋結果中英對照。按「複製物品」一律複製成英文,可以直接貼進 PoB。

> A Chrome extension that brings Traditional Chinese to the official Path of Exile 2 trade site,
> while keeping copied item text in English for Path of Building.

![搜尋結果中英對照](docs/screenshots/screenshot-1.png)

---

## 功能

**搜尋介面**
- 道具名稱:底材、傳奇、通貨、寶石、精髓都顯示「中文 (English)」,打中文或英文都搜得到。
- 詞綴篩選:下拉選單顯示中文,括號保留英文方便比對。
- 進階過濾:類別、稀有度、需求、換界石等面板全部中文。

**搜尋結果**
- 物品名稱、底材、屬性行、需求、介面標籤翻成中文。
- 詞綴「中文在上、灰色英文原文在下」,方便確認。
- 符文、精髓、天賦基石、複合詞綴(「範圍內核心天賦也會賦予…」)都有處理。

**複製物品一律英文**
- 結果卡的複製鈕(包含 PoE Trade Extension 加的「Copy Item」)複製出來的是純英文,
  照遊戲內 Ctrl+C 的格式與順序,貼進 PoB 可以直接解析。
- 用交易站回傳的原始英文資料組,不是把畫面上的中文翻回去,所以不會漏詞綴、不會夾中文。

翻譯與遊戲官方繁體中文、[POEDB](https://poe2db.tw/tw/) 同源,不是機器翻譯。

## 安裝

1. 到 [Releases](https://github.com/Orangeeewei/poe2-trade-tw/releases) 下載最新的 `poe2-trade-zh-<版本>.zip`,解壓縮。
2. 開 `chrome://extensions`(Brave 是 `brave://extensions`、Edge 是 `edge://extensions`),打開右上角「開發人員模式」。
3. 「載入未封裝項目」→ 選解壓縮後的資料夾。
4. 點瀏覽器右上角的擴充圖示 →「繁體中文化(zh_tw)」,然後重新整理交易站頁面。

更新:下載新版覆蓋同一個資料夾,到擴充功能頁按重新載入,再重新整理交易站。

**遊戲改版後**:擴充圖示 →「清除快取」→ 再按一次「繁體中文化」,新道具、新詞綴就會出現。

### 油猴版(會自動更新)

不想每次手動換資料夾,可以改用油猴腳本,功能跟擴充一樣,更新由 Tampermonkey 自己從 GitHub 抓:

1. 瀏覽器裝 [Tampermonkey](https://www.tampermonkey.net/)。
2. 打開 [`userscript/poe2-trade-tw.user.js`](https://raw.githubusercontent.com/Orangeeewei/poe2-trade-tw/main/userscript/poe2-trade-tw.user.js),Tampermonkey 會跳出安裝頁,按「安裝」。
3. 開交易站(`www.pathofexile.com/trade2` 或 `pathofexile2.com/trade`)。第一次要下載字典,等十幾秒會自己套用繁中。

- 擴充和油猴版擇一使用,兩個同時開會互搶。
- 更新:Tampermonkey 預設每天檢查一次,有新版自己裝;想馬上更新就在 Tampermonkey 的腳本列表按「檢查更新」。
- 遊戲改版後:Tampermonkey 圖示 → 本腳本的「清除快取並重新下載」。

## 運作原理

| 檔案 | 執行環境 | 做什麼 |
|------|----------|--------|
| `js/background.js` | service worker | 抓國際服與台服交易 API 的道具、詞綴清單(`/api/trade2/data/*`),依 id 對照組成翻譯資料,快取在本機 |
| `js/app.js` | content script(document_start) | 把翻譯資料寫進頁面的 localStorage,並告訴頁面層擴充網址與語系 |
| `js/inject.js` | 頁面層(MAIN world,document_start) | 攔下網站對 `/api/trade2/data/{items,stats,static,filters}` 的請求,直接回傳翻譯資料 → 搜尋介面變中文;把網站介面語系切成 zh-TW 並補上擴充的介面字典 |
| `js/copy-en.js` | 頁面層(MAIN world) | 記下 `/api/trade2/fetch/` 回傳的原始英文物品資料;按複製時把剪貼簿內容換成英文 |
| `js/result.js` | content script | 結果卡的詞綴:依交易站 stat id 對照台服官方文字,改成中英雙語 |
| `js/engine.js` | content script | 其餘文字:名稱、底材、屬性、介面標籤,以及 `result.js` 對不上的詞綴,用 `data/` 的官方模板翻 |

只改文字節點的值,不增刪網站的元素,Vue 的 DOM 結構完整保留。

## 資料來源

- `data/dict.json`:名稱、整句描述、介面詞(poe2db.tw 中英頁面對照 + 官方遊戲資料匯出)。
- `data/stat-templates.json`:詞綴模板,來自遊戲的 `stat_descriptions`(28,000+ 條中英對照)。
- `json/`:交易站介面字典與手工補充標籤。
- 詞綴的主要對照來自台服交易 API(`pathofexile.tw`),由 `background.js` 在你的瀏覽器裡即時抓。

## 隱私

**不收集任何個人資料**,沒有分析、沒有追蹤。翻譯在你的瀏覽器本機進行,
對外只向 `pathofexile.com` 與 `pathofexile.tw` 的官方交易 API 抓公開的道具與詞綴清單。
詳見 [`PRIVACY.md`](PRIVACY.md)。

## 開發

測試(Node.js 22+,不用裝套件):

```bash
node tests/test_fixes.js
node tests/test_inject.js
node tests/test_items.js
node tests/test_modshape.js
node tests/test_copy_en.js
node tests/test_stats.js
```

打包成商店上傳檔(只含擴充必要檔,不含 `tools/`、`tests/`、`docs/`):

```bash
python tools/pack-extension.py      # 產生 dist/poe2-trade-zh-<版本>.zip
```

發新版:改 `manifest.json` 的版本號 → 在 [`CHANGELOG.md`](CHANGELOG.md) 加一段 `## x.y.z — 日期` → 打包 →
push、打 tag `v<版本>` → 建 GitHub Release 並附上 zip。商店表單文案見 [`docs/STORE-LISTING.md`](docs/STORE-LISTING.md)。

油猴版:擴充改好、commit 之後跑

```bash
node tools/build-userscript.js      # 產生 userscript/poe2-trade-tw.user.js 與 .meta.js
```

再把這兩個檔 commit、push 到 main,裝了油猴版的人就會自動更新(版本號跟 `manifest.json` 一樣,
版本號沒變 Tampermonkey 不會更新)。程式整份嵌進腳本;字典不嵌,執行時照當下 HEAD 的 commit
從 jsDelivr 下載,所以 `data/`、`json/` 要先 commit,沒 commit 工具會拒絕產生。
外殼(`chrome.*` 的替代、`app.js` 的改寫、油猴選單)在 `userscript/template.user.js`。

## 附帶工具:Exiled Exchange 2 繁中補丁

[Exiled Exchange 2](https://github.com/Kvan7/exiled-exchange-2)(EE2)的繁中資料常落後英文一截,
新賽季的詞綴顯示「Not recognized modifier」、新傳奇顯示「未知物品」。`tools/` 拿本專案的對照資料把缺的補回去
(與擴充本身無關,不會打包進擴充):

```bash
python tools/ee2-patch.py diff        # 看繁中缺了哪些詞綴、傳奇
python tools/ee2-patch.py missing     # 查交易站有、EE2 連英文都沒收的(要連網)
python tools/ee2-patch.py apply       # 補上(先關掉 EE2;會先備份 app.asar.bak)
python tools/ee2-patch.py restore     # 還原
python tools/ee2-watch.py --install   # 登入時自動在背景跑:EE2 自動更新後自動補回去
```

查不到中文的詞綴寫在 `tools/ee2-stats-override.zh_TW.json`,EE2 完全沒收的詞綴與傳奇寫在
`tools/ee2-stats-extra.json`、`tools/ee2-items-extra.json`。細節見 CHANGELOG 的 0.1.7 段落。

## 檔案

| 路徑 | 用途 |
|------|------|
| `manifest.json` | 擴充宣告(Manifest V3) |
| `options.html`、`js/popup.js` | 擴充圖示的選單(切換語系、清除快取) |
| `js/` | 擴充程式(見「運作原理」) |
| `data/`、`json/` | 翻譯字典與詞綴模板 |
| `lib/materialize/` | 選單的 CSS |
| `userscript/` | 油猴版:外殼模板與產出的腳本(`tools/build-userscript.js` 產生) |
| `tests/` | 測試(不打包進擴充) |
| `tools/` | 打包腳本與 EE2 補丁工具(不打包進擴充) |
| `docs/` | 商店上架文案與截圖 |
