-- 053: فهرس على اسم القانون + رقم المادة
-- من غيره كل طلب ذكاء اصطناعي (المواد الأساسية للمهارة، فلترة البحث بقوانين المهارة)
-- كان بيقرا ~15 ألف صف من law_articles — وده بيستهلك حد القراءة اليومي لـ D1 بسرعة.
CREATE INDEX IF NOT EXISTS idx_law_articles_name_num ON law_articles(law_name, article_number);
-- إحصائيات للمخطِّط: من غيرها SQLite كان بيفضّل فهرس country ويقرا ~15 ألف صف (بعدها 4 صفوف)
ANALYZE law_articles;
