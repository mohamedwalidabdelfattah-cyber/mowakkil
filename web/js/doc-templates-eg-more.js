// web/js/doc-templates-eg-more.js
// باقي مكتبة الصيغ المصرية (الدفعات 2–4) بأقسامها. بتتضاف على doc-templates-eg.js.
import { CLAIMS, APPEALS, EXECUTION } from './doc-templates-eg-pack1.js';
import { NOTICES, CRIMINAL, MEMOS, ADMIN, FAMILY } from './doc-templates-eg-pack2.js';
import { CONTRACTS, REALESTATE, COMPANIES, LABOR, POA, ACKS_MORE, COURT_MORE } from './doc-templates-eg-pack3.js';

// الأقسام الجديدة (الأقسام القديمة: عقود، إنذارات، أوراق المحكمة، إقرارات ومخالصات، أحوال شخصية)
export const CATEGORIES_EG_MORE = [
  { id: 'claims', label: 'دعاوى مدنية', icon: '🏛️' },
  { id: 'appeals', label: 'طعون وتظلمات', icon: '📤' },
  { id: 'execution', label: 'تنفيذ وحجز', icon: '🔨' },
  { id: 'criminal', label: 'جنح وبلاغات', icon: '🚨' },
  { id: 'memos', label: 'مذكرات ودفوع', icon: '🗂️' },
  { id: 'admin', label: 'مجلس الدولة', icon: '🏢' },
  { id: 'realestate', label: 'عقارات', icon: '🏠' },
  { id: 'companies', label: 'شركات وتجارة', icon: '💼' },
  { id: 'labor', label: 'عمل وعمال', icon: '👷' },
  { id: 'poa', label: 'توكيلات', icon: '🖋️' },
];

export const TEMPLATES_EG_MORE = [
  ...CLAIMS, ...APPEALS, ...EXECUTION,
  ...NOTICES, ...CRIMINAL, ...MEMOS, ...ADMIN, ...FAMILY,
  ...CONTRACTS, ...REALESTATE, ...COMPANIES, ...LABOR, ...POA, ...ACKS_MORE, ...COURT_MORE,
];
