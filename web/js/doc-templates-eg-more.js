// web/js/doc-templates-eg-more.js
// باقي مكتبة الصيغ المصرية (الدفعات 2–7) بأقسامها. بتتضاف على doc-templates-eg.js.
import { CLAIMS, APPEALS, EXECUTION } from './doc-templates-eg-pack1.js';
import { NOTICES, CRIMINAL, MEMOS, ADMIN, FAMILY } from './doc-templates-eg-pack2.js';
import { CONTRACTS, REALESTATE, COMPANIES, LABOR, POA, ACKS_MORE, COURT_MORE } from './doc-templates-eg-pack3.js';
import { FAMILY_MORE, LABOR_MORE, CRIMINAL_MORE, APPEALS_MORE, MEMOS_MORE } from './doc-templates-eg-pack4.js';
import * as P5 from './doc-templates-eg-pack5.js';
import { PACK6 } from './doc-templates-eg-pack6.js';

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
  // الدفعتين 5 و6 (23 ديسمبر 2026): أحوال شخصية وعمل 14/2025 وإجراءات جنائية ومستهلك بسندها
  ...FAMILY_MORE, ...LABOR_MORE, ...CRIMINAL_MORE, ...APPEALS_MORE, ...MEMOS_MORE,
  ...P5.CLAIMS_MORE, ...P5.EXECUTION_MORE, ...P5.ADMIN_MORE, ...P5.CONTRACTS_MORE, ...P5.REALESTATE_MORE,
  ...P5.COMPANIES_MORE, ...P5.NOTICES_MORE, ...P5.COURT_MORE, ...P5.ACKS_MORE2, ...P5.POA_MORE,
  ...PACK6,
];
