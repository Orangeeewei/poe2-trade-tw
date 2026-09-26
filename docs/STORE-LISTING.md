# Chrome Web Store 上架文案與清單

把以下內容貼進 [Chrome 開發人員主控台](https://chrome.google.com/webstore/devconsole) 的對應欄位。
上傳的檔案:`dist/poe2-trade-zh-<版本>.zip`(用 `python tools/pack-extension.py` 產生)。

---

## 基本資訊

| 欄位 | 內容 |
|------|------|
| 名稱 Name | PoE2 Trade 中文化 |
| 類別 Category | 工具(Tools) |
| 語言 Language | 中文(繁體)/ Chinese (Traditional) |

## 摘要 Summary(上限 132 字)

```
讓國際版 Path of Exile 2 交易網站支援繁體中文:道具、詞綴、篩選器都能用中文搜尋,結果卡中英對照。翻譯與遊戲官方、POEDB 同源,不收集個資。
```

## 詳細說明 Description

```
把國際版 Path of Exile 2(流亡黯道 2)官方交易網站 pathofexile.com/trade2 中文化,
讓你用中文找裝備、選詞綴、看結果,不用再對著英文猜。

【搜尋介面】
• 道具名稱:底材、傳奇、通貨、寶石、精髓都顯示「中文 (English)」,打中文或英文都能搜到
• 詞綴篩選:下拉選單顯示中文,括號保留英文方便比對
• 進階過濾:類別、稀有度、需求、換界石等面板全部中文

【搜尋結果】
• 物品名稱、底材、屬性行、需求、介面標籤翻成中文
• 詞綴採「中文在上、灰色英文原文在下」的雙語顯示,方便確認
• 符文、精髓、天賦基石等特殊詞綴也有處理

【資料來源】
翻譯與遊戲官方繁體中文、POEDB(poe2db.tw)同源,不是機器翻譯。
遊戲改版後更新資料檔即可跟上,新底材、新傳奇會自動對照,不用等人工補。

【隱私】
不收集任何個人資料,沒有追蹤或分析。翻譯在你的瀏覽器本機進行,
對外只向 pathofexile.com 與 pathofexile.tw 的官方交易 API 抓公開的道具與詞綴清單。
```

---

## 隱私權實務 Privacy practices(審查必填)

**單一用途 Single purpose**

```
把 Path of Exile 2 官方交易網站(pathofexile.com/trade2)的搜尋介面與搜尋結果翻譯成繁體中文,並支援中文搜尋。
Translate the search UI and search results of the official Path of Exile 2 trade site (pathofexile.com/trade2) into Traditional Chinese, and allow searching in Chinese.
```

**權限理由 Permission justifications**

| 權限 | 理由(可直接貼) |
|------|------|
| `storage` | 在本機快取從官方 API 抓到的道具與詞綴清單以及組好的翻譯資料,避免每次開頁重抓。Cache the item/stat lists fetched from the official API and the assembled translation data locally, so they are not re-fetched on every page load. |
| `unlimitedStorage` | 翻譯資料含官方詞綴模板與名稱字典,約 10 MB,超過 storage 預設的 10 MB 上限。The translation data (official stat templates plus the name dictionary) is about 10 MB, above the default storage quota. |
| 主機 `https://www.pathofexile.com/trade2/*` | 擴充的核心用途:在官方交易頁面注入翻譯。Core purpose: inject translations into the official trade site pages. |
| 主機 `https://www.pathofexile.com/api/trade2/*` | 抓取官方公開的道具與詞綴清單(items / stats / static / filters),作為翻譯對照的英文端。Fetch the official public item and stat lists (items / stats / static / filters) as the English side of the translation. |
| 主機 `https://pathofexile.tw/api/trade2/*` | 抓取台灣官方伺服器的同一組公開清單,作為詞綴與篩選器的繁體中文端。Fetch the same public lists from the official Taiwan server as the Traditional Chinese side for stats and filters. |

**遠端程式碼 Remote code**:選「否 / No, I am not using remote code」。
擴充只向官方 API 抓 JSON 資料,不下載也不執行任何遠端程式碼;所有程式與字典都在套件內。

**資料用途 Data usage**:全部不勾。本擴充不收集、不傳送任何使用者資料。
隱私權政策網址:把 `PRIVACY.md` 放到公開網址(GitHub repo 或 Gist 皆可)後填入。

---

## 圖片素材(需自備截圖)

| 素材 | 規格 | 狀態 |
|------|------|------|
| 商店圖示 Store icon | 128×128 PNG | 已有 `images/128x128.png` |
| 螢幕截圖 Screenshot | 1280×800 或 640×400,至少 1 張(最多 5) | 需自備 |
| 小型宣傳磚 Small promo tile(選填) | 440×280 | 選填 |

**建議截圖**(開 pathofexile.com/trade2,擴充已開啟):
1. 道具搜尋下拉:打中文出現「中文 (English)」的清單
2. 詞綴篩選下拉與進階過濾面板(全中文)
3. 搜尋結果卡:名稱、屬性、詞綴中英對照

截圖建議 1280×800:F12 切換裝置工具列,寬高設 1280×800 後截圖。

---

## 上架前檢查清單

- [ ] `python tools/pack-extension.py` 產生 zip
- [ ] 解壓 zip 到空資料夾,在 `chrome://extensions` 用「載入未封裝項目」載入,實測搜尋與結果卡正常
- [ ] `manifest.json` 版本號已推進(商店不接受重複版本)
- [ ] 準備 1 到 5 張截圖
- [ ] 開發人員主控台:上傳 zip → 填上方文案 → 填隱私權實務 → 提交審查
- [ ] 首次上架需付 Google 開發者一次性註冊費 5 美元

## 審查常見退件與對策

| 退件理由 | 對策 |
|------|------|
| 權限用途不明 | 每個權限都填上表的理由,尤其 `unlimitedStorage` 要說明資料量 |
| 疑似遠端程式碼 | 說明只抓 JSON 資料、程式全在套件內;`inject.js` 是套件內的檔案,由內容腳本注入頁面 |
| 單一用途不清楚 | 貼上方「單一用途」一句,不要列一堆功能 |
| 版本號重複 | 推進 `manifest.json` 的 `version` 再重新打包 |
