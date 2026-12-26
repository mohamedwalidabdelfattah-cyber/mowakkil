// web/js/drawer.js
// القائمة الجانبية

import { showView, getCurrentView } from './router.js';
import { getRoleFromToken, getNameFromToken, hasFeature } from './api.js';
import { canView, getAccessState } from './access.js';
import { icon } from './icons.js';
import { menuLabel } from './org.js';

// نفس مجموعة الأيقونات الخطية في كل التطبيق (web/js/icons.js)
const ICONS = Object.fromEntries(
  ['home', 'briefcase', 'users', 'calendar', 'banknote', 'check', 'gavel', 'wallet', 'chart', 'calculator', 'scale', 'shield', 'settings', 'gem', 'user', 'book', 'clock', 'file', 'printer', 'clipboard']
    .map(n => [n, icon(n)]));

// نفس المجموعات والترتيب بتوع قائمة «المزيد» في الموبايل (web/js/main.js)
const G_WORK = 'العمل اليومي', G_MONEY = 'المالية والتقارير', G_ACCOUNT = 'الحساب';
const MENU = [
  { group: G_WORK, id: 'dashboard', icon: ICONS.home, label: 'لوحة التحكم' },
  {
    group: G_WORK, id: 'cases', icon: ICONS.briefcase, label: 'القضايا',
    sub: [
      { id: 'cases',       label: 'كل القضايا' },
      { id: 'cases-open',  label: 'مفتوحة' },
      { id: 'cases-arch',  label: 'مؤرشفة' },
    ],
  },
  { group: G_WORK, id: 'clients', icon: ICONS.users, label: 'الموكلون' },
  { group: G_WORK, id: 'agenda',  icon: ICONS.calendar, label: 'الأجندة' },
  { group: G_WORK, id: 'roll',    icon: ICONS.printer, label: 'رول الجلسات' },
  { group: G_WORK, id: 'tasks',   icon: ICONS.check, label: 'المهام' },
  { group: G_WORK, id: 'judgments', icon: ICONS.gavel, label: 'الأحكام ومواعيد الطعن' },
  { group: G_WORK, id: 'limitations', icon: ICONS.clock, label: 'حاسبة التقادم' },
  { group: G_WORK, id: 'papers', icon: ICONS.file, label: 'التوكيلات والتنفيذ' },
  { group: G_WORK, id: 'lawyers', icon: ICONS.gavel, label: 'المحامون' },
  { group: G_WORK, id: 'contracts', icon: ICONS.file, label: 'العقود' }, // للشركات بس (access.js)
  { group: G_WORK, id: 'requests', icon: ICONS.inbox, label: 'طلبات الإدارات' }, // للشركات بس (access.js)
  { group: G_WORK, id: 'realestate', icon: ICONS.building, label: 'المشروعات والوحدات' }, // شركات العقارات بس (access.js)
  { group: G_WORK, id: 'counsel', icon: ICONS.briefcase, label: 'المحامون الخارجيون' }, // للشركات بس (access.js)
  { group: G_WORK, id: 'lreport', icon: ICONS.chart || ICONS.briefcase, label: 'تقرير الإدارة القانونية' }, // للشركات بس (access.js)
  { group: G_WORK, id: 'templates', icon: ICONS.clipboard, label: 'الصيغ' },
  { group: G_WORK, id: 'search',  icon: ICONS.scale, label: 'البحث القانوني' },
  { group: G_WORK, id: 'library', icon: ICONS.book, label: 'المكتبة القانونية' },
  {
    group: G_MONEY, id: 'fees', icon: ICONS.banknote, label: 'التحصيل',
    sub: [
      { id: 'fees',         label: 'كل الأتعاب' },
      { id: 'fees-pending', label: 'مستحق' },
      { id: 'fees-late',    label: 'متأخر' },
    ],
  },
  {
    group: G_MONEY, id: 'money', icon: ICONS.wallet, label: 'الإدارة المالية',
    sub: [
      { id: 'money',              label: 'اللوحة المالية' },
      { id: 'money-expenses',     label: 'المصاريف' },
      { id: 'money-income',       label: 'الإيرادات' },
      { id: 'money-reports',      label: 'التقارير' },
      { id: 'money-invoices',     label: 'الفواتير' },
      { id: 'money-profit',       label: 'ربحية القضايا والمحامين' },
      { id: 'accounting-journal', label: 'دفتر اليومية' },
      { id: 'accounting-accounts',label: 'دليل الحسابات' },
      { id: 'accounting-pl',      label: 'قائمة الدخل' },
      { id: 'accounting-bs',      label: 'المركز المالي' },
    ],
  },
  { group: G_MONEY, id: 'reports', icon: ICONS.chart, label: 'تقارير القضايا' },
  { group: G_MONEY, id: 'calc',    icon: ICONS.calculator, label: 'حاسبة الرسوم' },
  { group: G_MONEY, id: 'tools',   icon: ICONS.calculator, label: 'كل الأدوات' },
  { group: G_ACCOUNT, id: 'team', icon: ICONS.shield, label: 'الفريق والصلاحيات' },
  { group: G_ACCOUNT, id: 'settings', icon: ICONS.settings, label: 'الإعدادات' },
  { group: G_ACCOUNT, id: 'subscription', icon: ICONS.gem, label: 'اشتراكي' },
  { group: G_ACCOUNT, id: 'account', icon: ICONS.user, label: 'حسابي' },
];

let currentActiveId = null;

export function initDrawer() {
  const menuBtn = document.getElementById('menu-btn');
  const backdrop = document.getElementById('drawer-backdrop');

  menuBtn?.addEventListener('click', openDrawer);
  backdrop?.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeDrawer();
  });

  renderMenu();
  updateUserInfo();
  // الصلاحيات اتحمّلت/اتغيّرت → نعيد بناء القايمة
  document.addEventListener('mowakkil:access-changed', () => {
    renderMenu();
    updateUserInfo();
    highlightMenu(currentActiveId);
  });

  document.addEventListener('mowakkil:view-changed', (e) => {
    closeDrawer();
    highlightMenu(e.detail?.name);
  });
}

function updateUserInfo() {
  const name = getNameFromToken() || '—';
  const role = getRoleFromToken();
  const userEl = document.getElementById('drawer-user-name');
  const roleEl = document.getElementById('drawer-user-role');
  const avatarEl = document.getElementById('drawer-avatar');

  if (userEl) userEl.textContent = name;
  const acc = getAccessState();
  if (roleEl) roleEl.textContent = acc?.role_label || (role === 'admin' ? 'مالك المكتب' : 'محامي');
  if (avatarEl && name !== '—') avatarEl.textContent = name.charAt(0);
}

export function openDrawer() {
  const drawer = document.getElementById('drawer');
  const backdrop = document.getElementById('drawer-backdrop');
  if (drawer) {
    drawer.classList.add('open');
    drawer.style.right = '0';
    drawer.style.display = 'flex';
    drawer.style.zIndex = '9999';
  }
  if (backdrop) {
    backdrop.classList.add('open');
    backdrop.style.zIndex = '9998';
  }
  document.body.classList.add('drawer-open');
}

export function closeDrawer() {
  const drawer = document.getElementById('drawer');
  const backdrop = document.getElementById('drawer-backdrop');
  if (drawer) {
    drawer.classList.remove('open');
    drawer.style.right = '-340px';
  }
  if (backdrop) {
    backdrop.classList.remove('open');
  }
  document.body.classList.remove('drawer-open');
}

/**
 * أقسام القائمة اللي المستخدم يقدر يشوفها، وجوه كل قسم التابات بتاعته (sub).
 * القائمة الجانبية وقائمة «المزيد» في الموبايل الاتنين بيستخدموها — نفس الصلاحيات ونفس التابات.
 */
export function menuItems() {
  const isAdmin = getRoleFromToken() === 'admin';
  // كل قسم بيظهر حسب صلاحيات المستخدم (web/js/access.js)
  // دفتر اليومية ودليل الحسابات والقوائم المالية: للمحاسب أو لما "وضع المحاسب" يتفعّل من صفحة الإدارة المالية
  let accMode = false;
  try { accMode = localStorage.getItem('mowakkil_acc_mode') === '1'; } catch {}
  const showAccounting = hasFeature('accounting') && (accMode || getAccessState()?.role === 'accountant');
  return MENU
    .filter(item => (!item.adminOnly || isAdmin) && canView(item.id))
    .map(item => ({ ...item, label: menuLabel(item.id, item.label), sub: item.sub?.filter(s => canView(s.id) && (showAccounting || !s.id.startsWith('accounting-'))
      && (s.id !== 'money-profit' || hasFeature('accounting')) && (s.id !== 'money-invoices' || hasFeature('invoices'))) }));
}

function renderMenu() {
  const nav = document.getElementById('drawer-nav');
  if (!nav) return;
  nav.innerHTML = menuItems()
    .map((item, i, arr) => {
      const hasSub = item.sub && item.sub.length > 0;
      // عنوان المجموعة قبل أول عنصر ظاهر منها (العناصر اللي مفيش صلاحية عليها مش بتظهر)
      const head = item.group && item.group !== arr[i - 1]?.group ? `<div class="drawer-group">${item.group}</div>` : '';
      return `${head}
        <div class="drawer-section">
          <button class="drawer-item" data-menu-id="${item.id}" ${hasSub ? 'data-has-sub="1"' : ''}>
            <span class="icon">${item.icon}</span>
            <span class="label">${item.label}</span>
            ${hasSub ? `<span class="arrow">${icon('chevronLeft')}</span>` : ''}
          </button>
          ${hasSub ? `
            <div class="drawer-sub" data-sub-for="${item.id}">
              ${item.sub.map(s => `
                <button class="drawer-sub-item" data-sub-view="${s.id}">
                  ${s.label}
                </button>
              `).join('')}
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

  nav.querySelectorAll('.drawer-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.menuId;
      const hasSub = btn.dataset.hasSub === '1';

      if (hasSub) {
        const sub = nav.querySelector(`[data-sub-for="${id}"]`);
        const isOpen = sub.classList.contains('open');
        nav.querySelectorAll('.drawer-sub').forEach(s => s.classList.remove('open'));
        nav.querySelectorAll('.drawer-item').forEach(b => b.classList.remove('expanded'));
        if (!isOpen) {
          sub.classList.add('open');
          btn.classList.add('expanded');
        } else {
          showView(id === 'money' ? 'money' : id);
          closeDrawer();
        }
      } else {
        showView(id);
        closeDrawer();
      }
    });
  });

  nav.querySelectorAll('.drawer-sub-item').forEach(btn => {
    btn.addEventListener('click', () => {
      showView(btn.dataset.subView);
      closeDrawer();
    });
  });
}

function highlightMenu(name) {
  if (!name) return;
  currentActiveId = name;
  const nav = document.getElementById('drawer-nav');
  if (!nav) return;
  nav.querySelectorAll('.drawer-item, .drawer-sub-item').forEach(b => b.classList.remove('active'));
  const btn = nav.querySelector(`.drawer-item[data-menu-id="${name}"]`);
  btn?.classList.add('active');
}