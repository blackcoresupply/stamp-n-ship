// Update checks (v0.4, docs/UPDATES.md): version compare, feed validation, the request itself
// (only the feed URL, only a User-Agent, no redirects, timeout, size cap) and the consent and
// daily schedule. No real network: a fake transport, and a local HTTP server on 127.0.0.1.
//   node tools/test-updates.mjs
import fs from 'node:fs';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const U = require('../electron/updates.js');
const { FEED_URL, DAY_MS, RETRY_MS, compareVersions, parseFeed, fetchFeed, createUpdates } = U;

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const FEED = fs.readFileSync(new URL('./fixtures/updates/updates-0.5.0.json', import.meta.url), 'utf8');
const throws = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };
const UA = 'StampNShip/0.4.0';

/* versions */
check('the feed address is exactly the one agreed', FEED_URL === 'https://blackcoresupply.com/downloads/stamp-n-ship/updates.json');
const order = ['0.3.0', '0.4.0-alpha', '0.4.0-alpha.1', '0.4.0-alpha.beta', '0.4.0-beta', '0.4.0-beta.2', '0.4.0-beta.11', '0.4.0-rc.1', '0.4.0', '0.4.1', '0.9.0', '0.10.0', '1.0.0'];
check('versions sort as semver (0.10.0 after 0.9.0, pre-releases before their release)',
  order.every((v, i) => i === 0 || compareVersions(order[i - 1], v) === -1) && compareVersions('0.4.0', '0.4.0') === 0);
check('a version that is not x.y.z is refused', !!throws(() => compareVersions('0.4', '0.4.0')) && !!throws(() => compareVersions('v0.4.0', '0.4.0')));

/* feed */
{
  const f = parseFeed(FEED);
  check('a valid feed is read: version, date, notes, page', f.latest.version === '0.5.0' && f.latest.date === '2027-01-15'
    && f.latest.notes.includes('\n') && f.latest.page === 'https://blackcoresupply.com/downloads/#stamp-n-ship');
  check('files keep name, size and SHA-256; a bad entry is dropped', f.latest.files.length === 2 && f.latest.files[0].size === 1000);
  check('minimum supported and history are read; unknown fields ignored', f.minimumSupported === '0.3.0' && f.history.length === 2 && !('future_field' in f));
  const base = JSON.parse(FEED);
  const bad = (patch) => throws(() => parseFeed({ ...base, ...patch }));
  check('a feed for another app or format is refused', !!bad({ app: 'other' }) && !!bad({ schema: 2 }));
  check('a feed without a valid latest version is refused', !!bad({ latest: { ...base.latest, version: 'latest' } }));
  for (const page of ['https://evil.example/', 'http://blackcoresupply.com/downloads/', 'https://blackcoresupply.com.evil.example/',
    'https://blackcoresupply.com/downloads/?utm_source=app', 'https://user@blackcoresupply.com/', 'https://blackcoresupply.com/a/../b',
    'https://www.blackcoresupply.com/', 'javascript:alert(1)',
    // audit N29: a bare "?" or "#" (URL() reports them as empty)
    'https://blackcoresupply.com/?', 'https://blackcoresupply.com/#', 'https://blackcoresupply.com/downloads/#',
    'https://blackcoresupply.com/downloads/?#stamp-n-ship', 'https://blackcoresupply.com/downloads/#stamp-n-ship?']) {
    check(`a download page off the site is refused: ${page}`, !!bad({ latest: { ...base.latest, page } }));
  }
  check('a bad minimum supported version is refused', !!bad({ minimum_supported: 'soon' }));
  check('text that is not JSON is refused', !!throws(() => parseFeed('<html>')));
}

/* the request: fake transport */
function fakeRequest({ status = 200, body = FEED, chunks = null, hang = false, error = null } = {}) {
  const calls = [];
  const request = (url, opts, cb) => {
    const req = new EventEmitter();
    req.destroyed = false;
    req.destroy = () => { req.destroyed = true; };
    req.end = () => {
      calls.push({ url, opts });
      if (error) { setImmediate(() => req.emit('error', error)); return; }
      if (hang) return;
      const res = new EventEmitter();
      res.statusCode = status; res.resume = () => {};
      setImmediate(() => {
        cb(res);
        for (const c of chunks || [body]) res.emit('data', Buffer.from(c));
        res.emit('end');
      });
    };
    return req;
  };
  return { request, calls };
}
{
  const t = fakeRequest();
  const body = await fetchFeed(FEED_URL, { userAgent: 'StampNShip/0.4.0', request: t.request });
  const o = t.calls[0].opts;
  check('the request is a GET of the feed with only a User-Agent header, and no shared agent (no cookies)',
    body === FEED && t.calls.length === 1 && t.calls[0].url === FEED_URL && o.method === 'GET'
    && JSON.stringify(o.headers) === JSON.stringify({ 'User-Agent': 'StampNShip/0.4.0' }) && o.agent === false);
  const other = fakeRequest();
  const r = await fetchFeed('https://blackcoresupply.com/other.json', { userAgent: UA, request: other.request }).catch(e => e);
  check('any other address is refused before anything is sent', r instanceof Error && other.calls.length === 0);
  const moved = await fetchFeed(FEED_URL, { userAgent: UA, request: fakeRequest({ status: 301 }).request }).catch(e => e);
  check('a redirect is not followed', moved instanceof Error && /redirect/.test(moved.message));
  const e500 = await fetchFeed(FEED_URL, { userAgent: UA, request: fakeRequest({ status: 500 }).request }).catch(e => e);
  check('a server error is reported', e500 instanceof Error && /500/.test(e500.message));
  const big = await fetchFeed(FEED_URL, { userAgent: UA, maxBytes: 100, request: fakeRequest({ chunks: ['x'.repeat(80), 'x'.repeat(80)] }).request }).catch(e => e);
  check('a feed over the size limit is refused', big instanceof Error && /too large/.test(big.message));
  const t0 = Date.now();
  const slow = await fetchFeed(FEED_URL, { userAgent: UA, timeoutMs: 50, request: fakeRequest({ hang: true }).request }).catch(e => e);
  check('a request that hangs gives up at the timeout, as offline', slow instanceof Error && slow.offline === true && Date.now() - t0 < 2000);
  const down = await fetchFeed(FEED_URL, { userAgent: UA, request: fakeRequest({ error: new Error('ENOTFOUND') }).request }).catch(e => e);
  check('no connection is reported as offline', down instanceof Error && down.offline === true);
  check('the default timeout is 10 seconds', U.TIMEOUT_MS === 10000);

  // Legal's v0.4 facts: a redirect of any kind is a failed check, and nothing follows it.
  for (const status of [301, 302, 303, 307, 308]) {
    const t2 = fakeRequest({ status });
    const r2 = await fetchFeed(FEED_URL, { userAgent: UA, request: t2.request }).catch(e => e);
    check(`a ${status} redirect fails the check and is not followed`, r2 instanceof Error && /redirect/.test(r2.message) && t2.calls.length === 1);
  }
  // Always our own User-Agent, never a default one with system details.
  for (const ua of [undefined, '', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Electron/45.5.0', 'StampNShip', 'StampNShip/0.4.0 (Macintosh)']) {
    const t3 = fakeRequest();
    const r3 = await fetchFeed(FEED_URL, { userAgent: ua, request: t3.request }).catch(e => e);
    check(`no request without the app's own User-Agent: ${JSON.stringify(ua)}`, r3 instanceof Error && t3.calls.length === 0);
  }
  check('HTTPS only: the feed address is https and the real transport is https.request',
    FEED_URL.startsWith('https://') && /request = https\.request/.test(fs.readFileSync(new URL('../electron/updates.js', import.meta.url), 'utf8')));
}

/* the request over a real local HTTP server: what actually goes on the wire */
{
  let server = null;
  try {
    const seen = [];
    server = http.createServer((req, res) => { seen.push({ method: req.method, url: req.url, headers: req.headers }); res.end(FEED); });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const port = server.address().port;
    const local = (_url, opts, cb) => http.request(`http://127.0.0.1:${port}/downloads/stamp-n-ship/updates.json`, opts, cb);
    const body = await fetchFeed(FEED_URL, { userAgent: 'StampNShip/0.4.0', request: local });
    const h = seen[0] && seen[0].headers;
    check('on the wire: one GET, headers only host, connection and the User-Agent (no cookie, no id)',
      body === FEED && seen.length === 1 && seen[0].method === 'GET' && h['user-agent'] === 'StampNShip/0.4.0'
      && Object.keys(h).every(k => ['host', 'connection', 'user-agent'].includes(k)), JSON.stringify(Object.keys(h || {})));
  } catch (e) {
    if (e && (e.code === 'EPERM' || e.code === 'EACCES')) console.log('NOTE  local server not allowed here (sandbox); the fake-transport checks above cover the request');
    else check('local server request', false, e && e.message);
  } finally { if (server) server.close(); }
}

/* untrusted feed text */
{
  const base = JSON.parse(FEED);
  const f = parseFeed({ ...base, latest: { ...base.latest, notes: '<img src=x onerror=alert(1)>\n<b>bold</b>\u0007\u001b[31m' } });
  check('notes are kept as literal text (the window must render them as text), control characters dropped',
    f.latest.notes === '<img src=x onerror=alert(1)>\n<b>bold</b>[31m');
  // audit N30: Unicode direction controls could reorder what the Updates tab shows.
  const bidi = '\u200E\u200F\u061C\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069';
  const g = parseFeed({ ...base, latest: { ...base.latest, notes: `Fixed${bidi} 3 bugs\tnow`, date: base.latest.date },
    history: [{ version: '0.4.0', date: '2026-12-20', notes: `Old\u202Enotes` }] });
  check('direction controls are dropped from notes and history (line breaks, tabs and normal text kept)',
    g.latest.notes === 'Fixed 3 bugs\tnow' && g.history[0].notes === 'Oldnotes');
  check('ordinary accented and right-to-left letters are kept', parseFeed({ ...base, latest: { ...base.latest, notes: 'Corrigé : عربى' } }).latest.notes === 'Corrigé : عربى');
}

/* consent and the daily schedule */
function harness({ load = {}, fetch = async () => FEED, current = '0.4.0', start = Date.parse('2026-12-03T10:00:00Z') } = {}) {
  let t = start, saved = { ...load }, fetches = 0, timers = 0, cleared = 0;
  const changes = [];
  const u = createUpdates({
    currentVersion: current, store: { load: () => saved, save: (s) => { saved = { ...s }; } },
    fetchText: async (url) => { fetches++; if (url !== FEED_URL) throw new Error('wrong url'); return fetch(); },
    onChange: (s) => changes.push(s), now: () => t,
    setInterval: () => { timers++; return { unref() {} }; }, clearInterval: () => { cleared++; },
  });
  return { u, advance: (ms) => { t += ms; }, get fetches() { return fetches; }, get saved() { return saved; },
    get timers() { return timers; }, get cleared() { return cleared; }, changes };
}
{
  const h = harness();
  const s0 = h.u.status();
  check('a new install has not been asked: consent null, nothing checked', s0.consent === null && s0.lastChecked === null && !s0.available && s0.current === '0.4.0');
  await h.u.start();
  check('without consent, launch does not check', h.fetches === 0);
  const s1 = await h.u.check();
  check('a manual check works without the daily yes', h.fetches === 1 && s1.available && s1.latest === '0.5.0' && s1.notes.startsWith('Synthetic') && s1.page.startsWith('https://blackcoresupply.com/'));
  check('the result is cached with its time and reported', h.saved.lastChecked === '2026-12-03T10:00:00.000Z' && h.changes.length === 1 && h.u.status().lastChecked === h.saved.lastChecked);
  check('consent must be yes or no', !!throws(() => h.u.setConsent('yes')));
}
{
  const h = harness({ load: { consent: true, lastChecked: '2026-12-03T09:00:00.000Z' } });
  await h.u.start();
  check('with consent, launch within 24 h of the last check does not check', h.fetches === 0 && h.timers === 1);
  h.advance(DAY_MS);
  await h.u.start();
  check('after 24 h it checks again', h.fetches === 1);
}
{
  const h = harness({ load: { consent: true, lastChecked: '2026-12-01T09:00:00.000Z' } });
  await h.u.start();
  check('with consent, launch more than 24 h after the last check checks', h.fetches === 1);
}
{
  let fail = false;
  const h = harness({ fetch: async () => { if (fail) throw Object.assign(new Error('x'), { offline: true }); return FEED; } });
  h.u.setConsent(true);
  await new Promise(r => setImmediate(r));
  check('saying yes starts the daily check at once', h.fetches === 1 && h.saved.consent === true);
  fail = true; h.advance(DAY_MS);
  const s = await h.u.start();
  check('offline: quiet, the last good result is kept', s.error === 'offline' && s.latest === '0.5.0' && s.lastChecked === '2026-12-03T10:00:00.000Z');
  h.advance(RETRY_MS / 2);
  await h.u.start();
  check('after a failed check it waits an hour before trying again', h.fetches === 2);
  fail = false; h.advance(RETRY_MS);
  const s2 = await h.u.start();
  check('then tries again and clears the error', h.fetches === 3 && s2.error === null);
  h.u.setConsent(false);
  h.advance(2 * DAY_MS);
  await h.u.start();
  check('saying no stops the daily check', h.fetches === 3 && h.cleared === 1 && h.u.status().consent === false);
}
{
  const h = harness({ current: '0.5.0' });
  check('the same version is not offered', !(await h.u.check()).available);
  const old = harness({ current: '0.2.0' });
  const s = await old.u.check();
  check('an install older than the minimum supported version is told so', s.available && s.unsupported);
  const bad = harness({ fetch: async () => '{"schema":1,"app":"stamp-n-ship","latest":{"version":"9.9.9","page":"https://evil.example/"}}' });
  const sb = await bad.u.check();
  check('a feed pointing off the site is not offered', !sb.available && /blackcoresupply/.test(sb.error));
}
/* Legal's v0.4 facts, end to end through check(): a bad feed is never offered */
{
  const big = harness({ fetch: () => fetchFeed(FEED_URL, { userAgent: UA, request: fakeRequest({ body: ' '.repeat(U.MAX_BYTES + 1) }).request }) });
  const sb = await big.u.check();
  check('an oversized feed fails the check and offers nothing', !sb.available && /too large/.test(sb.error) && sb.latest === null);
  for (const body of ['<html>not json</html>', '{"schema":1', 'null', '[]', '{"schema":1,"app":"stamp-n-ship","latest":{"version":"9.9.9"}}']) {
    const h = harness({ fetch: async () => body });
    const st = await h.u.check();
    check(`invalid feed fails the check and offers nothing: ${body.slice(0, 30)}`, !st.available && !!st.error && st.latest === null);
  }
  for (const page of ['https://evil.example/stamp-n-ship.dmg', 'https://blackcoresupply.com.evil.example/', 'http://blackcoresupply.com/downloads/',
    'https://blackcoresupply.com/downloads/?ref=feed', 'https://www.reddit.com/r/blackcoresupply/']) {
    const h = harness({ fetch: async () => JSON.stringify({ ...JSON.parse(FEED), latest: { ...JSON.parse(FEED).latest, page } }) });
    const st = await h.u.check();
    check(`a feed linking off blackcoresupply.com is refused whole: ${page}`, !st.available && st.page === null && /blackcoresupply/.test(st.error));
  }
  const redirected = harness({ fetch: () => fetchFeed(FEED_URL, { userAgent: UA, request: fakeRequest({ status: 302 }).request }) });
  const sr = await redirected.u.check();
  check('a redirected feed fails the check and keeps nothing from it', !sr.available && /redirect/.test(sr.error) && sr.lastChecked === null);
}
{
  // No request before consent: not when created, not at launch, not on the hourly tick, not days later.
  let ticks = null;
  let fetched = 0;
  const u = createUpdates({ currentVersion: '0.4.0', store: { load: () => ({}), save: () => {} },
    fetchText: async () => { fetched++; return FEED; }, now: () => Date.parse('2026-12-03T10:00:00Z') + (ticks ? ticks.n * DAY_MS : 0),
    setInterval: (fn) => { ticks = { fn, n: 0 }; return { unref() {} }; }, clearInterval: () => {} });
  check('creating the checker makes no request', fetched === 0);
  await u.start();
  for (let i = 1; i <= 5; i++) { ticks.n = i; await ticks.fn(); }
  check('consent not given (null): no request at launch or on any later tick, five days on', fetched === 0 && u.status().consent === null);
  u.setConsent(false);
  for (let i = 6; i <= 8; i++) { ticks.n = i; await ticks.fn(); }
  check('consent refused: still no request', fetched === 0);
  await u.check();
  check('"Check now" is allowed without consent', fetched === 1);
}
{
  // audit N32: repeated "Check now" presses make at most one request a minute.
  const h = harness();
  await h.u.check();
  const again = await h.u.check();
  check('a second check within a minute makes no request and returns the cached result', h.fetches === 1 && again.recent === true && again.latest === '0.5.0');
  h.advance(U.MIN_CHECK_MS);
  await h.u.check();
  check('a minute later it checks again', h.fetches === 2 && U.MIN_CHECK_MS === 60000);
}
{
  // Two checks at once share one request.
  let resolve;
  const h = harness({ fetch: () => new Promise(r => { resolve = () => r(FEED); }) });
  const a = h.u.check(), b = h.u.check();
  check('a check already running is not started twice', a === b && h.u.status().checking === true);
  resolve(); await a;
  check('checking is false once it is done', h.fetches === 1 && h.u.status().checking === false);
}

console.log(fails ? `\n${fails} FAILED` : '\nupdates: all passed');
process.exit(fails ? 1 : 0);
