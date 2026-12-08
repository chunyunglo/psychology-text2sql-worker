const ALLOWED_MODELS = new Set([
  "@cf/qwen/qwen2.5-coder-32b-instruct",
  "@cf/qwen/qwen3.8-27b",
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
]);

const DEFAULT_MODEL = "@cf/qwen/qwen2.5-coder-32b-instruct";

// 預存關鍵字與快速搜尋索引（命中時可直接略過 LLM 延遲，實現毫秒級搜尋）
const KEYWORD_INDEX = [
  {
    id: "participants_per_experiment",
    title: "各實驗的受試者人數統計",
    category: "實驗統計",
    keywords: ["實驗", "受試者", "人數", "統計", "報名", "各實驗"],
    sql: `SELECT e.實驗編號, e.實驗名稱, COUNT(DISTINCT sp.受試者編號) AS 受試者人數, SUM(CASE WHEN sp.出席狀態 = '已出席' THEN 1 ELSE 0 END) AS 已出席人次
FROM experiment e
LEFT JOIN session s ON e.實驗編號 = s.實驗編號
LEFT JOIN session_participant sp ON s.場次編號 = sp.場次編號
GROUP BY e.實驗編號, e.實驗名稱
ORDER BY 受試者人數 DESC
LIMIT 100`,
    explanation: "命中預存關鍵字索引「各實驗的受試者人數統計」：關聯 experiment、session 與 session_participant，統計每個實驗的總受試者人數與已出席人次。",
  },
  {
    id: "questionnaire_avg_score",
    title: "各問卷平均作答分數（含反向計分）",
    category: "問卷量表",
    keywords: ["問卷", "平均", "分數", "作答", "反向計分", "量表", "構念"],
    sql: `SELECT qnr.問卷編號, qnr.問卷名稱, qnr.測量構念, COUNT(a.作答編號) AS 作答筆數,
  ROUND(AVG(CASE WHEN q.是否反向計分 = 1 THEN (qnr.答題最大值 + qnr.答題最小值 - a.作答值) ELSE a.作答值 END), 2) AS 反向校正平均分
FROM questionnaire qnr
JOIN question q ON qnr.問卷編號 = q.問卷編號
JOIN answer a ON q.題目編號 = a.題目編號
GROUP BY qnr.問卷編號, qnr.問卷名稱, qnr.測量構念
ORDER BY 反向校正平均分 DESC
LIMIT 100`,
    explanation: "命中預存關鍵字索引「各問卷平均作答分數」：自動套用反向計分公式 (最大值 + 最小值 - 作答值) 計算各問卷平均分。",
  },
  {
    id: "participant_demographics",
    title: "受試者性別與身分分布統計",
    category: "受試者",
    keywords: ["受試者", "性別", "身分", "年齡", "分布", "人口學", "統計"],
    sql: `SELECT 性別, 受試者身分, COUNT(*) AS 人數, ROUND(AVG(年齡), 1) AS 平均年齡, MIN(年齡) AS 最小年齡, MAX(年齡) AS 最大年齡
FROM v_participant
GROUP BY 性別, 受試者身分
ORDER BY 人數 DESC
LIMIT 100`,
    explanation: "命中預存關鍵字索引「受試者性別與身分分布」：直接查詢 v_participant 檢視表統計各性別與身分的受試者人數與年齡分布。",
  },
  {
    id: "item_stock_status",
    title: "受試者補償物品庫存與發放統計",
    category: "資源設備",
    keywords: ["物品", "庫存", "剩餘", "發放", "補償", "庫存數量"],
    sql: `SELECT 物品編號, 物品名稱, 類別名稱, 總提供數量, 總發放數量, 剩餘數量
FROM v_item_stock
ORDER BY 剩餘數量 ASC
LIMIT 100`,
    explanation: "命中預存關鍵字索引「物品庫存統計」：直接查詢 v_item_stock 檢視表列出各物品的贊助總量、已發放量與剩餘庫存。",
  },
  {
    id: "equipment_status",
    title: "實驗室設備狀態與所在位置一覽",
    category: "資源設備",
    keywords: ["設備", "器材", "維修", "借出", "狀態", "地點"],
    sql: `SELECT eq.設備狀態, eq.設備種類, COUNT(*) AS 設備數量, GROUP_CONCAT(DISTINCT l.地點名稱) AS 分布地點
FROM equipment eq
JOIN location l ON eq.地點編號 = l.地點編號
GROUP BY eq.設備狀態, eq.設備種類
ORDER BY 設備數量 DESC
LIMIT 100`,
    explanation: "命中預存關鍵字索引「設備狀態一覽」：關聯 equipment 與 location，彙整各類設備的運作狀態與所在實驗室地點。",
  },
  {
    id: "schedule_experimenter",
    title: "實驗者排班場次與狀態統計",
    category: "排班與贊助",
    keywords: ["排班", "實驗者", "主試者", "工作量", "請假", "代班"],
    sql: `SELECT er.實驗者編號, er.姓名, er.身分, sc.排班狀態, COUNT(*) AS 場次數
FROM experimenter er
JOIN schedule sc ON er.實驗者編號 = sc.實驗者編號
GROUP BY er.實驗者編號, er.姓名, er.身分, sc.排班狀態
ORDER BY 場次數 DESC
LIMIT 100`,
    explanation: "命中預存關鍵字索引「實驗者排班統計」：關聯 experimenter 與 schedule，統計每位實驗者在不同排班狀態下的場次數量。",
  },
  {
    id: "sponsor_funding",
    title: "贊助商提供金額與物品總覽",
    category: "排班與贊助",
    keywords: ["贊助", "贊助商", "金額", "經費", "供應", "廠商"],
    sql: `SELECT sp.公司名稱, sp.聯絡人, COUNT(su.贊助供應編號) AS 供應次數, SUM(su.提供數量) AS 總提供數量, SUM(su.提供金額) AS 總贊助金額
FROM sponsor sp
JOIN supply su ON sp.贊助商編號 = su.贊助商編號
GROUP BY sp.贊助商編號, sp.公司名稱, sp.聯絡人
ORDER BY 總贊助金額 DESC
LIMIT 100`,
    explanation: "命中預存關鍵字索引「贊助商總覽」：關聯 sponsor 與 supply，統計各贊助商的供應次數、總數量與總贊助金額。",
  },
  {
    id: "attendance_rate",
    title: "各施測場次出席與缺席狀態統計",
    category: "實驗統計",
    keywords: ["出席", "缺席", "出席率", "場次", "取消"],
    sql: `SELECT 出席狀態, COUNT(*) AS 人次,
  ROUND(100.0 * COUNT(*) / (SELECT COUNT(*) FROM session_participant), 1) AS 百分比
FROM session_participant
GROUP BY 出席狀態
ORDER BY 人次 DESC`,
    explanation: "命中預存關鍵字索引「場次出席狀態統計」：統計 session_participant 中已出席、已報名、缺席與取消的人次及佔比。",
  },
  {
    id: "handedness_vision",
    title: "受試者慣用手與視力狀態統計",
    category: "受試者",
    keywords: ["慣用手", "左手", "右手", "視力", "近視", "矯正"],
    sql: `SELECT 慣用手, 視力狀態, COUNT(*) AS 受試者人數
FROM participant
GROUP BY 慣用手, 視力狀態
ORDER BY 受試者人數 DESC
LIMIT 100`,
    explanation: "命中預存關鍵字索引「受試者慣用手與視力統計」：彙整 participant 表中不同慣用手與視力狀態的人數分布。",
  },
  {
    id: "questionnaire_catalog",
    title: "所有心理學問卷量表與題數清單",
    category: "問卷量表",
    keywords: ["問卷清單", "題數", "測量構念", "版本", "量表清單"],
    sql: `SELECT 問卷編號, 問卷名稱, 版本, 測量構念, 答題最小值, 答題最大值, 題目數量
FROM v_questionnaire
ORDER BY 題目數量 DESC
LIMIT 100`,
    explanation: "命中預存關鍵字索引「問卷量表清單」：查詢 v_questionnaire 檢視表列出所有心理學量表的構念、計分範圍與題數。",
  },
  {
    id: "reverse_scored_questions",
    title: "各問卷反向計分題目比例",
    category: "問卷量表",
    keywords: ["反向計分", "題目", "比例", "分量表"],
    sql: `SELECT qnr.問卷名稱, q.分量表, COUNT(*) AS 總題數,
  SUM(CASE WHEN q.是否反向計分 = 1 THEN 1 ELSE 0 END) AS 反向計分題數
FROM question q
JOIN questionnaire qnr ON q.問卷編號 = qnr.問卷編號
GROUP BY qnr.問卷名稱, q.分量表
ORDER BY 反向計分題數 DESC, 總題數 DESC
LIMIT 100`,
    explanation: "命中預存關鍵字索引「反向計分題目統計」：統計各問卷與分量表中反向計分題目的數量。",
  },
  {
    id: "location_capacity",
    title: "實驗地點容納人數與舉辦場次數",
    category: "資源設備",
    keywords: ["地點", "教室", "建築", "容納人數", "空間"],
    sql: `SELECT l.地點編號, l.地點名稱, l.建築, l.容納人數, COUNT(s.場次編號) AS 已舉辦場次數
FROM location l
LEFT JOIN session s ON l.地點編號 = s.地點編號
GROUP BY l.地點編號, l.地點名稱, l.建築, l.容納人數
ORDER BY 已舉辦場次數 DESC
LIMIT 100`,
    explanation: "命中預存關鍵字索引「實驗地點與場次統計」：關聯 location 與 session，查看各建築與實驗室的使用頻率。",
  },
];

// 領域同義詞與欄位提示字典：用於搜尋建議與引導邊緣 LLM 生成更精準的 SQL
const DOMAIN_SYNONYMS = [
  { terms: ["受試者", "參與者", "學生", "校內", "校外", "年齡", "幾歲", "性別", "慣用手", "視力"], hint: "受試者基本資料與年齡請優先使用 v_participant 檢視表或 participant 資料表。" },
  { terms: ["問卷", "量表", "構念", "題數", "計分"], hint: "問卷清單與題數可用 v_questionnaire；題目與分量表在 question 表。" },
  { terms: ["作答", "分數", "平均", "總分", "高分", "低分", "反向"], hint: "計算分數時請關聯 answer、question 與 questionnaire，並套用反向計分公式 CASE WHEN q.是否反向計分 = 1 THEN (qnr.答題最大值 + qnr.答題最小值 - a.作答值) ELSE a.作答值 END。" },
  { terms: ["庫存", "物品", "剩餘", "發放", "禮品", "補償"], hint: "物品庫存與發放統計請優先查詢 v_item_stock 檢視表。" },
  { terms: ["實驗", "場次", "出席", "缺席", "報名"], hint: "實驗與場次關聯為 experiment -> session -> session_participant。" },
  { terms: ["實驗者", "主試者", "排班", "請假", "代班"], hint: "排班與實驗者紀錄在 experimenter 與 schedule 資料表。" },
  { terms: ["設備", "器材", "維修", "借出", "地點", "教室"], hint: "設備與地點在 equipment、location 與 session_equipment。" },
  { terms: ["贊助", "廠商", "金額", "經費"], hint: "贊助金額與供應紀錄在 sponsor 與 supply 資料表。" },
];

// Isolate 層級語意搜尋快取（相同問題可立即重用）
const QUERY_CACHE = new Map();
const MAX_CACHE_SIZE = 120;

function normalizeText(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[\s，。？！、：；""''()（）【】\[\]]+/g, "")
    .trim();
}

function hasSpecificFilterModifier(raw) {
  return /([0-9]+|大於|小於|超過|低於|高於|男|女|校內|校外|教職員|左手|右手|維修|缺席|取消|前\s*\d+|top\s*\d+|202[0-9])/i.test(raw);
}

function matchKeywordIndex(question) {
  const normQ = normalizeText(question);
  if (!normQ) return null;

  for (const entry of KEYWORD_INDEX) {
    if (normalizeText(entry.title) === normQ) {
      return { entry, score: 100, matchedKeywords: entry.keywords };
    }
  }

  if (hasSpecificFilterModifier(question)) {
    return null;
  }

  let best = null;
  for (const entry of KEYWORD_INDEX) {
    const hits = entry.keywords.filter((kw) => normQ.includes(normalizeText(kw)));
    const score = hits.length;
    if (score >= 2 || (score === 1 && normQ.length <= 6 && hits[0].length >= 2)) {
      if (!best || score > best.score) {
        best = { entry, score, matchedKeywords: hits };
      }
    }
  }
  return best;
}

function buildKeywordHints(question) {
  const normQ = normalizeText(question);
  const hints = [];
  for (const item of DOMAIN_SYNONYMS) {
    if (item.terms.some((t) => normQ.includes(normalizeText(t)))) {
      hints.push(item.hint);
    }
  }
  return hints;
}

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
  sql = sql.replace(/;\s*$/, "").trim();
  if (!sql) {
    return { ok: false, error: "SQL 不可為空" };
  }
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
      // Fallback below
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

async function handleGetKeywords() {
  const items = KEYWORD_INDEX.map((k) => ({
    id: k.id,
    title: k.title,
    category: k.category,
    keywords: k.keywords,
  }));
  return jsonResponse({ ok: true, count: items.length, items });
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
        source: "direct-sql",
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
    return jsonResponse({ ok: false, error: "請輸入搜尋關鍵字或自然語言問題" }, 400);
  }

  const t0 = Date.now();
  const bypassCache = Boolean(body.forceAi);
  const normQ = normalizeText(question);

  if (!bypassCache) {
    const kwHit = matchKeywordIndex(question);
    if (kwHit) {
      const res = await env.DB.prepare(kwHit.entry.sql).all();
      const rows = res.results ?? [];
      const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
      return jsonResponse({
        ok: true,
        sql: kwHit.entry.sql,
        explanation: kwHit.entry.explanation,
        columns,
        rows,
        meta: {
          source: "keyword-index",
          matched_id: kwHit.entry.id,
          matched_keywords: kwHit.matchedKeywords,
          model: "Keyword Index (Instant)",
          duration_ms: Date.now() - t0,
          row_count: rows.length,
          rows_read: res.meta?.rows_read ?? null,
          retried: false,
        },
      });
    }

    const cached = QUERY_CACHE.get(normQ);
    if (cached) {
      const res = await env.DB.prepare(cached.sql).all();
      const rows = res.results ?? [];
      const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
      return jsonResponse({
        ok: true,
        sql: cached.sql,
        explanation: `${cached.explanation}（命中搜尋快取）`,
        columns,
        rows,
        meta: {
          source: "semantic-cache",
          model: cached.model,
          duration_ms: Date.now() - t0,
          row_count: rows.length,
          rows_read: res.meta?.rows_read ?? null,
          retried: false,
        },
      });
    }
  }

  const hints = buildKeywordHints(question);
  const hintBlock = hints.length > 0 ? `\n\n【預存關鍵字提示】\n- ${hints.join("\n- ")}` : "";
  const messages = [
    { role: "system", content: SCHEMA_PROMPT },
    { role: "user", content: `問題：${question}${hintBlock}` },
  ];

  const ai1 = await callWorkersAI(env, body.model, messages);
  const parsed1 = extractJsonFromModel(ai1.text);
  if (!parsed1?.sql) {
    return jsonResponse({ ok: false, error: "模型未能產生有效 SQL，請換個關鍵字試試", raw: ai1.text }, 422);
  }

  let check = validateReadOnlySql(parsed1.sql);
  if (!check.ok) {
    return jsonResponse({ ok: false, sql: parsed1.sql, error: check.error }, 400);
  }

  const saveCache = (sql, explanation, model) => {
    if (QUERY_CACHE.size >= MAX_CACHE_SIZE) {
      const firstKey = QUERY_CACHE.keys().next().value;
      if (firstKey) QUERY_CACHE.delete(firstKey);
    }
    QUERY_CACHE.set(normQ, { sql, explanation, model });
  };

  let explanation = parsed1.explanation || "";
  let retried = false;

  try {
    const res = await env.DB.prepare(check.sql).all();
    const rows = res.results ?? [];
    const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
    saveCache(check.sql, explanation, ai1.model);
    return jsonResponse({
      ok: true,
      sql: check.sql,
      explanation,
      columns,
      rows,
      meta: {
        source: "workers-ai",
        hints_used: hints.length,
        model: ai1.model,
        duration_ms: Date.now() - t0,
        row_count: rows.length,
        rows_read: res.meta?.rows_read ?? null,
        retried,
      },
    });
  } catch (firstErr) {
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
      const exp2 = parsed2.explanation || explanation;
      saveCache(check2.sql, exp2, ai2.model);
      return jsonResponse({
        ok: true,
        sql: check2.sql,
        explanation: exp2,
        columns: columns2,
        rows: rows2,
        meta: {
          source: "workers-ai",
          hints_used: hints.length,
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
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>PsychDB</title>
  <style>
    :root {
      --bg: #fcfbff;
      --soft: #f4f0ff;
      --bubble: #e6dcff;
      --bubble-2: #f0eaff;
      --bubble-line: #cbb8ff;
      --line: #e4ddf5;
      --ink: #120d26;
      --ink-2: #362e54;
      --muted: #655b85;
      --brand: #6d28d9;
      --brand-ink: #4c1d95;
      --accent-grad: linear-gradient(135deg, #6d28d9 0%, #e11d48 58%, #f97316 100%);
      --amber-bar: rgba(249, 115, 22, 0.30);
      --green: #059669;
      --green-bg: #d1fae5;
      --purple: #be185d;
      --purple-bg: #fce7f3;
      --red: #dc2626;
      --red-bg: #fee2e2;
      --shadow: 0 2px 4px rgba(18, 13, 38, 0.05), 0 14px 36px -8px rgba(109, 40, 217, 0.14);
      --shadow-lg: 0 2px 6px rgba(18, 13, 38, 0.05), 0 28px 64px -18px rgba(109, 40, 217, 0.26);
      --font: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif;
      --display: ui-rounded, "SF Pro Rounded", -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", sans-serif;
      --mono: "SF Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --ease: cubic-bezier(0.25, 0.1, 0.25, 1);
    }

    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      min-height: 100%;
      background:
        radial-gradient(900px 420px at 50% -120px, rgba(124, 58, 237, 0.15), rgba(225, 29, 72, 0.08) 48%, transparent 72%),
        var(--bg);
      color: var(--ink);
      font-family: var(--font);
      line-height: 1.65;
      -webkit-font-smoothing: antialiased;
      scrollbar-gutter: stable;
    }

    /* Sticky Frosted Header */
    header {
      position: sticky;
      top: 0;
      z-index: 40;
      height: 64px;
      padding: 0 28px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      background: rgba(252, 251, 255, 0.84);
      backdrop-filter: saturate(180%) blur(16px);
      -webkit-backdrop-filter: saturate(180%) blur(16px);
      border-bottom: 1px solid var(--line);
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      font-family: var(--display);
      font-size: 19px;
      font-weight: 800;
      letter-spacing: -0.02em;
      color: var(--ink);
    }
    .brand-mark {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      background: var(--accent-grad);
      color: #fff;
      display: grid;
      place-items: center;
      font-size: 17px;
      font-weight: 800;
      box-shadow: 0 6px 18px rgba(109, 40, 217, 0.34);
    }
    .header-right {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .nav-pill {
      height: 34px;
      padding: 0 13px;
      border-radius: 11px;
      border: 1px solid var(--line);
      background: var(--soft);
      color: var(--ink-2);
      font-family: var(--font);
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      transition: background 150ms var(--ease), border-color 150ms var(--ease);
    }
    .nav-pill:hover { background: var(--bubble-2); border-color: var(--bubble-line); color: var(--brand-ink); }

    /* Centered Search Container */
    main {
      width: 100%;
      max-width: 1040px;
      margin: 0 auto;
      padding: 64px 28px 72px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 28px;
    }

    .search-hero {
      width: 100%;
      max-width: 680px;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 20px;
    }
    .hero-title {
      margin: 0;
      font-family: var(--display);
      font-size: clamp(30px, 4.2vw, 44px);
      font-weight: 800;
      line-height: 1.2;
      letter-spacing: 0.01em;
      color: var(--ink);
    }
    .hero-title .hl {
      background: var(--accent-grad);
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
      position: relative;
      display: inline-block;
      z-index: 1;
    }
    .hero-title .hl::after {
      content: "";
      position: absolute;
      left: -3px;
      right: -3px;
      bottom: 3px;
      height: 11px;
      background: var(--amber-bar);
      border-radius: 4px;
      z-index: -1;
    }

    /* BotLingo-style Input Box */
    .search-wrap {
      position: relative;
      width: 100%;
      z-index: 30;
    }
    .search-box {
      display: flex;
      align-items: center;
      gap: 10px;
      background: var(--soft);
      border: 1.5px solid var(--line);
      border-radius: 16px;
      padding: 5px 5px 5px 16px;
      transition: border-color 180ms var(--ease), box-shadow 180ms var(--ease), background 180ms var(--ease);
    }
    .search-box:focus-within {
      background: #ffffff;
      border-color: var(--brand);
      box-shadow: 0 0 0 4px rgba(109, 40, 217, 0.16);
    }
    .search-icon { color: var(--muted); display: flex; flex-shrink: 0; }
    .search-input {
      flex: 1;
      min-width: 0;
      border: none;
      outline: none;
      background: transparent;
      font-family: var(--font);
      font-size: 15px;
      color: var(--ink);
      padding: 8px 0;
    }
    .search-input::placeholder { color: var(--muted); }
    .clear-btn {
      width: 26px;
      height: 26px;
      border-radius: 50%;
      border: none;
      background: var(--line);
      color: var(--ink-2);
      cursor: pointer;
      display: none;
      place-items: center;
      font-size: 13px;
      flex-shrink: 0;
    }
    .clear-btn.visible { display: grid; }
    .search-cta {
      min-width: 84px;
      height: 38px;
      border: none;
      border-radius: 12px;
      background: var(--accent-grad);
      color: #fff;
      font-family: var(--font);
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      flex-shrink: 0;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.25), 0 6px 16px rgba(225, 29, 72, 0.28);
      transition: filter 150ms var(--ease), transform 150ms var(--ease);
    }
    .search-cta:hover:not(:disabled) { filter: brightness(1.06); transform: translateY(-1px); }
    .search-cta:disabled { opacity: 0.7; cursor: not-allowed; }
    .spinner {
      width: 13px;
      height: 13px;
      border-radius: 50%;
      border: 2px solid rgba(255, 255, 255, 0.35);
      border-top-color: #fff;
      animation: spin 0.7s linear infinite;
      display: none;
    }
    .search-cta.loading .spinner { display: inline-block; }
    @keyframes spin { to { transform: rotate(360deg); } }

    /* Autocomplete Dropdown */
    .suggest-dropdown {
      position: absolute;
      top: calc(100% + 8px);
      left: 0;
      right: 0;
      background: var(--bg);
      border: 1px solid var(--line);
      border-radius: 16px;
      box-shadow: var(--shadow);
      padding: 6px;
      display: none;
      max-height: 310px;
      overflow-y: auto;
      text-align: left;
    }
    .suggest-dropdown.open { display: block; }
    .suggest-label {
      font-size: 11px;
      font-weight: 700;
      color: var(--muted);
      padding: 6px 10px 4px;
    }
    .suggest-item {
      width: 100%;
      border: none;
      background: transparent;
      border-radius: 10px;
      padding: 8px 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      cursor: pointer;
      text-align: left;
      font-family: var(--font);
      font-size: 13.5px;
      color: var(--ink);
    }
    .suggest-item:hover, .suggest-item.active { background: var(--soft); }
    .suggest-tag { font-size: 11px; color: var(--muted); flex-shrink: 0; }

    /* Prompt Chips */
    .quick-tags {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 8px;
    }
    .q-tag {
      border: 1.5px solid var(--bubble-line);
      background: #ffffff;
      color: var(--brand-ink);
      border-radius: 999px;
      padding: 6px 14px;
      font-family: var(--font);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: background 150ms var(--ease), border-color 150ms var(--ease), transform 150ms var(--ease);
    }
    .q-tag:hover { background: var(--bubble); border-color: var(--brand); color: var(--ink); transform: translateY(-1px); }

    /* macOS-style Result Window (hidden until search) */
    .app-window {
      width: 100%;
      background: #ffffff;
      border: 1.5px solid var(--bubble-line);
      border-radius: 22px;
      box-shadow: var(--shadow-lg);
      overflow: hidden;
      display: none;
      flex-direction: column;
    }
    .app-window.visible { display: flex; }

    .win-bar {
      min-height: 48px;
      padding: 8px 18px;
      background: #fbfcfe;
      border-bottom: 1px solid var(--line);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .win-left {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }
    .win-dots { display: flex; gap: 6px; }
    .win-dots span {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: #e0e5ef;
    }
    .win-meta {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12.5px;
      color: var(--muted);
    }
    .hit-badge {
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 600;
    }
    .hit-badge.keyword { background: var(--green-bg); color: var(--green); }
    .hit-badge.ai { background: var(--bubble-2); color: var(--brand-ink); }
    .hit-badge.cache { background: var(--purple-bg); color: var(--purple); }
    .hit-badge.sql { background: var(--soft); color: var(--ink-2); }

    .win-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .segmented { display: inline-flex; padding: 3px; border-radius: 10px; background: var(--soft); border: 1px solid var(--line); }
    .seg-btn {
      border: none;
      background: transparent;
      color: var(--muted);
      font-family: var(--font);
      font-size: 12px;
      font-weight: 600;
      padding: 4px 12px;
      border-radius: 7px;
      cursor: pointer;
    }
    .seg-btn.active {
      background: var(--bg);
      color: var(--ink);
      box-shadow: 0 1px 2px rgba(20, 26, 42, 0.08);
    }
    .filter-input {
      height: 30px;
      width: 150px;
      padding: 0 10px;
      border-radius: 9px;
      border: 1px solid var(--line);
      background: var(--bg);
      font-family: var(--font);
      font-size: 12px;
      color: var(--ink);
      outline: none;
    }
    .filter-input:focus { border-color: var(--brand); }
    .ghost-btn {
      height: 30px;
      padding: 0 11px;
      border-radius: 9px;
      border: 1px solid var(--line);
      background: var(--bg);
      color: var(--ink-2);
      font-family: var(--font);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }
    .ghost-btn:hover:not(:disabled) { background: var(--soft); }
    .ghost-btn:disabled { opacity: 0.4; cursor: not-allowed; }

    .win-body {
      padding: 18px 20px 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .explain-line {
      display: none;
      font-size: 13px;
      color: var(--ink-2);
      background: var(--soft);
      border-radius: 12px;
      padding: 10px 14px;
    }
    .error-banner {
      display: none;
      padding: 10px 14px;
      border-radius: 12px;
      background: var(--red-bg);
      color: var(--red);
      font-size: 13px;
    }

    .skeleton-wrap { display: none; flex-direction: column; gap: 10px; padding: 4px 0; }
    .skel-row {
      height: 36px;
      border-radius: 10px;
      background: linear-gradient(90deg, #f3f6fb 25%, #e8eef8 50%, #f3f6fb 75%);
      background-size: 200% 100%;
      animation: shimmer 1.3s infinite linear;
    }
    @keyframes shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }

    .table-wrap {
      display: none;
      overflow: auto;
      max-height: 460px;
      border: 1px solid var(--line);
      border-radius: 14px;
    }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    thead th {
      position: sticky;
      top: 0;
      z-index: 2;
      background: var(--soft);
      color: var(--ink-2);
      font-weight: 600;
      text-align: left;
      padding: 10px 12px;
      border-bottom: 1px solid var(--line);
      white-space: nowrap;
      cursor: pointer;
      user-select: none;
    }
    tbody td {
      padding: 9px 12px;
      border-bottom: 1px solid var(--line);
      white-space: nowrap;
      max-width: 280px;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    tbody tr:hover { background: #f9fbff; }

    .chart-wrap {
      display: none;
      padding: 14px;
      border: 1px solid var(--line);
      border-radius: 14px;
      min-height: 260px;
      overflow: auto;
    }
    .sql-wrap { display: none; flex-direction: column; gap: 10px; }
    .sql-editor {
      width: 100%;
      min-height: 150px;
      padding: 12px;
      border-radius: 12px;
      border: 1px solid var(--line);
      background: var(--soft);
      font-family: var(--mono);
      font-size: 13px;
      line-height: 1.55;
      color: var(--ink);
      resize: vertical;
      outline: none;
    }
    .sql-editor:focus { border-color: var(--brand); background: var(--bg); }

    /* Schema Drawer */
    .drawer-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(20, 26, 42, 0.18);
      backdrop-filter: blur(4px);
      z-index: 60;
      display: none;
    }
    .drawer-backdrop.open { display: block; }
    .schema-drawer {
      position: fixed;
      top: 0;
      right: 0;
      bottom: 0;
      width: min(360px, 92vw);
      background: var(--bg);
      border-left: 1px solid var(--line);
      box-shadow: -12px 0 40px rgba(20, 26, 42, 0.10);
      z-index: 70;
      display: flex;
      flex-direction: column;
      transform: translateX(100%);
      transition: transform 220ms var(--ease);
    }
    .schema-drawer.open { transform: translateX(0); }
    .drawer-head {
      padding: 16px 18px;
      border-bottom: 1px solid var(--line);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .drawer-body {
      flex: 1;
      overflow-y: auto;
      padding: 12px 16px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .schema-item {
      border: 1px solid var(--line);
      border-radius: 14px;
      padding: 10px 12px;
      background: var(--bg);
      cursor: pointer;
    }
    .schema-item:hover { border-color: var(--brand); background: var(--soft); }
    .schema-item-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 13px;
      font-weight: 600;
    }
    .schema-cols {
      margin-top: 5px;
      font-size: 11.5px;
      color: var(--muted);
      line-height: 1.5;
    }

    @media (max-width: 640px) {
      main { padding: 36px 18px 48px; }
      .win-dots { display: none; }
    }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <div class="brand-mark">Ψ</div>
      <span>PsychDB</span>
    </div>
    <div class="header-right">
      <select id="modelSelect" class="nav-pill" title="邊緣推論模型">
        <option value="@cf/qwen/qwen2.5-coder-32b-instruct">Qwen 2.5 Coder 32B</option>
        <option value="@cf/qwen/qwen3.8-27b">Qwen 3.8 27B</option>
        <option value="@cf/meta/llama-3.3-70b-instruct-fp8-fast">Llama 3.3 70B</option>
      </select>
      <button id="openSchemaBtn" class="nav-pill" type="button">資料表結構</button>
    </div>
  </header>

  <main>
    <section class="search-hero">
      <h1 class="hero-title">搜尋<span class="hl">心理學資料庫</span></h1>

      <div class="search-wrap" id="searchWrap">
        <div class="search-box">
          <span class="search-icon" aria-hidden="true">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          </span>
          <input
            id="questionInput"
            class="search-input"
            type="text"
            autocomplete="off"
            placeholder="輸入關鍵字或問題，例如：問卷平均分數、受試者人數…"
          />
          <button id="clearBtn" class="clear-btn" type="button" title="清除">×</button>
          <button id="askBtn" class="search-cta" type="button">
            <span class="spinner"></span>
            <span id="askBtnLabel">搜尋</span>
          </button>
        </div>
        <div id="suggestDropdown" class="suggest-dropdown" role="listbox"></div>
      </div>

      <div class="quick-tags">
        <button class="q-tag" type="button" data-q="各實驗的受試者人數統計">受試者統計</button>
        <button class="q-tag" type="button" data-q="各問卷平均作答分數（含反向計分）">問卷分數</button>
        <button class="q-tag" type="button" data-q="受試者補償物品庫存與發放統計">物品庫存</button>
        <button class="q-tag" type="button" data-q="實驗者排班場次與狀態統計">實驗排班</button>
        <button class="q-tag" type="button" data-q="實驗室設備狀態與所在位置一覽">設備狀態</button>
      </div>
    </section>

    <section id="stageCard" class="app-window">
      <div class="win-bar">
        <div class="win-left">
          <div class="win-dots"><span></span><span></span><span></span></div>
          <div class="win-meta" id="metaBar"></div>
        </div>
        <div class="win-controls">
          <div class="segmented" role="tablist">
            <button id="tabTable" class="seg-btn active" type="button">資料表</button>
            <button id="tabChart" class="seg-btn" type="button">圖表</button>
            <button id="tabSql" class="seg-btn" type="button">SQL</button>
          </div>
          <input id="rowFilter" class="filter-input" type="text" placeholder="篩選結果…" />
          <button id="csvBtn" class="ghost-btn" type="button" disabled>匯出</button>
        </div>
      </div>

      <div class="win-body">
        <div id="explanationBox" class="explain-line"></div>
        <div id="errorBox" class="error-banner"></div>

        <div id="skeletonWrap" class="skeleton-wrap">
          <div class="skel-row"></div>
          <div class="skel-row"></div>
          <div class="skel-row"></div>
          <div class="skel-row"></div>
        </div>
        <div id="tableWrap" class="table-wrap"></div>
        <div id="chartWrap" class="chart-wrap"></div>
        <div id="sqlWrap" class="sql-wrap">
          <textarea id="sqlEditor" class="sql-editor" spellcheck="false" placeholder="SELECT ..."></textarea>
          <div style="display:flex;justify-content:flex-end;">
            <button id="runSqlBtn" class="search-cta" style="height:34px;" type="button">執行 SQL</button>
          </div>
        </div>
      </div>
    </section>
  </main>

  <div id="drawerBackdrop" class="drawer-backdrop"></div>
  <aside id="schemaDrawer" class="schema-drawer" aria-hidden="true">
    <div class="drawer-head">
      <div>
        <div style="font-size:15px;font-weight:700;">資料表結構</div>
        <div id="schemaSummary" style="font-size:12px;color:var(--muted);">載入中…</div>
      </div>
      <button id="closeSchemaBtn" class="ghost-btn" type="button">關閉</button>
    </div>
    <div style="padding:10px 16px 0;">
      <input id="schemaFilter" class="filter-input" style="width:100%;" type="text" placeholder="搜尋資料表或欄位…" />
    </div>
    <div id="schemaList" class="drawer-body"></div>
  </aside>

  <script>
    const state = {
      keywords: [],
      history: JSON.parse(localStorage.getItem("psychdb_search_history") || "[]"),
      schemaItems: [],
      columns: [],
      rows: [],
      filteredRows: [],
      sortCol: null,
      sortAsc: true,
      activeTab: "table",
      loading: false,
      suggestIndex: -1,
    };

    const $ = (id) => document.getElementById(id);

    function escapeHtml(val) {
      return String(val ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function setLoading(on) {
      state.loading = on;
      $("stageCard").classList.add("visible");
      $("askBtn").disabled = on;
      $("askBtn").classList.toggle("loading", on);
      $("askBtnLabel").textContent = on ? "搜尋中" : "搜尋";
      if (on) {
        $("tableWrap").style.display = "none";
        $("chartWrap").style.display = "none";
        $("sqlWrap").style.display = "none";
        $("skeletonWrap").style.display = "flex";
        $("errorBox").style.display = "none";
      } else {
        $("skeletonWrap").style.display = "none";
      }
    }

    function switchTab(tab) {
      state.activeTab = tab;
      $("tabTable").classList.toggle("active", tab === "table");
      $("tabChart").classList.toggle("active", tab === "chart");
      $("tabSql").classList.toggle("active", tab === "sql");
      if (state.loading) return;

      const hasData = state.columns.length > 0 || state.rows.length > 0 || $("sqlEditor").value.trim().length > 0;
      $("tableWrap").style.display = tab === "table" && hasData ? "block" : "none";
      $("chartWrap").style.display = tab === "chart" && hasData ? "block" : "none";
      $("sqlWrap").style.display = tab === "sql" ? "flex" : "none";
      if (tab === "chart" && hasData) renderChart();
    }

    function applyFilterAndSort() {
      const q = $("rowFilter").value.trim().toLowerCase();
      let list = state.rows;
      if (q) {
        list = list.filter((r) => state.columns.some((c) => String(r[c] ?? "").toLowerCase().includes(q)));
      }
      if (state.sortCol) {
        const col = state.sortCol;
        const dir = state.sortAsc ? 1 : -1;
        list = [...list].sort((a, b) => {
          const va = a[col];
          const vb = b[col];
          if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
          return String(va ?? "").localeCompare(String(vb ?? ""), "zh-Hant") * dir;
        });
      }
      state.filteredRows = list;
      renderTable();
      if (state.activeTab === "chart") renderChart();
    }

    function renderTable() {
      const wrap = $("tableWrap");
      if (!state.columns.length) {
        wrap.innerHTML = '<div style="padding:28px;text-align:center;color:var(--muted);">沒有符合條件的資料列。</div>';
        return;
      }
      const ths = state.columns
        .map((c) => {
          const arrow = state.sortCol === c ? (state.sortAsc ? " ▲" : " ▼") : "";
          return \`<th data-col="\${escapeHtml(c)}">\${escapeHtml(c)}\${arrow}</th>\`;
        })
        .join("");
      const trs = state.filteredRows
        .map((row) => {
          const tds = state.columns
            .map((c) => {
              const v = row[c];
              return \`<td title="\${escapeHtml(v)}">\${v === null || v === undefined ? '<span style="color:var(--muted);">NULL</span>' : escapeHtml(v)}</td>\`;
            })
            .join("");
          return \`<tr>\${tds}</tr>\`;
        })
        .join("");
      wrap.innerHTML = \`<table><thead><tr>\${ths}</tr></thead><tbody>\${trs}</tbody></table>\`;
      wrap.querySelectorAll("th").forEach((th) => {
        th.addEventListener("click", () => {
          const col = th.getAttribute("data-col");
          if (state.sortCol === col) state.sortAsc = !state.sortAsc;
          else { state.sortCol = col; state.sortAsc = true; }
          applyFilterAndSort();
        });
      });
    }

    function renderChart() {
      const wrap = $("chartWrap");
      const rows = state.filteredRows;
      if (!rows.length || state.columns.length < 2) {
        wrap.innerHTML = '<div style="padding:24px;text-align:center;color:var(--muted);">需至少包含 1 個分類欄位與 1 個數值欄位才能繪製圖表。</div>';
        return;
      }
      const labelCol = state.columns[0];
      const numCol = state.columns.find((c) => rows.some((r) => typeof r[c] === "number" && !Number.isNaN(r[c])));
      if (!numCol) {
        wrap.innerHTML = '<div style="padding:24px;text-align:center;color:var(--muted);">此結果集缺少數值欄位。</div>';
        return;
      }
      const top = rows.slice(0, 15);
      const maxVal = Math.max(...top.map((r) => Number(r[numCol]) || 0), 1);
      const bars = top.map((r) => {
        const val = Number(r[numCol]) || 0;
        const pct = Math.max(2, Math.round((val / maxVal) * 100));
        return \`<div style="display:grid;grid-template-columns:180px 1fr 70px;align-items:center;gap:12px;margin-bottom:10px;">
          <div style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="\${escapeHtml(r[labelCol])}">\${escapeHtml(r[labelCol])}</div>
          <div style="height:18px;background:var(--soft);border-radius:999px;overflow:hidden;">
            <div style="height:100%;width:\${pct}%;background:var(--brand);border-radius:999px;"></div>
          </div>
          <div style="font-size:12px;font-weight:600;text-align:right;font-variant-numeric:tabular-nums;">\${escapeHtml(val)}</div>
        </div>\`;
      }).join("");
      wrap.innerHTML = \`<div style="font-size:12px;font-weight:600;color:var(--muted);margin-bottom:12px;">\${escapeHtml(labelCol)} × \${escapeHtml(numCol)}（前 \${top.length} 筆）</div>\${bars}\`;
    }

    function saveHistory(q) {
      const clean = q.trim();
      if (!clean) return;
      state.history = [clean, ...state.history.filter((x) => x !== clean)].slice(0, 6);
      localStorage.setItem("psychdb_search_history", JSON.stringify(state.history));
    }

    function renderMeta(meta, rowCount) {
      const source = meta?.source || "workers-ai";
      let badge = '<span class="hit-badge ai">AI 語意</span>';
      if (source === "keyword-index") badge = '<span class="hit-badge keyword">⚡ 關鍵字索引</span>';
      else if (source === "semantic-cache") badge = '<span class="hit-badge cache">快取命中</span>';
      else if (source === "direct-sql") badge = '<span class="hit-badge sql">SQL</span>';

      const ms = meta?.duration_ms ?? 0;
      $("metaBar").innerHTML = \`\${badge}<span>\${rowCount} 筆 · \${ms} ms</span>\`;
    }

    function applyQueryResult(data) {
      state.columns = data.columns || [];
      state.rows = data.rows || [];
      state.sortCol = null;
      $("sqlEditor").value = data.sql || "";
      $("csvBtn").disabled = state.rows.length === 0;
      if (data.explanation) {
        $("explanationBox").textContent = data.explanation;
        $("explanationBox").style.display = "block";
      } else {
        $("explanationBox").style.display = "none";
      }
      renderMeta(data.meta, state.rows.length);
      applyFilterAndSort();
      switchTab(state.activeTab === "sql" ? "table" : state.activeTab);
    }

    async function runSearch(overrideQuery) {
      const q = (overrideQuery !== undefined ? overrideQuery : $("questionInput").value).trim();
      if (!q) return;
      $("questionInput").value = q;
      $("clearBtn").classList.add("visible");
      closeSuggest();
      saveHistory(q);
      setLoading(true);
      try {
        const res = await fetch("/api/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: q, model: $("modelSelect").value }),
        });
        const data = await res.json();
        setLoading(false);
        if (!data.ok) {
          $("errorBox").textContent = data.error || "查詢失敗";
          $("errorBox").style.display = "block";
          if (data.sql) $("sqlEditor").value = data.sql;
          switchTab("table");
          return;
        }
        applyQueryResult(data);
      } catch (err) {
        setLoading(false);
        $("errorBox").textContent = "網路錯誤：" + (err?.message || err);
        $("errorBox").style.display = "block";
      }
    }

    async function runCustomSql() {
      const sql = $("sqlEditor").value.trim();
      if (!sql) return;
      setLoading(true);
      try {
        const res = await fetch("/api/run-sql", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sql }),
        });
        const data = await res.json();
        setLoading(false);
        if (!data.ok) {
          $("errorBox").textContent = data.error || "SQL 執行失敗";
          $("errorBox").style.display = "block";
          switchTab("sql");
          return;
        }
        applyQueryResult(data);
      } catch (err) {
        setLoading(false);
        $("errorBox").textContent = "執行錯誤：" + (err?.message || err);
        $("errorBox").style.display = "block";
      }
    }

    function exportCsv() {
      if (!state.filteredRows.length) return;
      const esc = (v) => \`"\${String(v ?? "").replace(/"/g, '""')}"\`;
      const lines = [state.columns.map(esc).join(",")];
      for (const r of state.filteredRows) {
        lines.push(state.columns.map((c) => esc(r[c])).join(","));
      }
      const blob = new Blob(["\\uFEFF" + lines.join("\\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "psychdb_result.csv";
      a.click();
      URL.revokeObjectURL(url);
    }

    function openSuggest() {
      const q = $("questionInput").value.trim().toLowerCase();
      const dd = $("suggestDropdown");
      const matchedKw = state.keywords.filter((k) => {
        if (!q) return true;
        return k.title.toLowerCase().includes(q) || k.keywords.some((w) => w.toLowerCase().includes(q));
      });
      const matchedHist = state.history.filter((h) => !q || h.toLowerCase().includes(q)).slice(0, 3);

      if (!matchedKw.length && !matchedHist.length) {
        dd.classList.remove("open");
        return;
      }
      let html = "";
      if (matchedHist.length) {
        html += '<div class="suggest-label">最近搜尋</div>';
        html += matchedHist.map((h) => \`<button class="suggest-item" type="button" data-q="\${escapeHtml(h)}"><span>\${escapeHtml(h)}</span><span class="suggest-tag">歷史</span></button>\`).join("");
      }
      if (matchedKw.length) {
        html += '<div class="suggest-label">預存關鍵字</div>';
        html += matchedKw.slice(0, 6).map((k) => \`<button class="suggest-item" type="button" data-q="\${escapeHtml(k.title)}"><span>\${escapeHtml(k.title)}</span><span class="suggest-tag">⚡ \${escapeHtml(k.category)}</span></button>\`).join("");
      }
      dd.innerHTML = html;
      dd.classList.add("open");
      state.suggestIndex = -1;
      dd.querySelectorAll(".suggest-item").forEach((btn) => {
        btn.addEventListener("click", () => runSearch(btn.getAttribute("data-q")));
      });
    }

    function closeSuggest() {
      $("suggestDropdown").classList.remove("open");
      state.suggestIndex = -1;
    }

    function renderSchemaList() {
      const q = $("schemaFilter").value.trim().toLowerCase();
      const filtered = state.schemaItems.filter((it) => {
        if (!q) return true;
        return it.name.toLowerCase().includes(q) || it.columns.some((c) => c.name.toLowerCase().includes(q));
      });
      $("schemaList").innerHTML = filtered
        .map((it) => \`<div class="schema-item" data-table="\${escapeHtml(it.name)}">
          <div class="schema-item-top">
            <span>\${escapeHtml(it.name)}</span>
            <span style="font-size:11px;color:var(--muted);">\${it.rowCount} 筆</span>
          </div>
          <div class="schema-cols">\${it.columns.map((c) => escapeHtml(c.name)).join(" · ")}</div>
        </div>\`)
        .join("");
      $("schemaList").querySelectorAll(".schema-item").forEach((el) => {
        el.addEventListener("click", () => {
          const tbl = el.getAttribute("data-table");
          closeDrawer();
          $("sqlEditor").value = \`SELECT * FROM "\${tbl}" LIMIT 50\`;
          runCustomSql();
        });
      });
    }

    function openDrawer() {
      $("drawerBackdrop").classList.add("open");
      $("schemaDrawer").classList.add("open");
    }
    function closeDrawer() {
      $("drawerBackdrop").classList.remove("open");
      $("schemaDrawer").classList.remove("open");
    }

    async function init() {
      const [kwRes, schemaRes] = await Promise.all([
        fetch("/api/keywords").then((r) => r.json()).catch(() => ({ ok: false })),
        fetch("/api/schema").then((r) => r.json()).catch(() => ({ ok: false })),
      ]);
      if (kwRes.ok) state.keywords = kwRes.items || [];
      if (schemaRes.ok) {
        state.schemaItems = schemaRes.items || [];
        const tables = state.schemaItems.filter((x) => x.type === "table");
        const views = state.schemaItems.filter((x) => x.type === "view");
        const totalRows = tables.reduce((s, x) => s + (x.rowCount || 0), 0);
        $("schemaSummary").textContent = \`\${tables.length} 資料表 · \${views.length} 檢視表 · \${totalRows.toLocaleString("en-US")} 筆\`;
        $("openSchemaBtn").textContent = \`資料表 (\${tables.length + views.length})\`;
        renderSchemaList();
      }
    }

    document.querySelectorAll(".q-tag").forEach((btn) => {
      btn.addEventListener("click", () => runSearch(btn.getAttribute("data-q")));
    });
    $("askBtn").addEventListener("click", () => runSearch());
    $("runSqlBtn").addEventListener("click", runCustomSql);
    $("csvBtn").addEventListener("click", exportCsv);
    $("tabTable").addEventListener("click", () => switchTab("table"));
    $("tabChart").addEventListener("click", () => switchTab("chart"));
    $("tabSql").addEventListener("click", () => switchTab("sql"));
    $("rowFilter").addEventListener("input", applyFilterAndSort);
    $("schemaFilter").addEventListener("input", renderSchemaList);
    $("openSchemaBtn").addEventListener("click", openDrawer);
    $("closeSchemaBtn").addEventListener("click", closeDrawer);
    $("drawerBackdrop").addEventListener("click", closeDrawer);

    $("clearBtn").addEventListener("click", () => {
      $("questionInput").value = "";
      $("clearBtn").classList.remove("visible");
      $("questionInput").focus();
      openSuggest();
    });

    $("questionInput").addEventListener("focus", openSuggest);
    $("questionInput").addEventListener("input", () => {
      $("clearBtn").classList.toggle("visible", $("questionInput").value.length > 0);
      openSuggest();
    });
    $("questionInput").addEventListener("keydown", (e) => {
      const items = [...$("suggestDropdown").querySelectorAll(".suggest-item")];
      if (e.key === "ArrowDown" && items.length) {
        e.preventDefault();
        state.suggestIndex = (state.suggestIndex + 1) % items.length;
        items.forEach((el, i) => el.classList.toggle("active", i === state.suggestIndex));
      } else if (e.key === "ArrowUp" && items.length) {
        e.preventDefault();
        state.suggestIndex = (state.suggestIndex - 1 + items.length) % items.length;
        items.forEach((el, i) => el.classList.toggle("active", i === state.suggestIndex));
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (state.suggestIndex >= 0 && items[state.suggestIndex]) {
          runSearch(items[state.suggestIndex].getAttribute("data-q"));
        } else {
          runSearch();
        }
      } else if (e.key === "Escape") {
        closeSuggest();
      }
    });

    document.addEventListener("click", (e) => {
      if (!$("searchWrap").contains(e.target)) closeSuggest();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && document.activeElement.tagName !== "INPUT" && document.activeElement.tagName !== "TEXTAREA") {
        e.preventDefault();
        $("questionInput").focus();
      }
    });

    init();
  </script>
</body>
</html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === "GET" && pathname === "/") {
      return new Response(HTML_PAGE, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    if (request.method === "GET" && pathname === "/api/health") {
      return jsonResponse({
        ok: true,
        service: "psychology-text2sql",
        keyword_index_count: KEYWORD_INDEX.length,
        timestamp: new Date().toISOString(),
      });
    }

    if (request.method === "GET" && pathname === "/api/keywords") {
      return handleGetKeywords();
    }

    if (request.method === "GET" && pathname === "/api/schema") {
      return handleGetSchema(env);
    }

    if (request.method === "POST" && pathname === "/api/ask") {
      return handleAsk(request, env);
    }

    if (request.method === "POST" && pathname === "/api/run-sql") {
      return handleRunSql(request, env);
    }

    return jsonResponse({ ok: false, error: "Not Found" }, 404);
  },
};
