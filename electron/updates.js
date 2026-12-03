'use strict';
// Update checks (v0.4). The app asks once whether it may check daily; a manual check works
// without that. The only request is a GET of FEED_URL with a User-Agent of StampNShip/<version>:
// no cookies, no ids, nothing about stamps, addresses or shipments. Format: docs/UPDATES.md.
// Kept free of Electron so it can be tested on plain Node (tools/test-updates.mjs).
const https = require('https');

const FEED_URL = 'https://blackcoresupply.com/downloads/stamp-n-ship/updates.json';
const PAGE_ORIGIN = 'https://blackcoresupply.com';
const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 60 * 60 * 1000;          // after a failed daily check (offline), try again an hour later
const TICK_MS = 60 * 60 * 1000;           // the daily check is due-checked hourly, so sleep does not skip it
const TIMEOUT_MS = 10 * 1000;
const MAX_BYTES = 64 * 1024;
const MIN_CHECK_MS = 60 * 1000;           // repeated "Check now" presses: at most one request a minute (audit N32)

const SEMVER = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-([0-9A-Za-z.-]{1,40}))?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const FILE_NAME = /^[A-Za-z0-9._-]{1,120}$/;

/** -1, 0 or 1; throws on a version that is not x.y.z or x.y.z-pre. A pre-release sorts before its release. */
function compareVersions(a, b) {
  const pa = String(a).match(SEMVER), pb = String(b).match(SEMVER);
  if (!pa || !pb) throw new Error(`Not a version: ${!pa ? a : b}`);
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d) return d < 0 ? -1 : 1;
  }
  if (pa[4] === pb[4]) return 0;
  if (!pa[4]) return 1;
  if (!pb[4]) return -1;
  const x = pa[4].split('.'), y = pb[4].split('.');
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined) return -1;
    if (y[i] === undefined) return 1;
    const nx = /^\d+$/.test(x[i]), ny = /^\d+$/.test(y[i]);
    if (nx && ny && Number(x[i]) !== Number(y[i])) return Number(x[i]) < Number(y[i]) ? -1 : 1;
    if (nx !== ny) return nx ? -1 : 1;
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  }
  return 0;
}

/** The download page must be a plain https page on blackcoresupply.com (an optional #tool-id). */
function cleanPage(page) {
  if (typeof page !== 'string' || page.length > 200) return null;
  // Checked on the text as written: URL() would quietly resolve "/a/../b" and backslashes.
  if (/\\|\/\.\.?(?=\/|#|$)/.test(page)) return null;
  // No "?" at all, and a "#" only before a tool id: URL() reports a bare "?" or "#" as empty (audit N29).
  if (/\?|#(?![a-z0-9-]{1,40}$)/.test(page)) return null;
  let u;
  try { u = new URL(page); } catch { return null; }
  if (u.origin !== PAGE_ORIGIN || u.username || u.password || u.search) return null;
  if (!/^\/[A-Za-z0-9\-._~/]*$/.test(u.pathname)) return null;
  if (u.hash && !/^#[a-z0-9-]{1,40}$/.test(u.hash)) return null;
  return u.href;
}

// Feed text is untrusted: plain text only (the window renders it as text, never HTML). Control
// characters other than line breaks and tabs are dropped, and so are the Unicode direction
// controls that could reorder what is shown (audit N30): LRM/RLM, ALM, the embeddings and
// overrides U+202A-202E, the isolates U+2066-2069.
const text = (v, max) => (typeof v === 'string'
  ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').slice(0, max) : '');
const USER_AGENT = /^StampNShip\/\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,40})?$/;

/** A validated copy of the feed, or throws with a sentence. Unknown fields are ignored. */
function parseFeed(raw) {
  let f;
  try { f = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { throw new Error('The update feed is not valid JSON.'); }
  if (!f || typeof f !== 'object') throw new Error('The update feed is empty.');
  if (f.schema !== 1) throw new Error('The update feed has an unknown format.');
  if (f.app !== 'stamp-n-ship') throw new Error('The update feed is for another app.');
  const l = f.latest || {};
  if (!SEMVER.test(String(l.version))) throw new Error('The update feed has no valid latest version.');
  const page = cleanPage(l.page);
  if (!page) throw new Error('The update feed\'s download page is not on blackcoresupply.com.');
  const files = (Array.isArray(l.files) ? l.files : []).slice(0, 20)
    .filter(x => x && FILE_NAME.test(String(x.name)) && SHA256.test(String(x.sha256)))
    .map(x => ({ name: x.name, platform: text(x.platform, 30), sha256: x.sha256,
      size: Number.isInteger(x.size) && x.size > 0 ? x.size : null }));
  const min = f.minimum_supported == null ? null : String(f.minimum_supported);
  if (min !== null && !SEMVER.test(min)) throw new Error('The update feed\'s minimum supported version is not valid.');
  const history = (Array.isArray(f.history) ? f.history : []).slice(0, 50)
    .filter(h => h && SEMVER.test(String(h.version)))
    .map(h => ({ version: h.version, date: DATE.test(String(h.date)) ? h.date : '', notes: text(h.notes, 2000) }));
  return {
    latest: { version: l.version, date: DATE.test(String(l.date)) ? l.date : '', notes: text(l.notes, 2000), page, files },
    minimumSupported: min,
    history,
  };
}

/**
 * GET exactly FEED_URL (any other URL is refused) with only a User-Agent header. No redirects
 * are followed, the body is capped at MAX_BYTES and the whole request at TIMEOUT_MS.
 * request is injectable for tests (default https.request).
 */
function fetchFeed(url, { userAgent, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES, request = https.request } = {}) {
  return new Promise((resolve, reject) => {
    if (url !== FEED_URL) { reject(new Error('Only the Stamp\'n\'Ship update feed can be fetched.')); return; }
    // Always our own User-Agent, never a default one with system details (Legal, v0.4 facts).
    if (!USER_AGENT.test(String(userAgent))) { reject(new Error('The update check needs the app\'s own User-Agent.')); return; }
    let done = false;
    const finish = (fn, v) => { if (!done) { done = true; clearTimeout(timer); fn(v); } };
    const req = request(url, { method: 'GET', headers: { 'User-Agent': userAgent }, agent: false }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        finish(reject, new Error(res.statusCode >= 300 && res.statusCode < 400
          ? 'The update feed moved; the app does not follow redirects.' : `The update feed answered ${res.statusCode}.`));
        return;
      }
      const chunks = []; let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > maxBytes) { finish(reject, new Error('The update feed is too large.')); req.destroy(); return; }
        chunks.push(c);
      });
      res.on('end', () => finish(resolve, Buffer.concat(chunks).toString('utf8')));
      res.on('error', (e) => finish(reject, e));
    });
    const timer = setTimeout(() => { finish(reject, Object.assign(new Error('The update check timed out.'), { offline: true })); req.destroy(); }, timeoutMs);
    req.on('error', (e) => finish(reject, Object.assign(new Error('No connection to the update server.'), { offline: true, cause: e })));
    req.end();
  });
}

/**
 * currentVersion: the app's version. store: { load() -> object, save(object) } for
 * { consent: null|true|false, lastChecked, lastAttempt, feed, error }. fetchText(url) -> Promise<string>.
 * onChange(status) after every check. now() and timers are injectable for tests.
 */
function createUpdates({ currentVersion, store, fetchText, onChange = () => {}, now = Date.now,
  setInterval: every = setInterval, clearInterval: stopEvery = clearInterval }) {
  let state = { consent: null, lastChecked: null, lastAttempt: null, feed: null, error: null, ...(store.load() || {}) };
  let running = null, timer = null;
  const save = (patch) => { state = { ...state, ...patch }; store.save(state); };

  function status() {
    const latest = state.feed ? state.feed.latest : null;
    let available = false, unsupported = false;
    try { available = !!latest && compareVersions(latest.version, currentVersion) > 0; } catch { available = false; }
    try { unsupported = !!(state.feed && state.feed.minimumSupported) && compareVersions(currentVersion, state.feed.minimumSupported) < 0; }
    catch { unsupported = false; }
    return {
      consent: state.consent, lastChecked: state.lastChecked, current: currentVersion,
      latest: latest ? latest.version : null, available, unsupported,
      notes: latest ? latest.notes : '', date: latest ? latest.date : '', page: latest ? latest.page : null,
      files: latest ? latest.files : [], history: state.feed ? state.feed.history : [],
      error: state.error, checking: !!running,
    };
  }

  /**
   * One check; never rejects. A failure keeps the last good result and records a short reason.
   * Within a minute of the last attempt it makes no request and returns the cached status.
   */
  function check() {
    if (running) return running;
    const tried = state.lastAttempt ? Date.parse(state.lastAttempt) : NaN;
    if (Number.isFinite(tried) && now() - tried >= 0 && now() - tried < MIN_CHECK_MS) return Promise.resolve({ ...status(), recent: true });
    running = (async () => {
      const at = new Date(now()).toISOString();
      try {
        const feed = parseFeed(await fetchText(FEED_URL));
        save({ feed, lastChecked: at, lastAttempt: at, error: null });
      } catch (e) {
        save({ lastAttempt: at, error: e && e.offline ? 'offline' : String(e && e.message ? e.message : e).slice(0, 200) });
      } finally { running = null; }
      const st = status();
      try { onChange(st); } catch (e) { console.error('[updates] onChange failed', e); }
      return st;
    })();
    return running;
  }

  const ms = (iso) => (iso ? Date.parse(iso) : NaN);
  /** The daily check is due: consent given, 24 h since the last good check, an hour since a failed try. */
  function due() {
    if (state.consent !== true) return false;
    const t = now(), last = ms(state.lastChecked), tried = ms(state.lastAttempt);
    if (Number.isFinite(last) && t - last < DAY_MS) return false;
    if (Number.isFinite(tried) && t - tried < RETRY_MS && tried > (Number.isFinite(last) ? last : -Infinity)) return false;
    return true;
  }
  const tick = () => (due() ? check() : null);

  /** On launch: check if due, then look again every hour while the app is open. */
  function start() {
    if (!timer) { timer = every(tick, TICK_MS); if (timer && timer.unref) timer.unref(); }
    return tick();
  }
  function stop() { if (timer) { stopEvery(timer); timer = null; } }

  function setConsent(value) {
    if (typeof value !== 'boolean') throw new Error('Answer yes or no.');
    save({ consent: value });
    if (!value) { stop(); return { ...status(), started: false }; }
    return { ...status(), started: !!start() };
  }

  return { status, check, setConsent, start, stop, due };
}

module.exports = { USER_AGENT, FEED_URL, DAY_MS, RETRY_MS, MIN_CHECK_MS, TIMEOUT_MS, MAX_BYTES, compareVersions, parseFeed, cleanPage, fetchFeed, createUpdates };
