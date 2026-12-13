// 臺越通 TAIVIET GO — 網頁設定（部署後只需要改這個檔案）
export const CONFIG = {
  // 你的 Cloudflare Worker 網址（部署 Worker 後在 Cloudflare 後台看得到，結尾不要加斜線）
  // 放在 Vercel 時用同網域的 /api；放在 GitHub Pages 時用 Cloudflare Worker
  WORKER_URL: location.hostname.endsWith("github.io")
    ? "https://wandering-term-6f29.taivietgo.workers.dev"
    : "/api",

  // 相似度門檻：第一名條文的分數低於這個值就回答「查無資料」
  // 請填 Colab 第 12 格印出的「建議網頁版門檻」
  SCORE_THRESHOLD: 0.86,

  // 瀏覽器端的檢索模型（要和 Colab 匯出向量時用的模型一致，不要改）
  EMBED_MODEL: "Xenova/multilingual-e5-small",
};
