// 臺越通 TAIVIET GO — 不依賴瀏覽器畫面的核心邏輯（語言判斷、檢索、文字處理）

const VI_CHARS = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;
const ZH_CHARS = /[一-鿿]/;

export function detectLang(q) {
  if (VI_CHARS.test(q)) return "vi";
  return "zh";
}

export const TOPICS = ["visa", "work", "housing"];

/**
 * 知識庫：meta（web_meta.json）、chunks（chunks_web.json）、emb：{TW: Float32Array, VN: Float32Array}
 * queryVecs：每個查詢句的向量（已正規化，長度 dim）
 * 回傳前 k 名段落：同一段落取多個查詢句中的最高分；先依國家，再依主題篩選（不足 3 段就不篩）
 */
export function retrieve(kb, queryVecs, country, topic, k = 5, pool = 60) {
  const ids = kb.meta.ids[country];
  const mat = kb.emb[country];
  if (!ids || !mat) return [];
  const dim = kb.meta.dim;
  const best = new Map();
  for (const q of queryVecs) {
    const scores = new Float32Array(ids.length);
    for (let r = 0; r < ids.length; r++) {
      let s = 0;
      const off = r * dim;
      for (let j = 0; j < dim; j++) s += mat[off + j] * q[j];
      scores[r] = s;
    }
    const order = Array.from(scores.keys()).sort((a, b) => scores[b] - scores[a]).slice(0, pool);
    for (const r of order) {
      const cid = ids[r];
      if (!best.has(cid) || best.get(cid) < scores[r]) best.set(cid, scores[r]);
    }
  }
  let ranked = [...best.entries()].sort((a, b) => b[1] - a[1]);
  if (TOPICS.includes(topic)) {
    const onTopic = ranked.filter(([cid]) => kb.chunks[cid].t === topic);
    if (onTopic.length >= 3) ranked = onTopic;
  }
  return ranked.slice(0, k).map(([cid, score]) => {
    const c = kb.chunks[cid];
    return { doc_id: c.d, country: c.c, topic: c.t, title: c.ti, article: c.a, url: c.u, text: c.x,
             score: Math.round(score * 1000) / 1000 };
  });
}

const AGENCY = {
  "TW|visa": { zh: "內政部移民署", vi: "Sở Di dân (Bộ Nội chính Đài Loan)" },
  "TW|work": { zh: "勞動部（1955 勞工諮詢申訴專線）", vi: "Bộ Lao động Đài Loan (đường dây 1955)" },
  "TW|housing": { zh: "土地所在地的地政事務所", vi: "Văn phòng địa chính nơi có bất động sản" },
  "VN|visa": { zh: "越南公安部出入境管理局", vi: "Cục Quản lý xuất nhập cảnh – Bộ Công an" },
  "VN|work": { zh: "越南內務部或各省內務廳", vi: "Bộ Nội vụ / Sở Nội vụ" },
  "VN|housing": { zh: "越南各省建設廳", vi: "Sở Xây dựng các tỉnh, thành phố" },
  "TW|health": { zh: "衛生福利部中央健康保險署（0800-030-598）", vi: "Cục Bảo hiểm Y tế Quốc dân Đài Loan (0800-030-598)" },
  "TW|family": { zh: "戶籍地的戶政事務所（結婚登記）、內政部（歸化國籍）", vi: "Văn phòng hộ tịch nơi cư trú (đăng ký kết hôn), Bộ Nội chính Đài Loan (nhập quốc tịch)" },
  "TW|finance": { zh: "往來銀行、中央銀行外匯局", vi: "Ngân hàng nơi giao dịch, Cục Ngoại hối – Ngân hàng Trung ương Đài Loan" },
  "VN|health": { zh: "越南社會保險機關（BHXH）", vi: "Cơ quan Bảo hiểm xã hội Việt Nam" },
  "VN|family": { zh: "越南地方人民委員會或司法廳（結婚登記）、越南司法部（國籍）", vi: "UBND cấp xã / Sở Tư pháp (đăng ký kết hôn), Bộ Tư pháp (quốc tịch)" },
  "VN|finance": { zh: "越南國家銀行、往來銀行", vi: "Ngân hàng Nhà nước Việt Nam, ngân hàng nơi mở tài khoản" },
};

export function notFound(lang, country, topic) {
  const ag = AGENCY[`${country}|${topic}`];
  if (lang === "vi") {
    let m = "Hiện tại cơ sở dữ liệu của Đài Việt GO chưa có thông tin đáng tin cậy cho câu hỏi này (hiện chỉ trả lời 3 chủ đề: thị thực – cư trú, lao động, nhà ở).";
    if (ag) m += `\n\nBạn có thể liên hệ: **${ag.vi}**.`;
    return m;
  }
  let m = "目前臺越通的知識庫中找不到這個問題的可靠資料（目前只回答三類問題：簽證居留、工作、買房）。";
  if (ag) m += `\n\n建議洽詢：**${ag.zh}**。`;
  return m;
}

export function disclaimer(lang, date) {
  return lang === "vi"
    ? `ℹ️ Dữ liệu cập nhật ngày: ${date}. Câu trả lời do AI tổng hợp từ văn bản pháp luật chính thức, chỉ mang tính tham khảo; vui lòng căn cứ thông báo mới nhất của cơ quan có thẩm quyền.`
    : `ℹ️ 資料抓取日期：${date}。本回答由 AI 依官方法規原文整理，僅供參考，請以主管機關最新公告為準。`;
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** 很小的 Markdown 轉換：先跳脫 HTML，再處理粗體、條列、標題與換行。 */
export function mdToHtml(md) {
  const lines = escapeHtml(md).split("\n");
  let html = "", inList = false;
  for (const raw of lines) {
    const line = raw.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    const li = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (li) {
      if (!inList) { html += "<ul>"; inList = true; }
      html += `<li>${li[1]}</li>`;
      continue;
    }
    if (inList) { html += "</ul>"; inList = false; }
    const h = line.match(/^#{1,4}\s+(.*)$/);
    if (h) html += `<p><strong>${h[1]}</strong></p>`;
    else if (line.trim()) html += `<p>${line}</p>`;
  }
  if (inList) html += "</ul>";
  return html;
}
