-- التحقق بخطوتين للوحة الإدارة (اختياري لكل عضو في فريق الإدارة). مقفول افتراضياً.
ALTER TABLE super_admins ADD COLUMN totp_secret TEXT;      -- متشفّر (AES-GCM)
ALTER TABLE super_admins ADD COLUMN totp_enabled_at TEXT;  -- NULL = مش متفعّل
CREATE TABLE IF NOT EXISTS sa_recovery_codes (id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER NOT NULL, code_hash TEXT NOT NULL, used_at TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_sa_recovery_admin ON sa_recovery_codes(admin_id);
