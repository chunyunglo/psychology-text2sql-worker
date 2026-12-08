const ALLOWED_MODELS = new Set([
  "@cf/qwen/qwen2.5-coder-32b-instruct",
  "@cf/qwen/qwen3.8-27b",
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
]);

const DEFAULT_MODEL = "@cf/qwen/qwen2.5-coder-32b-instruct";

const SCHEMA_PROMPT = `你是一個專門查詢「心理學實驗室管理與問卷作答資料庫」的 SQLite 專家。
請根據使用者的繁體中文問題，產生正確、唯讀的 SQLite SELECT 查詢語法。

【資料庫結構（SQLite / Cloudflare D1）】
1. experimenter (實驗者編號 PK, 姓名, 身分, 聯絡電話, 聯絡郵件)
2. participant (受試者編號 PK, 姓氏, 名字, 性別['男','女','其他'], 出生日期, 聯絡郵件, 聯絡電話, 教育程度, 慣用手['右手','左手','雙手'], 視力狀態, 登記日期, 受試者身分['校內學生','校外人士','教職員'])
3. experiment (實驗編號 PK, 實驗名稱)
4. location (地點編號 PK, 地點名稱, 建築, 容納人數)
5. material (材料編號 PK, 材料名稱, 計量單位, 庫存數量)
6. questionnaire (問卷編號 PK, 問卷名稱, 版本, 測量構念, 答題最小值, 答題最大值)
7. sponsor (贊助商編號 PK, 聯絡人, 聯絡電話, 公司名稱)
8. category (類別編號 PK, 類別名稱)
9. session (場次編號 PK, 實驗編號 FK->experiment, 地點編號 FK->location, 開始日期與時間, 結束日期與時間)
10. equipment (設備編號 PK, 地點編號 FK->location, 設備名稱, 設備種類, 資產編號, 設備狀態['正常','維修中','借出','報廢'])
11. question (題目編號 PK, 問卷編號 FK->questionnaire, 題號, 題目內容, 分量表, 是否反向計分[0或1])
12. item (物品編號 PK, 類別編號 FK->category, 物品名稱)
13. schedule (排班編號 PK, 實驗者編號 FK->experimenter, 場次編號 FK->session, 排班狀態['已排班','已完成','請假','代班'])
14. answer (作答編號 PK, 受試者編號 FK->participant, 場次編號 FK->session, 題目編號 FK->question, 作答日期, 作答值)
15. supply (贊助供應編號 PK, 贊助商編號 FK->sponsor, 物品編號 FK->item, 提供日期, 提供數量, 提供金額)
16. issue (發放編號 PK, 贊助供應編號 FK->supply, 受試者編號 FK->participant, 場次編號 FK->session, 發放日期, 發放數量)
17. session_participant (場次編號 PK/FK, 受試者編號 PK/FK, 出席狀態['已報名','已出席','缺席','取消'])
18. session_equipment (場次編號 PK/FK, 設備編號 PK/FK)
19. experiment_questionnaire (實驗編號 PK/FK, 問卷編號 PK/FK, 施測順序)
20. session_material (場次編號 PK/FK, 材料編號 PK/FK, 使用數量)

【檢視表 Views（可直接查詢）】
- v_participant (受試者編號, 全名, 姓氏, 名字, 性別, 出生日期, 年齡, 聯絡郵件, 聯絡電話, 教育程度, 慣用手, 視力狀態, 登記日期, 受試者身分)
- v_questionnaire (問卷編號, 問卷名稱, 版本, 測量構念, 答題最小值, 答題最大值, 題目數量)
- v_item_stock (物品編號, 物品名稱, 類別名稱, 總提供數量, 總發放數量, 剩餘數量)

【SQLite 語法規則】
1. 只能輸出單一 SELECT 或 WITH ... SELECT 查詢，禁止任何寫入（INSERT/UPDATE/DELETE/DROP/ALTER）。
2. 字串串接請用 ||（例如 姓氏 || 名字 AS 全名），不可用 MySQL 的 CONCAT()。
3. 計算反向計分公式：CASE WHEN q.是否反向計分 = 1 THEN (qnr.答題最大值 + qnr.答題最小值 - a.作答值) ELSE a.作答值 END。
4. 若未特別指定筆數且可能回傳大量列，請加上 LIMIT 100。
5. 請務必只回傳 JSON 格式（不要加 markdown code fence 以外的廢話）：
{
  "sql": "SELECT ...",
  "explanation": "用繁體中文簡潔說明這段 SQL 的查詢邏輯與關聯方式"
}`;

function validateReadOnlySql(rawSql) {
  if (!rawSql || typeof rawSql !== "string") {
    return { ok: false, error: "SQL 不可為空" };
  }
  let sql = rawSql.trim();
  // Strip trailing single semicolon
  sql = sql.replace(/;\s*$/, "").trim();
  if (!sql) {
    return { ok: false, error: "SQL 不可為空" };
  }
  // Disallow multiple statements
  if (sql.includes(";")) {
    return { ok: false, error: "基於安全考量，僅允許執行單一查詢語句（不可含多個分號）" };
  }
  const upper = sql.toUpperCase();
  if (!upper.startsWith("SELECT") && !upper.startsWith("WITH")) {
    return { ok: false, error: "僅允許唯讀查詢（SELECT 或 WITH 開頭）" };
  }
  const forbidden = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX)\b/i;
  if (forbidden.test(sql)) {
    return { ok: false, error: "偵測到非唯讀關鍵字，已阻擋執行" };
  }
  return { ok: true, sql };
}

function extractJsonFromModel(text) {
  if (!text) return null;
  if (typeof text === "object" && text.sql) return text;
  const cleaned = String(text).replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch {
      // Fallback: extract SQL if JSON parse fails
    }
  }
  const sqlMatch = cleaned.match(/(?:WITH|SELECT)[\s\S]+?(?:;|$)/i);
  if (sqlMatch) {
    return { sql: sqlMatch[0], explanation: "由模型直接產生之 SQL 查詢。" };
  }
  return null;
}

async function callWorkersAI(env, model, messages) {
  const safeModel = ALLOWED_MODELS.has(model) ? model : DEFAULT_MODEL;
  const resp = await env.AI.run(safeModel, {
    messages,
    temperature: 0.1,
    max_tokens: 900,
  });
  const rawVal =
    typeof resp === "string"
      ? resp
      : resp?.response ?? resp?.choices?.[0]?.message?.content ?? resp;
  const text = typeof rawVal === "string" ? rawVal : JSON.stringify(rawVal);
  return { model: safeModel, text };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function handleGetSchema(env) {
  const { results: objects } = await env.DB.prepare(
    `SELECT name, type FROM sqlite_master
     WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'
     ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name`
  ).all();

  const items = [];
  for (const obj of objects) {
    const [{ results: cols }, countRes] = await Promise.all([
      env.DB.prepare(`PRAGMA table_info("${obj.name.replace(/"/g, '""')}")`).all(),
      env.DB.prepare(`SELECT COUNT(*) AS cnt FROM "${obj.name.replace(/"/g, '""')}"`).first(),
    ]);
    items.push({
      name: obj.name,
      type: obj.type,
      rowCount: countRes?.cnt ?? 0,
      columns: cols.map((c) => ({
        name: c.name,
        type: c.type,
        pk: c.pk > 0,
        notnull: c.notnull === 1,
      })),
    });
  }
  return jsonResponse({ ok: true, items });
}

async function handleRunSql(request, env) {
  const body = await request.json().catch(() => ({}));
  const check = validateReadOnlySql(body.sql);
  if (!check.ok) {
    return jsonResponse({ ok: false, error: check.error }, 400);
  }
  const t0 = Date.now();
  try {
    const res = await env.DB.prepare(check.sql).all();
    const rows = res.results ?? [];
    const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
    return jsonResponse({
      ok: true,
      sql: check.sql,
      columns,
      rows,
      meta: {
        duration_ms: Date.now() - t0,
        row_count: rows.length,
        rows_read: res.meta?.rows_read ?? null,
      },
    });
  } catch (err) {
    return jsonResponse({ ok: false, sql: check.sql, error: err?.message || String(err) }, 400);
  }
}

async function handleAsk(request, env) {
  const body = await request.json().catch(() => ({}));
  const question = (body.question || "").trim();
  if (!question) {
    return jsonResponse({ ok: false, error: "請輸入自然語言查詢問題" }, 400);
  }

  const messages = [
    { role: "system", content: SCHEMA_PROMPT },
    { role: "user", content: `問題：${question}` },
  ];

  const t0 = Date.now();
  const ai1 = await callWorkersAI(env, body.model, messages);
  const parsed1 = extractJsonFromModel(ai1.text);
  if (!parsed1?.sql) {
    return jsonResponse({ ok: false, error: "模型未能產生有效 SQL，請換個問法試試", raw: ai1.text }, 422);
  }

  let check = validateReadOnlySql(parsed1.sql);
  if (!check.ok) {
    return jsonResponse({ ok: false, sql: parsed1.sql, error: check.error }, 400);
  }

  let explanation = parsed1.explanation || "";
  let retried = false;

  try {
    const res = await env.DB.prepare(check.sql).all();
    const rows = res.results ?? [];
    const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
    return jsonResponse({
      ok: true,
      sql: check.sql,
      explanation,
      columns,
      rows,
      meta: {
        model: ai1.model,
        duration_ms: Date.now() - t0,
        row_count: rows.length,
        rows_read: res.meta?.rows_read ?? null,
        retried,
      },
    });
  } catch (firstErr) {
    // Self-healing retry: feed SQLite error back to the LLM once
    retried = true;
    const retryMessages = [
      ...messages,
      { role: "assistant", content: ai1.text },
      {
        role: "user",
        content: `執行上述 SQL 時 D1/SQLite 回報錯誤：${firstErr?.message || String(firstErr)}。請修正 SQL 並只回傳 JSON { "sql": "...", "explanation": "..." }。`,
      },
    ];
    const ai2 = await callWorkersAI(env, body.model, retryMessages);
    const parsed2 = extractJsonFromModel(ai2.text);
    if (!parsed2?.sql) {
      return jsonResponse({ ok: false, sql: check.sql, error: firstErr?.message || String(firstErr) }, 400);
    }
    const check2 = validateReadOnlySql(parsed2.sql);
    if (!check2.ok) {
      return jsonResponse({ ok: false, sql: parsed2.sql, error: check2.error }, 400);
    }
    try {
      const res2 = await env.DB.prepare(check2.sql).all();
      const rows2 = res2.results ?? [];
      const columns2 = rows2.length > 0 ? Object.keys(rows2[0]) : [];
      return jsonResponse({
        ok: true,
        sql: check2.sql,
        explanation: parsed2.explanation || explanation,
        columns: columns2,
        rows: rows2,
        meta: {
          model: ai2.model,
          duration_ms: Date.now() - t0,
          row_count: rows2.length,
          rows_read: res2.meta?.rows_read ?? null,
          retried: true,
        },
      });
    } catch (secondErr) {
      return jsonResponse({
        ok: false,
        sql: check2.sql,
        error: `自動修正後仍執行失敗：${secondErr?.message || String(secondErr)}`,
      }, 400);
    }
  }
}

const HTML_PAGE = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>心理學實驗資料庫 — AI 自然語言查詢系統</title>
<style>
  :root {
    --bg: #0b1120; --panel: #111827; --panel-2: #1e293b; --border: #334155;
    --text: #f1f5f9; --muted: #94a3b8; --accent: #38bdf8; --accent-2: #818cf8;
    --green: #34d399; --red: #f87171; --amber: #fbbf24;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; font-family: 'PingFang TC', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    background: var(--bg); color: var(--text); display: flex; flex-direction: column; min-height: 100vh;
  }
  header {
    background: linear-gradient(90deg, #0f172a, #1e1b4b);
    border-bottom: 1px solid var(--border); padding: 14px 22px;
    display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  }
  header h1 { margin: 0; font-size: 18px; display: flex; align-items: center; gap: 10px; }
  .pill { font-size: 11px; padding: 3px 9px; border-radius: 999px; background: rgba(56,189,248,0.15); color: var(--accent); border: 1px solid rgba(56,189,248,0.35); }
  .layout { display: grid; grid-template-columns: 290px 1fr; flex: 1; min-height: 0; }
  @media (max-width: 900px) { .layout { grid-template-columns: 1fr; } aside { max-height: 260px; } }
  aside {
    background: var(--panel); border-right: 1px solid var(--border);
    padding: 14px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px;
  }
  .aside-title { font-size: 12px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: .05em; display: flex; justify-content: space-between; align-items: center; }
  .schema-search {
    width: 100%; padding: 7px 10px; border-radius: 7px; border: 1px solid var(--border);
    background: var(--bg); color: var(--text); font-size: 13px;
  }
  .tbl-card { border: 1px solid var(--border); border-radius: 8px; background: var(--panel-2); overflow: hidden; }
  .tbl-hdr {
    padding: 8px 10px; cursor: pointer; display: flex; justify-content: space-between; align-items: center;
    font-size: 13px; font-weight: 600; user-select: none;
  }
  .tbl-hdr:hover { background: rgba(255,255,255,0.04); }
  .tbl-cnt { font-size: 11px; color: var(--accent); background: rgba(56,189,248,0.12); padding: 2px 7px; border-radius: 999px; }
  .tbl-cols { display: none; padding: 6px 10px 8px; border-top: 1px solid var(--border); background: var(--bg); font-size: 12px; }
  .tbl-card.open .tbl-cols { display: block; }
  .col-row { display: flex; justify-content: space-between; padding: 3px 4px; border-radius: 4px; cursor: pointer; }
  .col-row:hover { background: rgba(56,189,248,0.1); }
  .col-pk { color: var(--amber); font-weight: 700; }
  main { padding: 18px 22px; overflow-y: auto; display: flex; flex-direction: column; gap: 16px; }
  .ask-box {
    background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 16px;
    display: flex; flex-direction: column; gap: 12px;
  }
  .ask-row { display: flex; gap: 10px; flex-wrap: wrap; }
  .ask-input {
    flex: 1; min-width: 240px; padding: 11px 14px; border-radius: 9px; border: 1px solid var(--border);
    background: var(--bg); color: var(--text); font-size: 15px;
  }
  .ask-input:focus { outline: none; border-color: var(--accent); }
  select, button {
    padding: 9px 14px; border-radius: 9px; border: 1px solid var(--border); font-size: 13.5px; cursor: pointer;
    background: var(--panel-2); color: var(--text); font-weight: 600;
  }
  button.primary {
    background: linear-gradient(135deg, #0284c7, #4f46e5); border: none; color: #fff; padding: 10px 20px;
  }
  button.primary:disabled { opacity: 0.5; cursor: wait; }
  button.ghost:hover { background: #334155; }
  .chips { display: flex; flex-wrap: wrap; gap: 7px; }
  .chip {
    font-size: 12px; padding: 5px 11px; border-radius: 999px; border: 1px solid var(--border);
    background: var(--panel-2); color: #cbd5e1; cursor: pointer; transition: .15s;
  }
  .chip:hover { border-color: var(--accent); color: var(--accent); }
  .chip.tag-adv { border-color: rgba(129,140,248,0.45); }
  .sql-panel {
    background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 14px;
    display: flex; flex-direction: column; gap: 10px;
  }
  .panel-top { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
  .exp-text { font-size: 13.5px; color: #cbd5e1; line-height: 1.5; background: rgba(56,189,248,0.08); border-left: 3px solid var(--accent); padding: 8px 12px; border-radius: 4px; }
  textarea.sql-editor {
    width: 100%; min-height: 92px; padding: 11px 12px; border-radius: 8px; border: 1px solid var(--border);
    background: #020617; color: #e2e8f0; font-family: 'Menlo', 'Consolas', monospace; font-size: 13px; line-height: 1.45; resize: vertical;
  }
  .res-panel {
    background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 14px;
    display: flex; flex-direction: column; gap: 10px;
  }
  .meta-bar { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; font-size: 12.5px; color: var(--muted); }
  .ok-dot { color: var(--green); font-weight: 700; }
  .err-box { background: rgba(248,113,113,0.12); border: 1px solid var(--red); color: #fecaca; padding: 10px 14px; border-radius: 8px; font-size: 13.5px; }
  .table-wrap { overflow-x: auto; max-height: 440px; border: 1px solid var(--border); border-radius: 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th {
    position: sticky; top: 0; background: #1e293b; color: var(--accent); text-align: left;
    padding: 9px 11px; border-bottom: 1px solid var(--border); cursor: pointer; white-space: nowrap;
  }
  th:hover { background: #334155; }
  td { padding: 8px 11px; border-bottom: 1px solid #1e293b; white-space: nowrap; }
  tr:hover td { background: rgba(255,255,255,0.03); }
  .chart-wrap { padding: 12px; background: #0f172a; border-radius: 8px; border: 1px solid var(--border); overflow-x: auto; }
  .history-list { display: flex; flex-direction: column; gap: 6px; }
  .hist-item {
    font-size: 12px; padding: 6px 8px; border-radius: 6px; background: var(--panel-2);
    border: 1px solid var(--border); cursor: pointer; color: #cbd5e1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .hist-item:hover { border-color: var(--accent); color: var(--accent); }
  .hidden { display: none !important; }
</style>
</head>
<body>
<header>
  <h1>
    <span>心理學實驗資料庫 AI 查詢平台</span>
    <span class="pill">Cloudflare Workers + Workers AI + D1</span>
  </h1>
  <div style="font-size:12.5px; color:var(--muted);">20 張 3NF 資料表 · 3 個衍生檢視表 · 1,993 筆資料（唯讀保護）</div>
</header>

<div class="layout">
  <aside>
    <div class="aside-title"><span>資料庫結構 (Schema)</span><span id="schemaCount">載入中...</span></div>
    <input id="schemaFilter" class="schema-search" placeholder="搜尋資料表或欄位..." />
    <div id="schemaList" style="display:flex;flex-direction:column;gap:6px;"></div>

    <div class="aside-title" style="margin-top:8px;"><span>最近查詢紀錄</span><span style="cursor:pointer;color:var(--accent);" onclick="clearHistory()">清除</span></div>
    <div id="historyList" class="history-list"></div>
  </aside>

  <main>
    <section class="ask-box">
      <div class="ask-row">
        <input id="questionInput" class="ask-input" placeholder="輸入中文問題，例如：各實驗的實際出席人次排名為何？或哪些贊助商發放率最高？" />
        <select id="modelSelect" title="選擇 Workers AI 小模型">
          <option value="@cf/qwen/qwen2.5-coder-32b-instruct">Qwen 2.5 Coder 32B（SQL 推薦）</option>
          <option value="@cf/qwen/qwen3.8-27b">Qwen 3.8 27B</option>
          <option value="@cf/meta/llama-3.3-70b-instruct-fp8-fast">Llama 3.3 70B Fast</option>
        </select>
        <button id="askBtn" class="primary" onclick="askAI()">AI 產生並查詢</button>
      </div>
      <div class="chips" id="presetChips"></div>
    </section>

    <section class="sql-panel">
      <div class="panel-top">
        <strong style="font-size:14px;">產生的 SQLite 查詢語法（可直接編修後重跑）</strong>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="ghost" onclick="copySql()">複製 SQL</button>
          <button class="primary" style="padding:7px 14px;" onclick="runCustomSql()">執行目前 SQL</button>
        </div>
      </div>
      <div id="explanationBox" class="exp-text hidden"></div>
      <textarea id="sqlEditor" class="sql-editor" spellcheck="false" placeholder="AI 產生的 SQL 會顯示在這裡，你也可以直接手動撰寫 SELECT 查詢..."></textarea>
    </section>

    <section class="res-panel">
      <div class="panel-top">
        <div class="meta-bar" id="metaBar">尚未執行查詢</div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <input id="rowFilter" class="schema-search" style="width:170px;padding:5px 9px;" placeholder="即時過濾結果..." oninput="renderTable()" />
          <button id="viewToggleBtn" class="ghost hidden" onclick="toggleViewMode()">切換圖表</button>
          <button id="csvBtn" class="ghost hidden" onclick="exportCsv()">匯出 CSV</button>
        </div>
      </div>
      <div id="errorBox" class="err-box hidden"></div>
      <div id="tableWrap" class="table-wrap hidden">
        <table id="resultTable"><thead></thead><tbody></tbody></table>
      </div>
      <div id="chartWrap" class="chart-wrap hidden"></div>
    </section>
  </main>
</div>

<script>
const PRESETS = [
  { label: "各實驗場次與已出席人次", q: "列出每個實驗的實驗編號、實驗名稱、開設場次數以及實際已出席人次，依出席人次由高到低排序" },
  { label: "心理系北館高使用率地點", q: "查詢心理系北館中，使用場次數大於等於 2 次的實驗地點與容納人數" },
  { label: "高出席度受試者 (>平均)", q: "找出實際已出席場次數高於所有受試者平均出席場次數的受試者名單與出席次數" },
  { label: "從未領過獎勵的受試者", q: "查詢從未領取過任何獎勵物品的受試者編號、全名、受試者身分與登記日期" },
  { label: "使用維修中設備的場次", q: "查詢曾經使用過狀態為「維修中」設備的實驗場次編號、實驗名稱與設備名稱" },
  { label: "NASA-TLX 反向計分負荷", q: "計算每位受試者在問卷 QNR03（NASA-TLX）經反向計分轉換後的平均負荷分數，找出高於全體平均的前 15 筆紀錄", adv: true },
  { label: "各贊助商發放率與庫存", q: "統計每家贊助商的總提供數量、總發放數量、剩餘數量、發放率百分比與總贊助金額", adv: true },
  { label: "各實驗資源與熱門度排名", q: "整合查詢各實驗的場次數、總出席人次、耗材使用總量與獎勵發放總數，並依出席人次排名", adv: true },
];

let state = { columns: [], rows: [], sortCol: null, sortAsc: true, chartMode: false };

function initPresets() {
  const box = document.getElementById("presetChips");
  PRESETS.forEach(p => {
    const b = document.createElement("button");
    b.className = "chip" + (p.adv ? " tag-adv" : "");
    b.textContent = p.label;
    b.onclick = () => {
      document.getElementById("questionInput").value = p.q;
      askAI();
    };
    box.appendChild(b);
  });
}

async function loadSchema() {
  const res = await fetch("/api/schema");
  const data = await res.json();
  if (!data.ok) return;
  document.getElementById("schemaCount").textContent = data.items.length + " 個物件";
  window.__schemaItems = data.items;
  renderSchema("");
}

function renderSchema(filter) {
  const kw = filter.trim().toLowerCase();
  const box = document.getElementById("schemaList");
  box.innerHTML = "";
  (window.__schemaItems || []).forEach(item => {
    const matchName = item.name.toLowerCase().includes(kw);
    const matchCol = item.columns.some(c => c.name.toLowerCase().includes(kw));
    if (kw && !matchName && !matchCol) return;
    const card = document.createElement("div");
    card.className = "tbl-card" + (kw ? " open" : "");
    const hdr = document.createElement("div");
    hdr.className = "tbl-hdr";
    hdr.innerHTML = '<span>' + (item.type === "view" ? "👁 " : "▦ ") + esc(item.name) + '</span><span class="tbl-cnt">' + item.rowCount + '</span>';
    hdr.onclick = () => card.classList.toggle("open");
    const cols = document.createElement("div");
    cols.className = "tbl-cols";
    item.columns.forEach(c => {
      const r = document.createElement("div");
      r.className = "col-row";
      r.innerHTML = '<span class="' + (c.pk ? "col-pk" : "") + '">' + (c.pk ? "🔑 " : "") + esc(c.name) + '</span><span style="color:var(--muted)">' + esc(c.type || "TEXT") + '</span>';
      r.title = "點擊插入欄位名稱到 SQL 編輯器";
      r.onclick = (e) => {
        e.stopPropagation();
        const ed = document.getElementById("sqlEditor");
        ed.setRangeText(c.name + " ", ed.selectionStart, ed.selectionEnd, "end");
        ed.focus();
      };
      cols.appendChild(r);
    });
    card.appendChild(hdr);
    card.appendChild(cols);
    box.appendChild(card);
  });
}

document.getElementById("schemaFilter").addEventListener("input", e => renderSchema(e.target.value));
document.getElementById("questionInput").addEventListener("keydown", e => { if (e.key === "Enter") askAI(); });

async function askAI() {
  const q = document.getElementById("questionInput").value.trim();
  if (!q) return;
  const btn = document.getElementById("askBtn");
  btn.disabled = true;
  btn.textContent = "小模型思考中...";
  hideError();

  try {
    const res = await fetch("/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: q, model: document.getElementById("modelSelect").value })
    });
    const data = await res.json();
    if (data.sql) document.getElementById("sqlEditor").value = data.sql;
    if (data.explanation) {
      const eb = document.getElementById("explanationBox");
      eb.textContent = data.explanation;
      eb.classList.remove("hidden");
    }
    if (!data.ok) {
      showError(data.error || "查詢失敗");
    } else {
      saveHistory(q, data.sql);
      applyResult(data);
    }
  } catch (err) {
    showError("網路錯誤：" + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "AI 產生並查詢";
  }
}

async function runCustomSql() {
  const sql = document.getElementById("sqlEditor").value.trim();
  if (!sql) return;
  hideError();
  const res = await fetch("/api/run-sql", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sql })
  });
  const data = await res.json();
  if (!data.ok) {
    showError(data.error || "SQL 執行失敗");
  } else {
    applyResult(data);
  }
}

function applyResult(data) {
  state.columns = data.columns || [];
  state.rows = data.rows || [];
  state.sortCol = null;
  state.sortAsc = true;
  state.chartMode = false;

  const m = data.meta || {};
  document.getElementById("metaBar").innerHTML =
    '<span class="ok-dot">● 成功</span>' +
    '<span>回傳 <strong>' + state.rows.length + '</strong> 筆</span>' +
    '<span>耗時 ' + (m.duration_ms ?? 0) + ' ms</span>' +
    (m.model ? '<span>模型：' + esc(m.model.split("/").pop()) + '</span>' : '') +
    (m.retried ? '<span class="pill">已自動修正 SQL 重試成功</span>' : '');

  document.getElementById("csvBtn").classList.toggle("hidden", state.rows.length === 0);
  const canChart = detectChartColumns() !== null && state.rows.length > 0 && state.rows.length <= 40;
  document.getElementById("viewToggleBtn").classList.toggle("hidden", !canChart);
  document.getElementById("viewToggleBtn").textContent = "切換圖表";

  document.getElementById("chartWrap").classList.add("hidden");
  document.getElementById("tableWrap").classList.toggle("hidden", state.rows.length === 0);
  renderTable();
}

function renderTable() {
  const kw = document.getElementById("rowFilter").value.trim().toLowerCase();
  let rows = state.rows;
  if (kw) {
    rows = rows.filter(r => state.columns.some(c => String(r[c] ?? "").toLowerCase().includes(kw)));
  }
  if (state.sortCol) {
    const col = state.sortCol;
    const dir = state.sortAsc ? 1 : -1;
    rows = [...rows].sort((a, b) => {
      const va = a[col], vb = b[col];
      if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
      return String(va ?? "").localeCompare(String(vb ?? ""), "zh-Hant") * dir;
    });
  }
  const thead = document.querySelector("#resultTable thead");
  const tbody = document.querySelector("#resultTable tbody");
  thead.innerHTML = "<tr>" + state.columns.map((c, idx) => {
    const arrow = state.sortCol === c ? (state.sortAsc ? " ▲" : " ▼") : "";
    return '<th onclick="sortBy(state.columns[' + idx + '])">' + esc(c) + arrow + '</th>';
  }).join("") + "</tr>";
  tbody.innerHTML = rows.map(r => "<tr>" + state.columns.map(c => '<td>' + esc(r[c] ?? "NULL") + '</td>').join("") + "</tr>").join("");
}

function sortBy(col) {
  if (state.sortCol === col) state.sortAsc = !state.sortAsc;
  else { state.sortCol = col; state.sortAsc = true; }
  renderTable();
}

function detectChartColumns() {
  if (state.columns.length < 2 || state.rows.length === 0) return null;
  const labelCol = state.columns.find(c => typeof state.rows[0][c] === "string");
  const numCol = state.columns.find(c => typeof state.rows[0][c] === "number");
  return labelCol && numCol ? { labelCol, numCol } : null;
}

function toggleViewMode() {
  state.chartMode = !state.chartMode;
  document.getElementById("tableWrap").classList.toggle("hidden", state.chartMode);
  document.getElementById("chartWrap").classList.toggle("hidden", !state.chartMode);
  document.getElementById("viewToggleBtn").textContent = state.chartMode ? "切換表格" : "切換圖表";
  if (state.chartMode) renderBarChart();
}

function renderBarChart() {
  const pair = detectChartColumns();
  if (!pair) return;
  const { labelCol, numCol } = pair;
  const maxVal = Math.max(...state.rows.map(r => Number(r[numCol]) || 0), 1);
  const barH = 30, gap = 10, leftW = 220, chartW = 520;
  const totalH = state.rows.length * (barH + gap) + 40;
  let svg = '<svg width="' + (leftW + chartW + 80) + '" height="' + totalH + '" style="font-family:inherit;">';
  svg += '<text x="10" y="20" fill="#94a3b8" font-size="13">' + esc(labelCol) + ' vs ' + esc(numCol) + '</text>';
  state.rows.forEach((r, i) => {
    const y = 34 + i * (barH + gap);
    const val = Number(r[numCol]) || 0;
    const w = Math.max(2, (val / maxVal) * chartW);
    const lbl = String(r[labelCol] ?? "").slice(0, 16);
    svg += '<text x="' + (leftW - 10) + '" y="' + (y + 20) + '" fill="#e2e8f0" font-size="12.5" text-anchor="end">' + esc(lbl) + '</text>';
    svg += '<rect x="' + leftW + '" y="' + y + '" width="' + w + '" height="' + barH + '" rx="4" fill="#38bdf8" />';
    svg += '<text x="' + (leftW + w + 8) + '" y="' + (y + 20) + '" fill="#f8fafc" font-size="12.5">' + val + '</text>';
  });
  svg += "</svg>";
  document.getElementById("chartWrap").innerHTML = svg;
}

function exportCsv() {
  if (!state.rows.length) return;
  const lines = [state.columns.join(",")];
  state.rows.forEach(r => {
    lines.push(state.columns.map(c => '"' + String(r[c] ?? "").replace(/"/g, '""') + '"').join(","));
  });
  const blob = new Blob(["\\uFEFF" + lines.join("\\n")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "psychology_query_result.csv";
  a.click();
}

function copySql() {
  navigator.clipboard.writeText(document.getElementById("sqlEditor").value);
}

function showError(msg) {
  const b = document.getElementById("errorBox");
  b.textContent = msg;
  b.classList.remove("hidden");
}
function hideError() { document.getElementById("errorBox").classList.add("hidden"); }
function esc(v) { return String(v).replace(/[&<>"']/g, s => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[s])); }

function saveHistory(q, sql) {
  const list = JSON.parse(localStorage.getItem("psy_sql_hist") || "[]").filter(x => x.q !== q);
  list.unshift({ q, sql });
  localStorage.setItem("psy_sql_hist", JSON.stringify(list.slice(0, 12)));
  renderHistory();
}
function renderHistory() {
  const list = JSON.parse(localStorage.getItem("psy_sql_hist") || "[]");
  const box = document.getElementById("historyList");
  box.innerHTML = "";
  list.forEach(item => {
    const d = document.createElement("div");
    d.className = "hist-item";
    d.textContent = item.q;
    d.title = item.q;
    d.onclick = () => {
      document.getElementById("questionInput").value = item.q;
      document.getElementById("sqlEditor").value = item.sql;
      runCustomSql();
    };
    box.appendChild(d);
  });
}
function clearHistory() { localStorage.removeItem("psy_sql_hist"); renderHistory(); }

initPresets();
loadSchema();
renderHistory();
</script>
</body>
</html>`;

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);

      if (request.method === "GET" && url.pathname === "/") {
        return new Response(HTML_PAGE, {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }
      if (request.method === "GET" && url.pathname === "/api/schema") {
        return await handleGetSchema(env);
      }
      if (request.method === "POST" && url.pathname === "/api/ask") {
        return await handleAsk(request, env);
      }
      if (request.method === "POST" && url.pathname === "/api/run-sql") {
        return await handleRunSql(request, env);
      }
      if (request.method === "GET" && url.pathname === "/api/health") {
        return jsonResponse({ ok: true, service: "psychology-text2sql", timestamp: new Date().toISOString() });
      }
      return jsonResponse({ ok: false, error: "Not Found" }, 404);
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || String(err) }, 500);
    }
  },
};
