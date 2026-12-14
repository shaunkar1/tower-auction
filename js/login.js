/* Sign-in page: one form that switches between "Sign in" and "Create account". */
(() => {
  const form = document.querySelector('[data-auth]');
  if (!form || !window.TAMember) return;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const M = window.TAMember;

  // Where to go afterwards: only a page on this site, never an outside link
  const params = new URLSearchParams(location.search);
  const next = /^[a-z0-9-]+\.html$/.test(params.get('next') || '') ? params.get('next') : 'index.html';
  const nextName = next === 'admin.html' ? 'the admin page' : 'the auctions';

  const COPY = {
    signin: { title: 'Welcome back.', lede: 'Enter your email and password.', button: 'Sign in', auto: 'current-password' },
    signup: { title: 'Create your account.', lede: 'Your name, your email and a password. That’s all we need.', button: 'Create account', auto: 'new-password' },
  };
  let mode = params.get('mode') === 'signup' ? 'signup' : 'signin';
  let busy = false;
  let needsCode = false;

  const err = $('[data-auth-error]', form);
  const submit = $('button[type="submit"]', form);
  const NAME = /^\p{L}[\p{L}'’. -]{0,39}$/u;
  const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;

  function setMode(m) {
    mode = m;
    $$('[data-mode]', form).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
    $('[data-auth-title]', form).textContent = COPY[m].title;
    $('[data-auth-lede]', form).textContent = COPY[m].lede;
    $('[data-auth-button]', form).textContent = COPY[m].button;
    form.password.setAttribute('autocomplete', COPY[m].auto);
    $$('[data-signup-only]', form).forEach((el) => (el.hidden = m !== 'signup' || (el.hasAttribute('data-code-field') && !needsCode)));
    say('');
  }
  $$('[data-mode]', form).forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

  // Ask the server whether a join code is needed to sign up
  M.state().then((r) => {
    if (!r.ok || !r.joinCode) return;
    needsCode = true;
    setMode(mode);
  });

  function say(html) {
    err.innerHTML = html;
    $$('[data-switch]', err).forEach((b) => b.addEventListener('click', () => setMode(b.dataset.switch)));
  }
  function mark(input) {
    const field = input.closest('.field');
    void field.offsetWidth; // restart the shake
    field.classList.add('is-error');
  }
  $$('.field input', form).forEach((i) => i.addEventListener('input', () => i.closest('.field').classList.remove('is-error')));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const up = mode === 'signup';
    const first = M.clean(form.first.value);
    const last = M.clean(form.last.value);
    const email = M.clean(form.email.value).toLowerCase();
    const password = form.password.value;
    const code = M.clean(form.code.value);
    let ok = true;
    if (up && !NAME.test(first)) { mark(form.first); ok = false; }
    if (up && !NAME.test(last)) { mark(form.last); ok = false; }
    if (!EMAIL.test(email)) { mark(form.email); ok = false; }
    if (!password || (up && password.length < 6)) { mark(form.password); ok = false; }
    if (up && needsCode && !code) { mark(form.code); ok = false; }
    if (!ok) return say(up ? 'Check the highlighted fields. Your password needs at least 6 characters.' : 'Enter your email and password.');

    busy = true;
    submit.disabled = true;
    $('[data-auth-button]', form).textContent = up ? 'Creating your account…' : 'Signing in…';
    const res = up ? await M.signUp({ first, last, email, password, code, emails: form.emails.checked }) : await M.signIn(email, password);
    busy = false;
    submit.disabled = false;
    $('[data-auth-button]', form).textContent = COPY[mode].button;

    if (res.error === 'exists') return say('There’s already an account for that email. <button type="button" data-switch="signin">Sign in instead</button>');
    if (res.error === 'missing') return say('We couldn’t find an account for that email. <button type="button" data-switch="signup">Create one</button>');
    if (res.error === 'bad-code') {
      needsCode = true;
      setMode('signup');
      mark(form.code);
      return say('That join code isn’t right. Ask the organizers for it.');
    }
    if (res.error === 'locked') return say('Too many wrong tries for that email. Wait 5 minutes, then try again.');
    if (res.error === 'invalid') return say('Check what you typed, then try again.');
    if (res.error === 'offline') return say('Sign-in isn’t open yet. Check back soon.');
    if (res.error === 'network') return say('Couldn’t reach the auction server. Check your connection and try again.');
    if (res.error === 'mismatch') {
      mark(form.password);
      form.password.value = '';
      return say('That password doesn’t match that email. Try again.');
    }
    if (res.error || !res.member) return say('Something went wrong on the server. Try again in a moment.');
    done(res.member, up);
  });

  // Signed in: say hello, then carry on to the page they came from
  const doneCard = $('[data-auth-done]');
  function done(member, isNew) {
    $('[data-done-avatar]').textContent = (member.first[0] + member.last[0]).toUpperCase();
    $('[data-done-title]').textContent = isNew ? `Welcome, ${member.first}.` : `Welcome back, ${member.first}.`;
    $('[data-done-text]').textContent = `Taking you to ${nextName}…`;
    $('[data-done-actions]').hidden = true;
    form.hidden = true;
    doneCard.hidden = false;
    setTimeout(() => location.assign(next), 1000);
  }

  // Already signed in: offer the way on, or a way out
  const me = M.current();
  if (me) {
    $('[data-done-avatar]').textContent = (me.first[0] + me.last[0]).toUpperCase();
    $('[data-done-title]').textContent = `You’re signed in as ${me.first} ${me.last}.`;
    $('[data-done-text]').textContent = 'Not you? Sign out and sign in with your own account.';
    $('[data-done-next]').setAttribute('href', next);
    form.hidden = true;
    doneCard.hidden = false;
  }
  $('[data-signout]').addEventListener('click', () => {
    M.signOut();
    location.reload();
  });

  setMode(mode);
})();
