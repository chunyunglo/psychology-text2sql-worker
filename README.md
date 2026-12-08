# 心理學實驗資料庫 — 自然語言轉 SQL 互動查詢系統 (Cloudflare Workers + Workers AI + D1)

將《資料庫管理系統》期末專題「心理學實驗室管理與問卷作答資料庫」部署至 Cloudflare 邊緣網路，結合 **Workers AI** 開源小語言模型與 **Cloudflare D1**，讓使用者以繁體中文自然語言即時查詢資料庫並進行圖表視覺化。

## 系統架構
- **Compute / UI**：Cloudflare Workers（單一邊緣節點提供互動式網頁與 API）
- **LLM Text-to-SQL**：Cloudflare Workers AI（預設 `@cf/qwen/qwen2.5-coder-32b-instruct`，可切換 Qwen 3.8 27B / Llama 3.3 70B，含錯誤自動修正重試）
- **Database**：Cloudflare D1（SQLite 相容引擎，含 20 張 3NF 資料表 + 3 個檢視表，共 1,993 筆資料）
- **安全護欄**：僅允許單一唯讀 `SELECT` / `WITH` 查詢，禁止任何寫入或 DDL 指令。
