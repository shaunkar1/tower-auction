/* Tower Auction accounts, and the connection to the auction server.
 *
 * The server is a Google Sheet behind an Apps Script web app (apps-script/Code.gs). People create an
 * account with their name, email and a password; the server keeps only a salted hash of the password and
 * hands back a token, which this browser keeps so the person stays signed in.
 */
(() => {
  const SESSION = 'ta-session-v1';
  const API = window.TA_API || '';

  const read = () => {
    try {
      return JSON.parse(localStorage.getItem(SESSION));
    } catch (e) {
      return null;
    }
  };
  const write = (v) => {
    try {
      if (v) localStorage.setItem(SESSION, JSON.stringify(v));
      else localStorage.removeItem(SESSION);
    } catch (e) {}
  };

  const clean = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, ' ').trim();

  // Plain-text POST: Apps Script answers it without a CORS preflight
  async function call(payload) {
    if (!API) return { ok: false, error: 'offline' };
    try {
      const res = await fetch(API, { method: 'POST', body: JSON.stringify(payload) });
      return await res.json();
    } catch (e) {
      return { ok: false, error: 'network' };
    }
  }

  function current() {
    const s = read();
    return s && s.token ? s : null;
  }
  // Keep the saved name and admin flag in step with what the server says
  function sync(me) {
    const s = current();
    if (s && me) write({ token: s.token, first: me.first, last: me.last, admin: Boolean(me.admin) });
  }

  async function enter(payload) {
    const r = await call(payload);
    if (!r.ok) return { error: r.error };
    write({ token: r.token, first: r.me.first, last: r.me.last, admin: Boolean(r.me.admin) });
    return { member: current() };
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const money = (n) => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

  // "3h 12m", "4m 09s": how long until a time, by the server's clock
  function left(ms) {
    if (ms <= 0) return '0s';
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d) return `${d}d ${h}h`;
    if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
    return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  }
  function ago(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    if (s < 45) return 'just now';
    if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
    if (s < 86400) return `${Math.round(s / 3600)}h ago`;
    return `${Math.round(s / 86400)}d ago`;
  }
  const when = (t) => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  window.TAMember = {
    online: Boolean(API),
    current,
    sync,
    clean,
    call,
    esc,
    money,
    left,
    ago,
    when,
    state: () => {
      const s = current();
      return call(s ? { action: 'state', token: s.token } : { action: 'state' });
    },
    signUp: (f) => enter(Object.assign({ action: 'signup' }, f)),
    signIn: (email, password) => enter({ action: 'signin', email, password }),
    signOut: () => write(null),
  };
})();
