-- التقويم والعطلات (المرحلة 1، الخطوة 3ب)
-- 1) عطلات المكتب: الأعياد الهجرية (تقريبية، المكتب بيراجعها) وشم النسيم وإجازات المحاكم وأي عطلة بقرار
CREATE TABLE IF NOT EXISTS office_holidays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  date TEXT NOT NULL,
  label TEXT NOT NULL,
  kind TEXT DEFAULT 'official',         -- official | hijri | recess | other
  approx INTEGER DEFAULT 0,             -- 1 = محسوب تقريبي (هجري) ولسه محدش أكّده
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE (office_id, date)
);
CREATE INDEX IF NOT EXISTS idx_office_holidays_office ON office_holidays(office_id, date);
-- 2) أيام الإجازة الأسبوعية للمكتب (الجمعة دايماً؛ السبت اختياري)
ALTER TABLE office_settings ADD COLUMN weekend_days TEXT DEFAULT '5';
-- 3) رابط اشتراك التقويم (ICS) لكل مستخدم: بنخزن بصمة الرابط بس (SHA-256)، والرابط نفسه بيظهر مرة واحدة
CREATE TABLE IF NOT EXISTS calendar_feeds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  hide_clients INTEGER DEFAULT 1,       -- أسماء الموكلين مش بتظهر في التقويم (الافتراضي)
  created_at TEXT DEFAULT (datetime('now')),
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_calendar_feeds_user ON calendar_feeds(user_id, revoked_at);
