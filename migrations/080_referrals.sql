-- «ادعُ واكسب»: لينك دعوة لكل مكتب + سجل الدعوات والمكافآت. مقفول افتراضياً (platform_settings.referral).
ALTER TABLE offices ADD COLUMN referral_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_offices_referral_code ON offices(referral_code) WHERE referral_code IS NOT NULL;
CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referrer_office_id INTEGER NOT NULL,
  invitee_office_id INTEGER NOT NULL UNIQUE,        -- مكافأة واحدة بس لكل مكتب جديد
  status TEXT NOT NULL DEFAULT 'signed',            -- signed | review | rewarded | rejected | revoked | capped
  note TEXT,
  invitee_bonus_days INTEGER DEFAULT 0,             -- الأيام الزيادة في تجربة المكتب الجديد
  reward_days INTEGER DEFAULT 0,                    -- الأيام اللي اتضافت لصاحب الدعوة
  created_at TEXT DEFAULT (datetime('now')),
  paid_at TEXT,
  rewarded_at TEXT,
  decided_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals(referrer_office_id, status);
