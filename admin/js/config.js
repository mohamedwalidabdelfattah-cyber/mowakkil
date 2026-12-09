// admin/js/config.js
// لوحة الإدارة (mowakkil-admin): تطبيق منفصل عن تطبيق العملاء
const IS_LOCAL = ['localhost', '127.0.0.1'].includes(globalThis.location?.hostname);
export const API_BASE = IS_LOCAL
  ? 'http://localhost:8787'
  : 'https://mowakkil-api.mohamed-walid-abdelfattah.workers.dev';
export const SA_TOKEN_KEY = 'mowakkil_admin_token';
