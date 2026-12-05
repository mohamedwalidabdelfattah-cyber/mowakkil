// web/js/chart-theme.js
// إعدادات موحدة لكل الرسوم البيانية (Chart.js) بهوية مُوكِّل

export const PALETTE = {
  navy: '#0B1222',
  navy2: '#2A3654',
  gold: '#D4AF37',
  gold2: '#E8CC72',
  slate: '#98A2B3',
  success: '#12B76A',
  danger: '#F04438',
  warning: '#F79009',
  info: '#2E90FA',
};
// ترتيب الألوان للفئات (doughnut / bar متعدد)
export const SERIES = ['#0B1222', '#D4AF37', '#2A3654', '#E8CC72', '#667085', '#A8841F', '#98A2B3', '#475467'];
const LIGHT_SERIES = [...SERIES];
// في الوضع الليلي الكحلي الغامق مش بيبان على الخلفية — درجات أفتح من نفس العيلة
const DARK_SERIES = ['#6F8FD0', '#D4AF37', '#9DB2DD', '#E8CC72', '#98A2B6', '#A8841F', '#5B6B8C', '#C3CAD9'];

const isDark = () => document.documentElement.getAttribute('data-theme') === 'dark';

export function applyChartTheme() {
  const C = window.Chart;
  if (!C) return;
  if (C.__mowakkilThemed) { applyChartColors(); return; }
  C.__mowakkilThemed = true;
  const d = C.defaults;
  d.font.family = "'IBM Plex Sans Arabic', 'Segoe UI', system-ui, sans-serif";
  d.font.size = 12;
  d.maintainAspectRatio = false;
  d.responsive = true;
  // ⚠️ متستبدلش الكائن كله: Chart.js بيبني إعدادات الحركة من مفاتيحه (type/fn/from/to…)،
  // ولو اتمسحت، حركة الألوان بتضرب خطأ "this._fn is not a function" وبتوقف رسم كل الرسوم
  // لحد ريفريش (ده اللي كان بيخفي رسوم الرئيسية بعد الرجوع من أي صفحة)
  d.animation.duration = 500;
  d.animation.easing = 'easeOutQuart';
  // حماية زيادة: أي حركة مالهاش طريقة معروفة تقفز للقيمة النهائية بدل ما توقف الرسم كله
  const A = C.Animation?.prototype;
  if (A && !A.__mowakkilSafe) {
    const tick = A.tick;
    A.tick = function (date) {
      if (typeof this._fn !== 'function') this._fn = (from, to) => to;
      return tick.call(this, date);
    };
    A.__mowakkilSafe = true;
  }
  d.locale = 'ar-EG';

  const p = d.plugins;
  p.legend.position = 'bottom';
  p.legend.rtl = true;
  p.legend.labels.usePointStyle = true;
  p.legend.labels.pointStyle = 'circle';
  p.legend.labels.boxWidth = 8;
  p.legend.labels.boxHeight = 8;
  p.legend.labels.padding = 16;
  p.legend.labels.font = { size: 12, weight: '500' };

  Object.assign(p.tooltip, {
    rtl: true,
    textDirection: 'rtl',
    backgroundColor: '#0B1222',
    borderColor: 'rgba(212,175,55,.45)',
    borderWidth: 1,
    titleColor: '#E8CC72',
    bodyColor: '#E4E7EC',
    titleFont: { weight: '600', size: 12.5 },
    bodyFont: { size: 12.5 },
    padding: 12,
    cornerRadius: 10,
    displayColors: true,
    boxPadding: 6,
    usePointStyle: true,
  });

  d.elements.line.tension = 0.35;
  d.elements.line.borderWidth = 2.5;
  d.elements.point.radius = 0;
  d.elements.point.hoverRadius = 5;
  d.elements.point.hitRadius = 12;
  d.elements.bar.borderRadius = 6;
  d.elements.bar.borderSkipped = false;
  d.elements.arc.borderWidth = 2;

  // محاور هادية
  for (const type of ['category', 'linear']) {
    const s = d.scales?.[type];
    if (!s) continue;
    s.grid = { ...(s.grid || {}), drawTicks: false };
    s.border = { ...(s.border || {}), display: false };
    s.ticks = { ...(s.ticks || {}), padding: 8 };
  }
  applyChartColors();
}

// الألوان حسب الوضع (نهاري/ليلي) — بتتنادى تاني لما المستخدم يغيّر الوضع، والرسوم الجاية تاخدها
export function applyChartColors() {
  const C = window.Chart;
  const dark = isDark();
  SERIES.splice(0, SERIES.length, ...(dark ? DARK_SERIES : LIGHT_SERIES));
  PALETTE.navy = dark ? '#6F8FD0' : '#0B1222';
  PALETTE.navy2 = dark ? '#9DB2DD' : '#2A3654';
  if (!C) return;
  const d = C.defaults;
  d.color = dark ? '#98A2B6' : '#667085';
  d.borderColor = dark ? '#243049' : '#EAECF0';
  if (d.plugins?.legend?.labels) d.plugins.legend.labels.color = dark ? '#CDD4E0' : '#344054';
  if (d.elements?.arc) d.elements.arc.borderColor = dark ? '#111827' : '#FFFFFF';
  for (const type of ['category', 'linear']) {
    const s = d.scales?.[type];
    if (!s) continue;
    s.grid = { ...(s.grid || {}), color: dark ? '#1E2840' : '#F2F4F7' };
    s.ticks = { ...(s.ticks || {}), color: dark ? '#6E7991' : '#98A2B3' };
  }
}

// تدرج لوني لمساحة تحت الخط
export function areaGradient(ctx, color = '#D4AF37') {
  const g = ctx.createLinearGradient(0, 0, 0, ctx.canvas.clientHeight || 300);
  g.addColorStop(0, color + '33');
  g.addColorStop(1, color + '00');
  return g;
}
