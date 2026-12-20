// رسالة خطأ الذكاء الاصطناعي اللي بتظهر للمستخدم: عربي دايماً.
// الرسايل اللي إحنا كاتبينها بالعربي (زي «الرصيد خلص») بتعدّي زي ما هي،
// أما رسايل المزوّد الخام (إنجليزي، أسماء خدمات، تفاصيل داخلية) فبتتسجل في اللوج بس.
const ARABIC = /[\u0600-\u06FF]/;

export function aiUserError(e, fallback = 'الذكاء الاصطناعي مش متاح دلوقتي — جرّب تاني بعد شوية') {
  const msg = String(e?.message || '');
  if (msg && ARABIC.test(msg) && msg.length <= 300 && !/https?:\/\/|api[_-]?key|token/i.test(msg)) return msg;
  if (/timeout|timed out|aborted/i.test(msg)) return 'الذكاء الاصطناعي اتأخر في الرد — جرّب تاني، ولو الملف كبير قسّمه';
  if (/429|rate|quota|limit/i.test(msg)) return 'الذكاء الاصطناعي عليه ضغط دلوقتي — استنى دقيقة وجرّب تاني';
  return fallback;
}
