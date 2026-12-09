-- 058: كل مستخدم بيختار مواعيد إشعاراته
--   quiet_from / quiet_to : ساعات الهدوء (بتوقيت القاهرة، 0-23). الافتراضي من 10 بالليل لـ 7 الصبح زي الأول
--   remind_hour           : الساعة اللي توصله فيها تذكيرات اليوم (الجلسات، المهام، المواعيد، الأتعاب المتأخرة)
--   last_remind_id        : آخر إشعار تذكير اتبعت عنه push (التذكيرات ليها عدّاد لوحدها عشان بتستنى ميعادها)
-- الجدول صغير (صف لكل مستخدم فعّل الإشعارات).
ALTER TABLE user_notif_prefs ADD COLUMN quiet_from INTEGER NOT NULL DEFAULT 22;
ALTER TABLE user_notif_prefs ADD COLUMN quiet_to INTEGER NOT NULL DEFAULT 7;
ALTER TABLE user_notif_prefs ADD COLUMN remind_hour INTEGER NOT NULL DEFAULT 7;
ALTER TABLE user_notif_prefs ADD COLUMN last_remind_id INTEGER NOT NULL DEFAULT 0;
UPDATE user_notif_prefs SET last_remind_id = last_push_id;
