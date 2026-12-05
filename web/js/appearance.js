// web/js/appearance.js
// المظهر على الجهاز ده: نهاري / ليلي / تلقائي (حسب الجهاز) + حجم الخط.
// بيتحفظ في الجهاز (كل محامي يختار اللي يريّحه) — أول تطبيق بيحصل في <head> في index.html قبل الرسم.

import { applyChartColors } from './chart-theme.js';

const K_THEME = 'mowakkil_theme';
const K_FONT = 'mowakkil_font';
const THEMES = ['light', 'dark', 'auto'];
const FONTS = ['small', 'medium', 'large'];

let appMode = false; // الليلي للتطبيق بس — اللاندنج والدخول نهاري
const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function read(k, list, def) {
  try { const v = localStorage.getItem(k); return list.includes(v) ? v : def; } catch { return def; }
}

export function getAppearance() {
  return { theme: read(K_THEME, THEMES, 'light'), font: read(K_FONT, FONTS, 'medium') };
}

export function resolvedTheme() {
  const { theme } = getAppearance();
  if (theme === 'auto') return mq?.matches ? 'dark' : 'light';
  return theme;
}

export function applyAppearance(inApp = appMode) {
  appMode = inApp;
  const root = document.documentElement;
  const dark = inApp && resolvedTheme() === 'dark';
  root.setAttribute('data-theme', dark ? 'dark' : 'light');
  root.setAttribute('data-fs', getAppearance().font);
  // لون شريط المتصفح/الحالة في الموبايل
  applyChartColors();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#070B15' : '#070C18');
}

export function setAppearance({ theme, font } = {}) {
  try {
    if (THEMES.includes(theme)) localStorage.setItem(K_THEME, theme);
    if (FONTS.includes(font)) localStorage.setItem(K_FONT, font);
  } catch {}
  const before = document.documentElement.getAttribute('data-theme');
  applyAppearance();
  if (document.documentElement.getAttribute('data-theme') !== before) {
    document.dispatchEvent(new CustomEvent('mowakkil:theme-changed'));
  }
}

// زرار الشريط العلوي: يقلب بين نهاري وليلي (لو كان "تلقائي" بيثبت على عكس الحالي)
export function toggleTheme() {
  const next = resolvedTheme() === 'dark' ? 'light' : 'dark';
  setAppearance({ theme: next });
  return next;
}
export function initThemeButton() {
  const btn = document.getElementById('theme-btn');
  if (!btn || btn.dataset.bound) return;
  btn.dataset.bound = '1';
  const label = () => {
    const t = resolvedTheme() === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي';
    btn.title = t; btn.setAttribute('aria-label', t);
  };
  label();
  btn.addEventListener('click', () => {
    toggleTheme(); label();
    // لو تبويب المظهر مفتوح يتحدث
    document.querySelectorAll('[data-theme-opt]').forEach(b => {
      const on = b.getAttribute('data-theme-opt') === getAppearance().theme;
      b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on));
    });
  });
  mq?.addEventListener?.('change', label);
}

// "تلقائي": لو الجهاز اتحوّل ليلي/نهاري والتطبيق مفتوح
mq?.addEventListener?.('change', () => { if (getAppearance().theme === 'auto') applyAppearance(); });
