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
  applyAppearance();
}

// "تلقائي": لو الجهاز اتحوّل ليلي/نهاري والتطبيق مفتوح
mq?.addEventListener?.('change', () => { if (getAppearance().theme === 'auto') applyAppearance(); });
