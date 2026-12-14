# 公司訂午餐團購系統（Lunch Order）

一個輕量、免登入帳號即可使用的公司內部訂午餐團購管理網頁應用，基於 Next.js（App Router）開發，並直接將開團與點餐資料儲存在個人 Google Sheet 中，可一鍵部署至 Vercel 免費方案。

---

## 核心功能特色

- **免登入快速跟團**：同事不需登入 Google 帳號或取得試算表權限，輸入暱稱即可點餐；暱稱會記憶於瀏覽器（`localStorage`），並可隨時切換。
- **開團彈性設定**：支援設定訂餐日期、店家名稱、收款方式、選填房間密碼、菜單備註／Teams 連結（網址自動轉為可點擊超連結），以及動態自訂點餐欄位（文字輸入或下拉選項，可設必填）。
- **本團與歷史同店家品項帶入**：點餐品項下拉選單同時整合「本團已點品項」與 `MenuCatalog` 分頁的「歷史同店家品項」，選取後自動帶入品項名稱與單價，亦可隨時自由輸入新品項。
- **團主管理密碼保護**：開團時產生專屬「團主管理密碼」（後端僅存加鹽雜湊值，透過 HTTP-only Cookie 記錄驗證狀態），支援跨裝置驗證團主身分，進行結團、代改餐點、檢視訂單統計與確認收款。
- **訂單統計彙總與一鍵複製**：結團後可開啟「訂單統計」，自動依「品項名稱＋單價＋自訂欄位」合併數量與計算小計，提供「已訂購」勾選狀態、可儲存的「團主備註欄」，以及「複製統計文字」方便傳送給店家或貼到群組。
- **雙向收付款確認**：每筆餐點提供跟團者勾選「已付款」（開團中與結團後皆可勾選）與團主勾選「已確認收款」，對帳一目了然。
- **軟刪除封存與歷史保留**：團主刪除已結團房間時，僅將狀態標記為 `archived` 並從首頁隱藏，試算表內的歷史開團與點餐明細仍完整保留。

---

## 環境需求

- Node.js `>= 20`
- Google 帳號（用於建立 Google Cloud Service Account 與個人 Google Sheet）
- Vercel 帳號（選填，用於雲端部署）

---

## 設定與部署教學

### 步驟一：在 Google Cloud Console 建立 Service Account 與金鑰

1. 前往 [Google Cloud Console](https://console.cloud.google.com/) 並登入您的 Google 帳號。
2. 建立新專案（例如 `lunch-order-sheet`），或選取既有的個人專案。
3. 啟用 **Google Sheets API**：
   - 左側選單前往「**API 和服務**」→「**程式庫（Library）**」。
   - 搜尋 `Google Sheets API`，點選進入後點擊「**啟用（Enable）**」。
4. 建立 **Service Account（服務帳戶）**：
   - 前往「**API 和服務**」→「**憑證（Credentials）**」。
   - 點擊上方「**+ 建立憑證**」→ 選擇「**服務帳戶（Service account）**」。
   - 輸入服務帳戶名稱（例如 `lunch-order-bot`）與說明，點擊「建立並繼續」→「完成」（不需額外指派專案層級角色）。
5. 產生並下載 JSON 金鑰：
   - 在憑證頁面的「服務帳戶」清單中，點擊剛建立的服務帳戶信箱（格式類似 `lunch-order-bot@your-project.iam.gserviceaccount.com`）。
   - 切換至「**金鑰（Keys）**」分頁 → 點擊「**新增金鑰**」→「**建立新金鑰**」→ 選擇 **JSON** → 點擊「建立」。
   - 瀏覽器會自動下載一份 `.json` 金鑰檔（請妥善保存，切勿提交到 Git）。
6. 打開下載的 `.json` 檔案，找出以下兩個欄位備用：
   - `client_email`：對應環境變數 `GOOGLE_SERVICE_ACCOUNT_EMAIL`
   - `private_key`：對應環境變數 `GOOGLE_PRIVATE_KEY`

---

### 步驟二：建立 Google Sheet 並共用權限

1. 前往 [Google Sheets](https://sheets.google.com/) 建立一個新的空白試算表（例如命名為「公司訂午餐紀錄」）。
2. 點擊右上角「**共用（Share）**」按鈕：
   - 貼上步驟一取得之 Service Account `client_email`（例如 `lunch-order-bot@your-project.iam.gserviceaccount.com`）。
   - 將權限設為「**編輯者（Editor）**」，取消勾選通知即可，點擊傳送／共用。
3. 從瀏覽器網址列複製試算表 ID（`GOOGLE_SHEET_ID`）：
   - 網址格式為：`https://docs.google.com/spreadsheets/d/<GOOGLE_SHEET_ID>/edit`
   - 取出 `/d/` 與 `/edit` 中間那段英數字串即可。
4. **自動建立三個分頁**：
   - 您不需要手動建立分頁或欄位名稱！
   - 當系統首次開啟首頁或任何 API 連線該試算表時，若偵測到分頁尚未存在，會自動建立以下三個分頁與第 1 列標題列：
     - `Rooms`：開團主檔（包含開團設定、密碼雜湊、狀態、團主備註、已訂購分組記錄等）
     - `OrderItems`：點餐明細（包含訂購人暱稱、品項、單價、數量、客製欄位與雙向付款狀態）
     - `MenuCatalog`：店家歷史品項庫（每次新增或修改餐點時自動同步最新單價與時間）

---

### 步驟三：設定 `.env.local` 與本地測試

1. 在專案根目錄複製 `.env.example` 建立 `.env.local`：

   ```bash
   cp .env.example .env.local
   ```

2. 編輯 `.env.local` 填入環境變數：

   ```env
   # Google 試算表網址中的 ID
   GOOGLE_SHEET_ID=your_google_sheet_id_here

   # Service Account JSON 中的 client_email
   GOOGLE_SERVICE_ACCOUNT_EMAIL=your-service-account@your-project.iam.gserviceaccount.com

   # Service Account JSON 中的 private_key（請保留雙引號與 \n 換行跳脫字元）
   GOOGLE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\nYOUR_PRIVATE_KEY_CONTENT\n-----END PRIVATE KEY-----\n"

   # 選填：用於簽署 HTTP-only Cookie 的伺服器秘鑰（建議正式環境設定 32 字元以上隨機字串）
   APP_SECRET=replace-with-a-long-random-secret
   ```

   > **提醒**：
   > - `GOOGLE_PRIVATE_KEY` 若從 JSON 檔直接複製，內容會包含 `\n` 字元，請用雙引號包住即可（程式內建 `normalizePrivateKey` 會自動轉換 `\n` 為實際換行）。
   > - 若未設定 `APP_SECRET`，後端會改用從 `GOOGLE_PRIVATE_KEY` 衍生的 HMAC 秘鑰；在正式環境仍建議明確設定 `APP_SECRET`。

3. 安裝相依套件並啟動本地開發伺服器：

   ```bash
   npm install
   npm run dev
   ```

4. 打開瀏覽器前往 `http://localhost:3000`，首次載入時系統即會自動在您的 Google Sheet 中建立 `Rooms`、`OrderItems`、`MenuCatalog` 三個分頁，即可開始測試開團與點餐！

5. 執行測試、型別檢查與正式建置驗證：

   ```bash
   npm test
   npm run typecheck
   npm run build
   ```

---

### 步驟四：部署至 Vercel

1. 將此專案推送至您的 GitHub / GitLab / Bitbucket 儲存庫（請確認 `.gitignore` 已排除 `.env.local` 與金鑰 JSON 檔）。
2. 前往 [Vercel Dashboard](https://vercel.com/new)，選擇「**Add New... → Project**」並匯入您的儲存庫（Framework Preset 選擇 **Next.js**）。
3. 展開「**Environment Variables**」區塊，依序加入以下環境變數：
   - `GOOGLE_SHEET_ID`
   - `GOOGLE_SERVICE_ACCOUNT_EMAIL`
   - `GOOGLE_PRIVATE_KEY`（貼上 JSON 檔中的 `private_key` 值；無論保留 `\n` 或貼成多行內容皆可，請勿加上多餘字元）
   - `APP_SECRET`（建議設定一組隨機安全字串，例如以 `openssl rand -hex 32` 產生）
4. 點擊「**Deploy**」，等待建置完成即可取得專屬網址分享給公司同事使用！

---

## 定期資料清理指南（建議每半個月執行一次）

本系統刻意將歷史菜色庫（`MenuCatalog`）與開團訂單（`Rooms`、`OrderItems`）分離存放，讓您可以安心定期清理 Google Sheet 舊資料，同時保留各店家的點餐推薦紀錄：

1. 直接在瀏覽器開啟您的 Google Sheet。
2. 前往 **`Rooms`** 分頁：
   - **保留第 1 列標題列**。
   - 選取並刪除較舊的已封存（`archived`）或已結束的開團資料列。
3. 前往 **`OrderItems`** 分頁：
   - **保留第 1 列標題列**。
   - 選取並刪除對應上述舊開團的點餐明細資料列。
4. **`MenuCatalog` 分頁請完整保留勿刪除**：
   - 清理 `Rooms` 與 `OrderItems` 後，過去點過的各店家品項與單價仍會完整保留在 `MenuCatalog`。
   - 下次開同店家團購時，品項快速選單依然能自動帶出歷史餐點與價格；您也可以直接在 `MenuCatalog` 分頁手動新增、修改價格或刪除停售品項。

---

## 常見問題排查

- **首頁顯示「缺少 Google Sheets 環境變數設定」**  
  請檢查 `.env.local`（本地）或 Vercel Environment Variables（正式環境）是否已填入 `GOOGLE_SHEET_ID`、`GOOGLE_SERVICE_ACCOUNT_EMAIL` 與 `GOOGLE_PRIVATE_KEY`，修改 `.env.local` 後需重新啟動 `npm run dev`。
- **出現 `permission` 或 `Requested entity was not found` 錯誤**  
  請確認 `GOOGLE_SHEET_ID` 是否正確，且已將該試算表「共用編輯者權限」給 `GOOGLE_SERVICE_ACCOUNT_EMAIL`。
- **團主換裝置（例如改用手機）想結團或確認收款**  
  進入該開團房間後，點擊「團主管理驗證」並輸入開團成功時顯示的團主管理密碼即可（若房間另設有房間密碼但忘記了，也可在密碼輸入畫面下方點擊「改用團主管理密碼驗證」直接進入）。
