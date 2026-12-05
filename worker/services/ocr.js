// worker/services/ocr.js
// قراءة ملفات القضية بأقوى طريقة متاحة: Gemini بيقرا الـ PDF كامل (حتى لو ممسوح ضوئياً) والصور
// (موبايل، خط إيد، أختام) ويطلّع النص العربي حرفياً. لو Gemini مش متاح → Workers AI toMarkdown.
//
// الخصوصية: بيتنادى بس في الوضع «المتوازن». في الوضع «السري» الملفات مابتطلعش برا Cloudflare.

import { getModels, DEFAULT_MODELS } from './model-discovery.js';
import { secret } from './llm.js';

export const MAX_OCR_FILE_BYTES = 15 * 1024 * 1024;
const GEMINI_URL = m => `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`;

const OCR_PROMPT = `أنت ناسخ مستندات قانونية مصرية دقيق. انسخ كل النص الموجود في الملف/الصور المرفقة **حرفياً** وبنفس ترتيب القراءة (من اليمين للشمال، ومن فوق لتحت).
قواعد:
- انسخ كل حاجة: الترويسة، اسم المحكمة، رقم الدعوى والسنة، التواريخ، الأسماء، المبالغ، المنطوق، الهوامش، التأشيرات.
- الأرقام زي ما هي (لو مكتوبة بالهندي حولها لأرقام عادية 0-9).
- خط الإيد: انسخه، ولو كلمة مش واضحة اكتب [غير مقروء].
- الأختام والتوقيعات: اكتب [ختم: النص اللي فيه] أو [توقيع].
- الجداول: كل صف في سطر والخلايا مفصولة بـ « | ».
- لو فيه أكتر من صفحة أو صورة: قبل كل واحدة اكتب سطر «--- صفحة N ---».
- ممنوع تلخص أو تشرح أو تصحح أو تضيف أي كلام من عندك. النص بس.`;

function toBase64(bytes) {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

export const ocrAvailable = env => secret(env, 'GEMINI_API_KEY').length >= 20;

/**
 * يقرا ملف PDF أو مجموعة صور مرة واحدة بـ Gemini.
 * @param {Array<{bytes: Uint8Array, mime: string, name?: string}>} parts
 * @returns {Promise<{text: string, model: string}>}
 */
export async function geminiOcr(env, parts, { noLite = false } = {}) {
  if (!ocrAvailable(env)) throw new Error('مفتاح Gemini مش متحط');
  const models = await getModels(env).catch(() => null);
  // Flash الأول (الأقوى في القراءة)، وبعده Lite لو الحصة خلصت
  // كل نموذج Gemini ليه حصة مجانية لوحده: لو حصة Flash خلصت (الشات والتحليل بيستهلكوها) نقرا بـ Lite
  const all = [...new Set([...(models?.gemini || []), ...DEFAULT_MODELS.gemini])];
  const list = [...all.filter(m => !/lite/i.test(m)).slice(0, 2), ...(noLite ? [] : all.filter(m => /lite/i.test(m)).slice(0, 2))];
  const contents = [{
    role: 'user',
    parts: [{ text: OCR_PROMPT }, ...parts.map(p => ({ inline_data: { mime_type: p.mime, data: toBase64(p.bytes) } }))],
  }];
  // النسخ مش محتاج «تفكير» — بيبطّأ القراءة جداً (Gemini 3: thinkingLevel، و2.5: thinkingBudget)
  // أسماء زي flash-latest مش بتقول النسخة → نجرب الصيغتين، وآخر حل من غير إعداد
  const thinkingOptions = model => /gemini-2\./.test(model)
    ? [{ thinkingBudget: 0 }, null]
    : [{ thinkingLevel: 'minimal' }, { thinkingBudget: 0 }, null];
  const call = (model, thinkingConfig) => fetch(GEMINI_URL(model), {
    method: 'POST',
    headers: { 'x-goog-api-key': secret(env, 'GEMINI_API_KEY'), 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents, generationConfig: { temperature: 0, maxOutputTokens: 65536, ...(thinkingConfig ? { thinkingConfig } : {}) } }),
    signal: AbortSignal.timeout(110000),
  });
  let lastErr;
  for (const model of list) {
    try {
      let res;
      for (const opt of thinkingOptions(model)) {
        res = await call(model, opt);
        if (res.status !== 400) break;
        const t = await res.text().catch(() => '');
        // نموذج مش بيقبل إعداد التفكير ده → الصيغة اللي بعدها
        if (!/thinking/i.test(t)) { res = { ok: false, status: 400, text: async () => t }; break; }
      }
      if (!res.ok) { lastErr = new Error(`gemini/${model} ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}`); console.warn("ocr model failed:", lastErr.message); continue; }
      const data = await res.json();
      const text = (data.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('').trim();
      if (text.replace(/\s/g, '').length < 10) { lastErr = new Error(`gemini/${model}: رد فاضي (${data.candidates?.[0]?.finishReason || data.promptFeedback?.blockReason || '؟'})`); continue; }
      // Lite أضعف في خط الإيد والأرقام الباهتة (قرا 2026 كـ 2016) → تنبيه في أول النص، وبيتعاد بـ Flash بعدين
      return { text: /lite/i.test(model) ? `${LITE_NOTE}\n${text}` : text, model };
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('تعذر القراءة');
}

export const LITE_NOTE = '[قراءة بالنموذج الخفيف — الأسماء والأرقام والتواريخ محتاجة مراجعة على الأصل]';
export const isLiteReading = t => String(t || '').startsWith(LITE_NOTE);

/** Workers AI toMarkdown (احتياطي، وفي الوضع السري) */
export async function cfToMarkdown(env, { bytes, mime, name }) {
  if (!env.AI?.toMarkdown) throw new Error('خدمة استخراج النص مش متاحة');
  const [res] = await env.AI.toMarkdown([{ name: name || 'file', blob: new Blob([bytes], { type: mime }) }]);
  if (!res || res.format === 'error') throw new Error(res?.error || 'تعذر استخراج النص');
  // toMarkdown بيحط بيانات الملف (Metadata) وعناوين الصفحات حتى لو مفيش نص — نشيلها
  return String(res.data || '')
    .replace(/^## Metadata[\s\S]*?(?=^## |\s*$(?![\s\S]))/m, '')
    .split('\n')
    .filter(l => !/^#{1,4}\s*(?:Contents|Page \d+|[^\n]*\.(?:pdf|jpe?g|png|webp|heic|docx?))\s*$/i.test(l.trim()))
    .join('\n').trim();
}

const meaningful = t => String(t || '').replace(/[\s\-—|#*_>`]/g, '').length;

// toMarkdown مع الصور بيرجع «وصف للصورة» بالإنجليزي (ورقة على سجادة حمرا فيها ختم…) مش نص المحضر —
// والتحليل بيبني عليه وقائع وتواريخ من الخيال. أي نص من ده مرفوض كقراءة لمستند.
export function looksLikeDescription(t) {
  const s = String(t || '');
  const ar = (s.match(/[؀-ۿ]/g) || []).length;
  const lat = (s.match(/[A-Za-z]/g) || []).length;
  if (lat > ar && /\b(image|photo(graph)?|document|picture|description|overview|appears|resting|background|stamp)\b/i.test(s)) return true;
  return /^#*\s*(image description|document overview|overview)\b/im.test(s) && lat > ar * 0.5;
}


/**
 * أقوى قراءة متاحة لملف واحد (PDF/صورة/Word).
 * @param {{ strict?: boolean }} opts strict = الوضع السري (من غير Gemini)
 * @returns {Promise<{text: string, method: string}>}
 */
export async function readFileText(env, { bytes, mime, name }, { strict = false, noLite = false } = {}) {
  const isImage = mime.startsWith('image/');
  const isPdf = mime === 'application/pdf';
  // Word/Excel/HTML: النص موجود في الملف نفسه → toMarkdown كفاية ومجاني
  if (!isImage && !isPdf) {
    return { text: await cfToMarkdown(env, { bytes, mime, name }), method: 'markdown' };
  }
  let geminiErr = null;
  if (!strict && ocrAvailable(env)) {
    try {
      const { text, model } = await geminiOcr(env, [{ bytes, mime, name }], { noLite });
      if (!looksLikeDescription(text)) return { text, method: model };
      geminiErr = new Error('Gemini رجّع وصف مش نص');
    } catch (e) {
      geminiErr = e;
      console.warn('gemini ocr failed, falling back:', e.message);
    }
  }
  // الصور: ممنوع toMarkdown (بيوصف الصورة بدل ما يقراها) ونماذج الرؤية التانية بتألّف نص مش موجود —
  // Gemini بس، ولو مقدرش نقول كده بوضوح بدل ما نبني تحليل على كلام غلط
  if (isImage) {
    if (strict) throw new Error('الوضع السري مبيقراش الصور (القراءة الدقيقة محتاجة Gemini) — الصق النص أو غيّر الخصوصية للوضع المتوازن');
    const busy = /429|quota|RESOURCE_EXHAUSTED/i.test(String(geminiErr?.message));
    throw new Error(busy
      ? 'حصة قراءة الصور خلصت دلوقتي — جرّب تاني بعد شوية (أو بكره)، أو الصق نص المحضر'
      : 'مقدرناش نقرا الصورة — صوّرها تاني بإضاءة أوضح ومن غير ميل، أو الصق النص');
  }
  const text = await cfToMarkdown(env, { bytes, mime, name });
  if (meaningful(text) < 20 || looksLikeDescription(text)) throw new Error('الملف ممسوح ضوئياً ومقدرناش نقراه — جرّب تاني بعد شوية أو ارفعه صور');
  return { text, method: 'markdown' };
}
