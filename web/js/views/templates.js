// web/js/views/templates.js — «📚 الصيغ»: نفس شاشة المستندات اللي جوه «البحث القانوني» (قوالب + توليد + محفوظة)
// بس من القايمة على طول. من جوه القضية بتتفتح بـ caseId، فأي صيغة تختارها تتملي من القضية.
import { mountDocStudio } from '../doc-studio.js';

export async function render(host, opts = {}) {
  const caseId = opts.caseId || null;
  host.innerHTML = `
    <div class="app-top"><h2>📚 الصيغ</h2></div>
    ${caseId ? '<p style="color:var(--ink-soft);margin:-4px 0 10px;font-size:13px">⚡ اختار الصيغة، وهتتملي من بيانات القضية لوحدها.</p>' : ''}
    <div id="tpl-studio"></div>`;
  mountDocStudio(host.querySelector('#tpl-studio'), { start: caseId ? { caseId } : undefined });
}
