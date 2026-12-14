/**
 * Tower Auction server.
 *
 * A Google Sheet is the database. This script, deployed as a web app, is the only thing that writes to
 * it, and the site talks to it.
 *
 * Tabs:
 *   Auctions  one row per item. Posted from the site's admin page; you can also edit rows here.
 *   Bids      every bid, newest at the bottom. Written by the script.
 *   Accounts  one row per person. Type "admin" in the role column to let someone run auctions.
 *   Notices   the alerts people see on the site (outbid, won, and so on). Written by the script.
 *   Settings  the join code. Leave it empty to let anyone create an account.
 *
 * One-time setup:
 *   1. Make a Google Sheet, then Extensions > Apps Script. Replace the starter code with this file and save.
 *   2. Choose "setup" in the function menu at the top and press Run. Allow the access Google asks for.
 *   3. Deploy > New deployment > Select type: Web app. Execute as: Me. Who has access: Anyone. Deploy.
 *   4. Copy the web app URL (it ends in /exec) into js/config.js on the site.
 *   After editing this file later: Deploy > Manage deployments > edit > Version: New version > Deploy.
 *
 * The first account created on the site becomes the admin.
 */

// Leave empty when this script is attached to the sheet (Extensions > Apps Script). For a standalone
// script, put the sheet's ID here: the long code in its address between /d/ and /edit.
const SHEET_ID = '';

// Where the site lives. Emails link back to it.
const SITE_URL = 'https://shaunkar1.github.io/tower-auction/';
const SITE_NAME = 'Tower Auction';

const SNIPE_MS = 2 * 60 * 1000; // a bid in the last 2 minutes keeps the auction open 2 more minutes
const MAX_BID = 1000000;
const TABS = { auctions: 'Auctions', bids: 'Bids', accounts: 'Accounts', notices: 'Notices', settings: 'Settings' };

// Column positions (0-based)
const AU = { id: 0, title: 1, type: 2, desc: 3, image: 4, start: 5, inc: 6, opens: 7, closes: 8, status: 9, settled: 10, winner: 11, price: 12, by: 13 };
const AUCTION_HEADERS = ['id', 'item', 'type', 'description', 'image link (optional)', 'starting bid', 'minimum raise', 'opens', 'closes', 'status (type cancelled to pull it)', 'settled (managed)', 'winner (managed)', 'winning bid (managed)', 'posted by'];
const AC = { key: 0, first: 1, last: 2, email: 3, salt: 4, hash: 5, token: 6, created: 7, role: 8, emails: 9 };
const ACCOUNT_HEADERS = ['key', 'first name', 'last name', 'email', 'salt', 'password hash', 'token', 'created', 'role (admin or blank)', 'email alerts'];
const B = { time: 0, auction: 1, key: 2, name: 3, amount: 4 };
const BID_HEADERS = ['time', 'auction', 'account', 'name', 'amount'];
const N = { time: 0, key: 1, auction: 2, kind: 3, text: 4, read: 5 };
const NOTICE_HEADERS = ['time', 'account', 'auction', 'kind', 'text', 'read'];

/* ---------- Setup ---------- */

function setup() {
  const book = SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  PropertiesService.getScriptProperties().setProperty('SHEET_ID', book.getId());
  makeTab_(book, TABS.auctions, AUCTION_HEADERS, [], [AU.id, AU.title, AU.type, AU.desc, AU.image, AU.status, AU.winner, AU.by]);
  makeTab_(book, TABS.bids, BID_HEADERS, [], [B.auction, B.key, B.name]);
  makeTab_(book, TABS.accounts, ACCOUNT_HEADERS, [], [AC.key, AC.first, AC.last, AC.email, AC.salt, AC.hash, AC.token, AC.role]);
  makeTab_(book, TABS.notices, NOTICE_HEADERS, [], [N.key, N.auction, N.kind, N.text]);
  makeTab_(book, TABS.settings, ['setting', 'value'], [['join code', '']], [0, 1]);
  const blank = book.getSheetByName('Sheet1');
  if (blank && blank.getLastRow() === 0 && book.getSheets().length > 1) book.deleteSheet(blank);
  // Close auctions and send the emails on time, even when nobody has the site open
  if (!ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === 'tick')) {
    ScriptApp.newTrigger('tick').timeBased().everyMinutes(5).create();
  }
}

// Never overwrites a tab that's already there, so running setup again is safe
function makeTab_(book, name, headers, rows, textCols) {
  if (book.getSheetByName(name)) return;
  const sh = book.insertSheet(name);
  textCols.forEach((c) => sh.getRange(1, c + 1, sh.getMaxRows(), 1).setNumberFormat('@'));
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  if (rows.length) sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
  sh.setFrozenRows(1);
}

function tick() {
  settleDue_();
}

/* ---------- Web app ---------- */

function doGet() {
  return respond_(() => state_(null));
}

function doPost(e) {
  return respond_(() => {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    switch (body.action) {
      case 'state': return state_(body.token);
      case 'signup': return locked_(() => signUp_(body));
      case 'signin': return signIn_(body);
      case 'bid': return locked_(() => bid_(body));
      case 'seen': return seen_(body);
      case 'prefs': return prefs_(body);
      case 'admin': return admin_(body);
      default: throw fail_('bad-request');
    }
  });
}

function respond_(fn) {
  let out;
  try {
    out = Object.assign({ ok: true }, fn());
  } catch (err) {
    out = err && err.code ? Object.assign({ ok: false, error: err.code }, err.extra) : { ok: false, error: 'server', message: String((err && err.message) || err) };
  }
  out.now = Date.now();
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(code, extra) {
  const e = new Error(code);
  e.code = code;
  e.extra = extra || {};
  return e;
}

// One writer at a time, so two people can't both place the same winning bid
function locked_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Reading and writing the sheet ---------- */

function book_() {
  const id = SHEET_ID || PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}
function tab_(name) {
  const sh = book_().getSheetByName(name);
  if (!sh) throw fail_('setup');
  return sh;
}
function rows_(name) {
  return tab_(name).getDataRange().getValues().slice(1).map((v, i) => ({ row: i + 2, v }));
}
function put_(name, row, col, value) {
  tab_(name).getRange(row, col + 1, 1, 1).setValues([[value]]);
}

const cache_ = () => CacheService.getScriptCache();
const time_ = (v) => {
  const t = Object.prototype.toString.call(v) === '[object Date]' ? v.getTime() : v ? new Date(v).getTime() : NaN;
  return Number.isFinite(t) ? t : 0;
};
const r2_ = (x) => Math.round(x * 100) / 100;
const str_ = (v) => String(v == null ? '' : v).trim();
const clean_ = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
// Text from the site goes into the sheet as plain text, never as a formula
const safe_ = (s) => (/^[=+\-@]/.test(s) ? `'${s}` : s);
const money_ = (n) => `$${Number(n).toFixed(2).replace(/\.00$/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;

// Auctions and bids together. The site asks for these every few seconds, so a copy is kept for a moment.
function snap_(fresh) {
  if (!fresh) {
    try {
      const hit = cache_().get('snap');
      if (hit) return JSON.parse(hit);
    } catch (e) {}
  }
  const auctions = rows_(TABS.auctions).filter((r) => str_(r.v[AU.id])).map((r) => ({
    row: r.row,
    id: str_(r.v[AU.id]),
    title: str_(r.v[AU.title]),
    type: str_(r.v[AU.type]),
    desc: str_(r.v[AU.desc]),
    image: /^https:\/\//.test(str_(r.v[AU.image])) ? str_(r.v[AU.image]) : '',
    start: Number(r.v[AU.start]) > 0 ? r2_(Number(r.v[AU.start])) : 1,
    inc: Number(r.v[AU.inc]) > 0 ? r2_(Number(r.v[AU.inc])) : 1,
    opens: time_(r.v[AU.opens]),
    closes: time_(r.v[AU.closes]),
    cancelled: /^cancel/i.test(str_(r.v[AU.status])),
    settled: time_(r.v[AU.settled]),
    by: str_(r.v[AU.by]),
  }));
  const bids = rows_(TABS.bids).filter((r) => str_(r.v[B.auction]) && Number(r.v[B.amount]) > 0).map((r) => ({
    row: r.row,
    t: time_(r.v[B.time]),
    auction: str_(r.v[B.auction]),
    key: str_(r.v[B.key]),
    name: str_(r.v[B.name]),
    amount: r2_(Number(r.v[B.amount])),
  }));
  const snap = { auctions, bids };
  try {
    cache_().put('snap', JSON.stringify(snap), 6);
  } catch (e) {} // too big to keep: read the sheet each time
  return snap;
}
const stale_ = () => cache_().remove('snap');

function accounts_() {
  return rows_(TABS.accounts).filter((r) => str_(r.v[AC.key])).map((r) => ({
    row: r.row,
    key: str_(r.v[AC.key]),
    first: str_(r.v[AC.first]),
    last: str_(r.v[AC.last]),
    email: str_(r.v[AC.email]),
    salt: str_(r.v[AC.salt]),
    hash: str_(r.v[AC.hash]),
    token: str_(r.v[AC.token]),
    created: time_(r.v[AC.created]),
    admin: /^admin$/i.test(str_(r.v[AC.role])),
    emails: r.v[AC.emails] === true || /^(true|yes)$/i.test(str_(r.v[AC.emails])),
  }));
}

// Who a token belongs to. Kept for a minute so the sheet isn't read on every refresh.
function who_(token, fresh) {
  token = str_(token);
  if (!/^[0-9a-f-]{20,60}$/i.test(token)) return null;
  if (!fresh) {
    try {
      const hit = cache_().get(`who:${token}`);
      if (hit) return JSON.parse(hit);
    } catch (e) {}
  }
  const a = accounts_().find((x) => x.token === token) || null;
  if (a) cache_().put(`who:${token}`, JSON.stringify(a), 60);
  else cache_().remove(`who:${token}`);
  return a;
}
function need_(token, fresh) {
  const a = who_(token, fresh);
  if (!a) throw fail_('signed-out');
  return a;
}

function setting_(name) {
  const hit = cache_().get(`set:${name}`);
  if (hit != null) return hit;
  const row = rows_(TABS.settings).find((r) => str_(r.v[0]).toLowerCase() === name);
  const value = row ? str_(row.v[1]) : '';
  cache_().put(`set:${name}`, value, 60);
  return value;
}

/* ---------- The state of each auction ---------- */

function phase_(a, now) {
  if (a.cancelled) return 'cancelled';
  if (now < a.opens) return 'soon';
  return now < a.closes ? 'live' : 'ended';
}

// Bids on one auction, oldest first, with each bidder's paddle number (1 = first to bid)
function book2_(a, bids) {
  const mine = bids.filter((b) => b.auction === a.id);
  const paddles = {};
  let n = 0;
  let top = null;
  mine.forEach((b) => {
    if (!paddles[b.key]) paddles[b.key] = ++n;
    if (!top || b.amount > top.amount) top = b;
  });
  return { bids: mine, paddles, bidders: n, top };
}

// What everyone may see: bidders are only ever shown as a paddle number
function public_(a, bids, meKey, now) {
  const bk = book2_(a, bids);
  const phase = phase_(a, now);
  const out = {
    id: a.id, title: a.title, type: a.type, desc: a.desc, image: a.image,
    start: a.start, inc: a.inc, opens: a.opens, closes: a.closes, phase,
    top: bk.top ? bk.top.amount : null,
    min: bk.top ? r2_(bk.top.amount + a.inc) : a.start,
    bids: bk.bids.length,
    bidders: bk.bidders,
    history: bk.bids.slice(-12).reverse().map((b) => ({ paddle: bk.paddles[b.key], amount: b.amount, t: b.t, you: Boolean(meKey) && b.key === meKey })),
    you: null,
  };
  if (meKey && bk.paddles[meKey]) {
    out.you = {
      paddle: bk.paddles[meKey],
      best: Math.max.apply(null, bk.bids.filter((b) => b.key === meKey).map((b) => b.amount)),
      leading: bk.top.key === meKey,
    };
  }
  return out;
}

function notices_(key) {
  try {
    const hit = cache_().get(`n:${key}`);
    if (hit) return JSON.parse(hit);
  } catch (e) {}
  const list = rows_(TABS.notices).filter((r) => str_(r.v[N.key]) === key).slice(-25).reverse().map((r) => ({
    id: r.row,
    t: time_(r.v[N.time]),
    auction: str_(r.v[N.auction]),
    kind: str_(r.v[N.kind]),
    text: str_(r.v[N.text]),
    read: r.v[N.read] === true || /^true$/i.test(str_(r.v[N.read])),
  }));
  try {
    cache_().put(`n:${key}`, JSON.stringify(list), 30);
  } catch (e) {}
  return list;
}

function state_(token) {
  settleDue_();
  const now = Date.now();
  const me = who_(token);
  const snap = snap_();
  const out = {
    auctions: snap.auctions.filter((a) => !a.cancelled).map((a) => public_(a, snap.bids, me && me.key, now)),
    joinCode: Boolean(setting_('join code')),
    me: null,
  };
  if (me) out.me = { first: me.first, last: me.last, email: me.email, admin: me.admin, emails: me.emails, notices: notices_(me.key) };
  return out;
}

/* ---------- Alerts: on the site, and by email ---------- */

function notify_(account, auction, kind, text, email) {
  tab_(TABS.notices).appendRow([new Date(), account.key, auction.id, kind, safe_(text), false]);
  cache_().remove(`n:${account.key}`);
  if (!email || !account.emails || !account.email) return;
  try {
    if (MailApp.getRemainingDailyQuota() < 1) return;
    MailApp.sendEmail({
      to: account.email,
      name: SITE_NAME,
      subject: email,
      body: `Hi ${account.first},\n\n${text}\n\n${SITE_URL}\n\nYou can turn these emails off under "Alerts" on the site.`,
    });
  } catch (e) {} // an email that fails must never block a bid
}

/* ---------- Closing auctions ---------- */

const isDue_ = (a, now) => !a.cancelled && !a.settled && a.closes > 0 && a.closes <= now;

function settleDue_() {
  const now = Date.now();
  if (!snap_().auctions.some((a) => isDue_(a, now))) return;
  locked_(() => {
    const snap = snap_(true);
    const due = snap.auctions.filter((a) => isDue_(a, Date.now()));
    if (!due.length) return;
    const accounts = accounts_();
    const byKey = {};
    accounts.forEach((x) => (byKey[x.key] = x));
    due.forEach((a) => {
      const bk = book2_(a, snap.bids);
      const winner = bk.top ? byKey[bk.top.key] : null;
      tab_(TABS.auctions).getRange(a.row, AU.settled + 1, 1, 3).setValues([[new Date(), bk.top ? safe_(bk.top.name) : '', bk.top ? bk.top.amount : '']]);
      if (bk.top) {
        const price = money_(bk.top.amount);
        if (winner) notify_(winner, a, 'won', `You won “${a.title}” with a bid of ${price}. The organizers will be in touch about payment and pickup.`, `You won: ${a.title}`);
        Object.keys(bk.paddles).filter((k) => k !== bk.top.key && byKey[k]).forEach((k) => {
          notify_(byKey[k], a, 'lost', `The auction for “${a.title}” has ended. The winning bid was ${price}.`, `Auction ended: ${a.title}`);
        });
      }
      accounts.filter((x) => x.admin).forEach((x) => {
        const text = bk.top
          ? `“${a.title}” sold to ${bk.top.name}${winner ? ` (${winner.email})` : ''} for ${money_(bk.top.amount)}.`
          : `“${a.title}” ended with no bids.`;
        notify_(x, a, 'sold', text, `Auction closed: ${a.title}`);
      });
    });
    stale_();
  });
}

/* ---------- Accounts ---------- */

const NAME = /^\p{L}[\p{L}'’. -]{0,39}$/u;
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;

function hash_(salt, password) {
  let bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, `${salt}:${password}`, Utilities.Charset.UTF_8);
  for (let i = 0; i < 200; i++) bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes);
  return Utilities.base64Encode(bytes);
}

const myself_ = (a) => ({ first: a.first, last: a.last, email: a.email, admin: a.admin, emails: a.emails, notices: [] });

function signUp_(b) {
  const first = clean_(b.first);
  const last = clean_(b.last);
  const email = clean_(b.email).toLowerCase();
  const password = String(b.password || '');
  if (!NAME.test(first) || !NAME.test(last) || !EMAIL.test(email) || email.length > 120 || password.length < 6 || password.length > 72) throw fail_('invalid');
  const code = setting_('join code');
  if (code && clean_(b.code).toLowerCase() !== code.toLowerCase()) throw fail_('bad-code');
  const accounts = accounts_();
  if (accounts.some((a) => a.key === email)) throw fail_('exists');
  const salt = Utilities.getUuid();
  const token = Utilities.getUuid();
  const admin = accounts.length === 0; // whoever sets the site up goes first
  const emails = b.emails !== false;
  tab_(TABS.accounts).appendRow([email, first, last, email, salt, hash_(salt, password), token, new Date(), admin ? 'admin' : '', emails]);
  return { token, me: myself_({ first, last, email, admin, emails }) };
}

function signIn_(b) {
  const email = clean_(b.email).toLowerCase();
  const password = String(b.password || '');
  if (!EMAIL.test(email) || !password || password.length > 72) throw fail_('invalid');
  const misses = Number(cache_().get(`miss:${email}`)) || 0;
  if (misses >= 5) throw fail_('locked');
  const a = accounts_().find((x) => x.key === email);
  if (!a) throw fail_('missing');
  if (a.hash !== hash_(a.salt, password)) {
    cache_().put(`miss:${email}`, String(misses + 1), 300);
    throw fail_('mismatch');
  }
  cache_().remove(`miss:${email}`);
  return { token: a.token, me: myself_(a) };
}

function seen_(b) {
  const a = need_(b.token);
  const sh = tab_(TABS.notices);
  rows_(TABS.notices).filter((r) => str_(r.v[N.key]) === a.key && r.v[N.read] !== true).forEach((r) => sh.getRange(r.row, N.read + 1, 1, 1).setValues([[true]]));
  cache_().remove(`n:${a.key}`);
  return {};
}

function prefs_(b) {
  const a = need_(b.token, true);
  put_(TABS.accounts, a.row, AC.emails, b.emails === true);
  cache_().remove(`who:${a.token}`);
  return { emails: b.emails === true };
}

/* ---------- Bidding ---------- */

function bid_(b) {
  const me = need_(b.token);
  const snap = snap_(true);
  const a = snap.auctions.find((x) => x.id === b.auction && !x.cancelled);
  if (!a) throw fail_('no-auction');
  const now = Date.now();
  const phase = phase_(a, now);
  if (phase === 'soon') throw fail_('not-open');
  if (phase !== 'live') throw fail_('closed');
  const amount = Number(b.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_BID || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) throw fail_('bad-amount');
  const bk = book2_(a, snap.bids);
  const min = bk.top ? r2_(bk.top.amount + a.inc) : a.start;
  if (amount < min - 1e-9) throw fail_('low', { min });

  tab_(TABS.bids).appendRow([new Date(), a.id, me.key, safe_(`${me.first} ${me.last}`), r2_(amount)]);
  if (a.closes - now < SNIPE_MS) put_(TABS.auctions, a.row, AU.closes, new Date(now + SNIPE_MS));
  stale_();

  // Tell the person who was winning, and everyone else who has bid on this item
  const price = money_(amount);
  const others = Object.keys(bk.paddles).filter((k) => k !== me.key);
  if (others.length) {
    const byKey = {};
    accounts_().forEach((x) => (byKey[x.key] = x));
    others.filter((k) => byKey[k]).forEach((k) => {
      if (bk.top.key === k) notify_(byKey[k], a, 'outbid', `You’ve been outbid on “${a.title}”. The top bid is now ${price}.`, `You’ve been outbid: ${a.title}`);
      else notify_(byKey[k], a, 'topped', `There’s a new top bid on “${a.title}”: ${price}.`, '');
    });
  }
  return state_(b.token);
}

/* ---------- Admin ---------- */

function admin_(b) {
  const me = need_(b.token, true);
  if (!me.admin) throw fail_('not-admin');
  switch (b.do) {
    case 'state': return adminState_();
    case 'create': return locked_(() => adminCreate_(me, b));
    case 'end': return adminClose_(b, false);
    case 'cancel': return adminClose_(b, true);
    case 'extend': return locked_(() => adminExtend_(b));
    case 'unbid': return locked_(() => adminUnbid_(b));
    case 'joincode': return adminJoinCode_(b);
    case 'role': return locked_(() => adminRole_(me, b));
    default: throw fail_('bad-request');
  }
}

function adminState_() {
  settleDue_();
  const now = Date.now();
  const snap = snap_(true);
  const accounts = accounts_();
  const email = {};
  accounts.forEach((x) => (email[x.key] = x.email));
  return {
    auctions: snap.auctions.map((a) => {
      const bk = book2_(a, snap.bids);
      return {
        id: a.id, title: a.title, type: a.type, start: a.start, inc: a.inc, opens: a.opens, closes: a.closes, by: a.by,
        phase: phase_(a, now),
        top: bk.top ? bk.top.amount : null,
        bids: bk.bids.slice().reverse().map((x) => ({ row: x.row, t: x.t, name: x.name, email: email[x.key] || x.key, paddle: bk.paddles[x.key], amount: x.amount })),
      };
    }).reverse(),
    people: accounts.map((x) => ({ name: `${x.first} ${x.last}`, email: x.email, admin: x.admin, created: x.created, bids: snap.bids.filter((y) => y.key === x.key).length })),
    joinCode: setting_('join code'),
  };
}

function adminCreate_(me, b) {
  const title = clean_(b.title).slice(0, 120);
  const type = clean_(b.type).slice(0, 40) || 'Item';
  const desc = String(b.desc || '').replace(/\r/g, '').trim().slice(0, 1000);
  const image = clean_(b.image).slice(0, 500);
  const start = r2_(Number(b.start));
  const inc = r2_(Number(b.inc));
  const minutes = Number(b.minutes);
  if (title.length < 3 || !(start > 0) || start > MAX_BID || !(inc > 0) || inc > MAX_BID || !(minutes >= 1) || minutes > 60 * 24 * 90) throw fail_('invalid');
  if (image && !/^https:\/\/\S+$/.test(image)) throw fail_('bad-image');
  const now = Date.now();
  const opens = Number(b.opens) > now ? Number(b.opens) : now;
  if (opens > now + 366 * 864e5) throw fail_('invalid');
  const slug = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'item';
  const id = `${slug}-${Utilities.getUuid().slice(0, 5)}`;
  tab_(TABS.auctions).appendRow([id, safe_(title), safe_(type), safe_(desc), image, start, inc, new Date(opens), new Date(opens + minutes * 60000), '', '', '', '', `${me.first} ${me.last}`]);
  stale_();
  return Object.assign({ id }, adminState_());
}

function findAuction_(id) {
  const a = snap_(true).auctions.find((x) => x.id === id);
  if (!a) throw fail_('no-auction');
  return a;
}

// End now: the top bid wins. Cancel: nobody wins, and bidders are told.
function adminClose_(b, cancel) {
  locked_(() => {
    const a = findAuction_(b.auction);
    if (a.settled || a.cancelled) throw fail_('closed');
    if (cancel) {
      put_(TABS.auctions, a.row, AU.status, 'cancelled');
      const snap = snap_(true);
      const keys = Object.keys(book2_(a, snap.bids).paddles);
      accounts_().filter((x) => keys.indexOf(x.key) >= 0).forEach((x) => notify_(x, a, 'cancelled', `The auction for “${a.title}” was cancelled. Your bid no longer counts.`, `Auction cancelled: ${a.title}`));
    } else {
      const now = Date.now();
      if (a.opens > now) put_(TABS.auctions, a.row, AU.opens, new Date(now));
      put_(TABS.auctions, a.row, AU.closes, new Date(now));
    }
    stale_();
  });
  return adminState_();
}

function adminExtend_(b) {
  const a = findAuction_(b.auction);
  const minutes = Number(b.minutes);
  if (a.settled || a.cancelled) throw fail_('closed');
  if (!(minutes >= 1) || minutes > 60 * 24 * 30) throw fail_('invalid');
  put_(TABS.auctions, a.row, AU.closes, new Date(Math.max(a.closes, Date.now()) + minutes * 60000));
  stale_();
  return adminState_();
}

// Take back a bid that shouldn't count
function adminUnbid_(b) {
  const snap = snap_(true);
  const bid = snap.bids.find((x) => x.row === Number(b.row) && x.auction === b.auction);
  if (!bid) throw fail_('no-bid');
  const a = findAuction_(b.auction);
  if (a.settled) throw fail_('closed');
  tab_(TABS.bids).deleteRow(bid.row);
  stale_();
  return adminState_();
}

function adminJoinCode_(b) {
  const code = clean_(b.code).slice(0, 40);
  const hit = rows_(TABS.settings).find((r) => str_(r.v[0]).toLowerCase() === 'join code');
  if (hit) put_(TABS.settings, hit.row, 1, safe_(code));
  else tab_(TABS.settings).appendRow(['join code', safe_(code)]);
  cache_().remove('set:join code');
  return adminState_();
}

function adminRole_(me, b) {
  const email = clean_(b.email).toLowerCase();
  if (email === me.key) throw fail_('self');
  const a = accounts_().find((x) => x.key === email);
  if (!a) throw fail_('missing');
  put_(TABS.accounts, a.row, AC.role, b.admin === true ? 'admin' : '');
  cache_().remove(`who:${a.token}`);
  return adminState_();
}
