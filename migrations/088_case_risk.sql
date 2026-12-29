-- 088: تقارير الإدارة القانونية (شركات) — تقدير خطر القضية والمخصص المقترح
-- إضافة بس: عمودين فاضيين، ومفيش أي تغيير في سلوك الحسابات الموجودة
ALTER TABLE cases ADD COLUMN risk_level TEXT;
ALTER TABLE cases ADD COLUMN provision REAL;
