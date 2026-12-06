-- 055: المكتبة القانونية — فهرس القوانين + أحكام ومبادئ النقض وربطها بالمواد
-- ✅ اتنفذت على الحقيقي 2026-12-06: 12 أمر، قرأت 404,217 صف (التقدير كان ~60 ألف — ANALYZE
--    وبناء الفهرس بيقروا كل فهارس الجدول مش الجدول بس) وكتبت 31,972. law_catalog = 124 مصري + 344 سعودي.
--    ⚠️ ما تعيدش تشغيلها: ANALYZE لوحده بيقرا مئات الآلاف.
--
-- حساب القراءات (حد D1 المجاني 5 مليون/يوم):
--   • بعد كده: قايمة القوانين = صفوف law_catalog بس (~120 صف) بدل GROUP BY على 30 ألف.
--     صفحة مواد قانون = 50 صف بالظبط (keyset بالـ id)، مش القانون كله.

-- ① فهرس القوانين: صف لكل قانون، بيتحدّث عند إضافة/تعديل قانون من لوحة السوبر أدمن
CREATE TABLE IF NOT EXISTS law_catalog (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  country TEXT NOT NULL DEFAULT 'EG',
  law_name TEXT NOT NULL,
  law_number TEXT,
  category TEXT,                 -- مدني / جنائي / أحوال شخصية / عمل / تجاري / إداري … (للتصفح)
  status TEXT DEFAULT 'active',  -- active / review / repealed / mixed (ملخص حالة مواده)
  status_note TEXT,              -- مثال: «اتلغى بالقانون 14 لسنة 2025»
  replaced_by TEXT,              -- اسم القانون البديل لو اتلغى
  articles INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now')),
  UNIQUE (country, law_name)
);

-- تصفح مواد قانون صفحة صفحة (WHERE country=? AND law_name=? AND id>? ORDER BY id LIMIT 50)
CREATE INDEX IF NOT EXISTS idx_law_articles_browse ON law_articles(country, law_name, id);

-- ② أحكام النقض (كل صف = حكم) — المصدر: مجموعات الأحكام الرسمية الصادرة عن المكتب الفني
CREATE TABLE IF NOT EXISTS naqd_rulings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  country TEXT NOT NULL DEFAULT 'EG',
  chamber TEXT NOT NULL,          -- civil / criminal / judges (طلبات رجال القضاء) / family …
  volume INTEGER,                 -- السنة المكتب الفني (مثلاً 71)
  session_date TEXT,              -- 2020-10-27
  appeal_numbers TEXT NOT NULL,   -- «1635» أو «9458، 9599» (طعون مضمومة)
  judicial_year INTEGER NOT NULL, -- 89
  summary TEXT,                   -- الموجز (JSON: [{n:[1], text}])
  full_text TEXT,                 -- نص الحكم
  source TEXT,                    -- «مجموعة أحكام النقض المدني — السنة 71»
  status TEXT DEFAULT 'review',   -- review / active / hidden
  added_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_naqd_rulings_appeal ON naqd_rulings(judicial_year, appeal_numbers);
CREATE INDEX IF NOT EXISTS idx_naqd_rulings_browse ON naqd_rulings(country, chamber, session_date);

-- ③ المبادئ (كل حكم فيه مبدأ أو أكتر) — دي اللي بتتفهرس في البحث الذكي
CREATE TABLE IF NOT EXISTS naqd_principles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ruling_id INTEGER NOT NULL REFERENCES naqd_rulings(id),
  n INTEGER,                      -- رقم المبدأ جوه الحكم
  topic TEXT,                     -- عنوان الموجز: «عقد " بعض أنواع العقود : عقد النقل "»
  text TEXT NOT NULL,             -- نص المبدأ بصياغة المكتب الفني
  status TEXT DEFAULT 'review',   -- review / active / outdated (القانون اتلغى) / overruled (اتعدل عنه)
  status_note TEXT                -- مثال: «مبني على م 69 من ق 12/2003 — اتلغى بالقانون 14/2025»
);
CREATE INDEX IF NOT EXISTS idx_naqd_principles_ruling ON naqd_principles(ruling_id);

-- ④ الربط بين المبادئ والمواد — في الاتجاهين
CREATE TABLE IF NOT EXISTS naqd_links (
  principle_id INTEGER NOT NULL REFERENCES naqd_principles(id),
  article_id INTEGER NOT NULL REFERENCES law_articles(id),
  kind TEXT NOT NULL,             -- explicit (مذكورة صراحة في الموجز) / semantic (بحث ذكي، score ≥ 0.65)
  score REAL,
  PRIMARY KEY (principle_id, article_id)
);
CREATE INDEX IF NOT EXISTS idx_naqd_links_article ON naqd_links(article_id);

-- ⑤ مفضلة المحامي (مواد أو مبادئ) — خاصة بكل مستخدم
CREATE TABLE IF NOT EXISTS library_favorites (
  user_id INTEGER NOT NULL,
  office_id INTEGER NOT NULL,
  item_type TEXT NOT NULL,        -- article / principle
  item_id INTEGER NOT NULL,
  note TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, item_type, item_id)
);

-- ملء فهرس القوانين مرة واحدة من المواد الموجودة
INSERT OR IGNORE INTO law_catalog (country, law_name, law_number, status, articles)
SELECT country, law_name, MAX(law_number),
       CASE WHEN SUM(COALESCE(status,'active') = 'repealed') = COUNT(*) THEN 'repealed'
            WHEN SUM(COALESCE(status,'active') = 'active') = COUNT(*) THEN 'active'
            ELSE 'mixed' END,
       COUNT(*)
FROM law_articles GROUP BY country, law_name;

ANALYZE law_articles;
