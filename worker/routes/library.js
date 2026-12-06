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

const PAGE = 50;
const OLD_COPY = '(نسخة قديمة)';

export const routes = [
  { method: 'GET',    path: '/api/library/laws',                              handler: listLaws },
  { method: 'GET',    path: /^\/api\/library\/laws\/(\d+)\/articles$/,         handler: lawArticles },
  { method: 'GET',    path: /^\/api\/library\/laws\/(\d+)\/search$/,           handler: searchInLaw },
  { method: 'GET',    path: '/api/library/search',                            handler: searchAll },
  { method: 'GET',    path: /^\/api\/library\/articles\/(\d+)$/,               handler: oneArticle },
  { method: 'GET',    path: '/api/library/favorites',                         handler: listFavorites },
  { method: 'POST',   path: '/api/library/favorites',                         handler: addFavorite },
  { method: 'DELETE', path: /^\/api\/library\/favorites\/(article|principle)\/(\d+)$/, handler: removeFavorite },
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
  const articles = rows.slice(0, PAGE);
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
  return cached(env, { law, q, articles: results || [] }, request);
}

// GET /api/library/search?q= — بحث بالمعنى في كل قوانين دولة المكتب (Vectorize ← المواد بالـ id)
async function searchAll({ env, url, officeId, request }) {
  const country = await officeCountry(env, officeId);
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 500);
  if (q.length < 3) return fail(env, 'اكتب سؤالك أو الموضوع بكلمتين على الأقل', 400, {}, request);
  let ids = [], scores = new Map();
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
  return cached(env, { q, articles }, request, 600);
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
  return ok(env, { favorites: favs.map(f => ({ ...f, article: f.item_type === 'article' ? arts.get(f.item_id) || null : null })) }, 200, request);
}

async function addFavorite({ request, env, userId, officeId }) {
  const b = await safeJson(request);
  const type = b?.item_type, id = Number(b?.item_id);
  if (!['article', 'principle'].includes(type) || !id) return fail(env, 'بيانات ناقصة', 400, {}, request);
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
