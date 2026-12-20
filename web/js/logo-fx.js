// لوجو مُوكِّل المتحرك: نفس اللوجو الأصلي + هالة ضوء ومدارات ولمعة ونقط الدايرة الإلكترونية.
// بيتحط في كارت الترحيب وفوتر التطبيق وفوتر الموقع. الحركة كلها transform/opacity، وبتقف لما يبقى بره الشاشة.
(() => {
  const NODES = [[1005,117],[1072,92],[1127,155],[1130,232],[1148,283],[1127,352],[1095,447]];
  const SPARKS = [[31,21,0],[67,39,1.6],[21,88,3.1],[62,80,4.4],[53,13,2.3]];
  // المكان: [العنصر، آخره ولا أوله، نسخة خفيفة]
  const SPOTS = [
    ['.welcome-hero', 'beforeend'], ['.app-footer .af-card'], ['.site-footer .sf-inner'],
    ['.landing-hero-image'], ['.signup-card'], ['.chat-header .chat-avatar', 'beforeend', true], ['.landing-cta-section'], ['#login-gate-view .gate-card-login'], ['.signup-side'],
    ['body:not(:has(#pay-form)) .pricing-hero'],
    ['.drawer .drawer-header', 'beforeend', true], ['#view-host:has(.more-group) .app-top', 'beforeend', true],
  ];
  const html = `<div class="mkfx" aria-hidden="true">
    <i class="mkfx-rays"></i><i class="mkfx-halo"></i>
    <i class="mkfx-orbit o1"><b><u></u></b></i><i class="mkfx-orbit o2"><b><u></u></b></i>
    <div class="mkfx-body">
      <div class="mkfx-emblem">
        <img src="/assets/logos/fx-emblem.webp" alt="" width="720" height="389" decoding="async">
        <span class="mkfx-shine e"><i></i></span>
        ${NODES.map(([x, y], i) => `<em class="mkfx-node" style="left:${(x / 13.12).toFixed(1)}%;top:${(y / 7.08).toFixed(1)}%;--d:${(i * .22).toFixed(2)}s"></em>`).join('')}
        ${SPARKS.map(([x, y, d]) => `<s class="mkfx-spark" style="left:${x}%;top:${y}%;--d:${d}s"></s>`).join('')}
      </div>
      <div class="mkfx-word">
        <img src="/assets/logos/fx-word.webp" alt="" width="720" height="207" decoding="async">
        <span class="mkfx-shine w"><i></i></span>
      </div>
    </div>
  </div>`;
  const io = 'IntersectionObserver' in window
    ? new IntersectionObserver(list => list.forEach(e => e.target.classList.toggle('off', !e.isIntersecting)))
    : null;
  // لمعة متحركة على الهيدر والفوتر وكروت العناوين: transform بس علشان متتقلش الموقع
  const SHEEN = '.topbar,.landing-topbar,.site-footer,.app-footer .af-card,.welcome-hero,#view-host :is(.app-top,.ag-title,.ms-top),.drawer .drawer-header,.landing-stats,.landing-cta-section,.pricing-hero,.signup-side,.chat-header,.plan-card-lg,.landing-feature-card';
  // على الموبايل: الهيدر وكروت العناوين بس (ومنها كارت الأجندة والمالية)، وكله بيقف وقت السكرول
  const TOUCH = matchMedia('(hover: none)').matches;
  let idle;
  addEventListener('scroll', () => {
    const c = document.documentElement.classList;
    if (!idle) c.add('mk-scrolling');
    clearTimeout(idle);
    idle = setTimeout(() => { c.remove('mk-scrolling'); idle = 0; }, 250);
  }, { passive: true, capture: true });

  function sheen() {
    const list = TOUCH ? '.topbar,.landing-topbar,.welcome-hero,#view-host :is(.app-top,.ag-title,.ms-top),.chat-header,.pricing-hero' : SHEEN;
    let hosts; try { hosts = document.querySelectorAll(list); } catch { return; }
    hosts.forEach(host => {
      if (host.querySelector(':scope > .mksheen')) return;
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      host.insertAdjacentHTML('beforeend', '<span class="mksheen" aria-hidden="true"><i></i></span>');
      io?.observe(host.lastElementChild);
    });
  }

  function mount() {
    sheen();
    for (const [sel, where = 'afterbegin', mini] of SPOTS) {
      let hosts; try { hosts = document.querySelectorAll(sel); } catch { continue; }   // متصفح قديم من غير :has
      hosts.forEach(host => {
        if (host.querySelector(':scope > .mkfx')) return;
        host.insertAdjacentHTML(where, html);
        const el = host.querySelector(':scope > .mkfx');
        if (mini) el.classList.add('mini');
        io?.observe(el);
      });
    }
  }
  mount();
  // التاب في الخلفية: نوقف كل الحركة
  const vis = () => document.documentElement.classList.toggle('mk-hidden', document.hidden);
  document.addEventListener('visibilitychange', vis); vis();
  // بنركّب اللوجو/اللمعة بس لما تتضاف عناصر جديدة (مش مع كل تغيير نص أو تحديث رقم)، ومرة واحدة لكل دفعة تغييرات
  let queued = 0;
  const isOurs = n => n.nodeType !== 1 || n.classList.contains('mkfx') || n.classList.contains('mksheen');
  new MutationObserver(records => {
    if (queued || !records.some(r => [...r.addedNodes].some(n => !isOurs(n)))) return;
    queued = setTimeout(() => { queued = 0; mount(); }, 60);
  }).observe(document.getElementById('view-host') || document.body, { childList: true, subtree: true });
})();
