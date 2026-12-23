// web/js/ai-modes.js — أوضاع المساعد الجاهزة (الشاشة والسيرفر بيستخدموا نفس القايمة)
// كل وضع بيتبعت لنفس /api/chat (نفس الرصيد: طلب واحد = نقطة واحدة)، والسيرفر بيضيف تعليماته.
// needsCase: لازم تختار قضية من «بتسأل عن» — needsText: لازم تكتب أو ترفق نص.

export const AI_MODES = [
  { id: 'memo', icon: '📝', label: 'مذكرة دفاع', needsCase: false, needsText: false,
    prompt: 'اكتب مذكرة دفاع في القضية دي.',
    placeholder: 'طلباتك والدفوع اللي في بالك (اختياري) — أو اختار القضية من فوق' },
  { id: 'summary', icon: '📋', label: 'تلخيص القضية', needsCase: true, needsText: false,
    prompt: 'لخّص القضية دي.',
    placeholder: 'اختار القضية من فوق، وزوّد أي سؤال عايزه في الملخص (اختياري)' },
  { id: 'contract', icon: '📄', label: 'تحليل عقد', needsCase: false, needsText: true,
    prompt: 'حلّل العقد ده.',
    placeholder: 'الصق نص العقد هنا أو ارفعه من 📎' },
  { id: 'outcome', icon: '⚖️', label: 'توقع النتيجة', needsCase: false, needsText: false,
    prompt: 'إيه النتيجة المتوقعة للقضية دي؟',
    placeholder: 'اختار القضية من فوق أو اكتب الوقائع' },
  { id: 'gaps', icon: '🔍', label: 'فحص الثغرات', needsCase: false, needsText: false,
    prompt: 'افحص الثغرات في موقفنا وفي موقف الخصم.',
    placeholder: 'اختار القضية من فوق أو الصق الصحيفة/المذكرة اللي عايز تفحصها' },
  { id: 'note', icon: '🗒️', label: 'نوتة ← مستند', needsCase: false, needsText: true,
    prompt: '',
    placeholder: 'اكتب النوتة زي ما هي (أو أمليها بالمايك) وأنا أحوّلها لمستند' },
];

export const aiMode = id => AI_MODES.find(m => m.id === id) || null;

// قبل الإرسال: الوضع محتاج إيه؟ (نفس الفحص في الشاشة والسيرفر)
export function checkModeInput(mode, { text = '', hasCase = false, hasAttachment = false } = {}) {
  const m = aiMode(mode);
  if (!m) return { ok: false, error: 'الوضع ده مش موجود' };
  const t = String(text || '').trim();
  if (m.needsCase && !hasCase) return { ok: false, error: 'اختار القضية الأول من «بتسأل عن»' };
  if (m.needsText && t.length < 20 && !hasAttachment) return { ok: false, error: m.id === 'contract' ? 'الصق نص العقد أو ارفعه' : 'اكتب النوتة الأول' };
  if (!m.needsCase && !m.needsText && !hasCase && t.length < 20 && !hasAttachment) return { ok: false, error: 'اختار القضية من فوق أو اكتب الوقائع' };
  return { ok: true, mode: m };
}

// السطر الثابت اللي بيتحط في آخر أي إجابة من الأوضاع
export const MODE_FOOTER = '\n\n---\n⚠️ مسودة استرشادية من المساعد — لازم المحامي يراجعها ويتأكد من كل سند قبل استخدامها.';
