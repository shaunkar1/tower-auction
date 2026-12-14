/* Tower Auction: the auctions, the bid panel, your bids and your alerts.
 * Everything comes from the server (js/member.js) and is asked for again every few seconds. */
(() => {
  const M = window.TAMember;
  const grid = document.querySelector('[data-grid]');
  if (!M || !grid) return;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const { esc, money, left, ago, when } = M;

  let S = null; // the latest answer from the server
  let skew = 0; // server clock minus this device's clock
  let filter = 'all';
  let openId = null; // the auction showing in the bid panel
  let known = null; // alerts already shown in this visit
  const now = () => Date.now() + skew;
  const phase = (a) => (now() < a.opens ? 'soon' : now() < a.closes ? 'live' : 'ended');
  const find = (id) => S && S.auctions.find((a) => a.id === id);

  /* ---------- Talking to the server ---------- */
  let timer = null;
  async function refresh() {
    clearTimeout(timer);
    apply(await M.state());
    timer = setTimeout(refresh, document.hidden ? 20000 : 5000);
  }
  document.addEventListener('visibilitychange', () => !document.hidden && refresh());

  function apply(r) {
    if (!r || !r.ok) {
      if (!S) status(r && r.error === 'offline' ? 'Auctions open soon.' : 'Couldn’t reach the auction server. Trying again…');
      return;
    }
    skew = r.now - Date.now();
    if (M.current() && !r.me) M.signOut(); // the account was removed
    M.sync(r.me);
    S = r;
    render();
    alerts();
  }

  function status(text) {
    grid.innerHTML = `<p class="mk-muted mk-status au-wide">${esc(text)}</p>`;
  }

  /* ---------- Small pieces ---------- */
  function chip(a) {
    if (!a.you) return '';
    const p = phase(a);
    if (p === 'live') return a.you.leading ? '<span class="au-chip au-chip--win">You’re winning</span>' : '<span class="au-chip au-chip--out">Outbid</span>';
    return a.you.leading ? '<span class="au-chip au-chip--won">You won</span>' : '<span class="au-chip">Not won</span>';
  }
  function clock(a) {
    const p = phase(a);
    if (p === 'soon') return `Opens in ${left(a.opens - now())}`;
    if (p === 'live') return `${left(a.closes - now())} left`;
    return 'Ended';
  }
  const urgent = (a) => phase(a) === 'live' && a.closes - now() < 5 * 60000;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  /* ---------- The grid of auctions ---------- */
  const ORDER = { live: 0, soon: 1, ended: 2 };
  function sorted() {
    return S.auctions.slice().sort((a, b) => {
      const pa = phase(a);
      const pb = phase(b);
      if (pa !== pb) return ORDER[pa] - ORDER[pb];
      return pa === 'ended' ? b.closes - a.closes : pa === 'soon' ? a.opens - b.opens : a.closes - b.closes;
    });
  }

  function card(a) {
    const p = phase(a);
    const price = a.top == null ? a.start : a.top;
    const label = p === 'ended' ? (a.top == null ? 'No bids' : 'Sold for') : a.top == null ? 'Starting bid' : 'Top bid';
    const action = p === 'live' ? (a.you && a.you.leading ? 'Raise your bid' : 'Place a bid') : p === 'soon' ? 'See details' : 'See how it went';
    return `<article class="mk-card au-card${p === 'ended' ? ' mk-card--closed' : ''}">
      ${a.image ? `<button class="au-card__img" type="button" data-open="${esc(a.id)}" tabindex="-1" aria-hidden="true"><img src="${esc(a.image)}" alt="" loading="lazy" /></button>` : ''}
      <div class="mk-card__top"><span class="mk-tag">${esc(a.type)}</span>${p === 'soon' ? '<span class="mk-soon">Upcoming</span>' : ''}<span class="mk-close${urgent(a) ? ' au-urgent' : ''}" data-clock="${esc(a.id)}">${clock(a)}</span></div>
      <h3 class="mk-card__q"><button type="button" data-open="${esc(a.id)}">${esc(a.title)}</button></h3>
      ${a.desc ? `<p class="au-card__desc">${esc(a.desc)}</p>` : ''}
      <div class="mk-card__mid">
        <div class="au-price"><small>${label}</small><b>${money(price)}</b></div>
        ${chip(a)}
      </div>
      <button class="btn ${p === 'live' ? 'btn--ink' : 'btn--line'} au-card__btn" type="button" data-open="${esc(a.id)}"><span>${action}</span></button>
      <div class="mk-card__foot"><span>${plural(a.bids, 'bid')} · ${plural(a.bidders, 'bidder')}</span>${p === 'live' ? `<span>Next bid ${money(a.min)} or more</span>` : ''}</div>
    </article>`;
  }

  let lastGrid = '';
  function render() {
    const list = sorted().filter((a) => filter === 'all' || phase(a) === filter);
    const empty = { all: 'Nothing is up for auction yet. Check back soon.', live: 'Nothing is live right now.', soon: 'Nothing is scheduled yet.', ended: 'No auctions have ended yet.' };
    const html = list.length ? list.map(card).join('') : `<p class="mk-muted mk-status au-wide">${empty[filter]}</p>`;
    // Compare without the clocks, which tick on their own
    const key = html.replace(/data-clock="[^"]*">[^<]*</g, '');
    if (key !== lastGrid) {
      grid.innerHTML = html;
      if (lastGrid) grid.classList.add('mk-grid--still'); // only the first paint animates in
      lastGrid = key;
    }
    bar();
    mine();
    if (openId) panelUpdate();
  }

  $$('[data-filter]').forEach((b) => b.addEventListener('click', () => {
    filter = b.dataset.filter;
    $$('[data-filter]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    if (S) render();
  }));
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-open]');
    if (t) openPanel(t.dataset.open);
  });

  // Clocks tick every second; when one runs out, redraw and ask the server
  let phases = '';
  setInterval(() => {
    if (!S) return;
    $$('[data-clock]').forEach((el) => {
      const a = find(el.dataset.clock);
      if (!a) return;
      el.textContent = clock(a);
      el.classList.toggle('au-urgent', urgent(a));
    });
    const p = S.auctions.map(phase).join();
    if (phases && p !== phases) {
      render();
      refresh();
    }
    phases = p;
  }, 1000);

  /* ---------- The bar: who you are and how you're doing ---------- */
  function bar() {
    const me = S.me;
    const live = S.auctions.filter((a) => a.you && phase(a) === 'live');
    const unread = me ? me.notices.filter((n) => !n.read).length : 0;
    $('[data-avatar]').textContent = me ? (me.first[0] + me.last[0]).toUpperCase() : 'T';
    $('[data-who]').textContent = me ? `${me.first} ${me.last}` : 'Not signed in';
    $('[data-who-note]').textContent = me ? 'Other bidders see a paddle number, never your name.' : 'Sign in to place a bid.';
    $('[data-stat-in]').textContent = me ? live.length : '—';
    $('[data-stat-lead]').textContent = me ? live.filter((a) => a.you.leading).length : '—';
    $('[data-stat-alerts]').textContent = me ? unread : '—';
    $('[data-bar-signin]').hidden = Boolean(me);
    $('[data-bar-signout]').hidden = !me;
    const hero = $('[data-signin]');
    if (me) {
      hero.setAttribute('href', '#auctions');
      $('span', hero).textContent = 'See the auctions';
      $('[data-signin-note]').textContent = `Signed in as ${me.first} ${me.last}.`;
      $$('[data-nav-account]').forEach((a) => (a.textContent = `${me.first} ${me.last[0]}.`));
      $$('[data-admin-link]').forEach((a) => (a.hidden = !me.admin));
    }
  }
  $('[data-bar-signout]').addEventListener('click', () => {
    M.signOut();
    location.reload();
  });

  /* ---------- Your bids ---------- */
  function mine() {
    const box = $('[data-mine]');
    if (!S.me) {
      box.innerHTML = '<p class="mk-muted"><a class="mk-inline" href="login.html?next=index.html">Sign in</a> to see the items you’ve bid on.</p>';
      return;
    }
    const list = sorted().filter((a) => a.you);
    if (!list.length) {
      box.innerHTML = '<p class="mk-muted">You haven’t bid on anything yet. Pick an item above to start.</p>';
      return;
    }
    box.innerHTML = `<ul class="mk-pos-list">${list.map((a) => {
      const p = phase(a);
      return `<li class="mk-pos">
        <button class="mk-pos__q" type="button" data-open="${esc(a.id)}">${esc(a.title)}</button>
        ${chip(a)}
        <dl class="mk-pos__stats">
          <div><dt>Your bid</dt><dd>${money(a.you.best)}</dd></div>
          <div><dt>${p === 'ended' ? 'Sold for' : 'Top bid'}</dt><dd>${money(a.top)}</dd></div>
          <div><dt>Your paddle</dt><dd>No. ${a.you.paddle}</dd></div>
          <div><dt>Time</dt><dd data-clock="${esc(a.id)}">${clock(a)}</dd></div>
        </dl>
      </li>`;
    }).join('')}</ul>`;
  }

  /* ---------- Alerts ---------- */
  const toastEl = $('[data-toast]');
  let toastTimer = null;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), 5000);
  }

  const canNotify = 'Notification' in window;
  function alerts() {
    const me = S.me;
    const box = $('[data-alerts]');
    const tools = $('[data-alert-tools]');
    tools.hidden = !me;
    if (!me) {
      box.innerHTML = '<p class="mk-muted">When someone outbids you, or you win, it shows up here.</p>';
      $('[data-alert-count]').textContent = '';
      return;
    }
    const unread = me.notices.filter((n) => !n.read);
    $('[data-alert-count]').textContent = unread.length ? `${unread.length} new` : '';
    box.innerHTML = me.notices.length
      ? me.notices.map((n) => `<button class="au-alert${n.read ? '' : ' is-new'}" type="button" data-open="${esc(n.auction)}">
          <i class="au-alert__dot au-alert__dot--${esc(n.kind)}"></i>
          <span>${esc(n.text)}<small>${ago(now() - n.t)}</small></span>
        </button>`).join('')
      : '<p class="mk-muted">Nothing yet. When someone outbids you, or you win, it shows up here.</p>';
    $('[data-pref-email]').checked = me.emails;
    $('[data-mark-read]').hidden = !unread.length;
    $('[data-browser-alerts]').hidden = !canNotify || Notification.permission !== 'default';

    // Anything that arrived since the last check gets a pop-up
    if (known === null) {
      known = new Set(me.notices.map((n) => n.id));
      return;
    }
    const fresh = me.notices.filter((n) => !known.has(n.id));
    fresh.forEach((n) => known.add(n.id));
    if (!fresh.length) return;
    toast(fresh[0].text);
    if (canNotify && Notification.permission === 'granted') {
      try {
        fresh.forEach((n) => new Notification('Tower Auction', { body: n.text, icon: 'images/ptc-logo.png', tag: `ta-${n.id}` }));
      } catch (e) {}
    }
  }
  $('[data-mark-read]').addEventListener('click', async () => {
    const s = M.current();
    if (!s) return;
    await M.call({ action: 'seen', token: s.token });
    refresh();
  });
  $('[data-pref-email]').addEventListener('change', async (e) => {
    const s = M.current();
    if (!s) return;
    const r = await M.call({ action: 'prefs', token: s.token, emails: e.target.checked });
    toast(r.ok ? (r.emails ? 'Email alerts are on.' : 'Email alerts are off.') : 'Couldn’t save that. Try again.');
  });
  $('[data-browser-alerts]').addEventListener('click', async (e) => {
    const answer = await Notification.requestPermission();
    e.target.hidden = true;
    toast(answer === 'granted' ? 'Alerts are on for this browser while the site is open.' : 'Alerts are blocked in this browser.');
  });

  /* ---------- The bid panel ---------- */
  const panel = $('[data-panel]');
  let ticketKey = '';
  let touched = false; // has the person typed their own amount?
  let armed = null; // the amount waiting for a second click
  let sending = false;
  let shownMin = null; // the lowest bid the panel last showed

  function openPanel(id) {
    const a = find(id);
    if (!a) return;
    openId = id;
    shownMin = null;
    ticketKey = '';
    touched = false;
    armed = null;
    panel.innerHTML = `<div class="mk-dialog__panel">
      <button class="mk-dialog__close" type="button" data-close aria-label="Close">✕</button>
      <div class="mk-dialog__meta"><span class="mk-tag">${esc(a.type)}</span><span data-clock="${esc(a.id)}">${clock(a)}</span><span data-d-count></span></div>
      <h2 class="mk-dialog__q" id="au-q">${esc(a.title)}</h2>
      <div class="mk-dialog__grid">
        <div class="au-detail">
          ${a.image ? `<img class="au-detail__img" src="${esc(a.image)}" alt="" />` : ''}
          ${a.desc ? `<p class="au-detail__desc">${esc(a.desc)}</p>` : ''}
          <div class="mk-rules"><h4>Bids so far</h4><ol class="au-hist" data-d-hist></ol></div>
          <div class="mk-rules"><h4>The details</h4><p data-d-rules></p></div>
        </div>
        <div class="mk-ticket" data-d-ticket></div>
      </div>
    </div>`;
    panelUpdate();
    if (!panel.open) panel.showModal();
  }
  panel.addEventListener('click', (e) => {
    if (e.target === panel || e.target.closest('[data-close]')) panel.close();
  });
  panel.addEventListener('close', () => (openId = null));

  function panelUpdate() {
    const a = find(openId);
    if (!a) return panel.close();
    const p = phase(a);
    $('[data-d-count]', panel).textContent = `${plural(a.bids, 'bid')} · ${plural(a.bidders, 'bidder')}`;
    $('[data-d-hist]', panel).innerHTML = a.history.length
      ? a.history.map((h, i) => `<li${h.you ? ' class="is-you"' : ''}><span>${h.you ? 'You' : `Paddle ${h.paddle}`}${i === 0 ? '<em>Top bid</em>' : ''}</span><small>${ago(now() - h.t)}</small><b>${money(h.amount)}</b></li>`).join('')
      : '<li class="au-hist__none">No bids yet. Be the first.</li>';
    $('[data-d-rules]', panel).textContent = `Bidding starts at ${money(a.start)}. Each new bid must beat the top bid by at least ${money(a.inc)}. ${p === 'soon' ? `Opens ${when(a.opens)} and closes ${when(a.closes)}.` : `${p === 'ended' ? 'Closed' : 'Closes'} ${when(a.closes)}.`} A bid in the last two minutes adds two more minutes.`;

    const ticket = $('[data-d-ticket]', panel);
    const key = `${p}:${S.me ? 'in' : 'out'}`;
    if (key !== ticketKey) {
      ticketKey = key;
      ticket.className = `mk-ticket${p === 'live' ? '' : ' mk-ticket--closed'}`;
      if (p === 'soon') {
        ticket.innerHTML = `<h4>Not open yet.</h4><p>Bidding opens ${esc(when(a.opens))} and starts at ${money(a.start)}.</p>`;
      } else if (p === 'ended') {
        ticket.innerHTML = '<h4 data-d-result></h4><p data-d-result-note></p>';
      } else if (!S.me) {
        ticket.innerHTML = `<div class="au-now"><small data-d-toplabel></small><b data-d-top></b></div>
          <a class="btn btn--ink mk-submit" href="login.html?next=index.html"><span>Sign in to bid</span></a>
          <p class="mk-ticket__fine">No account yet? You can create one on the same page.</p>`;
      } else {
        ticket.innerHTML = `<div class="au-now"><small data-d-toplabel></small><b data-d-top></b><span data-d-chip></span></div>
          <label class="mk-amount"><span>Your bid</span><input type="number" inputmode="decimal" step="any" min="0" data-d-amount /><i>USD</i></label>
          <div class="mk-chips" data-d-chips></div>
          <p class="mk-error" role="alert" data-d-error></p>
          <button class="btn btn--ink mk-submit" type="button" data-d-submit><span></span></button>
          <p class="mk-ticket__fine" data-d-fine></p>`;
        const input = $('[data-d-amount]', ticket);
        input.addEventListener('input', () => {
          touched = true;
          disarm();
        });
        input.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
        $('[data-d-submit]', ticket).addEventListener('click', submit);
        $('[data-d-chips]', ticket).addEventListener('click', (e) => {
          const b = e.target.closest('[data-amount]');
          if (!b) return;
          input.value = b.dataset.amount;
          touched = true;
          disarm();
        });
      }
    }

    if (p === 'ended') {
      const won = a.you && a.you.leading;
      $('[data-d-result]', ticket).textContent = a.top == null ? 'Ended with no bids.' : won ? `You won, at ${money(a.top)}.` : `Sold for ${money(a.top)}.`;
      $('[data-d-result-note]', ticket).textContent = a.top == null ? 'Nobody bid on this one.' : won ? 'The organizers will be in touch about payment and pickup.' : a.you ? `Your best bid was ${money(a.you.best)}.` : `The winning bidder was Paddle ${a.history[0].paddle}.`;
    }
    if (p !== 'live') return;
    $('[data-d-toplabel]', ticket).textContent = a.top == null ? 'Starting bid' : 'Top bid';
    $('[data-d-top]', ticket).textContent = money(a.top == null ? a.start : a.top);
    if (!S.me) return;
    $('[data-d-chip]', ticket).innerHTML = chip(a);
    const input = $('[data-d-amount]', ticket);
    // Keep the box at the lowest allowed bid, unless they've typed something that still stands
    const moved = shownMin != null && a.min > shownMin;
    if (!touched || (moved && Number(input.value) < a.min)) {
      if (touched && moved) say(`Someone bid higher. The lowest bid is now ${money(a.min)}.`);
      input.value = a.min;
      touched = false;
      disarm();
    }
    shownMin = a.min;
    $('[data-d-chips]', ticket).innerHTML = [0, 1, 2, 5].map((k) => {
      const v = Math.round((a.min + k * a.inc) * 100) / 100;
      return `<button type="button" data-amount="${v}">${money(v)}</button>`;
    }).join('');
    $('[data-d-fine]', ticket).textContent = `${a.you ? `You’re Paddle ${a.you.paddle} here.` : 'You’ll get a paddle number.'} Nobody sees your name. A bid is a promise to pay if you win.`;
    label();
  }

  function say(text) {
    const el = $('[data-d-error]', panel);
    if (el) el.textContent = text;
  }
  function label() {
    const btn = $('[data-d-submit]', panel);
    if (!btn) return;
    const v = Number($('[data-d-amount]', panel).value);
    btn.disabled = sending;
    $('span', btn).textContent = sending ? 'Placing your bid…' : armed != null ? `Tap again to confirm ${money(armed)}` : v > 0 ? `Bid ${money(v)}` : 'Place bid';
    btn.classList.toggle('btn--blue', armed != null);
    btn.classList.toggle('btn--ink', armed == null);
  }
  let armTimer = null;
  function disarm() {
    armed = null;
    clearTimeout(armTimer);
    label();
  }

  // Two clicks to bid, so a slip of the finger can't commit you
  async function submit() {
    const a = find(openId);
    const s = M.current();
    if (!a || !s || sending) return;
    const amount = Math.round(Number($('[data-d-amount]', panel).value) * 100) / 100;
    if (!(amount > 0)) return say('Type the amount you want to bid.');
    if (amount < a.min) return say(`The lowest bid right now is ${money(a.min)}.`);
    if (amount > 1000000) return say('That’s more than this site allows.');
    if (armed !== amount) {
      say('');
      armed = amount;
      clearTimeout(armTimer);
      armTimer = setTimeout(disarm, 6000);
      return label();
    }
    armed = null;
    sending = true;
    label();
    const r = await M.call({ action: 'bid', token: s.token, auction: a.id, amount });
    sending = false;
    if (r.ok) {
      touched = false;
      say('');
      apply(r);
      toast(`You’re the top bidder on ${a.title} at ${money(amount)}.`);
      return;
    }
    label();
    if (r.error === 'low') say(`Someone got in first. The lowest bid is now ${money(r.min)}.`);
    else if (r.error === 'closed' || r.error === 'no-auction') say('This auction has closed.');
    else if (r.error === 'not-open') say('Bidding hasn’t opened yet.');
    else if (r.error === 'signed-out') say('You’ve been signed out. Sign in again to bid.');
    else if (r.error === 'network') say('Couldn’t reach the server. Check your connection and try again.');
    else say('That didn’t go through. Try again.');
    if (r.error !== 'network') refresh();
  }

  status('Loading the auctions…');
  refresh();
})();
