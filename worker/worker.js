/**
 * 臺越通 TAIVIET GO — Cloudflare Worker（後端）
 *
 * 功能：保管 LLM API key（預設 Groq，也可切換 Claude）、檢查密碼、限制使用次數，並執行三個 Agent：
 *   POST /route   路由 Agent（判斷國家、主題、產生中越檢索句）＋計次＋發 ticket
 *   POST /answer  回答 Agent ＋ Reflection Agent（需帶 /route 發的 ticket）
 *   POST /quota   查詢剩餘次數
 * 檢索在使用者的瀏覽器裡做，Worker 只收到檢索出的條文。
 *
 * Settings → Variables and Secrets：
 *   GROQ_API_KEY       (Secret)  Groq API key（預設使用 Groq）
 *   ANTHROPIC_API_KEY  (Secret, 選填) 改用 Claude 時才需要
 *   LLM_PROVIDER       (Text, 選填) groq（預設）或 claude
 *   GROQ_MODEL         (Text, 選填) 預設 openai/gpt-oss-120b
 *   APP_PASSWORD       (Secret)  網頁登入密碼
 *   TICKET_SECRET      (Secret)  任意一長串亂碼，用來簽 ticket
 *   ALLOWED_ORIGIN     (Text)    https://你的帳號.github.io（多個用逗號分隔）
 *   CLAUDE_MODEL       (Text, 選填) 預設 claude-sonnet-5-5
 *   PER_USER_PER_HOUR  (Text, 選填) 每位使用者每小時題數，預設 10
 *   DAILY_LIMIT        (Text, 選填) 全站每日題數，預設 100
 * Bindings：KV namespace，變數名稱 LIMITS
 */

const enc = new TextEncoder();
const MAX_Q = 300;
const MAX_HITS = 5;
const MAX_HIT_CHARS = 2500;
const MAX_REFLECT_ROUNDS = 2;
const TICKET_TTL_MS = 10 * 60 * 1000;

const LANG_NAME = { zh: "繁體中文", vi: "tiếng Việt（越南文）" };
const TOPICS = ["visa", "work", "housing"];

const ROUTER_SYSTEM = `你是「臺越通 TAIVIET GO」的路由助理。分析使用者的問題，只輸出一個 JSON 物件，不要有其他文字：
{
 "target_country": "TW" 或 "VN"（問題要查哪一國的規定）,
 "topic": "visa" | "work" | "housing" | "other",
 "search_query_zh": "改寫成適合檢索台灣法規的繁體中文查詢句",
 "search_query_vi": "改寫成適合檢索越南法規的越南文查詢句"
}
topic 定義：visa＝簽證、入出境、停留、居留證、永久居留；work＝工作許可、聘僱、工資、工時、勞動條件、轉換雇主；housing＝購買或擁有房屋、土地、不動產權利；other＝以上皆非（例如健保、婚姻、國籍、銀行、駕照、稅務）。
target_country 規則：
1. 問題明確提到國家（例如「在台灣」「越南的」「ở Đài Loan」「tại Việt Nam」）就以該國為準。
2. 沒有明說時：中文提問 → VN（台灣人想了解越南）；越南文提問 → TW（越南人想了解台灣）。`;

const answerSystem = (lang) => `你是「臺越通 TAIVIET GO / Đài Việt GO」，協助台灣人與越南人查詢對方國家關於簽證居留、工作、買房的規定。
規則：
1. 只能根據下方「參考條文」回答，不可用你自己的知識補充，不可編造條號、金額、天數、年限。
2. 每一句陳述後面都要標註出處編號，例如 [1] 或 [2][3]。
3. 參考條文不足以回答時，直接說明知識庫中找不到可靠資料，不要猜。
4. 全部用${LANG_NAME[lang]}回答。條文是另一種語言時，請翻譯成${LANG_NAME[lang]}說明，可在括號附上原文關鍵詞。
5. 格式：先用 1～2 句寫「重點」，再條列說明細節。不要寫免責聲明（系統會自動加上）。`;

const reflectSystem = (lang) => `你是嚴格的法規查核員。你會拿到「參考條文」與一份「回答」，請逐句檢查：
- 每句陳述是否能在它標註的參考條文中找到依據？
- 是否出現參考條文裡沒有的數字、天數、金額、年限、條號或規定？
- 回答是否全部使用${LANG_NAME[lang]}？
只輸出一個 JSON 物件：
{"ok": true 或 false, "unsupported": ["沒有依據的句子原文", ...], "feedback": "給回答者的具體修改建議（繁體中文）"}
全部都有依據時 ok 為 true、unsupported 為空陣列。`;

// ---------------------------------------------------------------- 工具
const VI_CHARS = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;
const ZH_CHARS = /[一-鿿]/;
function detectLang(q) {
  if (VI_CHARS.test(q)) return "vi";
  if (ZH_CHARS.test(q)) return "zh";
  return "zh";
}

function json(data, status, cors) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors },
  });
}

function parseJson(text) {
  text = (text || "").trim();
  try { return JSON.parse(text); } catch (_) {}
  const m = text.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (_) {} }
  return {};
}

async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function makeTicket(env, question) {
  const ts = Date.now();
  return `${ts}.${await hmac(env.TICKET_SECRET, `${ts}|${question}`)}`;
}

async function checkTicket(env, ticket, question) {
  const [ts, sig] = String(ticket || "").split(".");
  if (!ts || !sig || Date.now() - Number(ts) > TICKET_TTL_MS) return false;
  return sig === (await hmac(env.TICKET_SECRET, `${ts}|${question}`));
}

function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

function twDate() {
  return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- 使用上限（KV）
function limits(env) {
  return {
    perHour: parseInt(env.PER_USER_PER_HOUR || "10", 10),
    daily: parseInt(env.DAILY_LIMIT || "100", 10),
  };
}

async function readCounts(env, ip) {
  const hour = Math.floor(Date.now() / 3600e3);
  const kU = `u:${ip}:${hour}`;
  const kD = `d:${twDate()}`;
  const [u, d] = await Promise.all([env.LIMITS.get(kU), env.LIMITS.get(kD)]);
  return { kU, kD, nu: parseInt(u || "0", 10), nd: parseInt(d || "0", 10) };
}

async function consume(env, ip) {
  const { perHour, daily } = limits(env);
  const { kU, kD, nu, nd } = await readCounts(env, ip);
  if (nd >= daily) return { ok: false, reason: "daily" };
  if (nu >= perHour) return { ok: false, reason: "hourly" };
  await Promise.all([
    env.LIMITS.put(kU, String(nu + 1), { expirationTtl: 7200 }),
    env.LIMITS.put(kD, String(nd + 1), { expirationTtl: 172800 }),
  ]);
  return { ok: true, hourLeft: perHour - nu - 1, dayLeft: daily - nd - 1 };
}

// ---------------------------------------------------------------- LLM（Groq 或 Claude）
// LLM_PROVIDER 未設定或為 "groq" 時用 Groq（免費）；設為 "claude" 時用 Claude。
function provider(env) {
  return String(env.LLM_PROVIDER || "groq").toLowerCase() === "claude" ? "claude" : "groq";
}

async function callGroq(env, system, user, maxTokens) {
  const model = env.GROQ_MODEL || "openai/gpt-oss-120b";
  const body = {
    model,
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
    max_completion_tokens: maxTokens + 2000, // gpt-oss 會先「思考」，思考也算在 token 裡，多留一些
  };
  if (model.includes("gpt-oss")) body.reasoning_effort = "low";
  const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) return { ok: false, status: r.status, detail: (await r.text()).slice(0, 300) };
  const data = await r.json();
  return { ok: true, text: data.choices?.[0]?.message?.content || "" };
}

async function callClaude(env, system, user, maxTokens) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: env.CLAUDE_MODEL || "claude-sonnet-5-5",
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content: user }],
    }),
  });
  if (!r.ok) return { ok: false, status: r.status, detail: (await r.text()).slice(0, 300) };
  const data = await r.json();
  return { ok: true, text: (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("") };
}

async function llm(env, system, user, maxTokens = 1500) {
  const call = provider(env) === "claude" ? callClaude : callGroq;
  for (let i = 0; i < 3; i++) {
    const res = await call(env, system, user, maxTokens);
    if (res.ok) return res.text;
    if (i < 2 && (res.status === 429 || res.status >= 500)) {
      await new Promise((ok) => setTimeout(ok, 4000 * (i + 1)));  // 免費額度每分鐘有上限，等一下再試
      continue;
    }
    throw new Error(`${provider(env)} API ${res.status}: ${res.detail}`);
  }
}

function formatContext(hits) {
  return hits
    .map((h, i) => `[${i + 1}]（${h.country === "TW" ? "台灣" : "越南"}）${h.title} ${h.article}\n${h.text}`)
    .join("\n\n");
}

// ---------------------------------------------------------------- 路由
async function handleRoute(body, request, env, cors) {
  const question = String(body.question || "").trim();
  if (!question) return json({ error: "empty" }, 400, cors);
  if (question.length > MAX_Q) return json({ error: "too_long", max: MAX_Q }, 400, cors);

  const quota = await consume(env, clientIp(request));
  if (!quota.ok) return json({ error: "limit", reason: quota.reason }, 429, cors);

  const lang = detectLang(question);
  const data = parseJson(await llm(env, ROUTER_SYSTEM, question, 600));
  const route = {
    query_lang: lang,
    target_country: ["TW", "VN"].includes(data.target_country) ? data.target_country : lang === "zh" ? "VN" : "TW",
    topic: [...TOPICS, "other"].includes(data.topic) ? data.topic : "other",
    search_query_zh: data.search_query_zh || question,
    search_query_vi: data.search_query_vi || question,
  };
  if (["TW", "VN"].includes(body.country)) route.target_country = body.country;
  if (TOPICS.includes(body.topic)) route.topic = body.topic;

  return json({ route, ticket: await makeTicket(env, question), quota }, 200, cors);
}

// ---------------------------------------------------------------- 回答＋Reflection
async function handleAnswer(body, env, cors) {
  const question = String(body.question || "").trim();
  if (!(await checkTicket(env, body.ticket, question))) return json({ error: "bad_ticket" }, 403, cors);
  // 每張 ticket 只能用一次，避免拿同一張 ticket 重複呼叫 Claude
  const usedKey = `t:${String(body.ticket).split(".")[1]}`;
  if (await env.LIMITS.get(usedKey)) return json({ error: "ticket_used" }, 403, cors);
  await env.LIMITS.put(usedKey, "1", { expirationTtl: 900 });
  const lang = body.lang === "vi" ? "vi" : "zh";
  const hits = (Array.isArray(body.hits) ? body.hits : []).slice(0, MAX_HITS).map((h) => ({
    country: h.country === "TW" ? "TW" : "VN",
    title: String(h.title || "").slice(0, 200),
    article: String(h.article || "").slice(0, 60),
    text: String(h.text || "").slice(0, MAX_HIT_CHARS),
  }));
  if (!hits.length) return json({ error: "no_hits" }, 400, cors);

  const ctx = `參考條文：\n${formatContext(hits)}\n\n使用者問題：${question}`;
  let draft = await llm(env, answerSystem(lang), ctx);
  const rounds = [];
  let passed = false;
  for (let i = 0; i < MAX_REFLECT_ROUNDS; i++) {
    const check = await reflect(env, ctx, draft, lang);
    rounds.push(check);
    if (check.ok) { passed = true; break; }
    draft = await llm(env, answerSystem(lang),
      `${ctx}\n\n你上一版的回答：\n${draft}\n\n查核員意見：${check.feedback}\n\n請依查核意見修正：刪除或改寫沒有依據的句子，其餘保持不變，輸出完整的新回答。`);
  }
  if (!passed) {
    const final = await reflect(env, ctx, draft, lang);
    rounds.push(final);
    if (!final.ok && final.unsupported.length) {
      const warn = lang === "zh" ? "⚠️ 以下內容未能在條文中完全確認：" : "⚠️ Các nội dung sau chưa được xác nhận đầy đủ trong văn bản:";
      draft += `\n\n${warn}\n` + final.unsupported.map((s) => `- ${s}`).join("\n");
    }
  }
  return json({ answer: draft, rounds }, 200, cors);
}

async function reflect(env, ctx, draft, lang) {
  const data = parseJson(await llm(env, reflectSystem(lang), `${ctx}\n\n回答：\n${draft}`, 800));
  return {
    ok: Boolean(data.ok),
    unsupported: Array.isArray(data.unsupported) ? data.unsupported.map(String) : [],
    feedback: String(data.feedback || ""),
  };
}

// ---------------------------------------------------------------- 入口
export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = String(env.ALLOWED_ORIGIN || "").split(",").map((s) => s.trim()).filter(Boolean);
    const cors = {
      "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0] || "",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      Vary: "Origin",
    };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, cors);
    if (!allowed.includes(origin)) return json({ error: "origin_not_allowed" }, 403, cors);

    const keyName = provider(env) === "claude" ? "ANTHROPIC_API_KEY" : "GROQ_API_KEY";
    const missing = [keyName, "APP_PASSWORD", "TICKET_SECRET"].filter((k) => !env[k]);
    if (missing.length || !env.LIMITS) {
      return json({ error: "server_not_configured", missing: env.LIMITS ? missing : [...missing, "LIMITS (KV)"] }, 500, cors);
    }

    let body;
    try { body = await request.json(); } catch (_) { return json({ error: "bad_json" }, 400, cors); }
    if (body.password !== env.APP_PASSWORD) return json({ error: "wrong_password" }, 401, cors);

    const path = new URL(request.url).pathname;
    try {
      if (path === "/route") return await handleRoute(body, request, env, cors);
      if (path === "/answer") return await handleAnswer(body, env, cors);
      if (path === "/quota") {
        const { perHour, daily } = limits(env);
        const { nu, nd } = await readCounts(env, clientIp(request));
        return json({ hourLeft: perHour - nu, dayLeft: daily - nd }, 200, cors);
      }
      return json({ error: "not_found" }, 404, cors);
    } catch (e) {
      return json({ error: "server_error", detail: String(e).slice(0, 300) }, 500, cors);
    }
  },
};
