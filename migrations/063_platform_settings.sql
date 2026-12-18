-- 063_platform_settings.sql — إعدادات المنصة اللي المالك بيغيّرها من لوحة السوبر أدمن (من غير نشر)
-- أول استخدام: bank_transfer = بيانات حساب التحويل البنكي الدولي للمكاتب السعودية (JSON)
CREATE TABLE IF NOT EXISTS platform_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_by INTEGER,
  updated_at TEXT DEFAULT (datetime('now'))
);
