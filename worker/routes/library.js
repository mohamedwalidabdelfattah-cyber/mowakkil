// worker/routes/library.js
// «المكتبة القانونية»: تصفح القوانين مادة مادة + بحث + مفضلة المحامي.
// متاحة لأي مستخدم في المكتب (مرجع، مفيهاش بيانات موكلين).
//
// ⚠️ حد القراءة في D1 (5 مليون/يوم للحساب كله): كل مسار هنا مكتوب عشان يقرا أقل عدد صفوف
//   • قايمة القوانين: من law_catalog (~470 صف) — مش GROUP BY على 30 ألف مادة
//   • صفحة مواد: 50 صف بالظبط (keyset على idx_law_articles_browse: country, law_name, id)
//   • البحث جوه قانون: صفوف القانون ده بس (نفس الفهرس)
//   • البحث في كل القوانين: Vectorize، وبعدين المواد بالـ id بس — من غير LIKE على الجدول كله
import { ok, fail } from '../lib/response.js';
import { officeCountry } from '../lib/country.js';
import { safeJson } from '../lib/validation.js';
import { ftsQuery } from '../lib/arabic-norm.js';

const PAGE = 50;
const OLD_COPY = '(نسخة قديمة)';

export const routes = [
  { method: 'GET',    path: '/api/library/laws',                              handler: listLaws },
  { method: 'GET',    path: /^\/api\/library\/laws\/(\d+)\/articles$/,         handler: lawArticles },
  { method: 'GET',    path: /^\/api\/library\/laws\/(\d+)\/search$/,           handler: searchInLaw },
  { method: 'GET',    path: '/api/library/search',                            handler: searchAll },
  { method: 'GET',    path: /^\/api\/library\/articles\/(\d+)$/,               handler: oneArticle },
  { method: 'GET',    path: '/api/library/naqd',                              handler: naqdSearch },
  { method: 'GET',    path: '/api/library/admin',                             handler: adminSearch },
  { method: 'GET',    path: /^\/api\/library\/naqd\/rulings\/(\d+)$/,          handler: naqdRuling },
  { method: 'GET',    path: /^\/api\/library\/articles\/(\d+)\/principles$/,    handler: articlePrinciples },
  { method: 'GET',    path: '/api/library/favorites',                         handler: listFavorites },
  { method: 'POST',   path: '/api/library/favorites',                         handler: addFavorite },
  { method: 'DELETE', path: /^\/api\/library\/favorites\/(article|principle|archive)\/(\d+)$/, handler: removeFavorite },
];

// القوانين بتتغير نادراً → المتصفح يحتفظ بالرد ساعة (المسار نفسه عليه كاش في الواجهة كمان)
function cached(env, data, request, maxAge = 3600) {
  const res = ok(env, data, 200, request);
  res.headers.set('Cache-Control', `private, max-age=${maxAge}`);
  return res;
}

const ARTICLE_COLS = 'id, law_name, law_number, article_number, article_text, status, status_note, official_source, source_url';

async function catalogRow(env, id, country) {
  return env.DB.prepare(
    `SELECT id, law_name, law_number, category, status, status_note, replaced_by, articles
     FROM law_catalog WHERE id = ? AND country = ?`
  ).bind(id, country).first();
}

// GET /api/library/laws — كل قوانين دولة المكتب (النسخ القديمة مستخبية إلا لو ?all=1)
async function listLaws({ env, url, officeId, request }) {
  const country = await officeCountry(env, officeId);
  const all = url.searchParams.get('all') === '1';
  const { results } = await env.DB.prepare(
    `SELECT id, law_name, law_number, category, status, status_note, replaced_by, articles
     FROM law_catalog WHERE country = ? ORDER BY articles DESC`
  ).bind(country).all();
  const laws = (results || []).filter(l => all || !l.law_name.includes(OLD_COPY));
  return cached(env, { country, laws, hidden_old: (results || []).length - laws.length }, request);
}

// GET /api/library/laws/:id/articles?after=<id> — 50 مادة بعد آخر id اتعرض
async function lawArticles({ env, url, params, officeId, request }) {
  const country = await officeCountry(env, officeId);
  const law = await catalogRow(env, Number(params[0]), country);
  if (!law) return fail(env, 'القانون مش موجود', 404, {}, request);
  const after = Math.max(0, Number(url.searchParams.get('after')) || 0);
  const { results } = await env.DB.prepare(
    `SELECT ${ARTICLE_COLS} FROM law_articles
     WHERE country = ? AND law_name = ? AND id > ? ORDER BY id LIMIT ?`
  ).bind(country, law.law_name, after, PAGE + 1).all();
  const rows = results || [];
  const more = rows.length > PAGE;
  const articles = await withPrincipleCounts(env, rows.slice(0, PAGE));
  return cached(env, { law, articles, next: more ? articles[articles.length - 1].id : null }, request);
}

// GET /api/library/laws/:id/search?q= — بحث نصي جوه قانون واحد (رقم مادة أو كلمة)
async function searchInLaw({ env, url, params, officeId, request }) {
  const country = await officeCountry(env, officeId);
  const law = await catalogRow(env, Number(params[0]), country);
  if (!law) return fail(env, 'القانون مش موجود', 404, {}, request);
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 100);
  if (q.length < 1) return fail(env, 'اكتب كلمة أو رقم مادة', 400, {}, request);
  const num = q.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).match(/^(?:م|مادة|المادة)?\s*(\d+)$/);
  let results;
  if (num) {
    // رقم مادة: «المادة 5» و«المادة 5 مكرر» و«المادة 5 من مواد الإصدار»
    ({ results } = await env.DB.prepare(
      `SELECT ${ARTICLE_COLS} FROM law_articles
       WHERE country = ? AND law_name = ? AND (article_number = ? OR article_number LIKE ?)
       ORDER BY id LIMIT 20`
    ).bind(country, law.law_name, `المادة ${num[1]}`, `المادة ${num[1]} %`).all());
  } else {
    ({ results } = await env.DB.prepare(
      `SELECT ${ARTICLE_COLS} FROM law_articles
       WHERE country = ? AND law_name = ? AND article_text LIKE ? ORDER BY id LIMIT 30`
    ).bind(country, law.law_name, `%${q.replace(/[%_]/g, '')}%`).all());
  }
  return cached(env, { law, q, articles: await withPrincipleCounts(env, results || []) }, request);
}

// GET /api/library/search?q= — بحث بالمعنى في كل قوانين دولة المكتب (Vectorize ← المواد بالـ id)
async function searchAll({ env, url, officeId, request }) {
  const country = await officeCountry(env, officeId);
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 500);
  if (q.length < 3) return fail(env, 'اكتب سؤالك أو الموضوع بكلمتين على الأقل', 400, {}, request);
  let ids = [], scores = new Map(), semanticDown = false;
  try {
    const emb = await env.AI.run('@cf/baai/bge-m3', { text: [q] });
    const vr = await env.VECTORIZE.query(emb.data[0], { topK: 40, returnMetadata: 'none' });
    for (const m of vr.matches || []) {
      if ((m.score ?? 0) < 0.45) continue;
      ids.push(Number(m.id)); scores.set(String(m.id), m.score);
    }
  } catch (e) {
    console.warn('library search failed:', e.message);
    return fail(env, 'البحث الذكي مش متاح دلوقتي، جرّب البحث جوه قانون معيّن', 503, {}, request);
  }
  if (!ids.length) return cached(env, { q, articles: [] }, request);
  const { results } = await env.DB.prepare(
    `SELECT ${ARTICLE_COLS} FROM law_articles WHERE country = ? AND id IN (${ids.map(() => '?').join(',')})`
  ).bind(country, ...ids).all();
  const byId = new Map((results || []).map(r => [String(r.id), r]));
  // ترتيب الأقرب للسؤال، والملغي ينزل تحت (بيظهر بعلامته، مش بيستخبى)
  const articles = ids.map(id => byId.get(String(id))).filter(Boolean)
    .map(a => ({ ...a, score: +(scores.get(String(a.id)) || 0).toFixed(3) }))
    .sort((a, b) => (a.status === 'repealed') - (b.status === 'repealed') || b.score - a.score)
    .slice(0, 15);
  return cached(env, { q, articles: await withPrincipleCounts(env, articles) }, request, 600);
}

// GET /api/library/articles/:id — مادة واحدة (للفتح من المفضلة أو من استشهاد)
async function oneArticle({ env, params, officeId, request }) {
  const country = await officeCountry(env, officeId);
  const a = await env.DB.prepare(`SELECT ${ARTICLE_COLS} FROM law_articles WHERE id = ? AND country = ?`)
    .bind(Number(params[0]), country).first();
  if (!a) return fail(env, 'المادة مش موجودة', 404, {}, request);
  const law = await env.DB.prepare('SELECT id FROM law_catalog WHERE country = ? AND law_name = ?')
    .bind(country, a.law_name).first();
  return cached(env, { article: { ...a, catalog_id: law?.id || null } }, request);
}

// ---------------- المفضلة (خاصة بكل مستخدم) ----------------
async function listFavorites({ env, userId, officeId, request }) {
  const { results } = await env.DB.prepare(
    `SELECT item_type, item_id, note, created_at FROM library_favorites
     WHERE user_id = ? AND office_id = ? ORDER BY created_at DESC LIMIT 200`
  ).bind(userId, officeId).all();
  const favs = results || [];
  const artIds = favs.filter(f => f.item_type === 'article').map(f => f.item_id);
  let arts = new Map();
  if (artIds.length) {
    const r = await env.DB.prepare(`SELECT ${ARTICLE_COLS} FROM law_articles WHERE id IN (${artIds.map(() => '?').join(',')})`)
      .bind(...artIds).all();
    arts = new Map((r.results || []).map(a => [a.id, a]));
  }
  const prIds = favs.filter(f => f.item_type === 'principle').map(f => f.item_id);
  const prs = new Map((await principlesByIds(env, prIds)).map(p => [p.id, p]));
  const arcIds = favs.filter(f => f.item_type === 'archive').map(f => f.item_id);
  let arcs = new Map();
  if (arcIds.length && env.ARC) {
    try {
      const r = await env.ARC.prepare(`SELECT ${ARC_COLS} FROM arc_principles WHERE id IN (${arcIds.map(() => '?').join(',')})`).bind(...arcIds).all();
      arcs = new Map((r.results || []).map(a => [a.id, a]));
    } catch (e) { console.warn('arc favs', e.message); }
  }
  return ok(env, { favorites: favs.map(f => ({
    ...f,
    article: f.item_type === 'article' ? arts.get(f.item_id) || null : null,
    principle: f.item_type === 'principle' ? prs.get(f.item_id) || null : null,
    archive: f.item_type === 'archive' ? arcs.get(f.item_id) || null : null,
  })) }, 200, request);
}

async function addFavorite({ request, env, userId, officeId }) {
  const b = await safeJson(request);
  const type = b?.item_type, id = Number(b?.item_id);
  if (!['article', 'principle', 'archive'].includes(type) || !id) return fail(env, 'بيانات ناقصة', 400, {}, request);
  const note = b.note ? String(b.note).slice(0, 500) : null;
  await env.DB.prepare(
    `INSERT INTO library_favorites (user_id, office_id, item_type, item_id, note) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (user_id, item_type, item_id) DO UPDATE SET note = excluded.note`
  ).bind(userId, officeId, type, id, note).run();
  return ok(env, { saved: true }, 200, request);
}

async function removeFavorite({ env, params, userId, request }) {
  await env.DB.prepare('DELETE FROM library_favorites WHERE user_id = ? AND item_type = ? AND item_id = ?')
    .bind(userId, params[0], Number(params[1])).run();
  return ok(env, { removed: true }, 200, request);
}

// ---------------- مبادئ محكمة النقض ----------------
// كل المبادئ لسه «review»: مستخرجة آلياً من مجموعات المكتب الفني الرسمية، فبنعرضها بتنبيه «راجع الأصل»
const NAQD_VISIBLE = "COALESCE(p.status,'review') != 'hidden' AND COALESCE(r.status,'review') != 'hidden'";
const PRINCIPLE_COLS = `p.id, p.ruling_id, p.n, p.topic, p.text, p.status, p.status_note,
  r.chamber, r.volume, r.session_date, r.appeal_numbers, r.judicial_year, r.source`;

async function principlesByIds(env, ids) {
  if (!ids.length) return [];
  const { results } = await env.DB.prepare(
    `SELECT ${PRINCIPLE_COLS} FROM naqd_principles p JOIN naqd_rulings r ON r.id = p.ruling_id
     WHERE p.id IN (${ids.map(() => '?').join(',')}) AND ${NAQD_VISIBLE}`
  ).bind(...ids).all();
  return results || [];
}

// عدد مبادئ النقض المربوطة بكل مادة (بيقرا صفوف الربط بتاعة المواد دي بس — فهرس idx_naqd_links_article)
async function withPrincipleCounts(env, articles) {
  if (!articles.length) return articles;
  try {
    const { results } = await env.DB.prepare(
      `SELECT article_id, COUNT(*) c FROM naqd_links WHERE article_id IN (${articles.map(() => '?').join(',')}) GROUP BY article_id`
    ).bind(...articles.map(a => a.id)).all();
    const m = new Map((results || []).map(r => [r.article_id, r.c]));
    return articles.map(a => ({ ...a, principles: m.get(a.id) || 0 }));
  } catch { return articles; }
}

// GET /api/library/naqd?q= — بحث بالمعنى في المبادئ. من غير q: أحدث الأحكام
async function naqdSearch({ env, url, officeId, request }) {
  const country = await officeCountry(env, officeId);
  if (country !== 'EG') return cached(env, { q: '', principles: [], rulings: [], unavailable: true }, request);
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 500);
  if (!q) {
    const after = String(url.searchParams.get('before') || '9999-12-31');
    const { results } = await env.DB.prepare(
      `SELECT id, chamber, volume, session_date, appeal_numbers, judicial_year, summary, status,
              (SELECT COUNT(*) FROM naqd_principles p WHERE p.ruling_id = r.id) principles
       FROM naqd_rulings r WHERE country = 'EG' AND COALESCE(status,'review') != 'hidden' AND session_date < ?
       ORDER BY session_date DESC LIMIT 30`
    ).bind(after).all();
    return cached(env, { q, rulings: results || [] }, request);
  }
  if (q.length < 3) return fail(env, 'اكتب الموضوع بكلمتين على الأقل', 400, {}, request);
  // بحث برقم الطعن: «1635 لسنة 89» أو «طعن 1635 س 89»
  const appeal = q.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).match(/(\d+)\s*(?:لسنة|ل\s*س|س)\s*(\d+)/);
  if (appeal) {
    const { results } = await env.DB.prepare(
      `SELECT id, chamber, volume, session_date, appeal_numbers, judicial_year, summary, status
       FROM naqd_rulings WHERE judicial_year = ? AND (appeal_numbers = ? OR appeal_numbers LIKE ? OR appeal_numbers LIKE ?)`
    ).bind(Number(appeal[2]), appeal[1], `${appeal[1]}،%`, `%، ${appeal[1]}%`).all();
    // الأرشيف: رقم الطعن والسنة متفهرسين كعبارة «طعن N سنه Y»
    const archive = await archiveSearch(env, `"طعن ${appeal[1]} سنه ${appeal[2]}"${NOT_NAQD}`, 30);
    return cached(env, { q, rulings: results || [], archive }, request);
  }
  let ids = [], scores = new Map(), semanticDown = false;
  try {
    const emb = await env.AI.run('@cf/baai/bge-m3', { text: [q] });
    const vr = await env.NAQD.query(emb.data[0], { topK: 20, returnMetadata: 'none' });
    for (const m of vr.matches || []) {
      if ((m.score ?? 0) < 0.45) continue;
      ids.push(Number(m.id)); scores.set(Number(m.id), m.score);
    }
  } catch (e) {
    // لو البحث الذكي وقع (مثلاً حصة Vectorize خلصت) → نكمل بالأرشيف بالكلمات بدل ما التاب كله يقع
    console.warn('naqd search failed:', e.message);
    semanticDown = true;
  }
  const [principles, archive] = await Promise.all([
    principlesByIds(env, ids).then(list => list
      .map(p => ({ ...p, score: +(scores.get(p.id) || 0).toFixed(3) }))
      .sort((a, b) => b.score - a.score).slice(0, 12)),
    archiveKeyword(env, q, m => `(${m})${NOT_NAQD}`),
  ]);
  return cached(env, { q, principles, archive, semanticDown }, request, semanticDown ? 60 : 600);
}

// ---------------- أرشيف النقض (الفلاشة القانونية) ----------------
// قاعدة منفصلة (binding ARC = mowakkil-archive) عشان:
//   • جدول FTS5 بيمنع `wrangler d1 export` — والنسخ الاحتياطية بتاعة قاعدة العملاء لازم تفضل شغالة
//   • البحث فيه بالكلمات (FTS5) مش Vectorize — الفهرس الذكي واصل لحده في الخطة المجانية
// القراءة: الـ MATCH بيقرا صفحات الفهرس + سطر طول لكل نتيجة (للترتيب)، وبعدين 15 مبدأ بالـ id بس
const ARC_COLS = 'id, chamber, appeal, jyear, office_vol, page, session_date, topic, subtopic, text, status, status_note';

// أحكام الإدارية العليا وفتاوى الجمعية العمومية في نفس الأرشيف، ومعلّمة في الفهرس بكلمة لاتيني (zadm / zftw)
// — كلام المستخدم بيتوحّد لحروف عربي وأرقام بس، فمحدش يقدر يكتب الكلمة دي في البحث
const NOT_NAQD = ' NOT zadm NOT zftw';
const COURT_TAG = { adm: 'zadm', fatwa: 'zftw' };
const archiveKeyword = (env, q, wrap, limit = 15) => {
  const and = ftsQuery(q), any = ftsQuery(q, { any: true });
  if (!and) return Promise.resolve([]);
  return archiveSearch(env, wrap(and), limit).then(a => a.length ? a : archiveSearch(env, wrap(any), limit));
};

// GET /api/library/admin?q=&court=adm|fatwa|all — بحث بالكلمات في مبادئ الإدارية العليا وفتاوى مجلس الدولة
async function adminSearch({ env, url, officeId, request }) {
  const country = await officeCountry(env, officeId);
  if (country !== 'EG') return cached(env, { q: '', archive: [], unavailable: true }, request);
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 500);
  const court = url.searchParams.get('court');
  const tag = COURT_TAG[court] || '(zadm OR zftw)';
  if (q.length < 3) return fail(env, 'اكتب الموضوع بكلمتين على الأقل', 400, {}, request);
  const num = q.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).match(/(\d+)\s*(?:لسنة|ل\s*س|س)\s*(\d+)/);
  const archive = num
    ? await archiveSearch(env, `"طعن ${num[1]} سنه ${num[2]}" AND ${tag}`, 30)
    : await archiveKeyword(env, q, m => `(${m}) AND ${tag}`, 20);
  // مفيش نتايج: الأحكام دي لسه بتتستورد؟ (سطر واحد من الفهرس)
  let importing = false;
  if (!archive.length && env.ARC) {
    try { importing = !(await env.ARC.prepare('SELECT rowid FROM arc_fts WHERE arc_fts MATCH ? LIMIT 1').bind(tag).first()); } catch {}
  }
  return cached(env, { q, archive, importing }, request, importing ? 60 : 600);
}

async function archiveSearch(env, match, limit = 15) {
  if (!env.ARC || !match) return [];
  try {
    const { results: hits } = await env.ARC.prepare(
      'SELECT rowid id FROM arc_fts WHERE arc_fts MATCH ? ORDER BY rank LIMIT ?'
    ).bind(match, limit).all();
    const ids = (hits || []).map(h => h.id);
    if (!ids.length) return [];
    const { results } = await env.ARC.prepare(
      `SELECT ${ARC_COLS} FROM arc_principles WHERE id IN (${ids.map(() => '?').join(',')}) AND COALESCE(status,'review') != 'hidden'`
    ).bind(...ids).all();
    const order = new Map(ids.map((id, i) => [id, i]));
    return (results || []).sort((a, b) => order.get(a.id) - order.get(b.id));
  } catch (e) {
    console.warn('archive search failed:', e.message);
    return [];
  }
}

// GET /api/library/naqd/rulings/:id — الحكم كامل: المبادئ + النص + المواد المربوطة
async function naqdRuling({ env, params, request }) {
  const id = Number(params[0]);
  const ruling = await env.DB.prepare(
    `SELECT id, chamber, volume, session_date, appeal_numbers, judicial_year, summary, full_text, source, status
     FROM naqd_rulings WHERE id = ? AND COALESCE(status,'review') != 'hidden'`
  ).bind(id).first();
  if (!ruling) return fail(env, 'الحكم مش موجود', 404, {}, request);
  const { results: principles } = await env.DB.prepare(
    `SELECT id, n, topic, text, status, status_note FROM naqd_principles
     WHERE ruling_id = ? AND COALESCE(status,'review') != 'hidden' ORDER BY n`
  ).bind(id).all();
  const pids = (principles || []).map(p => p.id);
  let links = [];
  if (pids.length) {
    ({ results: links } = await env.DB.prepare(
      `SELECT l.principle_id, l.kind, a.id, a.law_name, a.article_number, a.status
       FROM naqd_links l JOIN law_articles a ON a.id = l.article_id
       WHERE l.principle_id IN (${pids.map(() => '?').join(',')})`
    ).bind(...pids).all());
  }
  const byP = new Map();
  for (const l of links || []) { if (!byP.has(l.principle_id)) byP.set(l.principle_id, []); byP.get(l.principle_id).push(l); }
  return cached(env, { ruling, principles: (principles || []).map(p => ({ ...p, articles: byP.get(p.id) || [] })) }, request);
}

// GET /api/library/articles/:id/principles — مبادئ النقض اللي بتفسر المادة دي
async function articlePrinciples({ env, params, request }) {
  const { results } = await env.DB.prepare(
    'SELECT principle_id, kind, score FROM naqd_links WHERE article_id = ? ORDER BY score DESC LIMIT 30'
  ).bind(Number(params[0])).all();
  const kinds = new Map((results || []).map(r => [r.principle_id, r.kind]));
  const principles = (await principlesByIds(env, [...kinds.keys()]))
    .map(p => ({ ...p, link: kinds.get(p.id) }))
    .sort((a, b) => (a.link === 'explicit' ? 0 : 1) - (b.link === 'explicit' ? 0 : 1) || String(b.session_date).localeCompare(String(a.session_date)));
  return cached(env, { principles }, request);
}
