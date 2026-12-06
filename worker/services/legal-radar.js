// worker/services/legal-radar.js
// «رادار التشريعات»: كل يوم بيبص على موقع نقابة المحامين (RSS) ويطلّع:
//   • قوانين / قرارات / تعديلات جديدة  → محتاجة تتضاف للمكتبة القانونية
//   • إصدارات أحكام (المكتب الفني للنقض، الدستورية، الإدارية العليا) → محتاجة تتستورد
// وبيبعت تنبيه لصاحب النظام (تليجرام + تاب التنبيهات) ويحفظ القايمة في KV.
// ⚠️ مفيش أي قراءة/كتابة في D1 غير سطر واحد للمطابقة مع law_catalog (~470 صف) لكل خبر قانون جديد بس.
// ⚠️ بنقرا الـ RSS بس (مسموح في robots.txt) — مفيش تحميل ملفات أوتوماتيك؛ التحميل بيتعمل يدوي بعد المراجعة.
import { alertOwner } from '../lib/monitor.js';

const KEY = 'radar:items';
const MAX = 80;
export const SOURCES = [
  { id: 'egyls', name: 'نقابة المحامين', url: 'https://egyls.com/feed/' },
];

// التصنيف من العنوان: الأول اللي بيطابق
const KINDS = [
  ['rulings', /المكتب الفني|مجموعة (ال)?أحكام|المستحدث من المبادئ|أحكام الهيئ|مبادئ «?النقض|النشرة التشريعية|الدستورية العليا .*(تقضي|حكم|يصدر)|الإدارية العليا .*(تصدر|مبادئ)/],
  ['law', /قانون (رقم|بشأن|بإصدار|بتعديل|جديد)|تعديل (بعض )?(أحكام )?قانون|بتعديل (بعض )?أحكام|تأجيل (تطبيق|العمل ب)|مشروع (تعديل )?قانون|قرار (رئيس الجمهورية|رئيس مجلس الوزراء|جمهوري|وزير|وزاري|بقانون|جهاز)|اللائحة التنفيذية|الجريدة الرسمية|الوقائع المصرية|يصدق على|تصديق .*قانون/],
];
// أخبار نقابية/تدريب حتى لو فيها اسم قانون
const SKIP = /^(نقيب|نقابة المحامين (تنظم|تعلن)|انطلاق الدورات|بدء تلقي)|دورة تدريبية|محاضرة/;

const decode = s => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const tag = (x, t) => decode((x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1]);

export function parseFeed(xml) {
  return [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, x]) => ({
    title: tag(x, 'title'),
    url: tag(x, 'link'),
    guid: tag(x, 'guid') || tag(x, 'link'),
    at: (() => { const d = new Date(tag(x, 'pubDate')); return isNaN(d) ? null : d.toISOString(); })(),
    summary: tag(x, 'description').replace(/The post .*$/, '').slice(0, 300),
  })).filter(i => i.title && i.url);
}

export function classify(title) {
  if (SKIP.test(title)) return null;
  for (const [kind, re] of KINDS) if (re.test(title)) return kind;
  return null;
}

// «القانون رقم 160 لسنة 2026» → {num:'160', year:'2026'}
export const lawRef = t => { const m = String(t).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).match(/رقم\s*(\d+)\s*لسنة\s*(\d{4})/); return m ? { num: m[1], year: m[2] } : null; };

export async function listRadar(env) {
  try { return JSON.parse((await env.RATE_LIMIT_KV?.get(KEY)) || '[]'); } catch { return []; }
}
async function saveRadar(env, list) {
  await env.RATE_LIMIT_KV?.put(KEY, JSON.stringify(list.slice(0, MAX)));
}

export async function setRadarStatus(env, id, status) {
  const list = await listRadar(env);
  const it = list.find(x => x.id === id);
  if (!it) return null;
  it.status = status; it.done_at = new Date().toISOString();
  await saveRadar(env, list);
  return it;
}

export async function runLegalRadar(env, { notify = true } = {}) {
  if (!env.RATE_LIMIT_KV) return { error: 'no KV' };
  const list = await listRadar(env);
  const seen = new Set(list.map(x => x.id));
  const fresh = [];
  for (const src of SOURCES) {
    let xml;
    try {
      const r = await fetch(src.url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; MowakkilRadar/1.0)' }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) { console.warn('radar', src.id, r.status); continue; }
      xml = await r.text();
    } catch (e) { console.warn('radar fetch failed', src.id, e.message); continue; }
    for (const it of parseFeed(xml)) {
      const id = `${src.id}:${it.guid}`;
      if (seen.has(id)) continue;
      const kind = classify(it.title);
      if (!kind) continue;
      seen.add(id);
      fresh.push({ id, source: src.name, kind, title: it.title, url: it.url, at: it.at, summary: it.summary, status: 'new', found_at: new Date().toISOString() });
    }
  }
  // قانون برقم وسنة: موجود عندنا في المكتبة؟ (سطر واحد على law_catalog الصغير)
  for (const f of fresh.filter(x => x.kind === 'law')) {
    const ref = lawRef(f.title);
    if (!ref) continue;
    f.ref = `${ref.num} لسنة ${ref.year}`;
    try {
      const row = await env.DB.prepare(
        "SELECT law_name, status FROM law_catalog WHERE country = 'EG' AND (law_number = ? OR law_number LIKE ?) LIMIT 1"
      ).bind(f.ref, `${ref.num} لسنة ${ref.year}%`).first();
      if (row) f.in_library = `${row.law_name} (${row.status})`;
    } catch {}
  }
  if (fresh.length) {
    fresh.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    await saveRadar(env, [...fresh, ...list]);
    if (notify) {
      const label = { law: '📜 تشريع', rulings: '⚖️ أحكام' };
      const body = fresh.slice(0, 6).map(f => `${label[f.kind]}: ${f.title}${f.in_library ? ' — موجود في المكتبة: ' + f.in_library : ''}\n${f.url}`).join('\n\n');
      await alertOwner(env, { key: `radar:${fresh[0].id}`, title: `رادار التشريعات — ${fresh.length} جديد`, body, force: true });
    }
  }
  return { checked: SOURCES.length, fresh: fresh.length };
}
