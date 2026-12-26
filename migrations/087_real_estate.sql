-- 087: حزمة العقارات (حسابات الشركات): المشروعات والوحدات والمشترين، والأقساط والشيكات، وربط الشيك المرتد بقضية.
-- جداول جديدة بس — مفيش أي تعديل على جداول موجودة.
CREATE TABLE IF NOT EXISTS re_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  location TEXT,
  client_id INTEGER,
  license_no TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_re_projects_office ON re_projects(office_id, status);
CREATE TABLE IF NOT EXISTS re_units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  building TEXT,
  floor TEXT,
  unit_type TEXT NOT NULL DEFAULT 'apartment',
  area REAL,
  price REAL,
  status TEXT NOT NULL DEFAULT 'available',
  buyer_name TEXT,
  buyer_national_id TEXT,
  buyer_phone TEXT,
  buyer_address TEXT,
  contract_date TEXT,
  contract_id INTEGER,
  delivery_date TEXT,
  notes TEXT,
  import_batch TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_re_units_project ON re_units(office_id, project_id, status);
CREATE INDEX IF NOT EXISTS idx_re_units_batch ON re_units(office_id, import_batch);
CREATE TABLE IF NOT EXISTS re_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  unit_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'cheque',
  amount REAL NOT NULL,
  due_date TEXT NOT NULL,
  cheque_no TEXT,
  bank TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  paid_at TEXT,
  bounced_at TEXT,
  bounce_reason TEXT,
  notice_at TEXT,
  case_id INTEGER,
  notes TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_re_pay_office ON re_payments(office_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_re_pay_unit ON re_payments(unit_id);
CREATE INDEX IF NOT EXISTS idx_re_pay_project ON re_payments(office_id, project_id, status);
CREATE INDEX IF NOT EXISTS idx_re_pay_case ON re_payments(case_id);
