#!/usr/bin/env node
/* Local test server: serves the site and runs apps-script/Code.gs against a pretend Google Sheet kept in
 * memory, so everything can be tried without touching the real one.
 *
 *     node tools/dev-server.js        then open http://localhost:4173
 *
 * Emails are printed here instead of being sent. Restarting wipes the data.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT) || 4173;

/* ---------- A pretend spreadsheet ---------- */
function makeSheet(name) {
  const rows = [];
  const range = (r, c, nr, nc) => ({
    setValues(v) {
      for (let i = 0; i < nr; i++) {
        while (rows.length < r + i) rows.push([]);
        for (let j = 0; j < nc; j++) rows[r - 1 + i][c - 1 + j] = v[i][j];
      }
      return this;
    },
    setNumberFormat() { return this; },
    setFontWeight() { return this; },
  });
  return {
    name,
    rows,
    getDataRange: () => ({ getValues: () => { const w = Math.max(1, ...rows.map((r) => r.length)); return rows.map((r) => Array.from({ length: w }, (_, i) => (r[i] === undefined ? '' : r[i]))); } }),
    getRange: range,
    appendRow(v) { rows.push(v.slice()); },
    deleteRow(n) { rows.splice(n - 1, 1); },
    getLastRow: () => rows.length,
    getMaxRows: () => 1000,
    setFrozenRows() {},
  };
}
const sheets = [];
const book = {
  getId: () => 'local',
  getSheetByName: (n) => sheets.find((s) => s.name === n) || null,
  insertSheet(n) { const s = makeSheet(n); sheets.push(s); return s; },
  getSheets: () => sheets,
  deleteSheet(s) { sheets.splice(sheets.indexOf(s), 1); },
};
const cache = new Map();
const props = {};
const sandbox = {
  console,
  SpreadsheetApp: { openById: () => book, getActiveSpreadsheet: () => book },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => (props[k] = v) }) },
  CacheService: { getScriptCache: () => ({
    get(k) { const e = cache.get(k); return e && e.until > Date.now() ? e.v : null; },
    put(k, v, s) { cache.set(k, { v: String(v), until: Date.now() + (s || 600) * 1000 }); },
    remove(k) { cache.delete(k); },
  }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  ScriptApp: { getProjectTriggers: () => [], newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create() {} }) }) }) },
  Utilities: {
    getUuid: () => crypto.randomUUID(),
    DigestAlgorithm: { SHA_256: 'sha256' },
    Charset: { UTF_8: 'utf8' },
    computeDigest: (alg, v) => [...crypto.createHash(alg).update(typeof v === 'string' ? v : Buffer.from(v)).digest()],
    base64Encode: (b) => Buffer.from(b).toString('base64'),
  },
  MailApp: {
    getRemainingDailyQuota: () => 100,
    sendEmail(m) { console.log(`\n--- email to ${m.to} ---\n${m.subject}\n${m.body}\n---`); },
  },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }) },
};
vm.createContext(sandbox);
vm.runInContext(`${fs.readFileSync(path.join(ROOT, 'apps-script/Code.gs'), 'utf8')}\n;globalThis.__api = { setup, doPost, tick };`, sandbox);
sandbox.__api.setup();
setInterval(() => sandbox.__api.tick(), 15000);

/* ---------- The site, plus /api standing in for the web app ---------- */
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.json': 'application/json' };
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api') {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const out = sandbox.__api.doPost({ postData: { contents: body } });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(out.text);
    });
    return;
  }
  if (url.pathname === '/js/config.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end("window.TA_API = '/api';");
  }
  const file = path.join(ROOT, path.normalize(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    return res.end('Not found');
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log(`Tower Auction test server: http://localhost:${PORT}`));
