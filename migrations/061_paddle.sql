-- 061_paddle.sql — الدفع الأونلاين عن طريق Paddle (فيزا/ماستر/Apple Pay/Google Pay)
-- كل إشعار (webhook) بيتسجّل مرة واحدة بس، عشان لو Paddle بعته تاني الباقة ما تتمدّش مرتين
CREATE TABLE IF NOT EXISTS paddle_events (
  event_id       TEXT PRIMARY KEY,
  event_type     TEXT NOT NULL,
  transaction_id TEXT,
  subscription_id TEXT,
  office_id      INTEGER,
  plan           TEXT,
  amount         REAL,
  currency       TEXT,
  result         TEXT,
  created_at     TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_paddle_events_office ON paddle_events(office_id, created_at DESC);
