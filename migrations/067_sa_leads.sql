-- عملاء محتملين (مستوردين من Excel): بيتوزعوا على فريق المبيعات ويتتابعوا زي المكاتب
CREATE TABLE IF NOT EXISTS sa_lead_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT,
  total INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sa_leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER,
  name TEXT,
  phone TEXT,                 -- بعد التوحيد (01… أو +966…)
  email TEXT,                 -- حروف صغيرة
  company TEXT,
  city TEXT,
  country TEXT NOT NULL DEFAULT 'EG',
  source TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'new',   -- new | contacted | interested | callback | not_interested | wrong_number | won
  assigned_to INTEGER,
  next_followup_at TEXT,      -- YYYY-MM-DD
  last_outcome TEXT,
  last_contact_at TEXT,
  contacts_count INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sa_leads_phone ON sa_leads(phone);
CREATE INDEX IF NOT EXISTS idx_sa_leads_email ON sa_leads(email);
CREATE INDEX IF NOT EXISTS idx_sa_leads_assigned ON sa_leads(assigned_to, status);
CREATE INDEX IF NOT EXISTS idx_sa_leads_batch ON sa_leads(batch_id);
CREATE TABLE IF NOT EXISTS sa_lead_activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL,
  agent_id INTEGER NOT NULL,
  channel TEXT NOT NULL DEFAULT 'call',
  outcome TEXT NOT NULL,
  note TEXT,
  next_followup_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sa_lead_activities_lead ON sa_lead_activities(lead_id, id);
