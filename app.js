// 臺越通 TAIVIET GO — 網頁主程式
// 檢索在瀏覽器裡執行（transformers.js + multilingual-e5-small）；
// 路由、回答、Reflection 由 Cloudflare Worker 呼叫 Claude（API key 不會出現在網頁上）。
import { pipeline } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3";
import { CONFIG } from "./config.js";
import { detectLang, retrieve, notFound, disclaimer, escapeHtml, mdToHtml } from "./core.js";

const $ = (id) => document.getElementById(id);
let KB = null;
let extractor = null;
let busy = false;

// ---------------------------------------------------------------- 小工具
function session(key, value) {
  try {
    if (value === undefined) return sessionStorage.getItem(key);
    sessionStorage.setItem(key, value);
  } catch (_) { /* 某些瀏覽器模式不允許儲存，忽略即可 */ }
  return null;
}

function setStatus(text, state = "") {
  $("status").textContent = text;
  $("statusPill").classList.toggle("ready", state === "ready");
  $("statusPill").classList.toggle("error", state === "error");
}

function choice(name) {
  const el = document.querySelector(`input[name="${name}"]:checked`);
  return el ? el.value : "auto";
}

function autoGrow() {
  const t = $("question");
  t.style.height = "auto";
  t.style.height = Math.min(t.scrollHeight, 120) + "px";
}

function addMsg(role, html) {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.innerHTML = html;
  $("chat").appendChild(div);
  $("chat").scrollTop = $("chat").scrollHeight;
  return div;
}

const ERRORS = {
  wrong_password: "密碼錯誤，請重新輸入。<br>Mật khẩu không đúng.",
  hourly: "你這一小時的提問次數已用完，請下個整點後再試。<br>Bạn đã hết lượt hỏi trong giờ này, vui lòng thử lại sau.",
  daily: "今日全站提問次數已達上限，請明天再試。<br>Hôm nay hệ thống đã đạt giới hạn, vui lòng quay lại vào ngày mai.",
  too_long: "問題太長了，請精簡到 300 字以內。<br>Câu hỏi quá dài (tối đa 300 ký tự).",
  origin_not_allowed: "後端拒絕這個網址的請求，請檢查 Worker 的 ALLOWED_ORIGIN 設定。",
  server_not_configured: "後端尚未設定完成（缺少 Secret 或 KV），請檢查 Cloudflare Worker 設定。",
  bad_ticket: "請求已逾時，請重新提問。<br>Yêu cầu đã hết hạn, vui lòng hỏi lại.",
};

async function api(path, body) {
  let r;
  try {
    r = await fetch(CONFIG.WORKER_URL + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, password: $("password").value }),
    });
  } catch (e) {
    throw new Error("連不上後端，請檢查網路或 config.js 的 WORKER_URL。<br>Không kết nối được máy chủ.");
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const key = data.error === "limit" ? data.reason : data.error;
    throw new Error(ERRORS[key] || `系統錯誤 / Lỗi hệ thống（${escapeHtml(data.error || r.status)}）${data.detail ? "<br><small>" + escapeHtml(data.detail) + "</small>" : ""}`);
  }
  return data;
}

// ---------------------------------------------------------------- 載入
async function loadKB() {
  const [meta, chunks] = await Promise.all([
    fetch("data/web_meta.json").then((r) => r.json()),
    fetch("data/chunks_web.json").then((r) => r.json()),
  ]);
  const emb = {};
  for (const c of Object.keys(meta.ids)) {
    const buf = await fetch(`data/emb_${c}.bin`).then((r) => r.arrayBuffer());
    emb[c] = new Float32Array(buf);
    if (emb[c].length !== meta.ids[c].length * meta.dim) throw new Error(`emb_${c}.bin 大小不符`);
  }
  return { meta, chunks, emb };
}

async function embedQueries(texts) {
  const out = await extractor(texts.map((t) => "query: " + t), { pooling: "mean", normalize: true });
  const dim = out.dims[out.dims.length - 1];
  return texts.map((_, i) => out.data.slice(i * dim, (i + 1) * dim));
}

// ---------------------------------------------------------------- 顯示
function renderSources(hits) {
  if (!hits.length) { $("sources").innerHTML = "<p class='muted'>本次沒有引用條文 · Không có văn bản trích dẫn</p>"; return; }
  $("sources").innerHTML = hits.map((h, i) => {
    const flag = h.country === "TW" ? "🇹🇼" : "🇻🇳";
    const body = h.text.split("\n").slice(1).join(" ").slice(0, 260);
    const link = h.url ? `<a href="${escapeHtml(h.url)}" target="_blank" rel="noopener">查看原文 · Xem nguồn ›</a>` : "";
    return `<div class="src"><div class="src-head">[${i + 1}] ${flag} ${escapeHtml(h.title)} ${escapeHtml(h.article)}
      <span class="score">${h.score}</span></div><blockquote>${escapeHtml(body)}…</blockquote>${link}</div>`;
  }).join("");
}

function renderTrace(t) {
  const r = t.route || {};
  let html = `<h4>① 路由 Agent</h4><ul>
    <li>提問語言：<code>${r.query_lang}</code>　查詢國家：<code>${r.target_country}</code>　主題：<code>${r.topic}</code></li>
    <li>中文檢索句：${escapeHtml(r.search_query_zh || "")}</li>
    <li>越文檢索句：${escapeHtml(r.search_query_vi || "")}</li></ul>`;
  if (t.hits && t.hits.length) {
    html += `<h4>② 跨語言檢索（瀏覽器端，前 ${t.hits.length} 名）</h4><ul>` +
      t.hits.map((h) => `<li><code>${h.doc_id}</code> ${escapeHtml(h.article)}　score=${h.score}</li>`).join("") + "</ul>";
  }
  (t.rounds || []).forEach((rd, i) => {
    html += `<h4>③ Reflection 第 ${i + 1} 輪：${rd.ok ? "✅ 通過" : "❌ 退回"}</h4><ul>` +
      rd.unsupported.map((s) => `<li>無依據：${escapeHtml(s)}</li>`).join("") +
      (!rd.ok && rd.feedback ? `<li>意見：${escapeHtml(rd.feedback)}</li>` : "") + "</ul>";
  });
  html += `<p class="muted">狀態：<code>${t.status}</code>　耗時 ${t.seconds} 秒</p>`;
  $("trace").innerHTML = html;
}

// ---------------------------------------------------------------- 問答流程
async function ask(question) {
  const t0 = performance.now();
  const trace = {};
  const pending = addMsg("bot", "<p class='muted'>① 判斷問題中… / Đang phân tích câu hỏi…</p>");
  try {
    const { route, ticket, quota } = await api("/route", {
      question, country: choice("country"), topic: choice("topic"),
    });
    trace.route = route;
    if (quota) $("quota").textContent = `本小時剩餘 ${quota.hourLeft} 題 · 今日全站剩餘 ${quota.dayLeft} 題｜Còn ${quota.hourLeft} lượt trong giờ · ${quota.dayLeft} lượt hôm nay`;
    const lang = route.query_lang;
    const country = route.target_country;

    let answerMd;
    let hits = [];
    if (route.topic === "other") {
      trace.status = "out_of_scope";
      answerMd = notFound(lang, country, null);
    } else {
      pending.innerHTML = "<p class='muted'>② 檢索條文中… / Đang tìm văn bản…</p>";
      const native = country === "TW" ? route.search_query_zh : route.search_query_vi;
      hits = retrieve(KB, await embedQueries([question, native]), country, route.topic);
      trace.hits = hits;
      if (!hits.length || hits[0].score < CONFIG.SCORE_THRESHOLD) {
        trace.status = "no_evidence";
        answerMd = notFound(lang, country, route.topic);
      } else {
        pending.innerHTML = "<p class='muted'>③ 撰寫並查核回答中（約 20～40 秒）… / Đang soạn và kiểm tra câu trả lời…</p>";
        const res = await api("/answer", {
          question, ticket, lang,
          hits: hits.map((h) => ({ country: h.country, title: h.title, article: h.article, text: h.text })),
        });
        trace.rounds = res.rounds;
        trace.status = "answered";
        answerMd = res.answer + "\n\n" + disclaimer(lang, KB.meta.fetch_date);
      }
    }
    trace.seconds = ((performance.now() - t0) / 1000).toFixed(1);
    pending.innerHTML = mdToHtml(answerMd);
    renderSources(hits);
    renderTrace(trace);
  } catch (e) {
    pending.innerHTML = `<p class="error">${e.message}</p>`;
  }
}

async function onSend() {
  const q = $("question").value.trim();
  if (!q || busy || !extractor) return;
  if (!$("password").value) {
    addMsg("bot", "<p class='error'>請先在上方「設定」輸入密碼。<br>Vui lòng nhập mật khẩu ở phần Cài đặt.</p>");
    $("password").focus();
    return;
  }
  session("tv_pw", $("password").value);
  busy = true;
  $("send").disabled = true;
  addMsg("user", `<p>${escapeHtml(q)}</p>`);
  $("question").value = "";
  autoGrow();
  await ask(q);
  busy = false;
  $("send").disabled = false;
  $("question").focus();
}

// ---------------------------------------------------------------- 初始化
async function init() {
  $("password").value = session("tv_pw") || "";
  $("send").addEventListener("click", onSend);
  $("question").addEventListener("input", autoGrow);
  $("question").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); onSend(); }
  });
  $("clear").addEventListener("click", () => {
    $("chat").innerHTML = "";
    $("sources").innerHTML = "<p class='muted'>提問後顯示 · Hiển thị sau khi hỏi</p>";
    $("trace").innerHTML = "<p class='muted'>提問後顯示</p>";
  });
  document.querySelectorAll(".example").forEach((b) =>
    b.addEventListener("click", () => { $("question").value = b.textContent; autoGrow(); $("question").focus(); }));

  try {
    setStatus("載入知識庫中… · Đang tải dữ liệu…");
    KB = await loadKB();
    $("datadate").textContent = KB.meta.fetch_date;
    setStatus("載入檢索模型（首次約 100 MB）… · Đang tải mô hình…");
    extractor = await pipeline("feature-extraction", CONFIG.EMBED_MODEL, {
      dtype: "q8",
      progress_callback: (p) => {
        if (p.status === "progress" && p.total) {
          setStatus(`載入檢索模型 ${Math.round((p.loaded / p.total) * 100)}% · Đang tải mô hình…`);
        }
      },
    });
    setStatus("準備完成 · Sẵn sàng", "ready");
    $("send").disabled = false;
  } catch (e) {
    setStatus("載入失敗 · Lỗi tải：" + e.message, "error");
  }
}

init();
