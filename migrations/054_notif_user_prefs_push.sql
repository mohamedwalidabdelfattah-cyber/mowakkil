-- 054: إعدادات الإشعارات لكل مستخدم + اشتراكات Web Push (الإشعار يوصل والتطبيق مقفول)
--
-- user_notif_prefs: كل محامي يقفل الأنواع اللي مش عاوزها لنفسه (فوق إعدادات المكتب)
--   muted         : مفاتيح الفئات المقفولة عنده، مفصولة بفاصلة (notif_fees,notif_clients)
--   quiet_hours   : 1 = متبعتش إشعارات على الجهاز من 10 بالليل لـ 7 الصبح (بتتجمع وتوصل الصبح)
--   last_push_id  : آخر إشعار اتبعت عنه push (عشان منبعتش نفس الإشعار مرتين)
CREATE TABLE IF NOT EXISTS user_notif_prefs (
  user_id      INTEGER PRIMARY KEY,
  office_id    INTEGER NOT NULL,
  muted        TEXT    NOT NULL DEFAULT '',
  quiet_hours  INTEGER NOT NULL DEFAULT 1,
  last_push_id INTEGER NOT NULL DEFAULT 0,
  updated_at   TEXT    DEFAULT (datetime('now'))
);

-- جهاز مشترك في الإشعارات (موبايل / كمبيوتر). endpoint بيتبعتله الإشعار مشفّر (RFC 8291)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL,
  office_id  INTEGER NOT NULL,
  endpoint   TEXT    NOT NULL UNIQUE,
  p256dh     TEXT    NOT NULL,
  auth       TEXT    NOT NULL,
  user_agent TEXT,
  created_at TEXT    DEFAULT (datetime('now')),
  last_ok_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions(user_id);
