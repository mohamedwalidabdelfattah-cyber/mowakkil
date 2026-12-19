// لوجو مُوكِّل المتحرك: نفس اللوجو الأصلي + هالة ضوء ومدارات ولمعة ونقط الدايرة الإلكترونية.
// بيتحط في كارت الترحيب وفوتر التطبيق وفوتر الموقع. الحركة كلها transform/opacity، وبتقف لما يبقى بره الشاشة.
(() => {
  const NODES = [[1005,117],[1072,92],[1127,155],[1130,232],[1148,283],[1127,352],[1095,447]];
  const SPARKS = [[31,21,0],[67,39,1.6],[21,88,3.1],[62,80,4.4],[53,13,2.3]];
  // المكان: [العنصر، آخره ولا أوله، نسخة خفيفة]
  const SPOTS = [
    ['.welcome-hero', 'beforeend'], ['.app-footer .af-card'], ['.site-footer .sf-inner'],
    ['.landing-hero-image'], ['.signup-card'], ['.landing-cta-section'], ['#login-gate-view .gate-card-login'], ['.signup-side'],
    ['body:not(:has(#pay-form)) .pricing-hero'],
    ['.drawer .drawer-header', 'beforeend', true], ['#view-host:has(.more-group) .app-top', 'beforeend', true],
  ];
  const html = `<div class="mkfx" aria-hidden="true">
    <i class="mkfx-rays"></i><i class="mkfx-halo"></i>
    <i class="mkfx-orbit o1"><b></b></i><i class="mkfx-orbit o2"><b></b></i>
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
  function mount() {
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
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; mount(); });
  }).observe(document.getElementById('view-host') || document.body, { childList: true, subtree: true });
})();
