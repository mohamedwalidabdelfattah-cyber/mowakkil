// web/js/pro-slider.js — سلايدر تعريفي أعلى لوحة التحكم (سحب طبيعي بالإصبع)
import { canView } from './access.js';

const SLIDES = [
 {
  "view": "search",
  "title": "المساعد القانوني الذكي",
  "text": "اسأل بالعامية، وحلّل عقد أو قضية وطلّع المخاطر والدفوع.",
  "cta": "جرّب المساعد",
  "art": "<svg class=\"ps-art\" viewBox=\"0 0 112 112\" fill=\"none\" aria-hidden=\"true\"><circle cx=\"56\" cy=\"56\" r=\"54\" stroke=\"#E8CC72\" stroke-opacity=\".3\" stroke-dasharray=\"2 7\"/><circle cx=\"56\" cy=\"56\" r=\"40\" fill=\"#fff\" fill-opacity=\".07\" stroke=\"#E8CC72\" stroke-opacity=\".45\"/><g transform=\"translate(32 32) scale(2)\" stroke=\"#F6E3A1\" stroke-width=\"1.3\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z\"/><path d=\"M5 3v4\"/><path d=\"M3 5h4\"/></g><circle cx=\"96\" cy=\"30\" r=\"4\" fill=\"#E8CC72\"/><circle cx=\"16\" cy=\"84\" r=\"3\" fill=\"#8FA8FF\"/></svg>"
 },
 {
  "view": "agenda",
  "title": "جلساتك ومواعيدك في أجندة واحدة",
  "text": "جلسة، مهمة، موعد طعن — كل نوع بلونه وتذكير قبل ميعاده.",
  "cta": "افتح الأجندة",
  "art": "<svg class=\"ps-art\" viewBox=\"0 0 112 112\" fill=\"none\" aria-hidden=\"true\"><circle cx=\"56\" cy=\"56\" r=\"54\" stroke=\"#E8CC72\" stroke-opacity=\".3\" stroke-dasharray=\"2 7\"/><circle cx=\"56\" cy=\"56\" r=\"40\" fill=\"#fff\" fill-opacity=\".07\" stroke=\"#E8CC72\" stroke-opacity=\".45\"/><g transform=\"translate(32 32) scale(2)\" stroke=\"#F6E3A1\" stroke-width=\"1.3\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect width=\"18\" height=\"18\" x=\"3\" y=\"4\" rx=\"2\"/><path d=\"M16 2v4\"/><path d=\"M8 2v4\"/><path d=\"M3 10h18\"/></g><circle cx=\"96\" cy=\"30\" r=\"4\" fill=\"#E8CC72\"/><circle cx=\"16\" cy=\"84\" r=\"3\" fill=\"#8FA8FF\"/></svg>"
 },
 {
  "view": "fees",
  "title": "تابع أتعابك من غير ورق",
  "text": "المستحق والمتحصّل والمتبقي على كل موكل في شاشة واحدة.",
  "cta": "التحصيل",
  "art": "<svg class=\"ps-art\" viewBox=\"0 0 112 112\" fill=\"none\" aria-hidden=\"true\"><circle cx=\"56\" cy=\"56\" r=\"54\" stroke=\"#E8CC72\" stroke-opacity=\".3\" stroke-dasharray=\"2 7\"/><circle cx=\"56\" cy=\"56\" r=\"40\" fill=\"#fff\" fill-opacity=\".07\" stroke=\"#E8CC72\" stroke-opacity=\".45\"/><g transform=\"translate(32 32) scale(2)\" stroke=\"#F6E3A1\" stroke-width=\"1.3\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect width=\"20\" height=\"12\" x=\"2\" y=\"6\" rx=\"2\"/><circle cx=\"12\" cy=\"12\" r=\"2\"/><path d=\"M6 12h.01M18 12h.01\"/></g><circle cx=\"96\" cy=\"30\" r=\"4\" fill=\"#E8CC72\"/><circle cx=\"16\" cy=\"84\" r=\"3\" fill=\"#8FA8FF\"/></svg>"
 },
 {
  "view": "library",
  "title": "المكتبة القانونية",
  "text": "القوانين مادة مادة، ومبادئ النقض، وبحث بالمعنى.",
  "cta": "افتح المكتبة",
  "art": "<svg class=\"ps-art\" viewBox=\"0 0 112 112\" fill=\"none\" aria-hidden=\"true\"><circle cx=\"56\" cy=\"56\" r=\"54\" stroke=\"#E8CC72\" stroke-opacity=\".3\" stroke-dasharray=\"2 7\"/><circle cx=\"56\" cy=\"56\" r=\"40\" fill=\"#fff\" fill-opacity=\".07\" stroke=\"#E8CC72\" stroke-opacity=\".45\"/><g transform=\"translate(32 32) scale(2)\" stroke=\"#F6E3A1\" stroke-width=\"1.3\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20\"/></g><circle cx=\"96\" cy=\"30\" r=\"4\" fill=\"#E8CC72\"/><circle cx=\"16\" cy=\"84\" r=\"3\" fill=\"#8FA8FF\"/></svg>"
 }
];

export function mountProSlider(slot) {
  if (!slot) return;
  const items = SLIDES.filter(s => canView(s.view));
  if (!items.length) return;
  slot.innerHTML = `<div class="pro-slider" aria-roledescription="carousel">
    <div class="ps-track">${items.map(s => `<div class="ps-slide"><div class="ps-text"><h4>${s.title}</h4><p>${s.text}</p><button type="button" data-ps="${s.view}">${s.cta}</button></div>${s.art}</div>`).join('')}</div>
    <div class="ps-dots">${items.map((s, i) => `<button type="button" class="${i ? '' : 'on'}" aria-label="${s.title}"></button>`).join('')}</div>
  </div>`;
  const track = slot.querySelector('.ps-track');
  const slides = [...track.children];
  const dots = [...slot.querySelectorAll('.ps-dots button')];
  let cur = 0, held = false;
  const go = (i) => {
    const delta = slides[i].getBoundingClientRect().right - track.getBoundingClientRect().right;
    track.scrollBy({ left: delta, behavior: 'smooth' });
  };
  const mark = (i) => { cur = i; dots.forEach((d, k) => d.classList.toggle('on', k === i)); };
  dots.forEach((d, i) => d.addEventListener('click', () => go(i)));
  track.addEventListener('scroll', () => {
    const i = Math.round(Math.abs(track.scrollLeft) / (track.clientWidth + 12));
    if (i !== cur && slides[i]) mark(i);
  }, { passive: true });
  ['pointerdown', 'mouseenter', 'focusin'].forEach(e => slot.addEventListener(e, () => { held = true; }, { passive: true }));
  ['pointerup', 'pointercancel', 'mouseleave', 'focusout', 'touchend'].forEach(e => slot.addEventListener(e, () => { held = false; }, { passive: true }));
  slot.querySelectorAll('[data-ps]').forEach(b => b.addEventListener('click', async () => {
    const { showView } = await import('./router.js');
    showView(b.dataset.ps);
  }));
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || items.length < 2) return;
  const timer = setInterval(() => {
    if (!track.isConnected) return clearInterval(timer);
    if (!held && !document.hidden) go((cur + 1) % slides.length);
  }, 6000);
}
