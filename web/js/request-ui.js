// web/js/request-ui.js
// أجزاء مشتركة بين شاشة الفريق (views/requests.js) وصفحة موظف الإدارات (requests.html): المتابعة ورفع/تحميل الملفات.
import { getToken } from './api.js';
import { API_BASE } from './config.js';
import { esc, toast } from './ui.js';
import { statusOf } from './legal-requests.js';

export const fmtTs = s => {
  const d = new Date(String(s || '').replace(' ', 'T') + (String(s).includes('Z') ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? String(s || '').slice(0, 16) : `${d.toLocaleDateString('en-CA')} ${d.toTimeString().slice(0, 5)}`;
};

const ACTION = { create: 'اتقدّم الطلب', assign: 'تكليف', update: 'تعديل', file: '📎 ملف' };
export function thread(events, { requester = false } = {}) {
  return (events || []).map(e => {
    const by = e.by_name ? esc(e.by_name) : '';
    if (e.action === 'comment') {
      return `<div class="rq-msg ${e.internal ? 'internal' : ''} ${e.by_role === 'requester' ? 'them' : ''}">
        <div class="meta" style="margin:0">${e.internal ? '🔒 ملاحظة داخلية · ' : ''}${by} · ${esc(fmtTs(e.created_at))}</div>
        <div style="white-space:pre-wrap;line-height:1.7">${esc(e.note)}</div></div>`;
    }
    const label = e.action === 'status' ? `${statusOf(e.to_status).icon} ${(requester && statusOf(e.to_status).reqLabel) || statusOf(e.to_status).label}` : (ACTION[e.action] || e.action);
    return `<div class="meta" style="margin:4px 0">• ${esc(fmtTs(e.created_at))} — ${label}${e.note ? `: <span style="white-space:pre-wrap">${esc(e.note)}</span>` : ''}${by ? ' · ' + by : ''}</div>`;
  }).join('') || '<div class="meta">—</div>';
}

export async function uploadFile(id, file) {
  if (file.size > 10 * 1024 * 1024) throw new Error('الملف أكبر من 10 ميجا');
  const res = await fetch(`${API_BASE}/api/legal-requests/${id}/files?file_name=${encodeURIComponent(file.name)}`, {
    method: 'POST', headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': file.type || 'application/octet-stream' }, body: file,
  });
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || `فشل رفع الملف (${res.status})`); }
  return res.json();
}
export async function downloadFile(id, docId, name) {
  try {
    const res = await fetch(`${API_BASE}/api/legal-requests/${id}/files/${docId}`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || `فشل التحميل (${res.status})`); }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a'); a.href = url; a.download = name || 'file'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) { toast('⚠️ ' + e.message, 'bad'); }
}

