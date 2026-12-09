-- 057: فهارس الإرسال الفوري للإشعارات على الأجهزة (Web Push)
-- الجدولين صغيرين (صف لكل جهاز/مستخدم مفعّل الإشعارات) — بناء الفهرس رخيص.
-- لازم 054 تكون اتطبقت قبلها.
CREATE INDEX IF NOT EXISTS idx_push_subs_office ON push_subscriptions(office_id);
CREATE INDEX IF NOT EXISTS idx_user_notif_prefs_last ON user_notif_prefs(last_push_id);
