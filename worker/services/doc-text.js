// worker/services/doc-text.js
// استخراج نص مستندات القضية (المرفوعة على B2 أو القديمة المحفوظة base64 في D1)
// باستخدام Workers AI toMarkdown (مجاني لـ PDF/Word/Excel/HTML — الصور بتستهلك من الحصة المجانية).
// النص بيتخزن في documents.extracted_text (migration 025) عشان منستخرجوش كل مرة.
import { b2Get } from '../lib/b2.js';
import { readFileText, MAX_OCR_FILE_BYTES, looksLikeDescription, isLiteReading } from './ocr.js';
import { getAiPrivacy } from '../lib/ai-privacy.js';

const MAX_FILE_BYTES = MAX_OCR_FILE_BYTES;
const MAX_TEXT_CHARS = 60000;

function base64ToBytes(b64) {
  const bin = atob(String(b64).replace(/^data:[^,]+,/, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function guessMime(doc) {
  if (doc.mime_type) return doc.mime_type;
  const ext = String(doc.file_name || '').split('.').pop().toLowerCase();
  return {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    doc: 'application/msword',
    txt: 'text/plain',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif',
  }[ext] || 'application/octet-stream';
}

async function loadBytes(env, doc) {
  if (doc.file_data) return base64ToBytes(doc.file_data);
  const res = await b2Get(env, doc.r2_key);
  if (!res.ok) throw new Error(`تعذر تحميل الملف (${res.status})`);
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

function cleanText(t) {
  return String(t || '')
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT_CHARS);
}

async function extractOne(env, doc, { strict = false, noLite = false } = {}) {
  if ((doc.file_size || 0) > MAX_FILE_BYTES) return { text: '', error: 'الملف أكبر من 15 ميجا' };
  const mime = guessMime(doc);
  if (mime === 'application/msword') return { text: '', error: 'صيغة .doc القديمة غير مدعومة — احفظه PDF أو DOCX' };

  const bytes = await loadBytes(env, doc);
  if (mime.startsWith('text/')) return { text: cleanText(new TextDecoder('utf-8').decode(bytes)) };

  // PDF ممسوح/صور (موبايل، خط إيد) → Gemini بيقراها كاملة؛ Word → toMarkdown
  try {
    const { text: raw, method } = await readFileText(env, { bytes, mime, name: doc.file_name }, { strict, noLite });
    const text = cleanText(raw);
    if (text.replace(/\s/g, '').length < 20) return { text: '', error: 'الملف مفيهوش نص مقروء' };
    return { text, method };
  } catch (e) {
    return { text: '', error: e.message };
  }

}

/**
 * بيرجع نص مستندات القضية المختارة.
 * @returns {Promise<Array<{id, file_name, doc_type, text, error?, cached?}>>}
 */
export async function getCaseDocumentsText(env, { officeId, caseId, ids = null, max = 10 }) {
  let rows;
  try {
    rows = (await env.DB.prepare(
      `SELECT id, file_name, doc_type, r2_key, file_data, file_size, mime_type, extracted_text
       FROM documents WHERE case_id = ? AND office_id = ? AND deleted_at IS NULL
       ORDER BY created_at DESC`
    ).bind(caseId, officeId).all()).results || [];
  } catch {
    // عمود extracted_text لسه مش موجود (migration 025 ما اتطبقتش)
    rows = (await env.DB.prepare(
      `SELECT id, file_name, doc_type, r2_key, file_data, file_size, mime_type
       FROM documents WHERE case_id = ? AND office_id = ? AND deleted_at IS NULL
       ORDER BY created_at DESC`
    ).bind(caseId, officeId).all()).results || [];
  }

  if (Array.isArray(ids)) {
    const want = new Set(ids.map(Number));
    rows = rows.filter(r => want.has(r.id));
  }
  rows = rows.slice(0, max);
  // الوضع السري: الملفات ما تطلعش برا Cloudflare (من غير Gemini)
  const strict = rows.some(r => !r.extracted_text || looksLikeDescription(r.extracted_text) || isLiteReading(r.extracted_text)) && (await getAiPrivacy(env, officeId)).mode === 'strict';

  async function one(doc) {
    const base = { id: doc.id, file_name: doc.file_name, doc_type: doc.doc_type };
    // ملف متخزن على كمبيوتر المكتب — السيرفر مش شايفه
    if (String(doc.r2_key || '').startsWith('device:')) return { ...base, text: '', error: 'متخزن على كمبيوتر المكتب — السيرفر مش بيقدر يقراه' };
    // نص متخزن قديم كان «وصف للصورة» مش نص المحضر → بنعيد القراية، ولو فشلت بنمسحه
    const badCache = doc.extracted_text && looksLikeDescription(doc.extracted_text);
    // قراءة قديمة بالنموذج الخفيف → نجرب Flash (الأدق)؛ لو حصته لسه خلصانة نستخدم القديمة من غير ما نستهلك Lite تاني
    if (doc.extracted_text && !badCache && isLiteReading(doc.extracted_text) && !strict) {
      const better = await extractOne(env, doc, { strict, noLite: true }).catch(() => ({}));
      if (better.text) {
        await env.DB.prepare(`UPDATE documents SET extracted_text = ? WHERE id = ? AND office_id = ?`).bind(better.text, doc.id, officeId).run().catch(() => {});
        return { ...base, text: better.text, method: better.method };
      }
      return { ...base, text: doc.extracted_text, cached: true };
    }
    if (doc.extracted_text && !badCache) return { ...base, text: doc.extracted_text, cached: true };
    try {
      const { text, error, method } = await extractOne(env, doc, { strict });
      if (!text && badCache) {
        await env.DB.prepare(`UPDATE documents SET extracted_text = NULL WHERE id = ? AND office_id = ?`).bind(doc.id, officeId).run().catch(() => {});
      }
      if (text) {
        try {
          await env.DB.prepare(`UPDATE documents SET extracted_text = ? WHERE id = ? AND office_id = ?`)
            .bind(text, doc.id, officeId).run();
        } catch { /* العمود مش موجود — عادي */ }
      }
      return { ...base, text, error, method };
    } catch (e) {
      console.warn('doc extract failed:', doc.id, e.message);
      return { ...base, text: '', error: e.message };
    }
  }
  // 3 ملفات في نفس الوقت (القراءة بالـ OCR بطيئة) مع الحفاظ على الترتيب
  const out = [];
  for (let i = 0; i < rows.length; i += 3) out.push(...await Promise.all(rows.slice(i, i + 3).map(one)));
  return out;
}
