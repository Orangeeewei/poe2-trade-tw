# 隱私權政策 / Privacy Policy

**擴充功能名稱 / Extension:** PoE2 Trade 中文化
**最後更新 / Last updated:** 2026-09-19

---

## 繁體中文

本擴充功能不收集、不儲存、不傳送任何個人資料。

- **不收集個人資訊**:不蒐集姓名、Email、遊戲帳號、IP、瀏覽記錄或任何可識別個人的資料。
- **不追蹤、不分析**:沒有任何分析、廣告或追蹤程式碼。
- **本機運作**:翻譯完全在你的瀏覽器本機進行。擴充讀取 pathofexile.com/trade2 頁面上的文字、
  把英文換成中文,頁面內容與你的搜尋條件不會被傳送到任何第三方伺服器。
- **唯一的對外連線**:背景程式向 Path of Exile 官方交易 API(`www.pathofexile.com/api/trade2`
  與 `pathofexile.tw/api/trade2`)抓取公開的道具與詞綴清單,作為翻譯對照。這是網站本身就會
  抓的同一組公開資料,不會上傳你的任何資訊,也不會下載或執行任何遠端程式碼。
- **本機儲存**:抓到的清單與組好的翻譯資料透過 `chrome.storage.local` 與頁面的 localStorage
  快取在你的裝置上,只為了避免每次開頁重抓。此資料只存在你的瀏覽器,移除擴充即一併清除。

### 權限用途
- `storage`、`unlimitedStorage`:在本機快取翻譯資料(約 10 MB)。
- `host: www.pathofexile.com/trade2`:在官方交易頁面注入翻譯(擴充的核心用途)。
- `host: www.pathofexile.com/api/trade2`、`host: pathofexile.tw/api/trade2`:抓取官方公開的道具與詞綴清單。

---

## English

This extension does not collect, store, or transmit any personal data.

- **No personal information** is collected (no name, email, game account, IP, or browsing history).
- **No tracking or analytics**: there is no analytics, advertising, or tracking code.
- **Runs locally**: translation happens entirely in your browser. The extension reads text on
  pathofexile.com/trade2 pages and replaces English with Chinese. Page content and your search
  criteria are never sent to any third-party server.
- **Only outbound connection**: the background script fetches the public item and stat lists from
  the official Path of Exile trade API (`www.pathofexile.com/api/trade2` and
  `pathofexile.tw/api/trade2`) to build the translation mapping. This is the same public data the
  site itself loads; it uploads nothing and downloads or executes no remote code.
- **Local storage**: the fetched lists and assembled translation data are cached on your device via
  `chrome.storage.local` and the page's localStorage solely to avoid re-fetching. They stay in your
  browser and are removed when you uninstall the extension.

### Permission justifications
- `storage`, `unlimitedStorage`: cache the translation data (about 10 MB) locally.
- `host: www.pathofexile.com/trade2`: inject translations on the official trade site (the extension's core purpose).
- `host: www.pathofexile.com/api/trade2`, `host: pathofexile.tw/api/trade2`: fetch the official public item and stat lists.
