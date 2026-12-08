PRAGMA foreign_keys = OFF;
DROP VIEW IF EXISTS v_item_stock;
DROP VIEW IF EXISTS v_questionnaire;
DROP VIEW IF EXISTS v_participant;
DROP TABLE IF EXISTS session_material;
DROP TABLE IF EXISTS experiment_questionnaire;
DROP TABLE IF EXISTS session_equipment;
DROP TABLE IF EXISTS session_participant;
DROP TABLE IF EXISTS issue;
DROP TABLE IF EXISTS supply;
DROP TABLE IF EXISTS answer;
DROP TABLE IF EXISTS schedule;
DROP TABLE IF EXISTS item;
DROP TABLE IF EXISTS question;
DROP TABLE IF EXISTS equipment;
DROP TABLE IF EXISTS session;
DROP TABLE IF EXISTS category;
DROP TABLE IF EXISTS sponsor;
DROP TABLE IF EXISTS questionnaire;
DROP TABLE IF EXISTS material;
DROP TABLE IF EXISTS location;
DROP TABLE IF EXISTS experiment;
DROP TABLE IF EXISTS participant;
DROP TABLE IF EXISTS experimenter;
PRAGMA foreign_keys = ON;

-- ============================================================================
-- 心理學實驗資料庫 (Psychology Experiment Database)
-- 對應 ERD: 心理學實驗.drawio (16 Entities + 4 M:N Associative Tables = 20 Tables)
-- 正規化程度: 3NF (含 1NF 複合屬性拆解、衍生屬性以 View 呈現、M:N 關聯表)
-- 參照完整性: ON DELETE RESTRICT ON UPDATE CASCADE
-- ============================================================================



-- ----------------------------------------------------------------------------
-- 1. 基礎實體表（無外鍵，先建立並先匯入測資）
-- ----------------------------------------------------------------------------

-- 1.1 實驗者 (experimenter)
CREATE TABLE experimenter (
  實驗者編號   TEXT  NOT NULL,
  姓名         TEXT  NOT NULL,
  身分         TEXT  NOT NULL,
  聯絡電話     TEXT  NOT NULL,
  聯絡郵件     TEXT NOT NULL,
  PRIMARY KEY (實驗者編號),
  UNIQUE (聯絡郵件)
);

-- 1.2 受試者 (participant)
-- 註：ERD 中的複合屬性「姓名（名字、姓氏）」已拆分為「姓氏」「名字」以符合 1NF；
--     衍生屬性「[年齡]」不儲存於資料表，改由檢視表 v_participant 動態計算。
CREATE TABLE participant (
  受試者編號   TEXT  NOT NULL,
  姓氏         TEXT  NOT NULL,
  名字         TEXT  NOT NULL,
  性別 TEXT CHECK (性別 IN ('男', '女', '其他')) NOT NULL,
  出生日期     TEXT         NOT NULL,
  聯絡郵件     TEXT NOT NULL,
  聯絡電話     TEXT  NOT NULL,
  教育程度     TEXT  NOT NULL,
  慣用手 TEXT CHECK (慣用手 IN ('右手', '左手', '雙手')) NOT NULL,
  視力狀態     TEXT  NOT NULL,
  登記日期     TEXT         NOT NULL,
  受試者身分   TEXT  NOT NULL,
  PRIMARY KEY (受試者編號),
  UNIQUE (聯絡郵件)
);

-- 1.3 實驗 (experiment)
CREATE TABLE experiment (
  實驗編號     TEXT  NOT NULL,
  實驗名稱     TEXT NOT NULL,
  PRIMARY KEY (實驗編號)
);

-- 1.4 實驗地點 (location)
CREATE TABLE location (
  地點編號     TEXT  NOT NULL,
  地點名稱     TEXT  NOT NULL,
  建築         TEXT  NOT NULL,
  容納人數     INTEGER          NOT NULL,
  PRIMARY KEY (地點編號),
  CONSTRAINT chk_location_capacity CHECK (容納人數 > 0)
);

-- 1.5 實驗材料 (material)
CREATE TABLE material (
  材料編號     TEXT  NOT NULL,
  材料名稱     TEXT  NOT NULL,
  計量單位     TEXT  NOT NULL,
  庫存數量     INTEGER          NOT NULL DEFAULT 0,
  PRIMARY KEY (材料編號),
  CONSTRAINT chk_material_stock CHECK (庫存數量 >= 0)
);

-- 1.6 問卷 (questionnaire)
-- 註：衍生屬性「[題目數量]」改由檢視表 v_questionnaire 動態計算。
CREATE TABLE questionnaire (
  問卷編號     TEXT  NOT NULL,
  問卷名稱     TEXT NOT NULL,
  版本         TEXT  NOT NULL,
  測量構念     TEXT  NOT NULL,
  答題最小值   INTEGER          NOT NULL,
  答題最大值   INTEGER          NOT NULL,
  PRIMARY KEY (問卷編號),
  CONSTRAINT chk_questionnaire_range CHECK (答題最大值 >= 答題最小值)
);

-- 1.7 贊助廠商 (sponsor)
CREATE TABLE sponsor (
  贊助商編號   TEXT  NOT NULL,
  聯絡人       TEXT  NOT NULL,
  聯絡電話     TEXT  NOT NULL,
  公司名稱     TEXT NOT NULL,
  PRIMARY KEY (贊助商編號)
);

-- 1.8 類別物品清單 (category)
CREATE TABLE category (
  類別編號     TEXT  NOT NULL,
  類別名稱     TEXT  NOT NULL,
  PRIMARY KEY (類別編號),
  UNIQUE (類別名稱)
);

-- ----------------------------------------------------------------------------
-- 2. 第一層相依實體表（具外鍵，依序建立）
-- ----------------------------------------------------------------------------

-- 2.1 實驗場次 (session)
CREATE TABLE session (
  場次編號       TEXT NOT NULL,
  實驗編號       TEXT NOT NULL,
  地點編號       TEXT NOT NULL,
  開始日期與時間 TEXT    NOT NULL,
  結束日期與時間 TEXT    NOT NULL,
  PRIMARY KEY (場次編號),
  CONSTRAINT fk_session_experiment
    FOREIGN KEY (實驗編號) REFERENCES experiment (實驗編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_session_location
    FOREIGN KEY (地點編號) REFERENCES location (地點編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT chk_session_time CHECK (結束日期與時間 > 開始日期與時間)
);

-- 2.2 實驗設備 (equipment)
CREATE TABLE equipment (
  設備編號     TEXT  NOT NULL,
  地點編號     TEXT  NOT NULL,
  設備名稱     TEXT  NOT NULL,
  設備種類     TEXT  NOT NULL,
  資產編號     TEXT  NOT NULL,
  設備狀態 TEXT CHECK (設備狀態 IN ('正常', '維修中', '借出', '報廢')) NOT NULL DEFAULT '正常',
  PRIMARY KEY (設備編號),
  UNIQUE (資產編號),
  CONSTRAINT fk_equipment_location
    FOREIGN KEY (地點編號) REFERENCES location (地點編號)
    ON DELETE RESTRICT ON UPDATE CASCADE
);

-- 2.3 問卷題目 (question)
CREATE TABLE question (
  題目編號     TEXT  NOT NULL,
  問卷編號     TEXT  NOT NULL,
  題號         INTEGER          NOT NULL,
  題目內容     TEXT         NOT NULL,
  分量表       TEXT  NULL,
  是否反向計分 INTEGER   NOT NULL DEFAULT 0,
  PRIMARY KEY (題目編號),
  UNIQUE (問卷編號, 題號),
  CONSTRAINT fk_question_questionnaire
    FOREIGN KEY (問卷編號) REFERENCES questionnaire (問卷編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT chk_question_reverse CHECK (是否反向計分 IN (0, 1))
);

-- 2.4 贊助物品 (item)
-- 註：衍生屬性「[剩餘數量]」改由檢視表 v_item_stock 動態計算。
CREATE TABLE item (
  物品編號     TEXT  NOT NULL,
  類別編號     TEXT  NOT NULL,
  物品名稱     TEXT  NOT NULL,
  PRIMARY KEY (物品編號),
  CONSTRAINT fk_item_category
    FOREIGN KEY (類別編號) REFERENCES category (類別編號)
    ON DELETE RESTRICT ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 3. 交易 / 紀錄型實體表
-- ----------------------------------------------------------------------------

-- 3.1 排班紀錄 (schedule)
CREATE TABLE schedule (
  排班編號     TEXT  NOT NULL,
  實驗者編號   TEXT  NOT NULL,
  場次編號     TEXT  NOT NULL,
  排班狀態 TEXT CHECK (排班狀態 IN ('已排班', '已完成', '請假', '代班')) NOT NULL DEFAULT '已排班',
  PRIMARY KEY (排班編號),
  UNIQUE (實驗者編號, 場次編號),
  CONSTRAINT fk_schedule_experimenter
    FOREIGN KEY (實驗者編號) REFERENCES experimenter (實驗者編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_schedule_session
    FOREIGN KEY (場次編號) REFERENCES session (場次編號)
    ON DELETE RESTRICT ON UPDATE CASCADE
);

-- 3.2 作答紀錄 (answer)
CREATE TABLE answer (
  作答編號     TEXT  NOT NULL,
  受試者編號   TEXT  NOT NULL,
  場次編號     TEXT  NOT NULL,
  題目編號     TEXT  NOT NULL,
  作答日期     TEXT     NOT NULL,
  作答值       INTEGER          NOT NULL,
  PRIMARY KEY (作答編號),
  UNIQUE (受試者編號, 場次編號, 題目編號),
  CONSTRAINT fk_answer_participant
    FOREIGN KEY (受試者編號) REFERENCES participant (受試者編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_answer_session
    FOREIGN KEY (場次編號) REFERENCES session (場次編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_answer_question
    FOREIGN KEY (題目編號) REFERENCES question (題目編號)
    ON DELETE RESTRICT ON UPDATE CASCADE
);

-- 3.3 贊助供應紀錄 (supply)
CREATE TABLE supply (
  贊助供應編號 TEXT    NOT NULL,
  贊助商編號   TEXT    NOT NULL,
  物品編號     TEXT    NOT NULL,
  提供日期     TEXT           NOT NULL,
  提供數量     INTEGER            NOT NULL,
  提供金額     REAL NOT NULL DEFAULT 0.00,
  PRIMARY KEY (贊助供應編號),
  CONSTRAINT fk_supply_sponsor
    FOREIGN KEY (贊助商編號) REFERENCES sponsor (贊助商編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_supply_item
    FOREIGN KEY (物品編號) REFERENCES item (物品編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT chk_supply_qty CHECK (提供數量 > 0),
  CONSTRAINT chk_supply_amt CHECK (提供金額 >= 0)
);

-- 3.4 獎勵發放紀錄 (issue)
CREATE TABLE issue (
  發放編號     TEXT  NOT NULL,
  贊助供應編號 TEXT  NOT NULL,
  受試者編號   TEXT  NOT NULL,
  場次編號     TEXT  NOT NULL,
  發放日期     TEXT         NOT NULL,
  發放數量     INTEGER          NOT NULL,
  PRIMARY KEY (發放編號),
  CONSTRAINT fk_issue_supply
    FOREIGN KEY (贊助供應編號) REFERENCES supply (贊助供應編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_issue_participant
    FOREIGN KEY (受試者編號) REFERENCES participant (受試者編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_issue_session
    FOREIGN KEY (場次編號) REFERENCES session (場次編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT chk_issue_qty CHECK (發放數量 > 0)
);

-- ----------------------------------------------------------------------------
-- 4. M:N 關聯拆解表（Associative Tables）
-- ----------------------------------------------------------------------------

-- 4.1 參加場次 (participant <-> session)
CREATE TABLE session_participant (
  場次編號     TEXT NOT NULL,
  受試者編號   TEXT NOT NULL,
  出席狀態 TEXT CHECK (出席狀態 IN ('已報名', '已出席', '缺席', '取消')) NOT NULL DEFAULT '已報名',
  PRIMARY KEY (場次編號, 受試者編號),
  CONSTRAINT fk_sp_session
    FOREIGN KEY (場次編號) REFERENCES session (場次編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_sp_participant
    FOREIGN KEY (受試者編號) REFERENCES participant (受試者編號)
    ON DELETE RESTRICT ON UPDATE CASCADE
);

-- 4.2 使用設備 (session <-> equipment)
CREATE TABLE session_equipment (
  場次編號     TEXT NOT NULL,
  設備編號     TEXT NOT NULL,
  PRIMARY KEY (場次編號, 設備編號),
  CONSTRAINT fk_se_session
    FOREIGN KEY (場次編號) REFERENCES session (場次編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_se_equipment
    FOREIGN KEY (設備編號) REFERENCES equipment (設備編號)
    ON DELETE RESTRICT ON UPDATE CASCADE
);

-- 4.3 使用問卷 (experiment <-> questionnaire)
CREATE TABLE experiment_questionnaire (
  實驗編號     TEXT NOT NULL,
  問卷編號     TEXT NOT NULL,
  施測順序     INTEGER         NOT NULL DEFAULT 1,
  PRIMARY KEY (實驗編號, 問卷編號),
  CONSTRAINT fk_eq_experiment
    FOREIGN KEY (實驗編號) REFERENCES experiment (實驗編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_eq_questionnaire
    FOREIGN KEY (問卷編號) REFERENCES questionnaire (問卷編號)
    ON DELETE RESTRICT ON UPDATE CASCADE
);

-- 4.4 使用材料 (session <-> material)
CREATE TABLE session_material (
  場次編號     TEXT NOT NULL,
  材料編號     TEXT NOT NULL,
  使用數量     INTEGER         NOT NULL DEFAULT 1,
  PRIMARY KEY (場次編號, 材料編號),
  CONSTRAINT fk_sm_session
    FOREIGN KEY (場次編號) REFERENCES session (場次編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_sm_material
    FOREIGN KEY (材料編號) REFERENCES material (材料編號)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT chk_sm_qty CHECK (使用數量 > 0)
);

-- ----------------------------------------------------------------------------
-- 5. 衍生屬性檢視表 (Views for Derived Attributes)
-- ----------------------------------------------------------------------------

-- 5.1 受試者檢視表（動態計算 [年齡]）
CREATE VIEW v_participant AS
SELECT
  受試者編號,
  (姓氏 || 名字) AS 全名,
  姓氏,
  名字,
  性別,
  出生日期,
  CAST((strftime('%Y', 'now') - strftime('%Y', 出生日期)) - (strftime('%m-%d', 'now') < strftime('%m-%d', 出生日期)) AS INTEGER) AS 年齡,
  聯絡郵件,
  聯絡電話,
  教育程度,
  慣用手,
  視力狀態,
  登記日期,
  受試者身分
FROM participant;

-- 5.2 問卷檢視表（動態計算 [題目數量]）
CREATE VIEW v_questionnaire AS
SELECT
  q.問卷編號,
  q.問卷名稱,
  q.版本,
  q.測量構念,
  q.答題最小值,
  q.答題最大值,
  COUNT(qn.題目編號) AS 題目數量
FROM questionnaire q
LEFT JOIN question qn ON q.問卷編號 = qn.問卷編號
GROUP BY q.問卷編號, q.問卷名稱, q.版本, q.測量構念, q.答題最小值, q.答題最大值;

-- 5.3 贊助物品庫存檢視表（動態計算 [剩餘數量]）
CREATE VIEW v_item_stock AS
SELECT
  i.物品編號,
  i.物品名稱,
  c.類別名稱,
  COALESCE(sup.總提供數量, 0) AS 總提供數量,
  COALESCE(iss.總發放數量, 0) AS 總發放數量,
  COALESCE(sup.總提供數量, 0) - COALESCE(iss.總發放數量, 0) AS 剩餘數量
FROM item i
JOIN category c ON i.類別編號 = c.類別編號
LEFT JOIN (
  SELECT 物品編號, SUM(提供數量) AS 總提供數量
  FROM supply
  GROUP BY 物品編號
) sup ON i.物品編號 = sup.物品編號
LEFT JOIN (
  SELECT s.物品編號, SUM(iss.發放數量) AS 總發放數量
  FROM issue iss
  JOIN supply s ON iss.贊助供應編號 = s.贊助供應編號
  GROUP BY s.物品編號
) iss ON i.物品編號 = iss.物品編號;
