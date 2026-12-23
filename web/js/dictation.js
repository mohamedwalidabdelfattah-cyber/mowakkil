// web/js/dictation.js — إملاء صوتي بالعربي من المتصفح نفسه (Web Speech API)
// مفيش تسجيل صوت بيتحفظ عندنا ولا بيتبعت لسيرفرنا: المتصفح بيحوّل الكلام لنص وبس.
// المتصفحات اللي مش بتدعمه (فايرفوكس مثلاً) الزرار مش بيظهر أصلاً.

const Rec = () => (typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)) || null;
export const dictationSupported = () => !!Rec();

// بيضيف النص المسموع لآخر اللي مكتوب (بمسافة)، من غير ما يمسح حاجة
export function appendDictated(current, heard) {
  const a = String(current || ''), b = String(heard || '').trim();
  if (!b) return a;
  return a && !/\s$/.test(a) ? `${a} ${b}` : a + b;
}

/**
 * يربط زرار مايك بـ textarea.
 * @returns {() => void} وقف الإملاء
 */
export function bindDictation(btn, input, { lang = 'ar-EG', onError } = {}) {
  const R = Rec();
  if (!R || !btn || !input) { if (btn) btn.style.display = 'none'; return () => {}; }
  let rec = null, base = '';
  const stop = () => { try { rec?.stop(); } catch {} };
  const setOn = on => { btn.classList.toggle('rec-on', on); btn.setAttribute('aria-pressed', on ? 'true' : 'false'); btn.title = on ? 'وقّف الإملاء' : 'إملاء بالصوت'; };
  btn.addEventListener('click', () => {
    if (rec) { stop(); return; }
    rec = new R();
    rec.lang = lang; rec.interimResults = true; rec.continuous = true;
    base = input.value;
    rec.onresult = e => {
      let finalText = '', interim = '';
      for (let i = 0; i < e.results.length; i++) {
        const t = e.results[i][0]?.transcript || '';
        if (e.results[i].isFinal) finalText += t; else interim += t;
      }
      input.value = appendDictated(base, finalText + interim);
      input.dispatchEvent(new Event('input'));
    };
    rec.onerror = e => {
      const msg = e.error === 'not-allowed' || e.error === 'service-not-allowed'
        ? 'اسمح للمتصفح يستخدم المايك' : e.error === 'no-speech' ? 'مسمعتش حاجة — جرّب تاني' : 'الإملاء وقف';
      onError?.(msg);
    };
    rec.onend = () => { rec = null; setOn(false); input.focus(); };
    try { rec.start(); setOn(true); } catch { rec = null; setOn(false); }
  });
  return stop;
}
