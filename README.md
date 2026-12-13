# 臺越通 TAIVIET GO / Đài Việt GO

中越雙向跨國法規問答平台：**台灣人用中文查越南的規定，越南人用越南文查台灣的規定。**
第一版涵蓋三個主題：簽證居留、工作、買房。

> 國立政治大學「生成式 AI」課程期末專案。回答由 AI 依官方法規原文整理，僅供參考，不構成法律意見。

## 架構

```
瀏覽器（GitHub Pages）                         Cloudflare Worker                 Claude API
─────────────────────                          ─────────────────                 ──────────
1. 使用者提問 ───────── /route ───────────▶    檢查密碼、計次、路由 Agent  ───▶  判斷國家／主題、
                                                                                 產生中越檢索句
2. 用 multilingual-e5-small 在瀏覽器裡
   做跨語言檢索（中文問題可直接找到越文條文）
3. 檢索到的條文 ─────── /answer ──────────▶   回答 Agent ＋ Reflection Agent ─▶ 只依條文作答、
                                                                                 逐句查核出處
4. 顯示回答、引用條文、系統運作過程 ◀───────
```

- **API key 只存在 Cloudflare Worker**，網頁上看不到。
- 密碼與使用上限在 Worker 端檢查（每人每小時、全站每日），次數記在 Cloudflare KV。
- 知識庫（段落與向量）放在 `data/`，由 Colab notebook 產生。

## 檔案

| 檔案 | 說明 |
|---|---|
| `index.html` | 網頁介面 |
| `app.js` | 主程式：載入知識庫與檢索模型、呼叫 Worker |
| `core.js` | 檢索與文字處理邏輯 |
| `config.js` | **部署後要修改**：Worker 網址、相似度門檻 |
| `data/` | Colab 匯出的 `chunks_web.json`、`emb_TW.bin`、`emb_VN.bin`、`web_meta.json` |
| `worker/worker.js` | Cloudflare Worker 程式（貼到 Cloudflare 後台，不會被 GitHub Pages 使用） |

## 知識庫

| 國家 | 主題 | 文件 |
|---|---|---|
| 台灣 | 簽證居留 | 入出國及移民法、外國人停留居留及永久居留辦法 |
| 台灣 | 工作 | 就業服務法、勞動基準法 |
| 台灣 | 買房 | 土地法、外國人投資國內重大建設整體經濟或農牧經營取得土地辦法 |
| 越南 | 簽證居留 | Luật Nhập cảnh, xuất cảnh, quá cảnh, cư trú của người nước ngoài tại Việt Nam；Luật 23/2023/QH15 |
| 越南 | 工作 | Bộ luật Lao động 2019；Nghị định 219/2025/NĐ-CP |
| 越南 | 買房 | Luật Nhà ở 2023（bản hợp nhất） |

## 部署步驟

### 1. Cloudflare Worker（後端）
1. Cloudflare 後台 → **Storage & Databases → KV** → Create namespace，名稱 `taiviet-limits`。
2. **Workers & Pages → Create → Worker**（Hello World 範本），名稱 `taiviet-go` → Deploy。
3. **Edit code**：把 `worker/worker.js` 全部內容貼上，取代原本程式 → Deploy。
4. Worker 的 **Settings → Bindings → Add → KV namespace**：變數名稱 `LIMITS`，選 `taiviet-limits`。
5. **Settings → Variables and Secrets**：

   | 名稱 | 類型 | 值 |
   |---|---|---|
   | `ANTHROPIC_API_KEY` | Secret | Claude API key |
   | `APP_PASSWORD` | Secret | 網頁登入密碼 |
   | `TICKET_SECRET` | Secret | 任意一長串亂碼 |
   | `ALLOWED_ORIGIN` | Text | `https://你的GitHub帳號.github.io` |
   | `PER_USER_PER_HOUR` | Text（選填） | 預設 10 |
   | `DAILY_LIMIT` | Text（選填） | 預設 100 |
   | `CLAUDE_MODEL` | Text（選填） | 預設 `claude-sonnet-5-5` |

6. 記下 Worker 網址，例如 `https://taiviet-go.xxxx.workers.dev`。

### 2. GitHub Pages（前端）
1. 修改 `config.js`：`WORKER_URL` 填 Worker 網址；`SCORE_THRESHOLD` 填 Colab 建議的門檻。
2. 把 Colab 匯出的 4 個資料檔放進 `data/`。
3. 上傳到 GitHub repo，**Settings → Pages → Source：Deploy from a branch → main / (root)**。
4. 約 1 分鐘後網站上線：`https://你的GitHub帳號.github.io/taiviet-go/`。

## 使用技術
- LLM：Claude（Anthropic API），經 Cloudflare Worker 呼叫
- 檢索：multilingual-e5-small（transformers.js，瀏覽器端）＋ 餘弦相似度
- 開發與評估：Google Colab（bge-m3 與 e5-small 比較、30 題測試）

## 限制
- 只涵蓋三個主題、12 份法規；法規修正後需重新建庫。
- 為了讓檢索能在瀏覽器執行，從 bge-m3 換成較小的 e5-small，檢索效果見 Colab 比較結果。
- 越南部分法規網站會阻擋雲端主機，部分文件改用政府公報 CDN 或公開副本。
- 使用次數以「每個整點小時」計算；首次開啟需下載約 100 MB 檢索模型。
