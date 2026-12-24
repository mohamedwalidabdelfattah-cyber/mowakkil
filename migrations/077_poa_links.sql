-- ربط التوكيل بالقضايا (اختياري) + الحقوق اللي في التوكيل (اختياري). إضافة بس: التوكيلات والقضايا الموجودة زي ما هي.
CREATE TABLE IF NOT EXISTS poa_cases (poa_id INTEGER NOT NULL, case_id INTEGER NOT NULL, office_id INTEGER NOT NULL, created_by INTEGER, created_at TEXT DEFAULT (datetime('now')), PRIMARY KEY (poa_id, case_id));
CREATE INDEX IF NOT EXISTS idx_poa_cases_case ON poa_cases(office_id, case_id);
ALTER TABLE poas ADD COLUMN rights TEXT;
