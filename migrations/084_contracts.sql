-- 084: سجل العقود لحسابات الشركات (وضع الشركة) — جداول جديدة بس، مفيش أي تغيير في جدول موجود.
-- notice_date = آخر ميعاد للإخطار بعدم التجديد (بيتحسب في السيرفر من end_date و notice_days) عشان الفحص اليومي يقرا بفهرس.
CREATE TABLE IF NOT EXISTS contracts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  contract_type TEXT,
  client_id INTEGER,
  counterparty TEXT,
  value REAL,
  currency TEXT,
  start_date TEXT,
  end_date TEXT,
  auto_renew INTEGER NOT NULL DEFAULT 0,
  renewal_months INTEGER,
  notice_days INTEGER,
  notice_date TEXT,
  owner_user_id INTEGER,
  status TEXT NOT NULL DEFAULT 'draft',
  confidential INTEGER NOT NULL DEFAULT 0,
  case_id INTEGER,
  notes TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_contracts_office ON contracts(office_id, status, end_date);
CREATE INDEX IF NOT EXISTS idx_contracts_end ON contracts(end_date);
CREATE INDEX IF NOT EXISTS idx_contracts_notice ON contracts(notice_date);
CREATE INDEX IF NOT EXISTS idx_contracts_client ON contracts(office_id, client_id);
CREATE TABLE IF NOT EXISTS contract_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  contract_id INTEGER NOT NULL,
  version_no INTEGER NOT NULL,
  label TEXT,
  note TEXT,
  document_id INTEGER,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_contract_versions ON contract_versions(contract_id);
CREATE TABLE IF NOT EXISTS contract_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  contract_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  note TEXT,
  user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_contract_events ON contract_events(contract_id);
