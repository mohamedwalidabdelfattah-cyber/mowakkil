// web/js/pro-slider.js — سلايدر تعريفي أعلى لوحة التحكم (سحب طبيعي بالإصبع)
import { canView } from './access.js';

const SLIDES = [
 {
  "view": "search",
  "title": "المساعد القانوني الذكي",
  "text": "اسأل بالعامية، وحلّل عقد أو قضية وطلّع المخاطر والدفوع.",
  "cta": "جرّب المساعد",
  "art": "<img class=\"ps-art\" src=\"/assets/art/ai.svg\" alt=\"\" width=\"150\" height=\"113\">"
 },
 {
  "view": "agenda",
  "title": "جلساتك ومواعيدك في أجندة واحدة",
  "text": "جلسة، مهمة، موعد طعن — كل نوع بلونه وتذكير قبل ميعاده.",
  "cta": "افتح الأجندة",
  "art": "<img class=\"ps-art\" src=\"/assets/art/calendar.svg\" alt=\"\" width=\"150\" height=\"113\">"
 },
 {
  "view": "fees",
  "title": "تابع أتعابك من غير ورق",
  "text": "المستحق والمتحصّل والمتبقي على كل موكل في شاشة واحدة.",
  "cta": "التحصيل",
  "art": "<img class=\"ps-art\" src=\"/assets/art/money.svg\" alt=\"\" width=\"150\" height=\"113\">"
 },
 {
  "view": "library",
  "title": "المكتبة القانونية",
  "text": "القوانين مادة مادة، ومبادئ النقض، وبحث بالمعنى.",
  "cta": "افتح المكتبة",
  "art": "<img class=\"ps-art\" src=\"/assets/art/books.svg\" alt=\"\" width=\"150\" height=\"113\">"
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
  // يتحرك لوحده بس وهو ظاهر على الشاشة ومفيش حد بيقلّب الصفحة
  let seen = false, scrolledAt = 0;
  new IntersectionObserver(([e]) => { seen = e.intersectionRatio > 0.6; }, { threshold: [0, 0.6, 1] }).observe(slot);
  const onScroll = () => { scrolledAt = Date.now(); };
  window.addEventListener('scroll', onScroll, { passive: true });
  const timer = setInterval(() => {
    if (!track.isConnected) { window.removeEventListener('scroll', onScroll); return clearInterval(timer); }
    if (seen && !held && !document.hidden && Date.now() - scrolledAt > 3000) go((cur + 1) % slides.length);
  }, 6000);
}
