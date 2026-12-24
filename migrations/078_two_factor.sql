-- التحقق بخطوتين (اختياري، لمديري المكاتب). مقفول افتراضياً: المستخدمين الحاليين دخولهم زي ما هو.
ALTER TABLE users ADD COLUMN totp_secret TEXT;      -- متشفّر (AES-GCM)
ALTER TABLE users ADD COLUMN totp_enabled_at TEXT;  -- NULL = مش متفعّل
CREATE TABLE IF NOT EXISTS user_recovery_codes (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, code_hash TEXT NOT NULL, used_at TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_recovery_user ON user_recovery_codes(user_id);
