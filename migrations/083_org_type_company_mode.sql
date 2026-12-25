-- 083: نوع الحساب (مكتب محاماة / شركة) + أساسيات «وضع الشركة»
-- إضافة بس: كل الحسابات الموجودة بتاخد 'firm' تلقائياً ومفيش أي تغيير في سلوكها
ALTER TABLE office_settings ADD COLUMN org_type TEXT NOT NULL DEFAULT 'firm';
ALTER TABLE office_settings ADD COLUMN org_size TEXT;
ALTER TABLE office_settings ADD COLUMN sector TEXT;

-- الكيانات (للشركات): الشركة الأم / شركة تابعة / إدارة — وتبعية كيان لكيان تاني
ALTER TABLE clients ADD COLUMN entity_type TEXT;
ALTER TABLE clients ADD COLUMN parent_id INTEGER;

-- القضية السرية: بتظهر لفريقها ومالك الحساب بس (في وضع الشركة)
ALTER TABLE cases ADD COLUMN confidential INTEGER NOT NULL DEFAULT 0;
-- المحامي الخارجي للقضية وميزانيته
ALTER TABLE cases ADD COLUMN outside_counsel_id INTEGER;
ALTER TABLE cases ADD COLUMN outside_budget REAL;

CREATE TABLE IF NOT EXISTS outside_counsel (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  contact_name TEXT,
  phone TEXT,
  email TEXT,
  specialty TEXT,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_outside_counsel_office ON outside_counsel(office_id, active);
