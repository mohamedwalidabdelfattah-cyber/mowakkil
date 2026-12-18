-- 065: مدة كل اشتراك (شهري / سنوي / مدى الحياة) — عشان الإيراد الشهري (MRR) يتحسب صح
-- السنوي بيتحسب في الـ MRR بسعر السنة ÷ 12
ALTER TABLE subscriptions ADD COLUMN billing_period TEXT;
UPDATE subscriptions SET billing_period = 'lifetime' WHERE plan LIKE 'lifetime_%';
UPDATE subscriptions SET billing_period = 'monthly' WHERE billing_period IS NULL AND status = 'active';
