# 更新日誌

## 未發布:油猴版自動更新

- 新增 `userscript/`:由 `tools/build-userscript.js` 從擴充原始碼組出 `poe2-trade-tw.user.js`,
  `@updateURL` / `@downloadURL` 指向 main 分支的 raw 檔,Tampermonkey 會自己檢查更新。
  程式整份嵌進腳本,字典執行時照產生當下的 commit 從 jsDelivr 下載。外殼沿用 0.1.9.4 手工移植版
  (`chrome.*` 改用 IndexedDB 與 GM_xmlhttpRequest、`app.js` 改寫成 syncLocal、油猴選單)。
- `background.js`:變數 `static` 改名 `static_`(嚴格模式的保留字,油猴版移植時也是這樣改);
  在 pathofexile2.com 上跑(油猴版)時改抓同網域的 `/api/trade/data/`。擴充本身行為不變。

## 0.1.11 — 2026-12-16

- pathofexile2.com/trade 的網站按鈕與標題也換成中文（搜尋、清除、顯示／隱藏篩選、啟動線上搜尋、篩選器、
  + 新增數值過濾、歷史訊息、帳號：等）。用詞取自舊站切 zh-TW 時載入的兩份官方介面目錄，
  存成 `json/site-ui.zh_TW.json`（193 條），`engine.js` 只在這個網域整句比對替換，Vue 重繪後會再換一次。
- 結果數「Showing 100 results (10000+ matched)」改照官方用詞「顯示 100 筆結果 (10000+ 筆符合)」，
  符合數帶「+」也對得上。
- 新站的聯盟選單不帶「PoE2 - 」前綴，另外對到「瓦爾克拉斯征服者」這類中文名。
- 沒翻：新站頂端的官網導覽列（Full release、Game、Community…）與頁尾，官方目錄沒有這些字；
  篩選器底下的說明小字（Includes base value…），官方目錄也沒有。

## 0.1.10 — 2026-12-16

- 支援新網址 `pathofexile2.com/trade`（含 www）：manifest 加上這兩個網域；資料 API 在這裡是
  `/api/trade/...`（舊站是 `/api/trade2/...`），`inject.js` 與 `copy-en.js` 兩種路徑都攔。
  `app.js` 一併清掉新站自己的 `lscache-trade<items|stats|…>` 英文快取。
- 新站的語系跟著網址與網域走，把 `<html lang>` 改成 zh-TW 會讓路由卡住、整頁空白，
  所以這個網域不切介面語系：詞綴篩選、道具、結果卡照常翻，網站本身的按鈕文字維持英文。

## 0.1.9 — 2026-12-14

- 1.0 新詞綴補上灰色英文：台服交易站還沒收的詞綴，`result.js` 對不到就交給 `engine.js` 用官方模板翻，
  以前翻完只剩中文。現在 `result.js` 放手時把原文記在 `data-p2t-en`，`engine.js` 翻好後照原本樣式補一行英文。
- 「Hits with this Weapon Impale」的台服模板寫成「以此MartialWeapon造成的擊中」，標籤沒代換。
  讀模板時把 `MartialWeapon` 換成「武器」（物品詞綴與篩選器都會用到），`TRANSLATION_BUILD` 6 → 7。
- 台服沒收的 1.0 技能，「給予技能」後面的連結文字（例：`Level 5 Shadowstep`）原本整段英文，
  現在照字典換成「Level 5 潛影步伐」。
- 抽查 8 件 1.0 新傳奇（Bonemeld、Siegebreaker、Abyssus、Nightwalker、The Leviathan、Ashcaller、
  Riptide、Windripper），各看前 3 筆，詞綴都是中文加灰色英文。

## 0.1.8 — 2026-12-12

### 跟上 PoE2 1.0（瓦爾克拉斯征服者）

- `data/` 換成 1.0.0.1 的官方資料匯出：名稱 10,428 → 11,658、整句描述 20,216 → 22,828、
  詞綴模板 28,240 → 31,888。1.0 拿掉的舊條目留著，標準聯盟的舊物品還翻得出來。
- 篩選器詞綴補翻：1.0 開服時台服交易站只收 6,075 條詞綴，國際服有 8,779 條，差的 2,707 條原本整條英文
  （crafted 815、fractured 789、explicit 854 最多）。`background.js` 的 `fillStatText` 改成三段對照：
  台服同 id → 同一個 stat hash 在其他分類的中文 → `stat-templates.json` 官方模板。
  實測 12/12 兩邊 API：國際服 8,923 條全部留在選單裡，8,733 條（98%）有中文，剩 190 條台服跟遊戲檔都沒有對應句，
  維持英文。選項文字是「中文 (English)」，打中文或英文都搜得到。
- 台服有些條目本身就是英文，以前會組成「English (English)」，現在沒有中文就只放英文。
- 清單一律照國際服：篩選器（filters）以前直接整份換成台服的，台服多出或少掉的篩選、選項會跟著變。
  新的 `overlayFilters` 結構照國際服，只用 id 換文字；通貨分類名稱也改用分類 id 對，不再靠陣列位置。
  12/12 重掃：詞綴 8,923、道具 4,261、通貨 689、篩選器 204 條，id 跟國際服逐條相同。
- `TRANSLATION_BUILD` 3 → 6：擴充重新載入後會自動重組翻譯，不用手動清快取。
- 新增 `tests/test_stats.js`。

### 修正：停用快取重新整理後，搜尋介面整片變回英文

- `inject.js` 以前是 `app.js` 用 `<script src>` 插進頁面，這種插法是非同步的。開發者工具勾了停用快取時，
  網站自己的程式先跑、先打 `/api/trade2/data/*`，攔截還沒掛上，拿到的就是英文。
  改成在 manifest 用 `world: "MAIN"` + `document_start` 載入 `inject.js`、`copy-en.js`、`translate.zh_TW.js`，
  保證比網站任何程式都早。`app.js` 改成只寫資料，另外把擴充網址（`data-p2t-base`）和語系（`p2t-lang`）留給頁面層。

### 修正：1.0 網站的按鈕與欄位名稱是英文

- 1.0 的網站改用 gettext 目錄（`window.localeContext`）翻介面，舊的全域 `__` 字典沒人讀了，
  「Search Items...」「Activate Live Search」「Clear」「Hide Filters」這些都退回英文。
  這個翻譯器在語系是英文時直接回原文，所以 `inject.js` 開機前把 `<html lang>` 改成 `zh-TW`
  （網站會順便載官方的 zh_TW 目錄），再把 `json/translate.zh_TW.json`（1,241 條）轉成同一種格式加成第二份來源，
  官方有的以官方為準。選「還原英文」時不動。
- 1.0 聯盟名稱（瓦爾克拉斯征服者、專家模式）補進 `json/ui-labels.trade.json`。聯盟選單在 vue-multiselect 裡，
  翻譯引擎整個略過，所以 `engine.js` 另外加 `leaguePass`，只換跟聯盟名完全相同的文字節點。
- `json/item-affix-names.zh_TW.json` 補進 `web_accessible_resources`，不然內容腳本讀不到，魔法物品名只翻得到底材。
- 開發用：未封裝載入時，開 trade2 網址加 `#p2t-reload` 會重新載入擴充（商店版有 `update_url`，不會觸發）。

### 新增：魔法物品前後綴名、稀有物品隨機名中文化

- 新檔 `json/item-affix-names.zh_TW.json`：由 1.0.0.2 遊戲資料的 `Mods.Name`（物品詞綴，前綴 634、後綴 542）
  與 `Words.Text2`（稀有名前字 179、後字 429）中英逐列對照產生，產生腳本 `tools/build-affix-names.js`。
- `engine.js` 的 `translateItemName` 照遊戲 ClientStrings 的組字規則拼：「Crackling Cultist Bow of the Panther」→
  「劈哩啪啦的豹之教徒之弓」，「Tranquil Urge」→「寧靜 迅步」。底材必須是已知名稱、前後綴都要在表裡才翻，
  其他英文不會被誤判。

- 改成中文介面後網站打 API 會帶 `Accept-Language: zh-TW`，`inject.js` 把它改回 `en-US`，
  物品資料維持英文原文（`copy-en.js`、`result.js` 靠英文比對）。

## 0.1.7 — 2026-09-26

### 修正:結果卡「複製物品」夾中文,貼進 PoB 認不得底材

網站原生的複製鈕有一部分是直接讀畫面上的字:詞綴讀到 result.js 改寫後的「中文 + 灰色英文」,
名稱、底材、屬性標籤讀到 engine.js 翻好的中文。拿去 PoB 解析,底材找不到、品質與物品等級沒讀到,
每一行中文都變成解析失敗的詞綴。

新增 `js/copy-en.js`(頁面層,由 app.js 注入),複製出來的一律是英文:

- 攔 `/api/trade2/fetch/` 的回應,記下每件物品的原始英文 JSON;攔寫剪貼簿的三條路
  (`navigator.clipboard.writeText`、copy 事件的 `setData`、`execCommand('copy')`),
  是物品文字又含中文才動,用文字裡的英文詞綴、物品等級、備註比分認出是哪一件。
- 網站原本的格式照留,只換含中文的部分:名稱與底材照位置換成 JSON 的 `name` / `typeLine`;
  「標籤:值」用值去對 JSON 的屬性換回英文標籤;詞綴段照 JSON 重排,網站已經印出來的英文行原樣沿用,
  只剩中文的用 JSON 補。認不出來的中文行直接拿掉。
- **網站會漏印混合詞綴**(一個詞綴帶兩條屬性,畫面上標「(部分)」的那種):實際案例 6 條詞綴只複製出 4 條。
  詞綴段照 JSON 重排之後會補回來。
- 兩處順便照遊戲內複製的格式修:網站把「物品等級」印在「插槽」前面,PoB 看到物品等級之後的第一段
  就當成詞綴開始,插槽那行變成解析失敗的詞綴 → 對調;底材下面多印的類別行(「細杖」)拿掉。
- **使用者按的「Copy Item」根本不是網站的鈕**,是另一個擴充 PoE Trade Extension(3.0.63)加在結果列左欄的。
  它的 content script 讀 `.item-popup` 的 `innerText` 組文字(讀到本擴充改寫後的「中文 + 英文」),
  再從它自己的隔離環境呼叫 `navigator.clipboard.writeText`。各擴充的 content script 各有一套 JS 物件,
  頁面層、本擴充的 content script 都攔不到這一呼叫 —— 前兩版在使用者的 Brave 上完全沒作用就是這個原因。
  改成:在 `window` 的冒泡階段接結果列左欄的複製鈕(比按鈕自己的 onclick 晚),等 80ms 讓它先寫完,
  再用 JSON 照遊戲內 Ctrl+C 的格式組一份英文(`formatItem`)蓋掉。title 被本擴充翻成中文也認得,
  「Copy Item HTML」排除。它原本的文字還有兩個問題也一起沒了:「Corrupted」是找畫面上字剛好等於
  `Corrupted` 的元素(翻成「已汙染」就漏掉),物品等級印在插槽前面。
- `formatItem` 不放賣家備註:PoB 用不到,而且沒有隨機詞綴的物品(白板傳奇)PoB 會把它當詞綴。
  未鑑定的留 `Unidentified`,拿掉的話 PoB 認不出稀有物品的底材(實測)。
- 驗收:交易站抓的 43 件真實物品(稀有、傳奇、戒指、胸甲、武器、未鑑定)全部用 `formatItem` 組好丟進
  PoB headless:底材 43/43、物品等級 43/43,詞綴 275 行解析成功;失敗的 43 行除了未鑑定那件的
  `Unidentified`,全是 PoB 0.23.1 本身還不支援的詞綴(`Bonded:` 符文、`+1 Suffix Modifier allowed`、獵首特效等)。
- 網站自己的複製路徑也補齊(使用者沒按到,但保留):
  clipboard.js 這類套件把文字放進隱藏的 textarea、呼叫 `select()` 但**不一定 focus**,再 `execCommand('copy')`,
  所以不能只看 `activeElement` —— 改成掃所有有選取範圍的文字方塊;另外掛 capture 階段的 `copy` 事件當最後一道
  (沒人 `setData` 時由擴充放英文),並攔 `navigator.clipboard.write(ClipboardItem)`。
- 對不到原始資料時(例如頁面載入前就在的結果)改用查表後備,**保證不留中文**:屬性標籤照本擴充字典換回英文,
  有英文對照的詞綴留英文那行,其餘中文行拿掉。物品等級這類值對不上 JSON 的屬性行也改查表,不再整行丟掉。
- 載入時在 console 印「英文複製已啟用」,方便確認擴充有重新載入。
- 出任何錯都改走查表後備,寧可少一行也不貼出中文。本來就是英文的文字、密語等非物品文字完全不動。
- 驗收:用 PoB(PoE2)0.23.1 headless 的 `Item` 解析器讀轉完的文字。使用者回報的那件原本
  `base=undefined`、13 行解析失敗;轉完認得底材、品質 20、物品等級 81,詞綴只剩 PoB 本身還不支援的
  `Bonded: … random Charge …` 一行失敗(交易站兩件真實物品同樣只剩 PoB 不支援的詞綴)。
- 測試:新增 `tests/test_copy_en.js`(PART I,42 項;物品 JSON 取自交易站真實回應,含使用者回報的兩件),
  `tests/test_inject.js` 注入清單改為三支腳本。

## 0.1.7 同期的工具(`tools/`,不打包進擴充)— 2026-09-20 ~ 09-24

### 修正:EE2 把新傳奇當「未知物品」、改過英文名的傳奇搜不到

EE2 0.16.3 的 `items.ndjson` 有兩種傳奇壞掉,中英文玩家都一樣:

- **沒名字的空殼**(5 筆):產生器拿不到新傳奇的名字,只留一筆有底材、沒名字的,
  查價跳「未知物品」。綺夢(Reverie,一般與符煉兩種底材)、艾許特拉之路、
  薩弗林的決心、扎伊達的長壽。
- **英文名過期**(4 筆):GGG 改了英文名,EE2 認得這件,但拿舊名去交易站搜,搜不到東西。
  Brynabas → Byrnabas、The Immortan → The Road Warrior、
  Splinter of Loratta → Splinter of Lorrata(兩種底材)。

`tools/ee2-items-extra.json` 列出要補的;空殼找得到就填進去,找不到才新增;
有 `rename_from` 的是原地改英文名。**不能新增一筆同中文名的**:EE2 查物品是
`命名空間::名字` 的雜湊二分搜尋後往下讀連續同名的幾行,兩段同名不相連,只會找到其中一段。

- 索引不整份重建,保留原本每一對、只換位移:EE2 產生器有怪癖(空殼登記成
  `UNIQUE::undefined`、中文撞名的登記兩次),重建出來跟原檔對不齊。
- EE2 自己有中文撞名(兩顆寶石都叫「絕望」、兩把十字弓都叫「緊繃十字弓」),
  同一個雜湊登記兩次,二分搜尋落在哪筆看陣列長度 —— 補丁一加新的對,落點就換人。
  先記下原檔實際落點,其他同雜湊的(原本就永遠查不到)拿掉,行為跟原檔一致。
- 驗收:照抄 EE2 的查找邏輯把 4,063 筆跑一遍,原本查得到的除了那 4 筆舊英文名之外全部照舊,
  新增 9 筆查得到。
- `missing` 也查傳奇:抓交易站 `api/trade2/data/items`,列出 EE2 不認得的,直接印成可以貼進
  json 的格式;同底材上 EE2 有交易站已經沒有的英文名、中文又一樣,就自動帶上 `rename_from`。
  拿空的 json 跑一次,印出來的跟手寫的 9 筆完全一樣。
- watcher 也盯 `ee2-items-extra.json`。

### 新增:`tools/ee2-patch.py`,把 Exiled Exchange 2 缺的繁中詞綴補回去

EE2(Exiled Exchange 2)每個語言各自帶一份 `data/<lang>/stats.ndjson`。英文那份跟著遊戲更新,
繁中那份 0.16.3 少了 98 條 —— 新賽季的維里西姆、符文保護、命定符文、探險地圖詞綴都在裡面。
少掉的那幾條在 EE2 裡顯示「Not recognized modifier」,整件物品連帶查不了價。

工具跟擴充無關,不會被 `pack-extension.py` 收進 zip,純粹是拿本專案既有的資料去修別人的程式。

- 對照來源是 `data/stat-templates.json`(官方 stat_descriptions 的中英對照,28,240 條),
  查不到的寫在 `tools/ee2-stats-override.zh_TW.json`。0.16.3 實測 98 條裡 93 條補得上。
  拿 poe2db 的探險碑牌詞綴表當驗收:23 條裡 22 條對得上(剩 1 條 EE2 英文資料本身就沒收)。
- 中文句子照英文那邊的 matcher 結構生,不是照 ref 生:英文一條詞綴常收兩句,可變的複數句(帶 `#`)
  加寫死 1 的單數句(帶 `value`)。中文沒有單複數,對照表只給得出寫死數字那句,所以把數字換成 `#`
  補出另一句 —— 少了它,碑牌上 roll 到 2 的詞綴一律對不上。
- 數值前的 `+` 要多留一句沒有 `+` 的:EE2 正規化時把正負號連同數字一起換成 `#`
  (`+30(30-40)%` → `#%`),所以遊戲裡寫 `+#%` 的句子得拿沒有 `+` 的版本去對。
- **EE2 連英文都沒收的詞綴**寫在 `tools/ee2-stats-extra.json`,整條(含交易站 stat id)自己給。
  這種不是翻譯問題,英文玩家一樣查不了。目前收一條:探險碑牌的
  `Expeditions have +#% Surpassing chance to contain an additional Verisium Remnant`
  (`explicit.stat_3653794255`)。補完探險碑牌 23 條詞綴全部對得上。
- 新增 `missing` 指令:抓交易站的 `api/trade2/data/stats`,跟 EE2 收的 stat id 對,
  列出完全沒收的。同一顆 stat 的選項變體(id 帶 `|`)只要本體有收就跳過,不然全是雜訊。
  0.16.3 對下來只剩 27 條沒收(20 條是試煉「獻祭 N 個通貨」那一家,7 條是符文版的寶石等級)。
  交易站對 User-Agent 很挑,短的會吃 403,所以送完整的瀏覽器 UA;連不上可以先自己存一份,
  用 `--stats-json` 讀本機檔。
- 剩下 5 條是中文句子跟現有詞綴一模一樣(如 `Causes #% increased Stun Buildup` 與
  `#% increased Stun Buildup` 都是「增加 #% 暈眩累積」)。這種**故意不補**:EE2 的 matcher 索引
  是 hash 二分搜尋,同一句對到兩條會隨機挑一條,補下去連本來好的那條也一起壞。
  工具會把撞句的列出來讓人決定。物品端不受影響,那幾句本來就會被現有那條接住。
- 重建 `stats-ref.index.bin` / `stats-matcher.index.bin`:FNV-1a 32 位元雜湊對行首位移,
  照 hash 排序。位移算的是 JS 字串索引(UTF-16 code unit)不是 byte —— EE2 是拿
  `fetch().text()` 的字串在 `indexOf`,中日韓字在這裡 1 個字算 1 不算 3。
- `tools/asarlib.py`:讀寫 Electron 的 app.asar,換檔後重算每個檔的 offset 與 SHA256 integrity。
  EE2 的 `EnableEmbeddedAsarIntegrityValidation` fuse 是關的,所以改完不會被 Electron 擋下來。
- `apply` 會先備份成 `app.asar.bak`,旁邊記一份 `app.asar.bak.json`(EE2 版本、原檔與補完檔的 SHA256)。
  EE2 自動更新後 app.asar 換成官方新檔,補丁沒了,再跑一次 `apply` 就好 —— 工具認得出檔案換過,
  會拿新版重新備份,不會留著上一版的舊檔;`restore` 則會擋下「拿舊版 app.asar 蓋新版 EE2」,
  真要蓋得加 `--force`。更新本身不會被補丁弄壞,electron-updater 差分比對的對象是 updater 快取裡的
  舊安裝檔,不是裝好的 app.asar。

### 新增:`tools/ee2-watch.py`,EE2 自動更新後自動把補丁補回去

盯著 `resources/app.asar` 的大小與 mtime,變了就跑一次 `ee2-patch.py apply`。
EE2 開著時檔案鎖住寫不進去,留旗標下一輪再試,所以「關掉 EE2 → 更新裝上去 → 重開」
這個流程走完,下次啟動的 EE2 已經是補好的。`--install` 放一支 `.vbs` 到使用者的啟動資料夾,
`--uninstall` 移除,`--status` 看裝了沒、有沒有在跑、log 最後幾行。log 在 `dist/ee2-watch.log`。

- **不走工作排程器**:`schtasks` 建登入觸發的工作要系統管理員,啟動資料夾不用。
- `.vbs` 存成帶 BOM 的 UTF-16:wscript 沒有 BOM 就當 ANSI 讀,專案路徑有中文會整條爛掉。
  用 `.vbs` 包一層是為了完全不閃視窗(pythonw 本身沒有主控台,vbs 再把它丟到背景)。
- 檔案鎖擋重複執行:登入自動啟動之後又手動跑一次,不該變成兩個在搶著寫同一顆 app.asar。
  鎖用 `msvcrt.locking` 不記 PID,行程死掉鎖自己會放掉,不會留下卡死的鎖檔。
- 指紋除了 app.asar 也看對照表(override / extra / stat-templates):自己改了譯文卻沒動到
  app.asar 的話,只盯 app.asar 是不會重跑的。
- 子行程要指定 `PYTHONIOENCODING=utf-8`:不指定的話它用主控台預設編碼(cp950)吐中文,
  這邊照 utf-8 讀就變亂碼,「EE2 還開著」這類判斷會整個失效,錯當成不明錯誤。

## 0.1.6 — 2026-09-05

### 修正:搜尋介面(詞綴下拉、進階過濾、道具分類)整片退回英文,結果卡正常

搜尋介面的中文一直是靠「把台服資料寫進 localStorage 的 `lscache-trade2*`,讓官方網站自己的快取機制讀到」。
這條路只要網站改快取 key、改成不看 localStorage、或快取被清掉後網站抓回英文並自行快取,就整片失效,
而且擴充只在 `updated` 變動時才會重寫,壞了不會自己好。

- **新增 `js/inject.js`(頁面層攔截)**:直接攔下網站對 `/api/trade2/data/{items,stats,static,filters}` 的請求
  (fetch 與 XMLHttpRequest 都接),回傳翻譯後的資料。網站之後用什麼方式快取都無所謂。
  資料還沒寫好最多等 2.5 秒,等不到就放行原請求,不會卡住網站。
- **`js/app.js` 自我修復**:每次載入都檢查四把 key 是否齊全,缺了就重寫(不再只看 `updated`);
  寫入失敗(多半是 localStorage 配額)不記 `local-updated`,下次再試,並在 console 留警告;
  重寫時順手清掉網站自己存的其他 `lscache-trade2*` key,強迫它重抓(重抓會被攔下回傳中文)。
- 修正舊版順序問題:`local-updated` 在寫入前就先記下,寫入失敗會永遠不再重試。
- 測試:新增 `tests/test_inject.js`(PART F,38 項),`tests/test_fixes.js` 119 項不變。

### 修正:同一詞綴編號的多種文字變體全被翻成第一種(貝雷克三戒指都變「冰緩地面」)

貝雷克的冰與雷之曲 / 冰與火之歌 / 火與雷之樂的最後一條詞綴「疾風技能視為受到 感電/冰緩/點燃 地面強化」
在官方交易站共用同一個編號 `explicit.stat_2626360934`,官方 API 與台服都只收冰緩那句。
`result.js` 以編號對照台服譯文,遇到模板沒有 `#` 的詞綴只比對數字,結果三個戒指全翻成冰緩。

- `result.js` 新增 `sameModShape`:比對英文原文與官方模板的「骨架」(忽略數字、空白換行、冠詞、單複數),
  骨架不同就視為另一種變體,不套編號譯文,交給 `engine.js` 用官方 stat_descriptions 模板翻
  (模板本來就有感電 / 點燃 / 三合一各版本)。
- 測試:新增 `tests/test_modshape.js`(PART G,11 項)。

### 新增:道具名稱下拉改為「中文 (English)」

道具搜尋欄的下拉(底材、傳奇、通貨、寶石、精髓 …)原本靠 PoE1 時代的 `json/translate.json`(2,628 筆)翻,
POE2 的底材與傳奇幾乎都沒有,整排英文。改用 `data/dict.json`(poe2db /us/ 與 /tw/ 頁面對照 + 官方遊戲資料匯出,
與 engine.js 及 poe.ninja 中文化專案同源)對照;`name` / `type` 欄位不動(送出查詢要用英文)。
不用台服 trade API 的道具資料:台服用語與國際服略有差異(如符鍛 / 符煉)。

- 對照順序:dict 精確名 → 前綴詞拆解(Runeforged / Runemastered → 符鍛,由 dict 自動歸納)→ 舊 translate.json。
- **底材可以用中文搜尋**:trade2 的 items API 裡底材(非傳奇)項目沒有 `text` 欄位,網站的下拉顯示與搜尋比對都看 `text`,
  沒有就退回英文 `type`,所以之前只有傳奇是中文、底材一律英文,打「山銅長矛」什麼都搜不到。現在底材也補上
  「中文 (English)」的 `text`,中英文都能搜;dict 每日從 poe2db 與遊戲資料重建,新底材會自動跟上,不是寫死清單。
- `background.js` 新增 `TRANSLATION_BUILD` 版本號:翻譯組法改了就自動重組一次,不必等 24 小時快取過期或手動重選語言。
- 翻譯資料同步到 poe.ninja 中文化專案最新版(名稱 10,428、詞綴模板 28,381、UI 詞 3,222)。
- 測試:新增 `tests/test_items.js`(PART H,20 項)。

## 0.1.5 — 2026-09-04

### 同步 poe.ninja 中文化專案 2.4.0 的引擎修正與資料

翻譯資料更新到遊戲 patch 4.5.4.11(名稱 10,390、詞綴模板 28,235、UI 詞 3,221;新增 poe2db 精髓詞綴對照 257 句),
引擎(`js/engine.js`)同步以下修正,結果卡上原本殘留的英文多半屬於這幾類:

- **符文/隱含詞綴括號**:官方站現在用「⟦ … ⟧」包住,舊版只認 `[[ ]]` → 整行落空。
- **前綴清單**:「Boots, Gloves, Helmet or Jewellery: …」→「鞋子、手套、頭盔或飾品：…」;「One/Two Handed + 類別」以官方詞素組合;
  前綴上限 30 → 48 字(「Two Handed Melee Weapon or Crossbow:」35 字舊版整行落空)。
- **精髓寫死句**(.csd 沒有,poe2db 有對照):裂痕「+20%最大品質」、譫妄「分配一個隨機核心天賦」。
- **物品屬性行「標籤: 純數值」**(Physical Damage: (140-208)-(210-311))被拆成關鍵字 span 時,整行層翻標籤。
- **類別行文化前綴**:Ezomyte Wand → 艾茲麥法杖、Kalguuran Flask → 卡爾葛藥劑、Vaal Spear → 瓦爾長矛。
- **數值樣式**:負數範圍「(-10-10) to Maximum Rage」;模板字面「+{0}」(蛇巢「Chain +1 times」);模板大小寫後備。
- **多行模板**(英文兩行、繁中一行)補上整段版本:「100% of Explosion Physical Damage Converted to Cold Damage」。
- **資料側修正**:.csd 區塊空白行讓解析中斷(藥劑「符文保護回復」「守護」模板消失)、無編號 `{}`(聖物「試煉等級」)、
  寶石段落標題表 GrantedEffectLabels(Explosion→爆炸 等 202 筆)、`<br>` 視為空白、藥劑屬性行逐字巢狀 span。
- 測試:`tests/test_fixes.js` 新增 PART E(22 項),共 119 項通過;測試路徑改由檔案位置推導(Windows/WSL 皆可跑)。


### 新增:通用翻譯引擎(js/engine.js)

修復「翻譯後結果頁還是很多英文」的問題。原本的 `result.js` 只能依 trade stat_id 翻譯詞綴,以下內容都不在它能力範圍,現在由新引擎補上:

- **物品名稱與底材**:`Olroth's Resolve` → `奧爾羅斯的決心`、`Ultimate Life Flask` → `終極生命藥劑`
- **物品屬性行**:`Recovers 920 Life over 3 Seconds` → `3 秒內回復 920 生命`、`Consumes 21 of 75 Charges on use` → `每次使用會從 75 充能次數中消耗 21 次`
- **標籤與需求**:`Item Level: 81` → `物品等級:81`、`Requires: Level 60` → `需求:等級 60`
- **介面文字**:`Verified` → `已驗證`、`Travel to Hideout` → `前往藏身處`、`listed 2 hours ago` → `刊登於 2 小時前`、`Showing 100 Results (700 Matched)` → `顯示 100 筆結果(符合 700 筆)`
- **天賦基石詞綴**:`Vaal Pact` → `瓦爾冥約` 等(台服 trade API 以選項形式收錄、舊機制翻不到的)

字典與 poe.ninja 中文化專案同源(官方遊戲資料匯出):`data/dict.json` 名稱 10,297 筆、`data/stat-templates.json` 詞綴模板 27,962 條。引擎只改文字節點的值、不增刪元素,網站功能不受影響;只在語系設為台服繁中時啟用。

### 修正

- **台服 API 未在地化詞綴顯示「英文+灰色英文」**:台服 trade API 有 42 條詞綴本身仍是英文(如奧爾羅斯的決心的兩條符文保護詞綴),舊版會把英文當譯文改寫,出現上下兩行都是英文的怪畫面。現在這類詞綴視為缺漏,改由補充字典或引擎處理。
- **補充字典新增 6 條**(依官方 stat_descriptions 用語):
  - `效果期間內每秒回復#%最大符文保護`
  - `當效果結束時,獲得等同於當前符文保護的守護,持續#秒`
  - `增加#%地圖內包含的裂痕怪物密度`
  - `區域含有一個召喚法陣`
  - `召喚物打擊擁有近戰擴散`
  - `若你近期內使用過號令技能,每秒回復#%最大生命`
- **詞綴翻不出來時不再亂改寫**:模板對不上時保留原文,不再寫入無意義的重複英文。

### 設計約束(刻意行為)

- **搜尋介面是引擎禁區**:物品名稱搜尋、詞綴篩選的下拉選單與進階過濾面板完全不翻譯——那裡的「中文 (English)」英文括號是刻意保留的對照標註,方便用英文確認詞綴與物品。
- 已含中文的文字一律不再處理,不會破壞官方台服資料的既有翻譯與雙語標註。
- 結果頁詞綴維持「中文在上、灰色英文原文在下」的雙語顯示。

## 0.1.3 — 2026-05-30

- **修復 popup 無限轉圈**:`manifest.json` 的 `host_permissions` 缺少 `/api/trade2/*`,API 抓取被 CORS 擋下。
- **修復詞綴完全不翻譯**:官方網站改版後 DOM 結構變更(詞綴改為 `data-field="stat.*"`、結果列改為 `row1`/`row2`),改寫選擇器與 MutationObserver 邏輯以適應新版,並改為監聽整頁變化(有 debounce)。
- **裸 stat id 後備對照**:台服與國際服詞綴前綴不一致(如 `crafted.` vs `explicit.`)導致約 1,450 條詞綴翻不到,新增跨前綴的後備查詢。
- **新增補充字典** `json/affix_supplement.zh_TW.json`:補譯台服 trade 尚未收錄的詞綴(128 條,依台服官方術語);天賦/技能等專有名詞暫留英文,待台服改版後由官方收錄。
- **中文與數字間自動補空格**:`增加83%法術傷害` → `增加 83% 法術傷害`。

## 0.1.2 及更早

原始版本(Chrome 線上應用程式商店),非本次修改範圍。
