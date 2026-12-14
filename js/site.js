/* Tower Auction: page motion, nav and menu. No libraries; CSS does the animating. */
(() => {
  const html = document.documentElement;
  const body = document.body;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || !('IntersectionObserver' in window)) html.classList.add('reduced');

  /* ---------- Headings: wrap each character so it can rise out of a mask ---------- */
  function splitChars(el) {
    let i = 0;
    el.setAttribute('aria-label', el.textContent.replace(/\s+/g, ' ').trim());
    const walk = (node) => {
      [...node.childNodes].forEach((child) => {
        if (child.nodeType === 3) {
          const frag = document.createDocumentFragment();
          child.textContent.split(/(\s+)/).forEach((part) => {
            if (!part) return;
            if (/^\s+$/.test(part)) return frag.appendChild(document.createTextNode(' '));
            const word = document.createElement('span');
            word.className = 'word-mask';
            word.setAttribute('aria-hidden', 'true');
            [...part].forEach((c) => {
              const s = document.createElement('span');
              s.className = 'char';
              s.textContent = c;
              s.style.setProperty('--i', i++);
              word.appendChild(s);
            });
            frag.appendChild(word);
          });
          child.replaceWith(frag);
        } else if (child.nodeType === 1 && child.tagName !== 'BR') {
          walk(child);
        }
      });
    };
    walk(el);
  }
  $$('.rise, .display').forEach(splitChars);
  $$('[data-fade]').forEach((el, n) => {
    el.classList.add('fade-up');
    el.style.transitionDelay = `${0.6 + n * 0.12}s`;
  });

  // Start the entrance once the fonts are in (or after a short wait), so titles don't jump
  const ready = () => {
    body.classList.remove('is-loading');
    body.classList.add('is-ready');
  };
  Promise.race([document.fonts ? document.fonts.ready : Promise.resolve(), new Promise((r) => setTimeout(r, 700))])
    .then(() => requestAnimationFrame(ready));

  /* ---------- Scroll reveals ---------- */
  if (!html.classList.contains('reduced')) {
    const io = new IntersectionObserver((entries) => {
      entries.filter((e) => e.isIntersecting).forEach((e, n) => {
        // Siblings that arrive together stagger slightly
        if (e.target.hasAttribute('data-reveal')) e.target.style.transitionDelay = `${n * 0.09}s`;
        e.target.classList.add('is-in');
        io.unobserve(e.target);
      });
    }, { rootMargin: '0px 0px -11% 0px' });
    $$('[data-reveal], .display, .process, .footer__word').forEach((el) => io.observe(el));
  } else {
    $$('.footer__word, .process').forEach((el) => el.classList.add('is-in'));
  }

  /* ---------- Nav: solid once past the hero, tucks away while scrolling down ---------- */
  const nav = $('#nav');
  const hero = $('.page-hero, .auth');
  let lastY = 0;
  function onScroll() {
    const y = window.scrollY;
    const threshold = hero ? Math.max(hero.offsetHeight - 90, 60) : 60;
    nav.classList.toggle('is-scrolled', y > threshold);
    nav.classList.toggle('is-hidden', y > lastY + 2 && y > 500 && !body.classList.contains('menu-open'));
    if (y < lastY - 2) nav.classList.remove('is-hidden');
    lastY = y;
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* ---------- Phone menu ---------- */
  const toggle = $('.nav__toggle');
  const menu = $('.menu');
  function closeMenu() {
    if (!body.classList.contains('menu-open')) return;
    body.classList.remove('menu-open');
    toggle.setAttribute('aria-expanded', 'false');
    menu.setAttribute('aria-hidden', 'true');
  }
  toggle.addEventListener('click', () => {
    if (body.classList.contains('menu-open')) return closeMenu();
    body.classList.add('menu-open');
    toggle.setAttribute('aria-expanded', 'true');
    menu.setAttribute('aria-hidden', 'false');
  });
  $$('a', menu).forEach((a) => a.addEventListener('click', closeMenu));
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeMenu());

  /* ---------- Signed in: the nav button shows who, and admins get their link ---------- */
  const me = window.TAMember && window.TAMember.current();
  if (me) {
    $$('[data-nav-account]').forEach((a) => (a.textContent = `${me.first} ${me.last[0]}.`));
    if (me.admin) $$('[data-admin-link]').forEach((a) => (a.hidden = false));
  }
})();
