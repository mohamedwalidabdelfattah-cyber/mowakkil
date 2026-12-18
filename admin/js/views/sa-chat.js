// admin/js/views/sa-chat.js
// 💬 شات الفريق: غرفة «الفريق كله» + مجموعات + رسايل خاصة. التحديث بالـ polling (4 ثواني والشات مفتوح).

import { saApiJson } from '../api.js';
import { esc, toast } from '../ui.js';

const POLL_MSG = 4000, POLL_ROOMS = 8000;
const utc = (s) => new Date(String(s || '').replace(' ', 'T') + (String(s || '').endsWith('Z') ? '' : 'Z'));
const timeOf = (s) => { try { return utc(s).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' }); } catch { return ''; } };
const dayKey = (s) => { try { return utc(s).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }); } catch { return ''; } };
const dayLabel = (s) => {
  const k = dayKey(s), today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  const y = new Date(Date.now() - 864e5).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  return k === today ? 'النهارده' : k === y ? 'إمبارح' : utc(s).toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Cairo' });
};
const initials = (n) => (String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('') || '?');
const linkify = (t) => esc(t).replace(/(https?:\/\/[^\s<]+)/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`).replace(/\n/g, '<br>');

export function setChatBadge(n) {
  document.querySelectorAll('[data-badge="chat"]').forEach(e => { e.textContent = n; e.hidden = !n; });
}
export function startChatBadgePolling() {
  const tick = async () => {
    if (document.visibilityState !== 'visible') return;
    try { setChatBadge((await saApiJson('/api/superadmin/chat/unread')).unread); } catch {}
  };
  tick(); return setInterval(tick, 30000);
}

export function mountChat(host) {
  const S = { me: null, rooms: [], people: [], active: null, msgs: [], peers: [], hasMore: false, drafts: {}, loadingOlder: false };
  host.innerHTML = `
    <div class="chat" data-chat>
      <aside class="chat-side">
        <div class="chat-side-h"><h3>💬 شات الفريق</h3><button class="btn btn-primary btn-sm" data-new type="button">➕ جديد</button></div>
        <input class="input chat-search" data-q placeholder="ابحث عن زميل أو مجموعة…" autocomplete="off">
        <div class="chat-rooms" data-rooms><div class="skeleton"></div></div>
      </aside>
      <section class="chat-main" data-main>
        <div class="chat-empty">اختار محادثة من القايمة، أو ابدأ واحدة جديدة 👈</div>
      </section>
    </div>`;
  const $ = (s) => host.querySelector(s);
  const roomsEl = $('[data-rooms]'), mainEl = $('[data-main]'), chatEl = $('[data-chat]');
  const person = (id) => S.people.find(p => p.id === id);
  const visible = () => host.offsetParent !== null && document.visibilityState === 'visible';

  const roomTitle = (r) => {
    if (r.kind === 'team') return { name: 'الفريق كله', sub: `${S.people.length} عضو`, ic: '👥', online: false };
    if (r.kind === 'group') return { name: r.name, sub: `${(r.members || []).length} أعضاء`, ic: '👪', online: false };
    const p = person(r.dm_with);
    return { name: p?.full_name || 'زميل', sub: p?.job_title || (p?.role === 'owner' ? 'المالك' : ''), ic: initials(p?.full_name), online: !!p?.online, dm: true };
  };

  // ---------- قايمة الغرف ----------
  function drawRooms() {
    const q = $('[data-q]').value.trim().toLowerCase();
    const rooms = S.rooms.filter(r => !q || roomTitle(r).name.toLowerCase().includes(q));
    // زملاء من غير محادثة خاصة لسه: يظهروا لما يبحث
    const dmIds = new Set(S.rooms.filter(r => r.kind === 'dm').map(r => r.dm_with));
    const extra = q ? S.people.filter(p => p.id !== S.me && !dmIds.has(p.id) && String(p.full_name).toLowerCase().includes(q)) : [];
    roomsEl.innerHTML = rooms.map(r => {
      const t = roomTitle(r);
      const last = r.last ? (r.last.deleted ? '🚫 رسالة اتمسحت' : (r.last.sender_id === S.me ? 'أنت: ' : (r.kind !== 'dm' ? (person(r.last.sender_id)?.full_name || '').split(' ')[0] + ': ' : '')) + (r.last.body || '')) : 'لسه مفيش رسايل';
      return `<button type="button" class="chat-room ${S.active === r.id ? 'on' : ''}" data-room="${r.id}">
        <span class="chat-av ${t.dm ? '' : 'grp'}">${esc(t.ic)}${t.dm ? `<i class="chat-dot ${t.online ? 'on' : ''}"></i>` : ''}</span>
        <span class="chat-room-t"><b>${esc(t.name)}</b><small>${esc(last)}</small></span>
        ${r.unread ? `<span class="chat-unread">${r.unread > 99 ? '99+' : r.unread}</span>` : ''}
      </button>`;
    }).join('') + extra.map(p => `<button type="button" class="chat-room" data-dm="${p.id}">
        <span class="chat-av">${esc(initials(p.full_name))}<i class="chat-dot ${p.online ? 'on' : ''}"></i></span>
        <span class="chat-room-t"><b>${esc(p.full_name)}</b><small>ابدأ محادثة خاصة</small></span></button>`).join('')
      || '<div class="chat-none">مفيش نتايج</div>';
    roomsEl.querySelectorAll('[data-room]').forEach(b => b.addEventListener('click', () => openRoom(Number(b.dataset.room))));
    roomsEl.querySelectorAll('[data-dm]').forEach(b => b.addEventListener('click', () => startDm(Number(b.dataset.dm))));
    setChatBadge(S.rooms.reduce((t, r) => t + (r.unread || 0), 0));
  }

  async function loadRooms() {
    const d = await saApiJson('/api/superadmin/chat/rooms');
    S.me = d.me; S.rooms = d.rooms; S.people = d.people;
    drawRooms();
    if (S.active) drawHeaderStatus();
  }

  // ---------- المحادثة ----------
  function drawShell() {
    const r = S.rooms.find(x => x.id === S.active); const t = roomTitle(r);
    mainEl.innerHTML = `
      <div class="chat-h">
        <button class="chat-back" data-back type="button" aria-label="رجوع">→</button>
        <span class="chat-av ${t.dm ? '' : 'grp'}">${esc(t.ic)}</span>
        <div class="chat-h-t"><b>${esc(t.name)}</b><small data-status>${esc(t.sub)}</small></div>
        ${r.kind === 'group' && (r.created_by === S.me || S.people.find(p => p.id === S.me)?.role === 'owner') ? '<button class="btn btn-ghost btn-sm" data-add type="button">➕ عضو</button>' : ''}
      </div>
      <div class="chat-msgs" data-msgs></div>
      <button class="chat-newpill" data-pill type="button" hidden>⬇️ رسايل جديدة</button>
      <form class="chat-in" data-form>
        <textarea class="input" data-input rows="1" maxlength="2000" placeholder="اكتب رسالة… (Enter للإرسال، Shift+Enter لسطر جديد)"></textarea>
        <button class="btn btn-primary" type="submit" data-send>إرسال ➤</button>
      </form>`;
    const input = $('[data-input]');
    input.value = S.drafts[S.active] || '';
    const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 140) + 'px'; };
    input.addEventListener('input', () => { S.drafts[S.active] = input.value; grow(); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('[data-form]').requestSubmit(); } });
    $('[data-form]').addEventListener('submit', send);
    $('[data-back]').addEventListener('click', () => { chatEl.classList.remove('in-room'); S.active = null; drawRooms(); });
    $('[data-pill]').addEventListener('click', () => { scrollBottom(true); });
    $('[data-msgs]').addEventListener('scroll', () => { if (nearBottom()) $('[data-pill]').hidden = true; });
    $('[data-add]')?.addEventListener('click', () => openAdd(r));
    grow();
  }
  function drawHeaderStatus() {
    const r = S.rooms.find(x => x.id === S.active); if (!r) return;
    const t = roomTitle(r); const el = $('[data-status]'); if (!el) return;
    el.textContent = t.dm ? (t.online ? '🟢 متصل دلوقتي' : (t.sub || 'غير متصل')) : t.sub;
  }
  const msgsEl = () => $('[data-msgs]');
  const nearBottom = () => { const m = msgsEl(); return !m || m.scrollHeight - m.scrollTop - m.clientHeight < 120; };
  function scrollBottom(force) { const m = msgsEl(); if (m && (force || nearBottom())) { m.scrollTop = m.scrollHeight; const p = $('[data-pill]'); if (p) p.hidden = true; } }

  function bubble(m, prev, room) {
    const mine = m.sender_id === S.me;
    const day = !prev || dayKey(prev.created_at) !== dayKey(m.created_at) ? `<div class="chat-day"><span>${esc(dayLabel(m.created_at))}</span></div>` : '';
    const showName = !mine && room.kind !== 'dm' && (!prev || prev.sender_id !== m.sender_id || day);
    const seen = mine && room.kind === 'dm' ? (S.peers.some(p => p.last_read_id >= m.id) ? '<i class="chat-tick seen">✓✓</i>' : '<i class="chat-tick">✓</i>') : '';
    const canDel = !m.deleted && (mine || (room.kind !== 'dm' && S.people.find(p => p.id === S.me)?.role === 'owner'));
    return `${day}<div class="chat-msg ${mine ? 'mine' : ''} ${m.deleted ? 'gone' : ''}" data-id="${m.id}">
      ${showName ? `<div class="chat-who">${esc(m.sender_name || '')}</div>` : ''}
      <div class="chat-bub">${m.deleted ? '🚫 الرسالة دي اتمسحت' : linkify(m.body)}
        <span class="chat-meta">${esc(timeOf(m.created_at))} ${seen}</span>
        ${canDel ? `<button class="chat-del" data-del="${m.id}" type="button" title="مسح">🗑️</button>` : ''}
      </div></div>`;
  }
  function drawMsgs(keepScroll) {
    const r = S.rooms.find(x => x.id === S.active); const m = msgsEl(); if (!r || !m) return;
    const prevH = m.scrollHeight, prevTop = m.scrollTop;
    m.innerHTML = (S.hasMore ? '<button class="chat-older" data-older type="button">⬆️ رسايل أقدم</button>' : '')
      + (S.msgs.length ? S.msgs.map((x, i) => bubble(x, S.msgs[i - 1], r)).join('') : '<div class="chat-none">ابدأ المحادثة، اكتب أول رسالة 👋</div>');
    m.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => del(Number(b.dataset.del))));
    m.querySelector('[data-older]')?.addEventListener('click', loadOlder);
    if (keepScroll) m.scrollTop = m.scrollHeight - prevH + prevTop;
  }

  async function openRoom(id) {
    S.active = id; S.msgs = []; S.peers = []; S.hasMore = false;
    chatEl.classList.add('in-room');
    drawRooms(); drawShell();
    try {
      const d = await saApiJson(`/api/superadmin/chat/rooms/${id}/messages`);
      if (S.active !== id) return;
      S.msgs = d.messages; S.peers = d.peers; S.hasMore = d.has_more;
      drawMsgs(); scrollBottom(true);
      const r = S.rooms.find(x => x.id === id); if (r) { r.unread = 0; drawRooms(); }
      $('[data-input]')?.focus();
    } catch (e) { msgsEl().innerHTML = `<div class="chat-none">${esc(e.message)}</div>`; }
  }

  async function loadOlder() {
    if (S.loadingOlder || !S.msgs.length) return;
    S.loadingOlder = true;
    try {
      const d = await saApiJson(`/api/superadmin/chat/rooms/${S.active}/messages?before=${S.msgs[0].id}&limit=50`);
      S.msgs = [...d.messages, ...S.msgs]; S.hasMore = d.has_more; drawMsgs(true);
    } catch (e) { toast(e.message, 'bad'); }
    S.loadingOlder = false;
  }

  let polling = false;
  async function pollMessages() {
    if (!S.active || polling || !visible()) return;
    polling = true;
    const id = S.active;
    try {
      const after = S.msgs.length ? S.msgs[S.msgs.length - 1].id : 0;
      const d = await saApiJson(`/api/superadmin/chat/rooms/${id}/messages?after=${after}`);
      if (S.active !== id) return;
      const peersChanged = JSON.stringify(d.peers) !== JSON.stringify(S.peers);
      S.peers = d.peers;
      if (d.messages.length || peersChanged) {
        const stick = nearBottom();
        const have = new Set(S.msgs.map(x => x.id));
        S.msgs = [...S.msgs, ...d.messages.filter(x => !have.has(x.id))];
        drawMsgs();
        if (stick) scrollBottom(true); else if (d.messages.some(x => x.sender_id !== S.me)) $('[data-pill]').hidden = false;
      }
    } catch {} finally { polling = false; }
  }

  async function send(e) {
    e.preventDefault();
    const input = $('[data-input]'), body = input.value.trim();
    if (!body || !S.active) return;
    const btn = $('[data-send]'); btn.disabled = true;
    try {
      await saApiJson(`/api/superadmin/chat/rooms/${S.active}/messages`, { method: 'POST', body: JSON.stringify({ body }) });
      input.value = ''; S.drafts[S.active] = ''; input.style.height = 'auto';
      await pollMessages(); scrollBottom(true);
      loadRooms().catch(() => {});
    } catch (err) { toast(err.message, 'bad'); }
    btn.disabled = false; input.focus();
  }

  async function del(id) {
    if (!confirm('تمسح الرسالة دي للكل؟')) return;
    try {
      await saApiJson(`/api/superadmin/chat/messages/${id}`, { method: 'DELETE' });
      const m = S.msgs.find(x => x.id === id); if (m) { m.deleted = true; m.body = null; }
      drawMsgs(true);
    } catch (e) { toast(e.message, 'bad'); }
  }

  async function startDm(withId) {
    try {
      const r = await saApiJson('/api/superadmin/chat/rooms', { method: 'POST', body: JSON.stringify({ kind: 'dm', with: withId }) });
      $('[data-q]').value = ''; await loadRooms(); openRoom(r.id);
    } catch (e) { toast(e.message, 'bad'); }
  }

  // ---------- نوافذ: محادثة جديدة / إضافة عضو ----------
  function modal(html) {
    document.getElementById('chat-modal')?.remove();
    const md = document.createElement('div'); md.id = 'chat-modal'; md.className = 'modal-overlay show';
    md.innerHTML = `<div class="modal-card" style="max-width:460px">${html}</div>`;
    document.body.appendChild(md);
    md.addEventListener('click', (e) => { if (e.target === md || e.target.closest('[data-x]')) md.remove(); });
    return md;
  }
  const others = () => S.people.filter(p => p.id !== S.me);
  function openNew() {
    const md = modal(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 style="margin:0">➕ محادثة جديدة</h3><button class="icon-btn" data-x>✕</button></div>
      <div class="adm-chips" style="margin-bottom:10px"><button class="adm-chip on" data-tab="dm" type="button">💬 رسالة خاصة</button><button class="adm-chip" data-tab="group" type="button">👪 مجموعة</button></div>
      <div data-pane="dm">${others().map(p => `<button type="button" class="chat-room" data-pick="${p.id}"><span class="chat-av">${esc(initials(p.full_name))}<i class="chat-dot ${p.online ? 'on' : ''}"></i></span><span class="chat-room-t"><b>${esc(p.full_name)}</b><small>${esc(p.job_title || (p.role === 'owner' ? 'المالك' : ''))}</small></span></button>`).join('') || '<div class="chat-none">مفيش زملاء تانيين لسه. ضيفهم من قسم «الفريق».</div>'}</div>
      <div data-pane="group" hidden>
        <label class="label">اسم المجموعة</label><input class="input" data-gname maxlength="60" placeholder="مثلاً: فريق السيلز">
        <label class="label" style="margin-top:8px">الأعضاء</label>
        <div class="adm-perms">${others().map(p => `<label><input type="checkbox" data-gm="${p.id}"> ${esc(p.full_name)}</label>`).join('')}</div>
        <button class="btn btn-primary btn-block" data-mk type="button" style="margin-top:12px">إنشاء المجموعة</button>
      </div>`);
    md.querySelectorAll('[data-tab]').forEach(t => t.addEventListener('click', () => {
      md.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('on', x === t));
      md.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== t.dataset.tab; });
    }));
    md.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => { md.remove(); startDm(Number(b.dataset.pick)); }));
    md.querySelector('[data-mk]').addEventListener('click', async (e) => {
      const name = md.querySelector('[data-gname]').value.trim();
      const ids = [...md.querySelectorAll('[data-gm]:checked')].map(c => Number(c.dataset.gm));
      if (!name) return toast('اكتب اسم المجموعة', 'bad');
      if (!ids.length) return toast('اختار عضو واحد على الأقل', 'bad');
      e.currentTarget.disabled = true;
      try {
        const r = await saApiJson('/api/superadmin/chat/rooms', { method: 'POST', body: JSON.stringify({ kind: 'group', name, member_ids: ids }) });
        md.remove(); await loadRooms(); openRoom(r.id);
      } catch (err) { toast(err.message, 'bad'); e.currentTarget.disabled = false; }
    });
  }
  function openAdd(room) {
    const cur = new Set(room.members || []);
    const cand = others().filter(p => !cur.has(p.id));
    const md = modal(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 style="margin:0">➕ إضافة أعضاء لـ ${esc(room.name)}</h3><button class="icon-btn" data-x>✕</button></div>
      <div class="adm-perms">${cand.map(p => `<label><input type="checkbox" data-gm="${p.id}"> ${esc(p.full_name)}</label>`).join('') || '<div class="chat-none">كل الفريق موجود في المجموعة</div>'}</div>
      ${cand.length ? '<button class="btn btn-primary btn-block" data-go type="button" style="margin-top:12px">إضافة</button>' : ''}`);
    md.querySelector('[data-go]')?.addEventListener('click', async () => {
      const ids = [...md.querySelectorAll('[data-gm]:checked')].map(c => Number(c.dataset.gm));
      if (!ids.length) return;
      try { await saApiJson(`/api/superadmin/chat/rooms/${room.id}/members`, { method: 'POST', body: JSON.stringify({ member_ids: ids }) }); md.remove(); toast('✅ اتضافوا', 'ok'); loadRooms(); }
      catch (err) { toast(err.message, 'bad'); }
    });
  }

  $('[data-new]').addEventListener('click', openNew);
  $('[data-q]').addEventListener('input', drawRooms);
  loadRooms().then(() => { const t = S.rooms.find(r => r.kind === 'team'); if (t && window.matchMedia('(min-width: 861px)').matches) openRoom(t.id); }).catch(e => { roomsEl.innerHTML = `<div class="chat-none">${esc(e.message)}</div>`; });
  setInterval(pollMessages, POLL_MSG);
  setInterval(() => { if (visible()) loadRooms().catch(() => {}); }, POLL_ROOMS);
}
