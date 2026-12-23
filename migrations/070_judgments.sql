-- الأحكام ومواعيد الطعن (المرحلة 1، الخطوة 2): كل حكم في قضية + نوع الطعن + آخر ميعاد محسوب
-- الميعاد بيتحسب في السيرفر من web/js/appeal-deadlines.js (نفس الحاسبة اللي في الشاشة)
CREATE TABLE IF NOT EXISTS judgments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  case_id INTEGER NOT NULL REFERENCES cases(id),
  judgment_date TEXT NOT NULL,          -- تاريخ صدور الحكم
  served_date TEXT,                     -- تاريخ إعلان الحكم (لو الميعاد بيبدأ منه)
  start_basis TEXT DEFAULT 'judgment',  -- judgment | service
  court TEXT,
  summary TEXT,                         -- منطوق الحكم باختصار
  outcome TEXT,                         -- for | against | partial
  appeal_type TEXT NOT NULL,            -- id من APPEAL_TYPES
  days INTEGER NOT NULL,
  distance_km INTEGER DEFAULT 0,
  distance_zone TEXT,                   -- '' | border | abroad
  holidays TEXT,                        -- عطلات إضافية (تواريخ)
  deadline TEXT NOT NULL,               -- آخر يوم للطعن
  status TEXT DEFAULT 'open',           -- open | filed | waived
  task_id INTEGER,                      -- مهمة «آخر ميعاد» في المهام
  notes TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_judgments_office_deadline ON judgments(office_id, status, deadline);
CREATE INDEX IF NOT EXISTS idx_judgments_case ON judgments(case_id);
