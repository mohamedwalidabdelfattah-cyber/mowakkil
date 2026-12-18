-- 064: الاشتراك السنوي بدل «مدى الحياة»
-- السنوي = سعر 10 شهور (العميل بيوفّر شهرين، وعمره ما يبقى أغلى من 12 شهر)
-- باقات مدى الحياة بتتقفل للبيع الجديد بس — المكاتب المشتركة فيها فعلاً بتفضل زي ما هي
ALTER TABLE payment_requests ADD COLUMN period TEXT NOT NULL DEFAULT 'monthly'; -- 'monthly' أو 'yearly'
ALTER TABLE plan_features ADD COLUMN price_egp_year REAL;
ALTER TABLE plan_features ADD COLUMN price_sar_year REAL;
UPDATE plan_features SET price_egp_year = 1990, price_sar_year = 1490 WHERE plan = 'starter';
UPDATE plan_features SET price_egp_year = 3990, price_sar_year = 2990 WHERE plan = 'pro';
UPDATE plan_features SET price_egp_year = 7990, price_sar_year = 5990 WHERE plan = 'plus';
UPDATE plan_features SET is_active = 0 WHERE plan IN ('lifetime_basic', 'lifetime_pro');
