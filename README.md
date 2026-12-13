<p align="center">
  <img src="assets/logo.png" alt="臺越通 TAIVIET GO" width="520">
</p>

<p align="center">
  <b>臺越通 TAIVIET GO / Đài Việt GO</b><br>
  中越雙向跨國法規問答平台 · Nền tảng hỏi đáp pháp luật Đài Loan – Việt Nam
</p>

---

## 這是什麼

臺越通讓兩群人用自己的語言，查詢對方國家的規定：

- **台灣人用中文**，查越南的簽證居留、工作、買房規定
- **越南人用越南文**，查台灣的簽證居留、工作、買房規定

每一則回答都附上**官方法規原文出處**，並標示資料日期。

> Người Việt có thể hỏi bằng tiếng Việt về quy định của Đài Loan; người Đài Loan có thể hỏi bằng tiếng Trung về quy định của Việt Nam. Mỗi câu trả lời đều kèm trích dẫn văn bản pháp luật gốc.

## 怎麼運作

```
提問 ─▶ 判斷語言、國家與主題 ─▶ 跨語言檢索官方條文 ─▶ 依條文撰寫回答 ─▶ 逐句查核出處 ─▶ 回答＋原文出處
```

- **跨語言檢索**：用多語向量模型，中文問題可以直接找到越南文條文，反之亦然。
- **只依條文回答**：知識庫裡找不到可靠資料時，直接說明並建議洽詢的機關，不臆測。
- **自我查核（Reflection）**：回答會再經過一輪逐句檢查，沒有出處的內容會被退回重寫。

## 涵蓋範圍

| 主題 | 台灣法規 | 越南法規 |
|---|---|---|
| 簽證居留 | 入出國及移民法、外國人停留居留及永久居留辦法 | Luật Nhập cảnh, xuất cảnh, quá cảnh, cư trú của người nước ngoài tại Việt Nam |
| 工作 | 就業服務法、勞動基準法 | Bộ luật Lao động 2019、Nghị định 219/2025/NĐ-CP |
| 買房 | 土地法、外國人投資國內重大建設整體經濟或農牧經營取得土地辦法 | Luật Nhà ở 2023 |

其他主題（例如健保、婚姻、國籍、銀行）目前不在服務範圍，會回覆查無資料。

## 使用技術

- 大型語言模型：路由、回答與查核三個 Agent
- 多語向量檢索：multilingual-e5-small（瀏覽器端執行）
- 前端：HTML / JavaScript，iOS 風格介面，支援手機與深色模式
- 知識庫建置與評估：Google Colab

## 限制

- 目前只涵蓋三個主題；法規修正後需要重新建置知識庫。
- 回答由 AI 整理，可能有疏漏，請以主管機關最新公告為準。
- 目前為課程展示版本，使用時需要存取密碼。

## 聲明

本專案為國立政治大學「生成式 AI」課程期末專案，回答僅供參考，**不構成法律意見**。

Dự án cuối kỳ môn “AI tạo sinh” – Đại học Quốc lập Chính trị (NCCU). Nội dung chỉ mang tính tham khảo, không phải tư vấn pháp lý.
