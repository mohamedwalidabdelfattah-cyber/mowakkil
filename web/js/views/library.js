// web/js/views/library.js
// «المكتبة القانونية»: مرجع المحامي — القوانين مادة مادة، بحث بالمعنى، المفضلة، ومبادئ النقض (قريباً).
// كل الطلبات GET بتتخزن في الذاكرة وعلى الجهاز (apiJson) → فتح نفس القانون تاني مش بيكلف السيرفر.
import { apiJson } from '../api.js';
import { esc, toast, skeleton, empty } from '../ui.js';

const CATS = [
  ['الجنائي', /عقوبات|جنائي|جنائية|مخدرات|إرهاب|ارهاب|أسلحة|الأسلحة|غسل/],
  ['الأحوال الشخصية والأسرة', /أحوال شخصية|الأحوال الشخصية|الأسرة|محكمة الأسرة|نفقة|الولاية على|الوصية|المواريث|الأحداث|الطفل/],
  ['المدني والمرافعات', /مدني|المدني|مرافعات|الإثبات|إثبات|الشهر العقاري|إيجار|الإيجار|التسجيل العيني|التنفيذ/],
  ['التجاري والاقتصادي', /تجار|شركات|إفلاس|الإفلاس|اقتصادية|الاستثمار|استثمار|ضريب|جمارك|البنك|مصرف|سوق رأس المال|التحكيم|المنافسة|حماية المستهلك|الأوراق المالية/],
  ['العمل والتأمينات', /العمل|عمل|تأمين|التأمينات|معاشات/],
  ['الإداري والدستوري', /دستور|مجلس الدولة|الخدمة المدنية|إدار|الدولة|المحكمة الدستورية|الانتخاب|مباشرة الحقوق السياسية/],
];
const REPEALED = 'قوانين ملغية — للرجوع للوقائع القديمة';
const catOf = l => l.status === 'repealed' ? REPEALED : l.category || (CATS.find(([, re]) => re.test(l.law_name)) || ['قوانين أخرى'])[0];

const STATUS = {
  active:   ['ساري', 'badge-success'],
  mixed:    ['معدَّل جزئياً', 'badge-warning'],
  repealed: ['ملغي', 'badge-danger'],
  review:   ['تحت المراجعة', 'badge-info'],
  unofficial: ['نص غير رسمي', 'badge-info'],
};
const statusBadge = s => { const [t, c] = STATUS[s || 'active'] || STATUS.active; return `<span class="badge ${c}">${t}</span>`; };

const CSS = `
.lib-top{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}
.lib-top .seg{padding:8px 14px;border-radius:var(--radius-full);border:1px solid var(--border);background:var(--surface);cursor:pointer;font:inherit;color:var(--ink)}
.lib-top .seg.on{background:var(--primary);color:#fff;border-color:var(--primary)}
.lib-search{display:flex;gap:8px;margin-bottom:14px}
.lib-search input{flex:1}
.lib-cat{margin:18px 0 8px;font-weight:700;color:var(--ink-soft);font-size:14px}
.lib-laws{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px}
.lib-law{text-align:start;padding:12px 14px;border:1px solid var(--border-soft);border-radius:var(--radius-md);background:var(--surface);cursor:pointer;font:inherit;color:var(--ink);display:flex;flex-direction:column;gap:6px}
.lib-law:hover{border-color:var(--primary)}
.lib-law .nm{font-weight:700;line-height:1.5}
.lib-law .meta{display:flex;gap:8px;align-items:center;font-size:12px;color:var(--ink-soft)}
.lib-art{border:1px solid var(--border-soft);border-radius:var(--radius-md);padding:14px;margin-bottom:10px;background:var(--surface)}
.lib-art.repealed{opacity:.75;border-style:dashed}
.lib-art h4{margin:0 0 8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:15px}
.lib-art .law{font-size:12px;color:var(--ink-soft);font-weight:400}
.lib-art .txt{white-space:pre-wrap;line-height:1.9}
.lib-art .note{font-size:12px;color:var(--warning);margin-top:6px}
.lib-art .acts{display:flex;gap:6px;margin-top:10px;flex-wrap:wrap}
.lib-art .acts button{padding:5px 10px;font-size:13px}
.lib-art .acts .fav.on{color:var(--brass-deep);border-color:var(--brass)}
.lib-head{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
.lib-head h3{margin:0;flex:1;min-width:200px}
.lib-hint{font-size:12px;color:var(--ink-soft);margin:-6px 0 12px}
`;

let favs = new Set();          // "article:123"
let lawsCache = null;

export async function render(host) {
  host.innerHTML = `
    <style>${CSS}</style>
    <div class="lib-top">
      <button class="seg on" data-sec="laws">📚 القوانين</button>
      <button class="seg" data-sec="favs">⭐ المفضلة</button>
      <button class="seg" data-sec="naqd">⚖️ مبادئ النقض</button>
    </div>
    <div id="lib-body"></div>`;
  const body = host.querySelector('#lib-body');
  const segs = host.querySelectorAll('.seg');
  const go = sec => {
    segs.forEach(b => b.classList.toggle('on', b.dataset.sec === sec));
    if (sec === 'laws') showLaws(body);
    else if (sec === 'favs') showFavs(body);
    else showNaqd(body);
  };
  segs.forEach(b => b.addEventListener('click', () => go(b.dataset.sec)));
  loadFavs();
  go('laws');
}

async function loadFavs() {
  try {
    const d = await apiJson('/api/library/favorites', { skipCache: true });
    favs = new Set((d.favorites || []).map(f => `${f.item_type}:${f.item_id}`));
  } catch { /* المفضلة مش أساسية للتصفح */ }
}

// ---------------- القوانين ----------------
async function showLaws(body) {
  body.innerHTML = `
    <div class="card">
      <div class="lib-search">
        <input id="lib-q" placeholder="ابحث بالمعنى في كل القوانين… مثلاً: مدة الطعن بالاستئناف" maxlength="500">
        <button class="primary" id="lib-go">بحث</button>
      </div>
      <div class="lib-hint">أو اختار قانون تتصفحه مادة مادة. للتصفية بالاسم اكتب في الخانة اللي تحت.</div>
      <input id="lib-filter" placeholder="فلترة القوانين بالاسم أو الرقم…" style="margin-bottom:4px">
      <div id="lib-list">${skeleton(4, 'card')}</div>
    </div>`;
  const list = body.querySelector('#lib-list');
  const q = body.querySelector('#lib-q');
  const search = () => q.value.trim().length >= 3 ? searchAll(body, q.value.trim()) : toast('اكتب سؤالك أو الموضوع بكلمتين على الأقل', 'bad');
  body.querySelector('#lib-go').addEventListener('click', search);
  q.addEventListener('keydown', e => { if (e.key === 'Enter') search(); });

  try {
    lawsCache = lawsCache || await apiJson('/api/library/laws');
  } catch (e) { list.innerHTML = empty(e.message, '⚠️'); return; }
  const draw = (f = '') => {
    const laws = lawsCache.laws.filter(l => !f || l.law_name.includes(f) || String(l.law_number || '').includes(f));
    if (!laws.length) { list.innerHTML = empty('مفيش قانون بالاسم ده', '🔍'); return; }
    const groups = new Map();
    for (const l of laws) { const c = catOf(l); if (!groups.has(c)) groups.set(c, []); groups.get(c).push(l); }
    const order = [...CATS.map(c => c[0]), 'قوانين أخرى', REPEALED];
    const cards = ls => `<div class="lib-laws">${ls.map(l => `
        <button class="lib-law" data-id="${l.id}">
          <span class="nm">${esc(l.law_name)}</span>
          <span class="meta">${statusBadge(l.status)}<span>${l.articles} مادة</span></span>
        </button>`).join('')}
      </div>`;
    list.innerHTML = [...groups.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([c, ls]) => c === REPEALED
      ? `<details ${f ? 'open' : ''}><summary class="lib-cat" style="cursor:pointer">${esc(c)} <span style="font-weight:400">(${ls.length})</span></summary>${cards(ls)}</details>`
      : `<div class="lib-cat">${esc(c)} <span style="font-weight:400">(${ls.length})</span></div>${cards(ls)}`).join('');
    list.querySelectorAll('.lib-law').forEach(b => b.addEventListener('click', () => openLaw(body, Number(b.dataset.id))));
  };
  draw();
  body.querySelector('#lib-filter').addEventListener('input', e => draw(e.target.value.trim()));
}

async function searchAll(body, q) {
  body.innerHTML = `<div class="card"><div class="lib-head"><button class="ghost" id="lib-back">→ رجوع</button><h3>نتايج: «${esc(q)}»</h3></div><div id="lib-res">${skeleton(4)}</div></div>`;
  body.querySelector('#lib-back').addEventListener('click', () => showLaws(body));
  const res = body.querySelector('#lib-res');
  try {
    const d = await apiJson('/api/library/search?q=' + encodeURIComponent(q));
    res.innerHTML = d.articles.length
      ? `<div class="lib-hint">أقرب ${d.articles.length} مادة للمعنى — المواد الملغية بتظهر في الآخر بعلامتها.</div>` + d.articles.map(a => artCard(a, true)).join('')
      : empty('مالقيتش مواد قريبة — جرّب صياغة تانية أو تصفح القانون مباشرة', '🔍');
    bindArts(res, body);
  } catch (e) { res.innerHTML = empty(e.message, '⚠️'); }
}

async function openLaw(body, id) {
  body.innerHTML = `
    <div class="card">
      <div class="lib-head"><button class="ghost" id="lib-back">→ كل القوانين</button><h3 id="lib-title">…</h3><span id="lib-st"></span></div>
      <div id="lib-note"></div>
      <div class="lib-search">
        <input id="lib-in" placeholder="رقم مادة (مثلاً 147) أو كلمة جوه القانون ده">
        <button id="lib-in-go">بحث</button>
      </div>
      <div id="lib-arts">${skeleton(5)}</div>
      <div style="text-align:center"><button class="ghost" id="lib-more" style="display:none">عرض مواد أكتر</button></div>
    </div>`;
  body.querySelector('#lib-back').addEventListener('click', () => showLaws(body));
  const arts = body.querySelector('#lib-arts');
  const more = body.querySelector('#lib-more');
  let next = 0, first = true;

  const page = async () => {
    more.disabled = true;
    try {
      const d = await apiJson(`/api/library/laws/${id}/articles?after=${next}`);
      if (first) {
        body.querySelector('#lib-title').textContent = d.law.law_name;
        body.querySelector('#lib-st').innerHTML = statusBadge(d.law.status) + ` <span style="font-size:12px;color:var(--ink-soft)">${d.law.articles} مادة</span>`;
        if (d.law.status_note || d.law.status === 'repealed' || d.law.status === 'mixed') {
          body.querySelector('#lib-note').innerHTML = `<div class="warn">⚠️ ${esc(d.law.status_note || (d.law.status === 'repealed'
            ? 'القانون ده ملغي — موجود للرجوع للوقائع القديمة بس. اتأكد من القانون الساري قبل ما تستشهد بيه.'
            : 'بعض مواد القانون ده اتلغت أو اتعدلت — حالة كل مادة مكتوبة جنبها.'))}${d.law.replaced_by ? ' — البديل: ' + esc(d.law.replaced_by) : ''}</div>`;
        }
        arts.innerHTML = '';
        first = false;
      }
      arts.insertAdjacentHTML('beforeend', d.articles.map(a => artCard(a)).join(''));
      bindArts(arts, body);
      next = d.next;
      more.style.display = next ? '' : 'none';
    } catch (e) { if (first) arts.innerHTML = empty(e.message, '⚠️'); else toast(e.message, 'bad'); }
    more.disabled = false;
  };
  more.addEventListener('click', page);
  await page();

  const inQ = body.querySelector('#lib-in');
  const inSearch = async () => {
    const q = inQ.value.trim();
    if (!q) { next = 0; first = true; arts.innerHTML = skeleton(5); return page(); }
    arts.innerHTML = skeleton(3);
    more.style.display = 'none';
    try {
      const d = await apiJson(`/api/library/laws/${id}/search?q=` + encodeURIComponent(q));
      arts.innerHTML = d.articles.length
        ? `<div class="lib-hint">${d.articles.length} نتيجة — امسح الخانة وبحث تاني عشان ترجع للتصفح.</div>` + d.articles.map(a => artCard(a)).join('')
        : empty('مفيش مادة بالرقم أو الكلمة دي في القانون ده', '🔍');
      bindArts(arts, body);
    } catch (e) { arts.innerHTML = empty(e.message, '⚠️'); }
  };
  body.querySelector('#lib-in-go').addEventListener('click', inSearch);
  inQ.addEventListener('keydown', e => { if (e.key === 'Enter') inSearch(); });
}

// ---------------- كارت المادة ----------------
function artCard(a, showLaw = false) {
  const on = favs.has(`article:${a.id}`);
  const st = a.status && a.status !== 'active' ? statusBadge(a.status) : '';
  return `
    <div class="lib-art ${a.status === 'repealed' ? 'repealed' : ''}" data-art="${a.id}" data-an="${esc(a.article_number)}" data-law="${esc(a.law_name)}" data-ln="${esc(a.law_number || '')}">
      <h4>${esc(a.article_number)} ${st}${showLaw ? `<span class="law">— ${esc(a.law_name)}</span>` : ''}</h4>
      <div class="txt">${esc(a.article_text)}</div>
      ${a.status_note ? `<div class="note">⚠️ ${esc(a.status_note)}</div>` : ''}
      <div class="acts">
        <button class="ghost fav ${on ? 'on' : ''}" data-fav="${a.id}">${on ? '★ في المفضلة' : '☆ للمفضلة'}</button>
        <button class="ghost" data-cite="${a.id}">📋 انسخ الاستشهاد</button>
      </div>
    </div>`;
}

function citation(a) {
  const n = String(a.law_number || '').trim();
  const num = n && !a.law_name.includes(n) ? (/^\d/.test(n) ? ` رقم ${n}` : ` ${n}`) : '';
  return `نصت ${a.article_number} من ${a.law_name}${num} على أن: «${a.article_text.trim()}»`;
}

function bindArts(box, body) {
  const byId = id => box.querySelector(`[data-art="${id}"]`);
  box.querySelectorAll('[data-cite]:not([data-b])').forEach(b => {
    b.dataset.b = 1;
    b.addEventListener('click', () => {
      const el = byId(b.dataset.cite);
      const a = {
        article_number: el.dataset.an, law_name: el.dataset.law, law_number: el.dataset.ln,
        article_text: el.querySelector('.txt').textContent,
      };
      navigator.clipboard.writeText(citation(a)).then(() => toast('اتنسخ الاستشهاد ✓', 'ok'), () => toast('مقدرتش أنسخ — حدد النص يدوي', 'bad'));
    });
  });
  box.querySelectorAll('[data-fav]:not([data-b])').forEach(b => {
    b.dataset.b = 1;
    b.addEventListener('click', async () => {
      const id = Number(b.dataset.fav), key = `article:${id}`, on = favs.has(key);
      b.disabled = true;
      try {
        if (on) await apiJson(`/api/library/favorites/article/${id}`, { method: 'DELETE' });
        else await apiJson('/api/library/favorites', { method: 'POST', body: JSON.stringify({ item_type: 'article', item_id: id }) });
        on ? favs.delete(key) : favs.add(key);
        b.classList.toggle('on', !on);
        b.textContent = !on ? '★ في المفضلة' : '☆ للمفضلة';
        toast(!on ? 'اتضافت للمفضلة ⭐' : 'اتشالت من المفضلة', 'ok');
      } catch (e) { toast(e.message, 'bad'); }
      b.disabled = false;
    });
  });
}

// ---------------- المفضلة ----------------
async function showFavs(body) {
  body.innerHTML = `<div class="card"><h3 style="margin-top:0">⭐ موادك المفضلة</h3><div id="lib-favs">${skeleton(3)}</div></div>`;
  const box = body.querySelector('#lib-favs');
  try {
    const d = await apiJson('/api/library/favorites', { skipCache: true });
    favs = new Set((d.favorites || []).map(f => `${f.item_type}:${f.item_id}`));
    const arts = (d.favorites || []).filter(f => f.article).map(f => f.article);
    box.innerHTML = arts.length ? arts.map(a => artCard(a, true)).join('')
      : empty('لسه مفيش مواد في المفضلة — اضغط «☆ للمفضلة» على أي مادة بتستخدمها كتير', '⭐');
    bindArts(box, body);
  } catch (e) { box.innerHTML = empty(e.message, '⚠️'); }
}

// ---------------- مبادئ النقض (قريباً) ----------------
function showNaqd(body) {
  body.innerHTML = `
    <div class="card" style="text-align:center;padding:32px 20px">
      <div style="font-size:42px">⚖️</div>
      <h3>مبادئ محكمة النقض — قريباً</h3>
      <p style="color:var(--ink-soft);max-width:560px;margin:8px auto;line-height:1.9">
        مبادئ النقض من مجموعات المكتب الفني الرسمية، كل مبدأ مربوط بالمادة اللي بيفسرها —
        تفتح المادة تلاقي المبادئ اللي اتقالت عنها، وتفتح المبدأ تلاقي المادة.
        والمبدأ المبني على قانون اتلغى هيظهر بعلامة تحذير.
      </p>
    </div>`;
}
