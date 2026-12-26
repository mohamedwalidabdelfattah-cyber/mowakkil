-- 086: طلبات الإدارات للشؤون القانونية (حسابات الشركات بس) — جداول جديدة + عمود اختياري، ومفيش أي بيانات بتتغير.
CREATE TABLE IF NOT EXISTS legal_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  ref_no TEXT,
  title TEXT NOT NULL,
  request_type TEXT NOT NULL DEFAULT 'other',
  department TEXT,
  requester_name TEXT,
  client_id INTEGER,
  priority TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'new',
  description TEXT,
  due_date TEXT,
  assigned_to INTEGER,
  contract_id INTEGER,
  case_id INTEGER,
  confidential INTEGER NOT NULL DEFAULT 0,
  resolution TEXT,
  requested_by INTEGER,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  first_response_at TEXT,
  closed_at TEXT,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_lreq_office ON legal_requests(office_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_lreq_requester ON legal_requests(office_id, requested_by);
CREATE INDEX IF NOT EXISTS idx_lreq_assignee ON legal_requests(office_id, assigned_to);
CREATE TABLE IF NOT EXISTS legal_request_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  request_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  note TEXT,
  internal INTEGER NOT NULL DEFAULT 0,
  user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_lreq_events ON legal_request_events(request_id);
CREATE TABLE IF NOT EXISTS legal_request_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  request_id INTEGER NOT NULL,
  document_id INTEGER NOT NULL,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_lreq_files ON legal_request_files(request_id);
CREATE INDEX IF NOT EXISTS idx_lreq_files_doc ON legal_request_files(document_id);
-- الإدارة اللي الموظف تبعها (لدور «موظف من الإدارات») — فاضي للباقي
ALTER TABLE users ADD COLUMN department TEXT;
