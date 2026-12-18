-- إشعارات أجهزة الفريق (Web Push للوحة الإدارة) + سجل لمنع تكرار الملخص اليومي
CREATE TABLE IF NOT EXISTS sa_push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  last_ok_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sa_push_admin ON sa_push_subscriptions(admin_id);
CREATE TABLE IF NOT EXISTS sa_push_log (
  admin_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  PRIMARY KEY (admin_id, day)
);
