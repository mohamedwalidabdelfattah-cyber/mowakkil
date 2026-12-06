-- قاعدة mowakkil-archive (binding ARC) — أرشيف مبادئ النقض 1940–1999
-- منفصلة عن mowakkil-db-v2 لأن جداول FTS5 بتمنع `wrangler d1 export` (النسخ الاحتياطية لقاعدة العملاء)
CREATE TABLE IF NOT EXISTS arc_principles (
  id INTEGER PRIMARY KEY,
  chamber TEXT NOT NULL,          -- civil / criminal
  appeal TEXT,                    -- رقم الطعن
  jyear INTEGER,                  -- السنة القضائية
  office_vol INTEGER,             -- مكتب فني
  page INTEGER,
  session_date TEXT,
  topic TEXT,
  subtopic TEXT,
  para INTEGER,
  text TEXT NOT NULL,
  status TEXT DEFAULT 'review',   -- review / outdated (مبني على قانون ملغي) / hidden
  status_note TEXT
);
-- فهرس كلمات بدون محتوى (contentless): النص المتوحد (worker/lib/arabic-norm.js) + «طعن N سنه Y»
CREATE VIRTUAL TABLE IF NOT EXISTS arc_fts USING fts5(body, content='', tokenize='unicode61 remove_diacritics 2');
