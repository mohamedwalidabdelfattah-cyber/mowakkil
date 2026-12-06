// worker/lib/law-catalog.js
// تحديث صف القانون في law_catalog (اللي تاب «المكتبة القانونية» بيقرا منه) بعد أي إضافة أو تغيير حالة.
// بيقرا مواد القانون ده بس (فهرس idx_law_articles_browse: country, law_name, id) — مش الجدول كله.
// category و status_note و replaced_by في الكتالوج بنسيبهم زي ما هم (بيتظبطوا يدوي).
export async function syncLawCatalog(env, country, lawName) {
  if (!lawName) return;
  try {
    await env.DB.prepare(
      `INSERT INTO law_catalog (country, law_name, law_number, status, articles, updated_at)
       SELECT country, law_name, MAX(law_number),
              CASE WHEN SUM(COALESCE(status,'active') = 'repealed') = COUNT(*) THEN 'repealed'
                   WHEN SUM(COALESCE(status,'active') = 'active') = COUNT(*) THEN 'active'
                   WHEN SUM(COALESCE(status,'active') = 'review') = COUNT(*) THEN 'review'
                   ELSE 'mixed' END,
              COUNT(*), datetime('now')
       FROM law_articles WHERE country = ? AND law_name = ? GROUP BY country, law_name
       ON CONFLICT (country, law_name) DO UPDATE SET
         law_number = excluded.law_number, status = excluded.status,
         articles = excluded.articles, updated_at = excluded.updated_at`
    ).bind(country, lawName).run();
  } catch (e) {
    // الكتالوج مش لازم يوقّف الإضافة نفسها
    console.warn('law catalog sync failed:', lawName, e.message);
  }
}
