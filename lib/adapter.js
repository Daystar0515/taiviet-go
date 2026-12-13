// 把 Cloudflare Worker 的程式包成 Vercel Function 使用（不改動 worker.js 的邏輯）
import worker from "../worker/worker.js";

// Vercel 沒有 Cloudflare KV，改用記憶體記錄使用次數（函式重新啟動後會歸零）
const mem = new Map();
const KV = {
  async get(k) {
    const v = mem.get(k);
    if (!v) return null;
    if (v.exp && v.exp < Date.now()) { mem.delete(k); return null; }
    return v.val;
  },
  async put(k, val, opts = {}) {
    mem.set(k, { val, exp: opts.expirationTtl ? Date.now() + opts.expirationTtl * 1000 : 0 });
  },
};

export function makeHandler(path) {
  const handle = async (request) => {
    const url = new URL(request.url);
    const self = `${url.protocol}//${url.host}`;
    const env = {
      ...process.env,
      LIMITS: KV,
      // 允許同網域的網頁呼叫，另外可在 ALLOWED_ORIGIN 加其他網址（例如 GitHub Pages）
      ALLOWED_ORIGIN: [self, process.env.ALLOWED_ORIGIN].filter(Boolean).join(","),
    };
    const headers = new Headers(request.headers);
    const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim();
    headers.set("CF-Connecting-IP", ip || "unknown");
    if (!headers.get("origin")) headers.set("origin", self);
    const body = request.method === "POST" ? await request.text() : undefined;
    return worker.fetch(new Request(`https://local${path}`, { method: request.method, headers, body }), env);
  };
  return { GET: handle, POST: handle, OPTIONS: handle };
}
