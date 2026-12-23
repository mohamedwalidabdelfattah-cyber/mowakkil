-- حاسبة التقادم (المرحلة 1، الخطوة 3): متابعة مدة تقادم حق (مربوط بقضية أو موكل) + آخر يوم محسوب
-- المدة بتتحسب في السيرفر من web/js/limitation.js (نفس الحاسبة اللي في الشاشة)
CREATE TABLE IF NOT EXISTS limitations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  case_id INTEGER REFERENCES cases(id),
  client_id INTEGER REFERENCES clients(id),
  title TEXT NOT NULL,                  -- الحق باختصار (مثلاً: أتعاب قضية 123، شيك رقم ...)
  lim_type TEXT NOT NULL,               -- id من LIMITATION_TYPES
  months INTEGER NOT NULL,
  start_date TEXT NOT NULL,             -- بداية المدة
  long_date TEXT,                       -- بداية المدة الطويلة (15 سنة) للأنواع اللي ليها حد أقصى
  deed INTEGER DEFAULT 0,               -- اتحرر بيه سند (م 379/2)
  suspensions TEXT,                     -- JSON [{kind,from,to}]
  interruptions TEXT,                   -- JSON [{kind,date,end}]
  deadline TEXT,                        -- آخر يوم (NULL لو واقف بدعوى شغالة)
  state TEXT DEFAULT 'running',         -- running | pending
  status TEXT DEFAULT 'open',           -- open | acted | closed
  task_id INTEGER,
  notes TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_limitations_office_deadline ON limitations(office_id, status, deadline);
CREATE INDEX IF NOT EXISTS idx_limitations_case ON limitations(case_id);
