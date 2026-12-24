// web/js/first-run.js — «أول دخول»: مكتب لسه ماسجلش ولا قضية.
// الرئيسية بتعرف ده من /api/office/onboarding. طول ما هو كده: خطوات البداية فوق،
// وشريط «هل تعلم؟» وفقاعة «أول مرة هنا؟» مابيظهروش لوحدهم (زرار «شرح» شغال عادي).
// أول ما المكتب يسجل قضية بيرجع كل حاجة زي ما هي. المكاتب اللي عندها قضايا مش بتتأثر.
const KEY = 'mowakkil_first_run';

export function isFirstRun() {
  try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; }
}

export function setFirstRun(on) {
  const was = isFirstRun();
  try { on ? sessionStorage.setItem(KEY, '1') : sessionStorage.removeItem(KEY); } catch {}
  if (was !== !!on) document.dispatchEvent(new CustomEvent('mowakkil:first-run', { detail: { on: !!on } }));
}
