/* Admin page: post an item, watch the bidding with real names, close or cancel, manage who's in. */
(() => {
  const M = window.TAMember;
  const root = document.querySelector('[data-admin]');
  if (!M || !root) return;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const { esc, money, left, when } = M;

  const gate = $('[data-gate]');
  const session = M.current();
  let A = null;
  let skew = 0;
  const now = () => Date.now() + skew;
  const phase = (a) => (a.phase === 'cancelled' ? 'cancelled' : now() < a.opens ? 'soon' : now() < a.closes ? 'live' : 'ended');

  const toastEl = $('[data-toast]');
  let toastTimer = null;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), 4000);
  }

  function shut(html) {
    root.hidden = true;
    gate.hidden = false;
    $('[data-gate-text]').innerHTML = html;
  }
  const send = (what, extra) => M.call(Object.assign({ action: 'admin', do: what, token: session.token }, extra));

  function apply(r) {
    if (!r.ok) {
      if (r.error === 'not-admin') shut('This page is for admins. Ask an admin to add you, or <a class="mk-inline" href="index.html">go back to the auctions</a>.');
      else if (r.error === 'signed-out') shut('<a class="mk-inline" href="login.html?next=admin.html">Sign in</a> to open the admin page.');
      else if (r.error === 'offline') shut('The auction server isn’t set up yet.');
      else if (!A) shut('Couldn’t reach the auction server. Reload to try again.');
      return false;
    }
    skew = r.now - Date.now();
    A = r;
    gate.hidden = true;
    root.hidden = false;
    render();
    return true;
  }
  async function load() {
    apply(await send('state'));
  }

  /* ---------- Auctions, with real names ---------- */
  const LABEL = { live: 'Live', soon: 'Upcoming', ended: 'Ended', cancelled: 'Cancelled' };
  function clock(a) {
    const p = phase(a);
    if (p === 'soon') return `Opens in ${left(a.opens - now())}`;
    if (p === 'live') return `${left(a.closes - now())} left`;
    return p === 'ended' ? `Ended ${when(a.closes)}` : 'Cancelled';
  }
  const open = new Set(); // auctions whose bid list is showing

  let last = '';
  function render() {
    const list = $('[data-auctions]');
    const html = A.auctions.length ? A.auctions.map((a) => {
      const p = phase(a);
      const top = a.bids[0];
      const result = p === 'cancelled' ? 'Cancelled. Nobody wins.'
        : !top ? (p === 'ended' ? 'Ended with no bids.' : 'No bids yet.')
        : `${p === 'ended' ? 'Sold to' : 'Winning:'} <b>${esc(top.name)}</b> (<a class="mk-inline" href="mailto:${esc(top.email)}">${esc(top.email)}</a>) ${p === 'ended' ? 'for' : 'at'} <b>${money(top.amount)}</b>`;
      const running = p === 'live' || p === 'soon';
      return `<article class="box au-admin" data-id="${esc(a.id)}">
        <div class="au-admin__head">
          <div>
            <div class="mk-card__top"><span class="mk-tag">${esc(a.type)}</span><span class="au-chip au-chip--${p}">${LABEL[p]}</span><span data-clock="${esc(a.id)}">${clock(a)}</span></div>
            <h3>${esc(a.title)}</h3>
            <p class="au-admin__result">${result}</p>
          </div>
          <div class="au-price"><small>${top ? 'Top bid' : 'Starting bid'}</small><b>${money(top ? top.amount : a.start)}</b></div>
        </div>
        <div class="au-admin__tools">
          <button class="mk-link" type="button" data-toggle>${open.has(a.id) ? 'Hide' : 'Show'} bids (${a.bids.length})</button>
          ${p === 'live' ? '<button class="mk-link" type="button" data-act="extend" data-say="Added an hour.">Add 1 hour</button>' : ''}
          ${running ? '<button class="mk-link" type="button" data-act="end" data-confirm="End it now? The top bid wins." data-say="Auction ended.">End now</button>' : ''}
          ${running ? '<button class="mk-link au-danger" type="button" data-act="cancel" data-confirm="Cancel it? Nobody wins." data-say="Auction cancelled.">Cancel</button>' : ''}
        </div>
        ${open.has(a.id) ? (a.bids.length ? `<div class="au-table"><table>
          <thead><tr><th>Paddle</th><th>Name</th><th>Email</th><th>Bid</th><th>When</th><th></th></tr></thead>
          <tbody>${a.bids.map((b) => `<tr><td>No. ${b.paddle}</td><td>${esc(b.name)}</td><td>${esc(b.email)}</td><td><b>${money(b.amount)}</b></td><td>${when(b.t)}</td>
            <td>${p === 'live' ? `<button class="mk-link au-danger" type="button" data-act="unbid" data-row="${b.row}" data-confirm="Remove this bid?" data-say="Bid removed.">Remove</button>` : ''}</td></tr>`).join('')}</tbody>
        </table></div>` : '<p class="mk-muted">No bids yet.</p>') : ''}
      </article>`;
    }).join('') : '<p class="mk-muted">Nothing posted yet. Use the form above to post your first item.</p>';
    const key = html.replace(/data-clock="[^"]*">[^<]*</g, '');
    if (key !== last && !$('[data-armed]', list)) {
      list.innerHTML = html;
      last = key;
    }

    $('[data-people-count]').textContent = `${A.people.length} ${A.people.length === 1 ? 'person' : 'people'}`;
    $('[data-people]').innerHTML = `<div class="au-table"><table>
      <thead><tr><th>Name</th><th>Email</th><th>Bids</th><th></th></tr></thead>
      <tbody>${A.people.map((p) => `<tr><td>${esc(p.name)}${p.admin ? ' <span class="au-chip au-chip--won">Admin</span>' : ''}</td><td>${esc(p.email)}</td><td>${p.bids}</td>
        <td><button class="mk-link" type="button" data-role="${esc(p.email)}" data-admin-on="${p.admin ? '' : '1'}">${p.admin ? 'Remove admin' : 'Make admin'}</button></td></tr>`).join('')}</tbody>
    </table></div>`;
    $('[data-code-state]').textContent = A.joinCode ? 'On' : 'Off';
    const code = $('[data-code]').code;
    if (document.activeElement !== code) code.value = A.joinCode;
  }

  setInterval(() => {
    if (!A) return;
    $$('[data-clock]').forEach((el) => {
      const a = A.auctions.find((x) => x.id === el.dataset.clock);
      if (a) el.textContent = clock(a);
    });
  }, 1000);

  // Buttons that change things ask "sure?" on the first click
  $('[data-auctions]').addEventListener('click', async (e) => {
    const card = e.target.closest('[data-id]');
    if (!card) return;
    const id = card.dataset.id;
    if (e.target.closest('[data-toggle]')) {
      if (open.has(id)) open.delete(id);
      else open.add(id);
      return render();
    }
    const btn = e.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    if (btn.dataset.confirm && !btn.hasAttribute('data-armed')) {
      btn.setAttribute('data-armed', '');
      btn.dataset.label = btn.textContent;
      btn.textContent = `${btn.dataset.confirm} Click again.`;
      setTimeout(() => {
        if (!btn.isConnected || !btn.hasAttribute('data-armed')) return;
        btn.removeAttribute('data-armed');
        btn.textContent = btn.dataset.label;
      }, 5000);
      return;
    }
    btn.removeAttribute('data-armed');
    btn.disabled = true;
    const r = await send(btn.dataset.act, { auction: id, row: Number(btn.dataset.row) || undefined, minutes: 60 });
    if (apply(r)) toast(btn.dataset.say);
    else {
      toast(r.error === 'closed' ? 'That auction has already closed.' : 'That didn’t work. Try again.');
      load();
    }
  });

  $('[data-people]').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-role]');
    if (!btn) return;
    btn.disabled = true;
    const r = await send('role', { email: btn.dataset.role, admin: btn.dataset.adminOn === '1' });
    if (apply(r)) toast('Saved.');
    else {
      btn.disabled = false;
      toast(r.error === 'self' ? 'You can’t remove yourself as admin.' : 'That didn’t work. Try again.');
    }
  });

  $('[data-code]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await send('joincode', { code: e.target.code.value });
    e.target.code.blur();
    toast(apply(r) ? (A.joinCode ? 'Join code saved.' : 'Join code removed. Anyone can sign up.') : 'That didn’t work. Try again.');
  });

  /* ---------- Post an item ---------- */
  const form = $('[data-new]');
  const err = $('[data-new-error]');
  const chips = $$('[data-minutes]', form);
  function pressChips() {
    const total = Number(form.amount.value) * Number(form.unit.value);
    chips.forEach((c) => c.setAttribute('aria-pressed', String(Number(c.dataset.minutes) === total)));
  }
  chips.forEach((c) => c.addEventListener('click', () => {
    const m = Number(c.dataset.minutes);
    const unit = m % 1440 === 0 ? 1440 : m % 60 === 0 ? 60 : 1;
    form.unit.value = String(unit);
    form.amount.value = m / unit;
    pressChips();
  }));
  form.amount.addEventListener('input', pressChips);
  form.unit.addEventListener('change', pressChips);

  let busy = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const title = M.clean(form.title.value);
    const start = Number(form.start.value);
    const inc = Number(form.inc.value);
    const minutes = Math.round(Number(form.amount.value) * Number(form.unit.value));
    const image = form.image.value.trim();
    const opens = form.opens.value ? new Date(form.opens.value).getTime() : 0;
    const bad = (input, text) => {
      const f = input.closest('.field');
      void f.offsetWidth;
      f.classList.add('is-error');
      err.textContent = text;
    };
    $$('.is-error', form).forEach((f) => f.classList.remove('is-error'));
    if (title.length < 3) return bad(form.title, 'Say what you’re auctioning.');
    if (!(start > 0)) return bad(form.start, 'The starting bid has to be more than $0.');
    if (!(inc > 0)) return bad(form.inc, 'The minimum raise has to be more than $0.');
    if (!(minutes >= 1) || minutes > 129600) return bad(form.amount, 'Bidding can stay open from 1 minute to 90 days.');
    if (opens && !(opens > Date.now())) return bad(form.opens, 'The start time has already passed. Clear it to start now.');
    if (image && !/^https:\/\/\S+$/.test(image)) return bad(form.image, 'The photo link has to start with https://');
    err.textContent = '';

    busy = true;
    $('[data-new-button]').textContent = 'Posting…';
    const r = await send('create', { title, type: form.type.value, desc: form.desc.value, start, inc, minutes, image, opens });
    busy = false;
    $('[data-new-button]').textContent = 'Post auction';
    if (!apply(r)) {
      err.textContent = r.error === 'bad-image' ? 'The photo link has to start with https://' : r.error === 'invalid' ? 'Check the form and try again.' : 'That didn’t go through. Try again.';
      return;
    }
    ['title', 'type', 'desc', 'image', 'opens'].forEach((n) => (form[n].value = ''));
    toast(opens ? `Posted. Bidding opens ${when(opens)}.` : 'Posted. Bidding is open.');
    $('#run').scrollIntoView({ behavior: 'smooth' });
  });

  /* ---------- Start ---------- */
  if (!session) {
    shut('<a class="mk-inline" href="login.html?next=admin.html">Sign in</a> to open the admin page.');
    return;
  }
  load();
  setInterval(() => !document.hidden && load(), 8000);
})();
