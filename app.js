'use strict';

// Old DNS records still lead some people to the copy on GitHub, which has no https. Cloudflare always answers with https, so this ends by itself.
if (location.protocol === 'http:' && location.hostname === 'socialstrats.com') location.replace('https://socialstrats.onrender.com' + location.pathname + location.search);

/* ---------- Small helpers ---------- */
const $ = id => document.getElementById(id);
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: keep going without saving */ } },
};
/** Builds an element. Text always goes in as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k in node && k !== 'list') node[k] = v; else node.setAttribute(k, v);
  }
  node.append(...children.filter(c => c != null));
  return node;
}
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const iso = d => d.toISOString().slice(0, 10);
const day = s => new Date(s.slice(0, 10) + 'T00:00:00Z');
const addDays = (s, n) => { const d = day(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); return iso(new Date(Date.UTC(y, m - 1 + n, 1))).slice(0, 7); };
const nightsBetween = (a, b) => Math.round((day(b) - day(a)) / 864e5);
const now = new Date();
const today = iso(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
const LAST_MONTH = addMonths(today.slice(0, 7), 11);

const phone = matchMedia('(max-width: 760px)');

/* ---------- State ---------- */
const SORTS = ['price', 'stay', 'date', 'time', 'value', 'warm'];
const THEMES = ['beach', 'city', 'culture', 'nature', 'party', 'ski'];
const CURRENCIES = ['EUR', 'GBP', 'USD', 'CZK', 'PLN', 'HUF', 'CHF', 'SEK'];
const WEEKDAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
const AIRLINES = { FR: 'Ryanair', W6: 'Wizz Air' };
const DAY = 1440, MAX_NIGHTS = 21, MAX_SAVED = 50;
const TIMES = ['outOff', 'outLand', 'backOff', 'backLand'];   // each is [from, to] in minutes, or null for any time
const defaults = { from: ['BTS'], trip: 'return', when: '3', nights: [2, 5], home: 'any', airlines: 'all', outDays: [], backDays: [], outOff: null, outLand: null, backOff: null, backLand: null, currency: 'EUR', sort: 'price' };

const params = new URLSearchParams(location.search);
const weekendPreset = () => ({ trip: 'return', outDays: [5], backDays: [7], nights: [2, 2] });
const state = clean({ ...defaults, ...(params.has('from') ? fromLink(params) : store.get('ss3-search', {})) });
// Home-screen shortcut keeps the traveller's departure airports and currency.
if (params.has('weekend') && !params.has('from')) {
  Object.assign(state, weekendPreset(), { when: '3' });
  TIMES.forEach(k => (state[k] = null));
}
/** The language somebody picked, or got in a link. Without one it follows the place: the time zone where that is clear, otherwise the location. */
const chosenLang = [params.get('lang'), document.documentElement.dataset.lang, store.get('ss2-lang')].find(l => l in TEXT);
const ZONES = { Bratislava: 'sk', Prague: 'sk', Vienna: 'de', Berlin: 'de', Busingen: 'de', Zurich: 'de', Vaduz: 'de', London: 'en', Dublin: 'en' };
const LANDS = { SK: 'sk', CZ: 'sk', AT: 'de', DE: 'de', CH: 'de', LI: 'de', GB: 'en', IE: 'en' };
const zoneLang = ZONES[Intl.DateTimeFormat().resolvedOptions().timeZone?.split('/')[1]];
let lang = [chosenLang, zoneLang, ...(navigator.languages || []).map(l => l.slice(0, 2)), 'en'].find(l => l in TEXT);
let saved = [], gone = {};

/** Drops anything unexpected from an old save or an edited link. */
function clean(s) {
  const pick = (v, allowed, d) => (allowed.includes(v) ? v : d);
  const list = v => (Array.isArray(v) ? v : []);
  const from = [...new Set(list(s.from).map(c => String(c).toUpperCase()).filter(c => /^[A-Z]{3}$/.test(c)))].slice(0, 4);
  const months = [...new Set(String(s.when).split(',').filter(m => /^\d{4}-(0[1-9]|1[0-2])$/.test(m) && m >= today.slice(0, 7) && m <= LAST_MONTH))].sort().join();
  const dates = /^(\d{4}-\d\d-\d\d)_(\d{4}-\d\d-\d\d)$/.exec(s.when);
  const exact = dates && !dates.slice(1).some(d => isNaN(day(d))) && dates[1] >= today && dates[2] >= dates[1] && dates[2].slice(0, 7) <= LAST_MONTH;
  const days = v => [...new Set(list(v).map(Number).filter(d => d >= 1 && d <= 7))].sort();
  const span = v => { const [a, b] = list(v).map(Number); return a >= 0 && b <= DAY && a < b && (a > 0 || b < DAY) ? [a, b] : null; };
  const [n1, n2] = list(s.nights).map(Number);
  return {
    from, home: pick(s.home, ['any', 'same'], 'any'), airlines: pick(s.airlines, ['all', ...Object.keys(AIRLINES)], 'all'), trip: pick(s.trip, ['return', 'oneway'], 'return'), when: months || (exact ? s.when : pick(String(s.when), ['3', '6'], '3')),
    nights: n1 >= 1 && n2 >= n1 && n2 <= MAX_NIGHTS ? [n1, n2] : [...defaults.nights], outDays: days(s.outDays), backDays: days(s.backDays),
    ...Object.fromEntries(TIMES.map(k => [k, k.endsWith('Land') && span(s[k.replace('Land', 'Off')]) ? null : span(s[k])])),   // one end of each flight is enough
    currency: pick(s.currency, CURRENCIES, 'EUR'), sort: pick(s.sort, SORTS, 'price'),
  };
}
/** "Jan – Feb, May" for several months. */
const monthsText = runs => runs.map(x => { const [a, b] = [x.start, x.end].map(d => new Intl.DateTimeFormat(locale(), { month: 'short', timeZone: 'UTC' }).format(day(d))); return a === b ? a : `${a} – ${b}`; }).join(', ');
const hhmm = m => String(Math.floor(m / 60)).padStart(2, '0') + String(m % 60).padStart(2, '0');
const spanText = v => (v ? v.map(hhmm).join('-') : '');
function fromLink(p) {
  const list = (k, sep) => (p.get(k) || '').split(sep).filter(Boolean);
  const s = { from: list('from', ','), nights: p.has('nights') ? list('nights', '-') : defaults.nights, outDays: list('outDays', ''), backDays: list('backDays', '') };
  for (const k of ['trip', 'when', 'currency', 'sort', 'home', 'airlines']) if (p.has(k)) s[k] = p.get(k);
  for (const k of TIMES) if (p.has(k)) s[k] = list(k, '-').map(x => Number(x.slice(0, 2)) * 60 + Number(x.slice(2)));
  return s;
}
/** The home page also has a Slovak and a German address (tools/pages.py). Once another language is picked there, the plain address takes over. */
function pagePath() { return document.documentElement.dataset.lang ? location.pathname : new URL(document.baseURI).pathname; }
function toLink(extra = {}, includeLang = false) {
  const q = { from: state.from.join(','), trip: state.trip, when: state.when, currency: state.currency };
  if (state.trip === 'return') q.nights = state.nights.join('-');
  if (state.home === 'same') q.home = 'same';
  if (state.airlines !== 'all') q.airlines = state.airlines;
  if (state.outDays.length) q.outDays = state.outDays.join('');
  if (state.trip === 'return' && state.backDays.length) q.backDays = state.backDays.join('');
  for (const k of activeTimes()) q[k] = spanText(state[k]);
  if (state.sort !== 'price') q.sort = state.sort;
  if (theme) q.theme = theme;
  const queryText = $('q')?.value.trim().slice(0, 60) ?? '';
  if (queryText) q.q = queryText;
  const pickedCountry = $('country')?.value ?? '';
  if (/^[A-Z]{2}$/.test(pickedCountry)) q.country = pickedCountry;
  if (max != null && Number.isFinite(max) && max > 0) q.max = String(Math.ceil(max));
  if (includeLang) q.lang = lang;
  for (const [k, v] of Object.entries(extra)) if (v) q[k] = v;
  return '?' + new URLSearchParams(q);
}
function readSharedTrip(p) {
  const to = (p.get('to') || '').toUpperCase();
  if (!/^[A-Z]{3}$/.test(to)) return null;
  const cleanCode = v => (/^[A-Z]{3}$/.test(v || '') ? v : '');
  const cleanTime = v => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v || '') ? v : '');
  return {
    to,
    from: cleanCode((p.get('tFrom') || '').toUpperCase()),
    home: cleanCode((p.get('tHome') || '').toUpperCase()),
    out: cleanTime(p.get('tOut')),
    back: cleanTime(p.get('tBack')),
    air: /^[A-Z0-9,]{2,5}$/.test(p.get('tAir') || '') ? p.get('tAir') : '',
  };
}
let initialQ = (params.get('q') || '').trim().slice(0, 60);
let initialCountry = /^[A-Z]{2}$/.test((params.get('country') || '').toUpperCase()) ? params.get('country').toUpperCase() : '';
let initialMax = (() => { const n = Number(params.get('max')); return params.has('max') && Number.isFinite(n) && n > 0 ? n : null; })();
let initialTrip = params.has('from') ? readSharedTrip(params) : null;
/** Whether a trip may end at another of the chosen airports. */
const anyHome = () => state.trip === 'return' && state.home === 'any' && state.from.length > 1;
/** Whether a trip may use one airline out and the other back. */
const anyAirline = () => state.trip === 'return' && state.airlines === 'all';
const flies = (airline, code) => (state.airlines === 'all' || state.airlines === airline) && !!airports.get(code)?.airlines.includes(airline);
/** The time limits that apply now. Return times do not count on a one-way trip. */
const activeTimes = () => TIMES.filter(k => state[k] && (state.trip === 'return' || k.startsWith('out')));

let airports = new Map();
let places = [];          // one entry per destination: { key, fares: [cheapest first] }
let placesByKey = new Map(); // O(1) lookup by airport code
let status = 'loading';   // loading | ready | failed | busy | empty
let max = initialMax;     // highest price; null means no limit
let open = null;          // the trip shown in detail
let showSaved = false;
let facts = {};           // airport -> { themes, high and rain by month, photo }
let theme = THEMES.includes(params.get('theme')) ? params.get('theme') : '';
let tips = null;          // which three picks are on show; null means the whole list
let asked = null;         // the last search as it was sent
let checks = new Map();   // saved trip id -> { state: 'ok'|'gone'|'error', ... }
let savedIds = new Set(); // O(1) membership check for saved trips
let activeScale = null;   // cached per render pass to avoid O(N^2 log N) sorting
let activeScaleKey = '';  // invalidation key for activeScale
let activeQuery = '';     // normalized search query for current pass
let activeCountry = '';   // selected country code for current pass

/* ---------- Language and formatting ---------- */
const t = (key, vars = {}) => (TEXT[lang][key] ?? TEXT.en[key]).replace(/\{(\w+)\}/g, (_, v) => vars[v]);
const locale = () => ({ en: 'en-GB', sk: 'sk-SK', de: 'de-DE' })[lang];
const formats = {}, dateCache = new Map(), monthCache = new Map(), countryCache = new Map();
const cached = (name, make) => (formats[lang + name] ??= make());
const pluralRules = () => cached('plural', () => new Intl.PluralRules(locale()));
function money(value, currency = state.currency, round = false) {
  const digits = round || value >= 1000 || currency === 'HUF' ? 0 : 2;
  return cached(currency + digits, () => new Intl.NumberFormat(locale(), { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: digits, maximumFractionDigits: digits })).format(value);
}
const date = s => {
  const k = lang + s.slice(0, 10);
  let out = dateCache.get(k);
  if (out === undefined) {
    out = cached('date', () => new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })).format(day(s));
    if (dateCache.size > 1000) dateCache.clear();
    dateCache.set(k, out);
  }
  return out;
};
const monthName = ym => {
  const k = lang + ym;
  let out = monthCache.get(k);
  if (out === undefined) {
    const s = cached('month', () => new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' })).format(day(ym + '-01'));
    out = s[0].toUpperCase() + s.slice(1);
    monthCache.set(k, out);
  }
  return out;
};
const country = code => {
  const k = lang + code;
  let out = countryCache.get(k);
  if (out === undefined) {
    try { out = cached('country', () => new Intl.DisplayNames(locale(), { type: 'region' })).of(code); } catch { out = code; }
    countryCache.set(k, out);
  }
  return out;
};
const nights = n => {
  if (n === 0) return t('sameDay');
  const form = 'nights_' + pluralRules().select(n);
  return t(form in TEXT[lang] ? form : 'nights_other', { n });
};
const clock = s => s.slice(11, 16);
const time = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const times = v => (!v ? t('anyTime') : v[0] === 0 ? t('before', { x: time(v[1]) }) : v[1] === DAY ? t('after', { x: time(v[0]) }) : `${time(v[0])} – ${time(v[1])}`);
const weekday = (n, width = 'short') => new Intl.DateTimeFormat(locale(), { weekday: width, timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, n)));
const duration = m => (m == null ? '' : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`);
const cityOf = code => airports.get(code)?.name ?? code;

/* ---------- Server ---------- */
// On the public site a separate small server gives the prices. It sleeps when nobody uses it and needs about a minute to wake.
const SERVER = /(^|\.)(socialstrats\.com|onrender\.com)$/.test(location.hostname) ? 'https://socialstrats-api.onrender.com/' : '';
/** The public client ID from console.cloud.google.com. Empty means no signing in, and then nothing is locked. */
const GOOGLE_ID = '509753772853-mpg4reimlb56isom5hd13mv2vhgdhljd.apps.googleusercontent.com';
let session = store.get('ss7-session', null);        // { token, until }: our server's pass after signing in with Google
/** Extracts the anonymous 24-hex member code from our server's pass (never name or email). */
function accountKeyFromToken(token) {
  try {
    const part = String(token || '').split('.')[1];
    if (!part) return null;
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
    const sub = JSON.parse(json)?.sub;
    return typeof sub === 'string' && /^[A-F0-9]{16,64}$/.test(sub) ? sub : null;
  } catch { return null; }
}
const activeKey = () => (session?.until > Date.now() ? accountKeyFromToken(session.token) : null);
const bucketKeys = key => (key ? { saved: `ss8-saved-${key}`, gone: `ss8-gone-${key}` } : { saved: 'ss2-saved', gone: 'ss6-gone' });
let planKey = activeKey();
let editing = null, picks = new Set();
function loadPlansBucket(key = activeKey()) {
  planKey = key;
  const b = bucketKeys(key), s = store.get(b.saved, []), g = store.get(b.gone, {});
  saved = Array.isArray(s) ? s : [];
  savedIds = new Set(saved.map(tripId));
  gone = g && typeof g === 'object' && !Array.isArray(g) ? g : {};
  checks = new Map(); picks = new Set(); editing = null;
}
const savePlans = () => { savedIds = new Set(saved.map(tripId)); store.set(bucketKeys(planKey).saved, saved); };
const saveGone = () => store.set(bucketKeys(planKey).gone, gone);
/** A guest can search. Calendars, other flights, times and the full Wizz Air check need signing in; the server insists on it too. */
const guest = () => !!GOOGLE_ID && !!SERVER && !(session?.until > Date.now());
let asleep = false, serverAwake = !SERVER, wakePromise = null, wakeFailed = false;
function fetchWithTimeout(url, options = {}, ms = 30000, callerSignal = null) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new DOMException('Timeout', 'TimeoutError')), ms);
  const onAbort = () => ctl.abort(callerSignal.reason);
  if (callerSignal) {
    if (callerSignal.aborted) ctl.abort(callerSignal.reason);
    else callerSignal.addEventListener('abort', onAbort, { once: true });
  }
  return fetch(url, { ...options, signal: ctl.signal }).finally(() => {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onAbort);
  });
}
function raceAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
  return new Promise((done, fail) => {
    const onAbort = () => fail(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(v => { signal.removeEventListener('abort', onAbort); done(v); }, e => { signal.removeEventListener('abort', onAbort); fail(e); });
  });
}
function ensureAwake(signal, reset = false) {
  if (serverAwake) return Promise.resolve();
  if (reset) wakeFailed = false;
  if (wakeFailed) return Promise.reject(new Error('Server did not wake up'));
  if (!wakePromise) {
    wakePromise = (async () => {
      const deadline = Date.now() + 90000;
      const slow = setTimeout(() => { asleep = true; if (status === 'loading') render(); }, 2500);
      try {
        while (Date.now() < deadline) {
          try {
            const r = await fetchWithTimeout(SERVER + 'api/awake', { cache: 'no-store' }, 8000);
            if (r.ok && (await r.text()) === 'yes') { serverAwake = true; return; }
          } catch { /* still waking */ }
          const left = deadline - Date.now();
          if (left <= 0) break;
          await new Promise(done => setTimeout(done, Math.min(3000, left)));
        }
        wakeFailed = true;
        throw new Error('Server did not wake up');
      } finally {
        clearTimeout(slow);
        if (asleep) { asleep = false; if (status === 'loading') render(); }
        wakePromise = null;
      }
    })();
  }
  return raceAbort(wakePromise, signal);
}
async function api(path, query, signal) {
  await ensureAwake(signal);
  signal?.throwIfAborted();
  const sent = guest() || !SERVER ? null : session?.token;
  const r = await fetchWithTimeout(`${SERVER}api/${path}?${new URLSearchParams(query)}`, sent ? { headers: { Authorization: `Bearer ${sent}` } } : {}, 30000, signal);
  if (r.status === 401 && sent && sent === session?.token) dropSession();
  if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
  return r.json();
}
/** The months picked under When, in order. Empty for "next 3 months" and for exact dates. */
const pickedMonths = () => (/^\d{4}-\d\d(,|$)/.test(state.when) ? state.when.split(',') : []);
/** Picked months as stretches without a gap: January, February and May are two. Each one is a search of its own, so nothing from March turns up. */
function windows() {
  const runs = [];
  for (const m of pickedMonths()) { const last = runs.at(-1); if (last && addMonths(last[1], 1) === m) last[1] = m; else runs.push([m, m]); }
  return runs.length ? runs.map(([a, b]) => ({ start: a + '-01', end: addDays(addMonths(b, 1) + '-01', -1) })) : [range()];
}
/** Asks the same for every stretch, one after another: the airlines allow few requests. */
async function eachWindow(path, query, spans, signal) {
  const out = [];
  for (const span of spans) out.push(await api(path, { ...query, ...span }, signal));
  return out;
}
/** From the first day searched to the last. */
function range() {
  if (state.when.includes('_')) { const [start, end] = state.when.split('_'); return { start, end, backBy: end }; }
  const months = pickedMonths();
  if (months.length) return { start: months[0] + '-01', end: addDays(addMonths(months.at(-1), 1) + '-01', -1) };
  return { start: today, end: iso(new Date(Date.UTC(now.getFullYear(), now.getMonth() + Number(state.when), now.getDate()))) };
}

let searching;
let progress = null;      // the search under way: { waiting, found, missing, since }
/** Remembers the last few answers, so a search someone did before is on screen at once while new prices load. */
const memory = {
  get: key => store.get('ss4-results', []).find(r => r.key === key && Date.now() - r.at < 864e5),
  set(key, fares) { store.set('ss4-results', [{ key, at: Date.now(), fares }, ...store.get('ss4-results', []).filter(r => r.key !== key)].slice(0, 4)); },
};
function group(fares, known) {
  const byPlace = new Map();
  for (const f of [...fares].sort((a, b) => a.price - b.price)) {
    if (state.from.includes(f.to)) continue;
    if (!byPlace.has(f.to)) byPlace.set(f.to, Object.assign(known.find(p => p.key === f.to) ?? { key: f.to }, { same: [] }));
    const place = byPlace.get(f.to);
    if (!split(f)) place.same.push(f); else place.mixed ??= f;
  }
  for (const p of byPlace.values()) blend(p);
  const grouped = [...byPlace.values()].filter(p => p.fares.length);
  placesByKey = new Map(grouped.map(p => [p.key, p]));
  activeScaleKey = '';
  return grouped;
}
/** Prices of this search only. While all of them are still on their way: the earlier ones. */
const current = list => { const now = list.filter(p => !p.fares[0].stale); return now.length ? now : list; };
const allStale = () => places.length > 0 && places.every(p => p.fares[0].stale);
/** All trips we know to a place, cheapest first: ordinary returns and the best one made of two tickets. */
function blend(p) {
  const least = Math.min(...p.same.map(f => f.price));
  p.fares = [...p.same, ...(p.mixed && (anyHome() || !mixed(p.mixed)) && p.mixed.price < least ? [p.mixed] : [])].sort((a, b) => a.price - b.price);
}
let pairing = null;       // the background check: { done, all }
let holdOrder = false, lastOrder = [];
/** Checks the cheapest places for a cheaper trip that ends at another airport or mixes airlines. The list keeps its order meanwhile. */
async function pairUp(signal, key) {
  if (!anyHome() && !anyAirline()) return;
  const queue = places.filter(p => p.same.length > 1).sort((a, b) => !!b.mixed - !!a.mixed || a.fares[0].price - b.fares[0].price).slice(0, 24);
  if (!queue.length) return;
  const mine = (pairing = { done: 0, all: queue.length }), next = [...queue], spans = windows();
  const show = () => { if (open || tips != null || showSaved) return renderProgress(); holdOrder = true; render(); holdOrder = false; };
  await Promise.all([1, 2, 3].map(async () => {
    while (next.length && pairing === mine) {
      const p = next.shift();
      try { p.mixed = (await eachWindow('mixed', { ...asked, to: p.key }, spans, signal)).map(x => x.trip).filter(Boolean).sort((a, b) => a.price - b.price)[0] ?? null; } catch (e) { if (e.status === 503 || signal.aborted) next.length = 0; }
      if (signal.aborted) return;
      mine.done++; blend(p); show();
    }
  }));
  if (signal.aborted || pairing !== mine) return;
  pairing = null;
  memory.set(key, places.flatMap(p => p.fares));
  if (scroller().scrollTop < 60 && !open && tips == null) render(); else show();
}
async function search(keepFilters = false) {
  searching?.abort();
  wakeFailed = false;
  const mine = (searching = new AbortController());
  store.set('ss3-search', state);
  history.replaceState(null, '', pagePath() + toLink());
  if (guest()) TIMES.forEach(k => (state[k] = null));
  summaries();
  // Same airports: the map stays where it is, and the earlier prices wait there, pale, until the new ones take their place.
  const before = places, same = before.length > 0 && !!asked && asked.from === state.from.join(','), viewed = !!open;
  closeDetail(false);
  if (same && viewed && listView && map) map.setView(...listView);
  const kept = same && (!map || before.some(p => map.getBounds().contains([p.fares[0].lat, p.fares[0].lng])));   // unless none of them can be seen
  max = keepFilters ? max : null; places = []; placesByKey = new Map(); showSaved = false; tips = null; progress = null; pairing = null;
  if (!state.from.length) { status = 'empty'; return render(true); }
  const days = list => list.map(d => WEEKDAYS[d - 1]).join(',');
  const query = { from: state.from.join(','), ...range(), trip: state.trip, currency: state.currency, lang, outDays: days(state.outDays), outTakeOff: spanText(state.outOff), outLand: spanText(state.outLand) };
  if (state.trip === 'return') Object.assign(query, { nightsMin: state.nights[0], nightsMax: state.nights[1], backDays: days(state.backDays), backTakeOff: spanText(state.backOff), backLand: spanText(state.backLand) });
  const spans = windows(), sameMoney = asked?.currency === query.currency;
  asked = query;
  if (state.airlines !== 'all') query.airlines = state.airlines;
  if (state.trip === 'return' && state.home === 'same') query.home = 'same';
  const key = JSON.stringify(query), old = memory.get(key), fresh = new Map(), checked = new Set(), complete = new Set(), wizz = new Map();
  const on = airline => state.from.filter(c => flies(airline, c));
  const job = (progress = { waiting: [...state.from], found: [], missing: [], since: old?.at, done: 0, all: 0 });
  let waiting = kept && sameMoney && !old && state.from.some(c => flies('FR', c) || flies('W6', c)) ? before.map(p => ({ ...p.fares[0], stale: true })) : [];
  if (old || waiting.length) places = group(old?.fares ?? waiting, []);
  status = places.length ? 'ready' : 'loading';
  steady(() => render(true));
  if (places.length && !kept) fit(true);
  const settle = () => { if (!kept) refit(); };
  let problem = 'failed', left = 0;
  const failed = (e, airline, from) => {
    problem = { 429: 'busy', 503: 'paused' }[e.status] ?? 'failed';
    const what = `${AIRLINES[airline]} (${cityOf(from)})`;
    if (!job.missing.includes(what)) job.missing.push(what);
  };
  const show = () => {
    const first = !places.length;
    // Whatever has not been checked again keeps its earlier price for now.
    const now = [...fresh.values(), (old?.fares ?? []).filter(f => (by(f.out) === 'W6' ? !checked.has(f.from + f.to) && !complete.has(f.from) : !fresh.has('FR' + f.from)))].flat(), here = new Set(now.map(f => f.to));
    waiting = left ? waiting.filter(f => !here.has(f.to) && (by(f.out) === 'W6' ? !checked.has(f.from + f.to) && !complete.has(f.from) && (wizz.get(f.from)?.includes(f.to) ?? true) : !fresh.has('FR' + f.from))) : [];
    places = group([...now, ...waiting], places);
    status = places.length ? 'ready' : left ? 'loading' : fresh.size ? 'ready' : problem;
    steady(() => render(true));
    if (first && places.length && !kept) fit(true);
    openSharedTrip(true);
  };
  /** Looks up Wizz Air places a few at a time. */
  const sweep = async next => {
    let drawn = 0;
    job.done = 0; job.all = next.reduce((n, x) => n + x[1].length, 0);
    await Promise.all([1, 2, 3].map(async () => {
      while (next.length) {
        const [from, to] = next.shift();
        try {
          const fares = (await eachWindow('wizz/fares', { ...query, from, to: to.join(','), airlines: 'W6' }, spans, mine.signal)).flat();
          if (mine.signal.aborted) return;
          fresh.set('W6' + from, [...fresh.get('W6' + from).filter(f => !to.includes(f.to)), ...fares]);
          to.forEach(c => checked.add(from + c));
          freshenOpen(from, fares);
        } catch (e) {
          if (mine.signal.aborted) return;
          failed(e, 'W6', from);
          if (e.status === 503) next.length = 0;
        }
        job.done += to.length;
        if (Date.now() - drawn > 1200) { drawn = Date.now(); show(); } else renderProgress();   // often enough to follow, seldom enough to read
      }
    }));
    job.done = job.all;
  };
  const airlineJobs = [
    ...on('FR').map(async from => {
      try {
        const fares = (await eachWindow('fares', { ...query, from, airlines: 'FR' }, spans, mine.signal)).flat();
        if (mine.signal.aborted) return;
        fresh.set('FR' + from, fares);
        job.found.push([from, new Set(fares.map(f => f.to)).size]);
      } catch (e) {
        if (mine.signal.aborted) return;
        failed(e, 'FR', from);
      }
      left--; job.waiting = job.waiting.filter(c => c !== from);
      show(); settle(); freshenOpen(from, fresh.get('FR' + from));
    }),
    // Wizz Air allows few requests: first one answer for all places, then the most promising places one by one.
    ...(on('W6').length ? [(async () => {
      await Promise.all(on('W6').map(async from => {
        try {
          const parts = await eachWindow('wizz/places', { ...query, from, airlines: 'W6' }, spans, mine.signal);
          const first = { fares: parts.flatMap(x => x.fares), complete: parts.every(x => x.complete), places: [...new Set(parts.flatMap(x => x.places))] };
          fresh.set('W6' + from, first.fares);
          if (first.complete) complete.add(from);
          wizz.set(from, first.places.filter(to => !state.from.includes(to)));
        } catch (e) { if (!mine.signal.aborted) failed(e, 'W6', from); }
      }));
      if (mine.signal.aborted) return;
      job.waiting = job.waiting.filter(c => flies('FR', c) && !fresh.has('FR' + c));
      const next = [], lists = [...wizz.values()];
      for (let i = 0; lists.some(l => l.length > i); i += 3) for (const [from, l] of wizz) if (l.length > i) next.push([from, l.slice(i, i + 3)]);
      const months = spans.reduce((n, x) => n + Math.ceil((nightsBetween(x.start, x.end) + state.nights[1]) / 42), 0), step = Math.max(spans.length > 1 ? 2 : 4, Math.floor(13 / months));
      show(); settle();
      await sweep(next.splice(0, step));
      if (mine.signal.aborted) return;
      if (next.length) scanRest(next, step, sweep, () => { show(); memory.set(key, places.flatMap(p => p.fares)); }, mine.signal);
      left--; show(); settle();
    })()] : []),
  ];
  left = airlineJobs.length;
  await Promise.all(airlineJobs);
  if (mine.signal.aborted) return;
  if (!job.missing.length) { memory.set(key, places.flatMap(p => p.fares)); if (job.done >= job.all) progress = null; }
  if (!airlineJobs.length) { status = 'ready'; render(true); }
  renderProgress();
  openSharedTrip();
  if (fresh.size > 1 && !guest()) pairUp(mine.signal, key);
}
/** Opens the trip from the address. While prices are still coming in (early), only when that very trip is already here. */
function openSharedTrip(early) {
  if (!initialTrip || open || status !== 'ready') return;
  const want = initialTrip;
  const all = places.flatMap(p => p.fares);
  const exact = all.find(f => f.to === want.to
    && (!want.from || f.from === want.from)
    && (!want.home || (f.home ?? f.from) === want.home)
    && (!want.out || f.out.departs.slice(0, 16) === want.out)
    && (!want.back || f.back?.departs.slice(0, 16) === want.back)
    && (!want.air || airlinesOf(f).join(',') === want.air));
  if (early && !exact) return;
  initialTrip = null;
  const fallback = all.find(f => f.to === want.to);
  if (exact) openDetail(exact);
  else if (fallback) { openDetail(fallback); toast(t('tripNotFound')); }
  else toast(t('tripNotFound'));
}
/* The rest of Wizz Air. It takes a few minutes, because Wizz Air allows few requests. */
const pause = (seconds, signal) => new Promise(done => { const timer = setTimeout(done, seconds * 1000); signal.addEventListener('abort', () => { clearTimeout(timer); done(); }); });
/** Time spent here and the days of the visits, kept only in this browser. */
const visits = { days: [], seconds: 0, ...store.get('ss7-visits', {}) };
if (!visits.days.includes(today)) visits.days = [...visits.days, today].slice(-5);
store.set('ss7-visits', visits);
setInterval(() => { if (!document.hidden) { visits.seconds += 15; store.set('ss7-visits', visits); } }, 15000);
const regular = () => visits.days.length > 1 || visits.seconds >= 300;
/** Someone who knows the app gets every place without being asked. Others are asked once a day, after a while. */
async function scanRest(next, step, sweep, done, signal) {
  await pause(20, signal);
  if (signal.aborted) return;
  const left = next.reduce((n, x) => n + x[1].length, 0), wish = store.get('ss7-scan', null);
  if (wish !== 'yes' && !regular()) {
    if (wish === today) return;                        // said no today
    const yes = await offer(t('scanAsk', { n: left }), t('scanYes'), t('scanNo'), signal);
    if (signal.aborted) return;
    store.set('ss7-scan', yes ? 'yes' : today);
    if (!yes) return;
  }
  while (next.length && !signal.aborted) {
    if (document.hidden) { await pause(5, signal); continue; }
    await sweep(next.splice(0, step));
    if (signal.aborted) return;
    done();
    if (next.length) await pause(45, signal);
  }
}
/** A small notification with a yes and a no. It waits for the cookie choice, and leaves when a new search starts. */
async function offer(text, yes, no, signal) {
  while (!$('cookies').hidden && !signal.aborted) await pause(2, signal);
  if (signal.aborted) return false;
  return new Promise(done => {
    const box = $('offer'), end = answer => { box.hidden = true; done(answer); };
    box.replaceChildren(el('p', {}, text), el('div', {}, el('button', { type: 'button', onclick: () => end(false) }, no), el('button', { type: 'button', className: 'yes', onclick: () => end(true) }, yes)));
    box.hidden = false;
    signal.addEventListener('abort', () => end(false));
  });
}
/** Redraws the list without moving what someone is reading or has focused. */
function steady(draw) {
  const box = scroller(), items = () => [...$('list').children];
  const activeEl = document.activeElement, liFocus = activeEl?.closest?.('#list [data-to]'), focus = liFocus?.dataset.to;
  const focusKeep = !!activeEl?.classList?.contains('keep');
  const top = phone.matches ? 0 : $('panel').getBoundingClientRect().top;
  const seen = !open && box.scrollTop > 60 && items().find(li => li.dataset.to && li.getBoundingClientRect().bottom > top), was = seen && seen.getBoundingClientRect().top;
  draw();
  const same = seen && items().find(li => li.dataset.to === seen.dataset.to);
  if (same) box.scrollTop += same.getBoundingClientRect().top - was;
  if (focus) $('list').querySelector(`[data-to="${focus}"] ${focusKeep ? '.keep' : '.row'}`)?.focus({ preventScroll: true });
}
/** The open trip may show an earlier price. Bring it up to date once its airport answers. */
function freshenOpen(from, fares) {
  if (!open || showSaved || !fares || open.trip.from !== from || !open.options.includes(open.trip) || split(open.trip)) return;
  const now = fares.find(f => f.to === open.trip.to && by(f.out) === by(open.trip.out));
  if (!now || (tripId(now) === tripId(open.trip) && now.price === open.trip.price)) return;
  openDetail(now);
  toast(t('changed'));
}
const hour = at => new Intl.DateTimeFormat(locale(), { ...(new Date(at).toDateString() === new Date().toDateString() ? {} : { day: 'numeric', month: 'numeric' }), hour: '2-digit', minute: '2-digit' }).format(at);
const names = codes => codes.map(cityOf).join(', ');
const flying = () => { const box = el('div', { className: 'flying', 'aria-hidden': 'true' }); box.innerHTML = '<svg viewBox="0 0 24 24"><path d="M21 12c0-.8-.7-1.500-1.500-1.500H15L9.500 2h-2l2.700 8.500H5.500L3.800 8H2.200l1.100 4-1.100 4h1.600l1.700-2.500h4.700L7.500 22h2l5.500-8.500h4.500c.8 0 1.500-.7 1.500-1.500z"/></svg>'; return box; };
/** A slim line above the list while some prices are still on their way, or did not arrive. */
function renderProgress() {
  const box = $('progress'), p = progress ?? { waiting: [], missing: [] }, show = !showSaved && status === 'ready' && (p.waiting.length || p.done < p.all || p.missing.length || pairing);
  box.hidden = !show;
  if (!show) return;
  if (p.waiting.length || p.done < p.all || pairing) {
    const text = !p.waiting.length && p.done < p.all ? t('wizzing', { n: p.done, all: p.all }) : !p.waiting.length ? t('pairing', { n: pairing.done, all: pairing.all }) : p.since ? t('updating', { x: hour(p.since) }) : t('still', { x: names(p.waiting) });
    if (!box.querySelector('.flying')) box.replaceChildren(el('div', {}, flying(), el('p')));
    box.querySelector('p').textContent = text;
  } else {
    box.replaceChildren(el('div', {}, el('p', {}, p.since ? t('oldPrices', { x: hour(p.since) }) : t('missing', { x: p.missing.join(', ') })), el('button', { type: 'button', className: 'link', onclick: search }, t('retry'))));
  }
}
/** The first wait: which airports have answered, and a look at somewhere warm. */
let postcard = 0;
function waitingCard() {
  const month = addDays(range().start, 12).slice(0, 7), m = Number(month.slice(5)) - 1;
  const warm = Object.keys(facts).filter(c => facts[c].photo && airports.has(c)).sort((a, b) => facts[b].high[m] - facts[a].high[m]).slice(0, 12);
  const card = el('li', { className: 'waiting' }, flying(), el('strong', {}, t(locating ? 'locating' : asleep ? 'waking' : 'askingFrom')),
    el('ul', {}, ...(locating ? [] : state.from).map(c => { const done = progress?.found.find(x => x[0] === c); return el('li', { className: done ? 'done' : '' }, done ? t('foundIn', { x: cityOf(c), n: done[1] }) : cityOf(c)); })));
  if (warm.length) {
    const code = warm[postcard % warm.length];
    card.append(el('figure', {}, photo(code, 500), el('figcaption', {}, el('span', {}, t('warmIn', { m: monthName(month) })), el('b', {}, `${cityOf(code)}, ${t('high', { t: facts[code].high[m] })}`))));
  }
  return card;
}
setInterval(() => { if (status === 'loading' && !showSaved && !document.hidden) { postcard++; $('list').querySelector('figure')?.replaceWith(waitingCard().querySelector('figure') ?? ''); } }, 2600);
let waiting;
/** Used while someone is still choosing days or dragging a slider. */
function searchSoon() { summaries(); clearTimeout(waiting); waiting = setTimeout(search, 450); }

/* ---------- Search bar ---------- */
function fillSelect(select, options, value) {
  select.replaceChildren(...options.map(([v, text]) => el('option', { value: v }, text)));
  select.value = value;
}
function labels() {
  document.documentElement.lang = lang;
  document.title = t('mapTitle') + ' | SocialStrats';
  document.querySelector('meta[name="description"]').content = t('mapDescription');
  document.querySelectorAll('[data-t]').forEach(n => (n.textContent = t(n.dataset.t)));
  $('cityPages').replaceChildren(...CITY_PAGES[lang].flatMap(([slug, text]) => [el('a', { href: slug + '/' }, text), ' ']));
  document.querySelectorAll('[data-label]').forEach(n => n.setAttribute('aria-label', t(n.dataset.label)));
  fillSelect($('sort'), [['price', t('byPrice')], ['stay', t('byStay')], ['date', t('byDate')], ['time', t('byTime')], ['value', t('byValue')], ['warm', t('byWarm')]], state.sort);
  fillSelect($('currency'), CURRENCIES.map(c => [c, c]), state.currency);
  langButton();
  $('q').placeholder = t('anywhere');
  $('max').setAttribute('aria-label', t('maxPrice'));
  $('csv').textContent = t('csv'); $('share').textContent = t('share'); $('key').textContent = t('key'); switchLabel();
  $('searchDoneTop').textContent = t('done');
  for (const page of ['privacy.html', 'terms.html']) document.querySelectorAll(`a[href^="${page}"]`).forEach(a => (a.href = `${page}#${lang}`));
  $('termsLink').hidden = !TERMS;
  chips(); summaries(); whenPop(); tripPop(); timePop();
}
function summaries() {
  const stayOption = $('sort').querySelector('[value="stay"]');
  if (state.trip === 'oneway' && state.sort === 'stay') { state.sort = 'price'; $('sort').value = 'price'; }
  if (stayOption) stayOption.hidden = state.trip === 'oneway';
  const { when } = state, days = isWeekend() ? weekday(5) + '–' + weekday(7) : state.outDays.map(d => weekday(d)).join(', ');
  const span = when.includes('_') ? when.split('_').map(d => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(day(d))).join(' – ') : when.length === 7 ? monthName(when) : when.includes(',') ? monthsText(windows()) : t('next' + when);
  $('whenText').textContent = days ? `${span}, ${days}` : span;
  const [a, b] = state.nights;
  $('tripText').textContent = state.trip === 'oneway' ? t('oneway') : `${t('return')}, ${a === b ? nights(a) : `${a} – ${nights(b)}`}`;
  const on = activeTimes();
  $('miniFrom').textContent = `${state.from.map(cityOf).join(', ') || t('from')} – ${$('q').value.trim() || t('anyPlace')}`;
  $('miniWhen').textContent = `${$('whenText').textContent}, ${state.trip === 'oneway' ? t('oneway').toLowerCase() : $('tripText').textContent.replace(`${t('return')}, `, '')}`;
  $('timeText').textContent = on.length ? `${times(state[on[0]])}${on.length > 1 ? ` +${on.length - 1}` : ''}` : t('anyTime');
  document.querySelector('[data-pop="timePop"]')?.setAttribute('data-active', String(on.length > 0));
}

/* Language. Drawn flags, because Windows has no flag emoji. */
const LANGUAGES = { en: 'English', sk: 'Slovenčina', de: 'Deutsch' };
const FLAGS = {
  en: '<path fill="#012169" d="M0 0h24v16H0z"/><path stroke="#fff" stroke-width="3.200" d="m0 0 24 16M24 0 0 16"/><path stroke="#c8102e" stroke-width="1.300" d="m0 0 24 16M24 0 0 16"/><path stroke="#fff" stroke-width="5.300" d="M12 0v16M0 8h24"/><path stroke="#c8102e" stroke-width="3.200" d="M12 0v16M0 8h24"/>',
  sk: '<path fill="#fff" d="M0 0h24v5.400H0z"/><path fill="#0b4ea2" d="M0 5.300h24v5.400H0z"/><path fill="#ee1c25" d="M0 10.600h24V16H0z"/><path fill="#ee1c25" stroke="#fff" stroke-width=".9" d="M4 3.500h7.600v5c0 2.400-1.700 3.800-3.800 4.700C5.700 12.300 4 10.900 4 8.500z"/><path fill="#0b4ea2" d="M5.300 10.900c.6-.9 1.500-1 2.500-.4 1-.6 1.900-.5 2.500.4-.7.800-1.500 1.300-2.500 1.800-1-.5-1.800-1-2.500-1.800z"/><path stroke="#fff" stroke-width=".9" d="M7.800 4.500v6M6.300 5.900h3M5.700 7.700h4.200"/>',
  de: '<path d="M0 0h24v5.400H0z"/><path fill="#d00" d="M0 5.300h24v5.400H0z"/><path fill="#ffce00" d="M0 10.600h24V16H0z"/>',
};
function flag(code) {
  const box = el('span', { className: 'flag', 'aria-hidden': 'true' });
  box.innerHTML = `<svg viewBox="0 0 24 16" preserveAspectRatio="xMidYMid slice">${FLAGS[code]}</svg>`;
  return box;
}
function langButton() {
  $('langButton').replaceChildren(flag(lang), el('span', {}, lang.toUpperCase()));
  $('langButton').setAttribute('aria-label', `${t('language')}: ${LANGUAGES[lang]}`);
}
function openLangs(show) {
  const menu = $('langMenu');
  if (show) menu.replaceChildren(...langChoices('menuitemradio'));
  menu.hidden = !show;
  $('langButton').setAttribute('aria-expanded', String(show));
  if (show) menu.querySelector('[aria-checked=true]').focus();
}
/** One button for each language, for the menu in the bar and for the account window on a phone. */
function langChoices(role) {
  return Object.entries(LANGUAGES).map(([code, name]) => {
    const b = el('button', { type: 'button', lang: code, onclick: () => pickLang(code) }, flag(code), el('span', {}, name));
    b.setAttribute('role', role); b.setAttribute('aria-checked', String(code === lang));
    if (role === 'menuitemradio') b.tabIndex = -1;
    return b;
  });
}
async function pickLang(code) {
  const inMenu = !$('langMenu').hidden;
  openLangs(false);
  if (inMenu) $('langButton').focus();
  if (code === lang) return;
  lang = code; delete document.documentElement.dataset.lang; store.set('ss2-lang', lang); mapLanguage();
  const started = start();
  document.dispatchEvent(new Event('lang-changed'));
  await started;
}

/* Popovers */
function openPop(id) {
  if (id === 'timePop' && $(id).hidden) timePop();        // the sky follows the dates and places chosen since
  document.querySelectorAll('.open').forEach(b => {
    const on = b.dataset.pop === id && $(id).hidden, pop = $(b.dataset.pop);
    pop.hidden = !on; b.setAttribute('aria-expanded', String(on));
    pop.style.translate = '';
    if (on && !phone.matches) { const over = pop.getBoundingClientRect().right - innerWidth + 16; if (over > 0) pop.style.translate = `${-over}px 0`; }
    if (on && phone.matches) b.scrollIntoView({ block: 'start' });
  });
}
const choice = (text, on, act) => el('button', { type: 'button', 'aria-pressed': String(on), onclick: act }, text);
/** Redraws a popover after a choice and keeps the keyboard where it was. */
function again(draw, id) {
  const at = [...$(id).querySelectorAll('button, input')].indexOf(document.activeElement);
  draw();
  $(id).querySelectorAll('button, input')[at]?.focus({ preventScroll: true });
}
function whenPop() {
  const set = change => { Object.assign(state, change); again(whenPop, 'whenPop'); tripPop(); searchSoon(); };
  const months = Array.from({ length: 12 }, (_, i) => addMonths(today.slice(0, 7), i));
  // Each month switches on and off by itself. With the last one off the search goes back to the next three months
  const picked = pickedMonths(), flip = m => (picked.includes(m) ? picked.filter(x => x !== m) : [...picked, m]).sort().join() || '3';
  const isReturn = state.trip === 'return', exact = state.when.includes('_') ? state.when.split('_') : ['', ''];
  const dateField = (label, i) => {
    const input = el('input', { type: 'date', min: i ? exact[0] || today : today, max: addDays(addMonths(LAST_MONTH, 1) + '-01', -1), value: exact[i] });
    input.addEventListener('change', () => {
      const [a, b] = [...$('whenPop').querySelectorAll('input[type=date]')];
      b.min = a.value || today;
      if (a.value && b.value && a.value >= today && b.value >= a.value) set({ when: `${a.value}_${b.value}` });
    });
    return el('label', {}, t(label), input);
  };
  const week = key => el('div', { className: 'opts week', role: 'group', 'aria-label': t(key === 'outDays' ? 'leaveOn' : 'backOn') }, ...WEEKDAYS.map((_, i) => {
    const d = i + 1, on = state[key].includes(d), b = choice(weekday(d), on, () => set({ [key]: on ? state[key].filter(x => x !== d) : [...state[key], d].sort() }));
    b.setAttribute('aria-label', weekday(d, 'long'));
    return b;
  }));
  $('whenPop').replaceChildren(
    el('div', { className: 'opts two' }, ...['3', '6'].map(v => choice(t('next' + v), state.when === v, () => set({ when: v })))),
    el('h3', {}, t('months')), el('div', { className: 'opts four', role: 'group', 'aria-label': t('months') }, ...months.map(m => choice(new Intl.DateTimeFormat(locale(), { month: 'short', timeZone: 'UTC' }).format(day(m + '-01')), picked.includes(m), () => set({ when: flip(m) })))),
    el('h3', {}, t('exact')), el('div', { className: 'dates' }, dateField('leaveFrom', 0), dateField(isReturn ? 'backByLabel' : 'latest', 1)),
    el('h3', {}, t('leaveOn')), week('outDays'),
    ...(isReturn ? [el('h3', {}, t('backOn')), week('backDays'),
      el('div', { className: 'opts two' }, choice(t('weekends'), isWeekend(), toggleWeekend), choice(t('anyDay'), !state.outDays.length && !state.backDays.length, () => set({ outDays: [], backDays: [] }))),
      el('p', { style: 'margin-top:8px' }, t('weekendNote'))] : []));
}
/* Weekends: Friday to Sunday, found by the ordinary search. Nothing more is asked until someone picks one. */
const EVENING = [15 * 60, DAY];
const isWeekend = () => state.trip === 'return' && state.outDays.join() === '5' && state.backDays.join() === '7';
const isEvening = () => ['outOff', 'backOff'].every(k => state[k]?.join() === EVENING.join());
function setWeekend(change) { Object.assign(state, change); whenPop(); tripPop(); timePop(); searchSoon(); }
function toggleWeekend() {
  if (isWeekend()) setWeekend({ outDays: [], backDays: [], nights: [...defaults.nights], when: state.when.includes('_') ? '3' : state.when, ...(isEvening() ? { outOff: null, backOff: null } : {}) });
  else setWeekend({ ...weekendPreset(), when: state.when.includes('_') ? '3' : state.when });
}
function setEvening() {
  if (guest()) return askLogin(setEvening);
  setWeekend(isEvening() ? { outOff: null, backOff: null } : { outOff: EVENING, backOff: EVENING });
}
/** With one airline chosen the other is missing on purpose. The choice is remembered, so the list says it. */
function oneAirline() {
  const box = $('oneAirline');
  box.hidden = showSaved || state.airlines === 'all';
  if (!box.hidden) box.replaceChildren(el('span', {}, t('onlyAirline', { x: AIRLINES[state.airlines] })), el('button', { type: 'button', className: 'link', onclick: () => { state.airlines = 'all'; tripPop(); timePop(); search(); } }, t('showBoth')));
}
let stripFor = '';
/** The coming weekends above the list. It is rebuilt only after a change, so it keeps its place when scrolled. */
function weekendStrip() {
  const box = $('weekend'), show = !showSaved && isWeekend(), key = [show, lang, state.when, isEvening()].join();
  if (key === stripFor) return;
  stripFor = key; box.hidden = !show;
  if (!show) return;
  const first = addDays(today, (12 - day(today).getUTCDay()) % 7), form = new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'numeric', timeZone: 'UTC' });
  const strip = el('div', { className: 'strip', role: 'group', 'aria-label': t('weekends') },
    choice(t('anyWeekend'), !state.when.includes('_'), () => setWeekend({ when: '3' })),
    ...Array.from({ length: 12 }, (_, i) => { const a = addDays(first, 7 * i), b = addDays(a, 2), when = `${a}_${b}`; return choice(form.formatRange(day(a), day(b)), state.when === when, () => setWeekend({ when })); }));
  box.replaceChildren(el('div', { className: 'stripTop' }, el('b', {}, t('weekendNote')), el('button', { type: 'button', className: 'link', onclick: toggleWeekend }, t('weekendOff'))), strip,
    el('label', { className: 'tick' }, el('input', { type: 'checkbox', checked: isEvening(), onchange: e => { e.target.checked = isEvening(); setEvening(); } }), t('evenings')));
  const on = strip.querySelector('[aria-pressed=true]');
  if (on) strip.scrollLeft = on.offsetLeft - strip.offsetLeft - 40;
}
/** A slider with two ends. draw() gets both values while dragging, done() when the hand lets go. */
function dual(cls, [a, b], [low, high, step], names, text, draw, done) {
  const make = (v, name) => el('input', { type: 'range', min: low, max: high, step, value: v, 'aria-label': name });
  const box = el('div', { className: cls }), from = make(a, names[0]), to = make(b, names[1]);
  const paint = () => {
    const p = (from.value - low) / (high - low), q = (to.value - low) / (high - low);
    for (const [k, v] of Object.entries({ '--a': p * 100 + '%', '--b': q * 100 + '%', '--p': p, '--q': q })) box.style.setProperty(k, v);
    from.style.zIndex = p > 0.5 ? 2 : 1; to.style.zIndex = p > 0.5 ? 1 : 2;     // both ends stay reachable at the edges
    from.setAttribute('aria-valuetext', text(+from.value)); to.setAttribute('aria-valuetext', text(+to.value));
    draw([+from.value, +to.value], box);
  };
  const gap = low ? 0 : 60;                                                   // a time window is at least an hour
  from.addEventListener('input', () => { if (+from.value > to.value - gap) from.value = to.value - gap; paint(); });
  to.addEventListener('input', () => { if (+to.value < +from.value + gap) to.value = +from.value + gap; paint(); });
  for (const n of [from, to]) n.addEventListener('change', () => done([+from.value, +to.value]));
  box.append(el('div', { className: 'track' }), from, to);
  paint();
  return box;
}
function tripPop() {
  const set = change => { Object.assign(state, change); again(tripPop, 'tripPop'); whenPop(); timePop(); searchSoon(); };
  const count = el('p');
  $('tripPop').replaceChildren(
    el('div', { className: 'opts two' }, ...['return', 'oneway'].map(v => choice(t(v), state.trip === v, () => set({ trip: v })))),
    ...(state.trip === 'return' ? [el('h3', {}, t('nightsAway')), count,
      dual('dual', state.nights, [1, MAX_NIGHTS, 1], [t('nightsAway'), t('nightsAway')], nights, ([a, b]) => { count.textContent = a === b ? nights(a) : `${a} – ${nights(b)}`; },
        v => { state.nights = v; whenPop(); searchSoon(); }),
      ...(state.from.length > 1 ? [el('h3', {}, t('backTo')), el('div', { className: 'opts two' }, ...['any', 'same'].map(v => choice(t('home_' + v), state.home === v, () => set({ home: v }))))] : [])] : []),
    el('h3', {}, t('airline')), el('div', { className: 'opts three' }, ...['all', ...Object.keys(AIRLINES)].map(v => choice(AIRLINES[v] ?? t('bothAirlines'), state.airlines === v, () => set({ airlines: v })))));
}
/** Sunrise, sunset and twilight at an airport, in minutes of its own clock. Summer time is already in that clock. */
function sun(a, on) {
  const rad = Math.PI / 180, g = (2 * Math.PI * (nightsBetween(on.slice(0, 4) + '-01-01', on) + 0.5)) / 365;
  const late = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const tilt = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  // Minutes from noon until the sun is at this height: 0 when it never gets there, 720 when it never sinks to it.
  const half = height => 4 * Math.acos(Math.max(-1, Math.min(1, (Math.sin(height * rad) - Math.sin(a.lat * rad) * Math.sin(tilt)) / (Math.cos(a.lat * rad) * Math.cos(tilt))))) / rad;
  const at = new Date(on + 'T12:00:00Z'), parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: a.timeZone || 'UTC', hourCycle: 'h23', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(at).map(p => [p.type, +p.value]));
  const offset = parts.hour * 60 + parts.minute - 720 + (parts.day === at.getUTCDate() ? 0 : DAY), noon = 720 - 4 * a.lng - late + offset;
  return { noon, day: half(-0.833), light: half(-6) };
}
/** Paints midnight to midnight as the sky really looks there on that day. */
function skyColours({ noon, day, light }) {
  if (!light) return '#1d1b45';
  if (day >= 720) return 'linear-gradient(90deg, #ffdcae, #b9dcfb 25%, #a4d1fa 75%, #ffdcae)';
  const rise = noon - day, set = noon + day, dawn = noon - light, dusk = noon + light, soft = Math.min(100, day);
  const stops = [['#1d1b45', dawn - 60], ['#2f2b6b', dawn - 20], ['#7a4f93', (dawn + rise) / 2], ...(day ? [['#ff9d7c', rise], ['#ffdcae', rise + soft * 0.4], ['#b9dcfb', rise + soft], ['#a4d1fa', noon], ['#cfe0ee', set - soft], ['#ffd09c', set - soft * 0.4], ['#ff8466', set]] : [['#c97a8c', noon]]), ['#6b4590', (dusk + set) / 2], ['#2b2864', dusk + 20], ['#1d1b45', dusk + 60]];
  return `linear-gradient(90deg, ${stops.map(([c, m]) => `${c} calc(7px + (100% - 14px) * ${(m / DAY).toFixed(4)})`).join(', ')})`;
}
/** Where and when each strip of sky is: the open trip, or the middle of the searched dates. */
function skyOf(key) {
  const out = key.startsWith('out'), trip = open?.trip, leg = trip && (out ? trip.out : trip.back), { start, end } = range();
  const home = (trip && (out ? trip.from : trip.home)) || state.from[0], typed = plain($('q').value.trim()), one = typed ? places.filter(matches) : [];
  const there = trip?.to ?? (one.length === 1 ? one[0].key : null);   // unknown until a place is chosen, so home stands in
  const code = key === 'outOff' || key === 'backLand' ? home : there ?? home;
  return airports.has(code) ? { code, on: leg?.departs.slice(0, 10) ?? addDays(start, Math.round(nightsBetween(start, end) / 2)) } : null;
}
function sunNote(keys) {
  const all = keys.map(skyOf).filter(Boolean), seen = [...new Map(all.map(x => [x.code, x])).values()];
  if (!seen.length) return null;
  const hours = x => { const s = sun(airports.get(x.code), x.on); return s.day <= 0 ? t('sunNever') : s.day >= 720 ? t('sunAlways') : `${time((Math.round(s.noon - s.day) + DAY) % DAY)} – ${time((Math.round(s.noon + s.day) + DAY) % DAY)}`; };
  return el('p', { className: 'sun' }, `${t('daylight', { x: date(seen[0].on) })}: ${seen.map(x => `${cityOf(x.code)} ${hours(x)}`).join(', ')}`);
}
const turned = {};         // hours before the last switch, so that switching back returns the very same ones
const timeBy = { out: 'Off', back: 'Off' };   // which end of the flight the hours are about
/** The other end of the flight: take-off hours give landing hours by the shortest and the longest flight on the map, and the other way round. In local time at both ends. */
function carried(way, by, [a, b], asSetting = false) {
  const at = s => Date.parse(s.slice(0, 16) + 'Z') / 6e4;
  const long = current(places.filter(matches)).map(p => p.fares[0][way]).filter(l => l?.arrives).map(l => at(l.arrives) - at(l.departs));
  if (!long.length) return null;
  const least = Math.min(...long), most = Math.max(...long), x = by === 'Off' ? [a + least, b + most] : [Math.max(0, a - most), Math.max(30, b - least)];
  if (!asSetting) return x;
  const wide = [Math.max(0, Math.floor(x[0] / 30) * 30), Math.min(DAY, Math.ceil(x[1] / 30) * 30)];
  return wide[0] >= wide[1] || (wide[0] === 0 && wide[1] === DAY) ? null : wide;
}
function timePop() {
  if (guest()) return $('timePop').replaceChildren(el('div', { className: 'login' }, ...loginCard('fullTimes', () => timePop()).children));
  const strip = way => {
    const by = timeBy[way] = state[way + 'Land'] ? 'Land' : state[way + 'Off'] ? 'Off' : timeBy[way], key = way + by, label = t(by === 'Off' ? 'takeOff' : 'landing'), value = el('b');
    const sky = skyOf(key), other = el('p', { className: 'other' }), bar = el('i'), ride = el('div', { className: 'ride', 'aria-hidden': 'true' }, bar);
    const turn = to => { if (to === by) return; const v = state[key]; timeBy[way] = to; state[key] = null; const was = turned[way]; state[way + to] = v && (was?.to?.join() === v.join() ? was.from : carried(way, by, v, true)); turned[way] = v && { from: v, to: state[way + to] }; again(timePop, 'timePop'); if (v) searchSoon(); };
    const row = el('div', { className: 'skyRow' },
      el('div', { className: 'by', role: 'group', 'aria-label': t(way === 'out' ? 'outbound' : 'inbound') }, choice(t('takeOff'), by === 'Off', () => turn('Off')), choice(t('landing'), by === 'Land', () => turn('Land')), value),
      dual('dual sky', state[key] ?? [0, DAY], [0, DAY, 30], [`${label}, ${t('after', { x: '' })}`, `${label}, ${t('before', { x: '' })}`], time, (v, box) => {
        const any = v[0] === 0 && v[1] === DAY, x = any ? null : carried(way, by, v);
        value.textContent = times(any ? null : v); box.classList.toggle('any', any);
        other.hidden = ride.hidden = !x;
        if (!x) return;
        other.replaceChildren(`${t(by === 'Off' ? 'landing' : 'takeOff')} `, el('b', {}, `${time(x[0] % DAY)} – ${time(x[1] % DAY)}`), x[1] > DAY ? ` ${t('nextDay')}` : '');
        bar.style.left = (x[0] / DAY) * 100 + '%'; bar.style.right = Math.max(0, 1 - x[1] / DAY) * 100 + '%';
      }, v => { state[key] = v[0] === 0 && v[1] === DAY ? null : v; reset.hidden = !activeTimes().length; searchSoon(); }), hours(), ride, other);
    if (sky) row.querySelector('.track').style.background = skyColours(sun(airports.get(sky.code), sky.on));
    return row;
  };
  const hours = () => el('div', { className: 'hours', 'aria-hidden': 'true' }, ...[0, 6, 12, 18, 24].map(h => el('span', {}, `${h}:00`)));
  const reset = el('button', { type: 'button', className: 'link', hidden: !activeTimes().length, onclick: () => { TIMES.forEach(k => (state[k] = null)); timePop(); searchSoon(); } }, t('resetTimes'));
  $('timePop').replaceChildren(
    el('p', {}, t('timeHint')),
    el('h3', {}, t('outbound')), strip('out'), sunNote(['out' + timeBy.out]) ?? '',
    ...(state.trip === 'return' ? [el('h3', {}, t('inbound')), strip('back'), sunNote(['back' + timeBy.back]) ?? ''] : []), reset);
}
function kmBetween(a, b) {
  const r = x => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
function chips() {
  const input = $('airport');
  $('chips').querySelectorAll('.chip').forEach(c => c.remove());
  for (const code of state.from) {
    input.before(el('button', { type: 'button', className: 'chip', 'aria-label': t('remove', { x: cityOf(code) }), onclick: () => setFrom(state.from.filter(c => c !== code)) },
      cityOf(code), el('b', {}, '×')));
  }
  input.placeholder = state.from.length < 4 ? t('addAirport') : '';
  input.disabled = state.from.length >= 4;
}
function setFrom(list) { state.from = list; chips(); tripPop(); search(); }

let picked = 0, airportDrag = null, pickingAirport = false, blurTimer = null;
const airportTermsCache = new Map();
/** Shared normalized search terms cached per airport so aliases (e.g. Praha / Prague) match in O(1) normalization cost. */
function airportTerms(code, fallbackCity = '') {
  const key = `${lang}:${code}:${fallbackCity}`;
  let terms = airportTermsCache.get(key);
  if (terms) return terms;
  const a = airports.get(code);
  terms = [...new Set([cityOf(code), fallbackCity, a?.name ?? '', ...(a?.aliases ?? []), code, a ? country(a.country) : ''].filter(Boolean).map(plain))];
  airportTermsCache.set(key, terms);
  return terms;
}
function suggest() {
  const input = $('airport'), box = $('airports'), q = plain(input.value.trim()), home = airports.get(state.from[0]);
  const others = [...airports.values()].filter(a => !state.from.includes(a.code));
  const score = a => {
    const names = [a.name, ...a.aliases].map(plain);
    return a.code.toLowerCase() === q ? 0 : names.some(n => n.startsWith(q)) ? 1 : names.some(n => n.includes(q)) ? 2 : plain(country(a.country)).startsWith(q) ? 3 : 9;
  };
  const near = q || !home ? [] : others.map(a => [kmBetween(home, a), a]).filter(x => x[0] < 300).sort((a, b) => a[0] - b[0]).slice(0, 5);
  const found = q ? others.map(a => [score(a), a]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name)).slice(0, 30).map(x => x[1]) : near.map(x => x[1]);
  picked = Math.max(0, Math.min(picked, found.length - 1));
  const items = found.map((a, i) => el('li', {
    id: 'opt' + i, role: 'option', 'aria-selected': i === picked,
    onclick: () => { if (!airportDrag?.moved) choose(a); },
  }, el('strong', {}, a.name), el('span', {}, a.code), el('span', {}, q ? country(a.country) : `${Math.round(near[i][0])} km`)));
  box.replaceChildren(...(near.length ? [el('li', { className: 'title', role: 'presentation' }, t('nearList', { x: home.name }))] : []), ...items);
  if (q && !found.length) box.append(el('li', { className: 'empty' }, t('noAirport')));
  box.hidden = !box.children.length || document.activeElement !== input;
  input.setAttribute('aria-expanded', String(!box.hidden));
  if (found.length) input.setAttribute('aria-activedescendant', 'opt' + picked); else input.removeAttribute('aria-activedescendant');
  items[picked]?.scrollIntoView({ block: 'nearest' });
  return found;
}
function choose(a) {
  clearTimeout(blurTimer); pickingAirport = false; airportDrag = null;
  const input = $('airport');
  input.value = ''; picked = 0;
  setFrom([...state.from, a.code]);
  if (!input.disabled) input.focus({ preventScroll: true });
  suggest();
}

/* ---------- What we know about a place ---------- */
/** True when the trip ends at a different airport than it began. */
const mixed = f => !!f.back && !!f.home && f.home !== f.from;
/** The airline of a flight. Trips saved before Wizz Air came are all with Ryanair. */
const by = leg => leg.airline ?? 'FR';
const airlinesOf = f => [...new Set([f.out, f.back].filter(Boolean).map(by))];
/** The airline marks: small letter tiles on the map, full names in the lists. */
const TILE = { FR: 'R', W6: 'W' };
const tiles = f => el('span', { className: 'tiles', 'aria-hidden': 'true' }, ...airlinesOf(f).map(a => el('i', { className: 'tile ' + a }, TILE[a])));
const badge = a => el('span', { className: 'badge ' + a }, AIRLINES[a]);
const badges = f => el('span', { className: 'badges' }, ...airlinesOf(f).map(badge));
const airlineNames = f => airlinesOf(f).map(a => AIRLINES[a]).join(' + ');
/** True when a trip needs two tickets, because the airports or the airlines differ. */
const split = f => mixed(f) || airlinesOf(f).length > 1;
/** Usual daytime temperature and rainy days in the month of the trip. */
function weather(f) {
  const p = facts[f.to], m = Number(f.out.departs.slice(5, 7)) - 1;
  return p?.high ? { high: p.high[m], rain: p.rain[m] } : null;
}
/** Hours between landing and taking off again. Both clocks are local to the same place. */
const localHours = f => (new Date(f.back.departs + 'Z') - new Date(f.out.arrives + 'Z')) / 36e5;
const hoursThere = f => (f.back ? Math.round(localHours(f)) : null);
const stayText = f => { const h = hoursThere(f); return t('days', { d: Math.floor(h / 24), h: h % 24 }); };
/** Take-offs from 7:00 and landings by 23:00, all on the same day. */
const easyHours = f => [f.out, f.back].every(l => !l || (clock(l.departs) >= '07:00' && clock(l.arrives) <= '23:00' && l.departs.slice(0, 10) === l.arrives.slice(0, 10)));
/** The same photo from Wikimedia, fewer pixels wide. */
const narrower = (src, width) => src.replace('/960px-', `/${width}px-`)
  .replace(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/(.)\/(..)\/([^/]+)$/, `https://thumb.wikimedia.org/wikipedia/commons/thumb/$1/$2/$3/${width}px-$3`);
/** A photo, or a strip of sky where we have none. */
function photo(code, small) {
  const src = facts[code]?.photo;
  return src ? el('img', { className: 'photo', loading: small ? 'lazy' : 'eager', decoding: 'async', alt: '', src: small ? narrower(src, small === true ? 330 : small) : src, onerror: e => e.target.replaceWith(el('span', { className: 'photo' })) }) : el('span', { className: 'photo' });
}
/** Only compare available returns of equal length. Keep the cheapest price everywhere outside Pick for me.
 * The proportional gain in time must exceed the price increase, capped at 25%.
 * Four hours is enough for an extra morning. No new airline requests or currency conversions. */
function pickReturn(fares) {
  const first = fares[0];
  if (!first.back || !first.price || fares.length === 1) return first;
  const base = localHours(first);
  if (!(base > 0)) return first;
  let best = first, bestValue = 0;
  for (const f of fares) {
    if (f === first || !f.back || f.nights !== first.nights || f.currency !== first.currency || !within(f)) continue;
    const extra = (f.price - first.price) / first.price;
    if (extra > 0.25 || (easyHours(first) && !easyHours(f))) continue;
    const gain = localHours(f) - base;
    const value = gain / base - extra;
    if (gain >= 4 && value > bestValue) { best = f; bestValue = value; }
  }
  return best;
}
/** Orders places by price, weather, time there and flight hours, then keeps neighbouring picks in different countries. */
function ranked() {
  const pool = places.filter(p => matches(p) && within(p.fares[0])).map(p => pickReturn(p.fares)).sort((a, b) => a.price - b.price);
  const score = (f, i) => {
    const w = weather(f), h = hoursThere(f);
    const cosy = !w ? 0.4 : theme === 'ski' ? Math.min(1, Math.max(0, (12 - w.high) / 12)) : Math.max(0, 1 - Math.abs(w.high - 23) / 18) - w.rain / 60;
    return 3 * (1 - i / pool.length) + 2 * cosy + (h ? h / (24 * (f.nights + 1)) : 0) + (easyHours(f) ? 1 : 0);
  };
  const left = pool.map((f, i) => [score(f, i), f]).sort((a, b) => b[0] - a[0]).map(x => x[1]), order = [];
  while (left.length) {
    const group = order.slice(order.length - (order.length % 3));
    const next = Math.max(0, left.findIndex(f => !group.some(g => g.country === f.country)));
    order.push(...left.splice(next, 1));
  }
  return order;
}
const tipFares = () => { const all = ranked(), start = all.length ? (tips * 3) % (Math.ceil(all.length / 3) * 3) : 0; return all.slice(start, start + 3); };
/** One short label for the few cheaper places that stand out. */
function labelsFor(fares) {
  const pool = [...fares].sort((a, b) => a.price - b.price).slice(0, Math.ceil(fares.length / 2)), found = new Map();
  if (pool.length < 4) return found;
  const best = (key, value) => { const top = pool.filter(f => value(f) != null && !found.has(f.to)).sort((a, b) => value(b) - value(a))[0]; if (top) found.set(top.to, t(key)); };
  best('tagWarm', f => weather(f)?.high); best('tagLong', hoursThere); best('byTime', f => (f.out.minutes == null ? null : -f.out.minutes));
  return found;
}

/* ---------- List ---------- */
const tripId = f => [f.from, f.to, f.out.departs.slice(0, 16), f.back?.departs.slice(0, 16) ?? '', f.currency, ...(mixed(f) ? [f.home] : []), ...(airlinesOf(f).join() === 'FR' ? [] : [by(f.out), f.back ? by(f.back) : ''])].join('-');
loadPlansBucket();
const isSaved = f => savedIds.has(tripId(f));
const isPastTrip = f => f.out.departs.slice(0, 10) < today;
function removeSavedByIds(ids) {
  const drop = new Set(ids);
  saved = saved.filter(s => !drop.has(tripId(s)));
  savePlans();
  for (const id of drop) {
    picks.delete(id);
    if (editing === id) editing = null;
    document.dispatchEvent(new CustomEvent('trips-changed', { detail: id }));
  }
}
function openPlansFull(pendingTrip = null) {
  const box = $('plansFull');
  const draw = () => {
    const past = saved.filter(isPastTrip);
    const ordered = [...saved].sort((a, b) => Number(isPastTrip(b)) - Number(isPastTrip(a)) || (a.savedAt ?? 0) - (b.savedAt ?? 0));
    const savePending = () => {
      if (!pendingTrip || saved.length >= MAX_SAVED || isSaved(pendingTrip)) return false;
      const id = tripId(pendingTrip);
      saved = [{ ...pendingTrip, savedAt: Date.now() }, ...saved];
      savePlans();
      document.dispatchEvent(new CustomEvent('trips-changed', { detail: null }));
      checks.set(id, { state: 'ok', price: pendingTrip.price, outPrice: pendingTrip.out.price, backPrice: pendingTrip.back?.price ?? null });
      return true;
    };
    const removeOne = f => {
      removeSavedByIds([tripId(f)]);
      const savedNow = savePending();
      render(); if (open) renderDetail();
      if (savedNow) { box.close(); toast(t('plansRoomSave')); } else draw();
    };
    box.replaceChildren(
      el('h2', { id: 'plansFullTitle' }, saved.length < MAX_SAVED ? t('cleanPlans') : t('plansFullTitle', { max: MAX_SAVED })),
      el('p', {}, pendingTrip ? t('plansFullHint', { max: MAX_SAVED }) : t('plansNearLimit', { n: saved.length, max: MAX_SAVED })),
      ...(past.length ? [el('button', { type: 'button', className: 'button', onclick: () => {
        removeSavedByIds(past.map(tripId));
        const savedNow = savePending();
        render(); if (open) renderDetail();
        if (savedNow) { box.close(); toast(t('plansRoomSave')); } else { toast(t('removedPast', { n: past.length })); draw(); }
      } }, t('removePast', { n: past.length }))] : []),
      el('ul', { className: 'cleanList' }, ...ordered.map(f => el('li', {},
        el('div', {}, el('b', {}, `${cityOf(f.to)} · ${date(f.out.departs)}`),
          el('small', {}, [isPastTrip(f) ? t('planPast') : '', f.note ? t('planHasNote', { x: String(f.note) }) : '', money(f.price, f.currency)].filter(Boolean).join(' · '))),
        el('button', { type: 'button', className: 'link', onclick: () => removeOne(f) }, t('planRemove'))))),
      el('div', { className: 'dialogActions' },
        el('button', { type: 'button', className: 'button quiet', onclick: () => {
          box.close(); closeDetail(false); showSaved = true; checkSaved();
        } }, t('openPlans')),
        el('button', { type: 'button', className: 'link', onclick: () => box.close() }, t('close'))));
  };
  draw();
  if (!box.open) box.showModal();
}
function toggleSave(f) {
  const id = tripId(f), had = isSaved(f), kept = saved.find(s => tripId(s) === id);
  if (!had && saved.length >= MAX_SAVED) return openPlansFull(f);
  saved = had ? saved.filter(s => tripId(s) !== id) : [{ ...f, savedAt: Date.now() }, ...saved];
  savePlans();
  document.dispatchEvent(new CustomEvent('trips-changed', { detail: had ? id : null }));
  if (!had) checks.set(id, { state: 'ok', price: f.price, outPrice: f.out.price, backPrice: f.back?.price ?? null });
  if (had) toast(t('wasRemoved'), 7000, t('undo'), () => restorePlans([kept])); else toast(t('wasSaved'));
  render();
  if (open) renderDetail();
}
function keepButton(f) {
  const on = isSaved(f);
  const b = el('button', { type: 'button', className: 'keep', 'aria-pressed': String(on), 'aria-label': `${t(on ? 'unsave' : 'save')}: ${cityOf(f.to)}`, onclick: () => toggleSave(f) });
  b.dataset.day = 'keep';
  b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.500h12v17l-6-4.500-6 4.500z"/></svg>';
  return b;
}
function syncFilterState() {
  activeQuery = plain($('q').value.trim());
  activeCountry = $('country').value;
  activeScale = null;
  activeScaleKey = '';
}
function matches(p) {
  const f = p.fares[0];
  const hit = !activeQuery || airportTerms(f.to, f.city).some(term => term.includes(activeQuery));
  return hit && (!activeCountry || f.country === activeCountry) && (!theme || !!facts[f.to]?.themes.includes(theme));
}
const within = f => max == null || f.price <= max;
const visible = () => { const list = places.filter(p => matches(p) && within(p.fares[0])).sort(order); if (!holdOrder) lastOrder = list.map(p => p.key); return list; };
const order = (a, b) => {
  if (holdOrder) return lastOrder.indexOf(a.key) - lastOrder.indexOf(b.key);
  const x = a.fares[0], y = b.fares[0];
  return ({ stay: () => (hoursThere(y) ?? 0) - (hoursThere(x) ?? 0), date: () => x.out.departs.localeCompare(y.out.departs), time: () => (x.out.minutes ?? 1e4) - (y.out.minutes ?? 1e4), value: () => x.price / x.km - y.price / y.km, warm: () => (weather(y)?.high ?? -99) - (weather(x)?.high ?? -99) })[state.sort]?.() || x.price - y.price;
};
/** Price at or under which a fare is in the cheapest quarter of what is on show. */
function cheapLimit() {
  const prices = (showSaved ? saved : places.filter(matches).map(p => p.fares[0])).map(f => f.price).sort((a, b) => a - b);
  return prices[Math.floor((prices.length - 1) / 4)];
}
const legRows = f => el('span', { className: 'legs' }, ...[f.out, f.back].filter(Boolean).flatMap(l => [el('span', {}, date(l.departs)), el('b', {}, `${clock(l.departs)} – ${clock(l.arrives)}`), el('span', {}, duration(l.minutes))]));
const listItem = (f, ...children) => { const li = el('li', { onmouseenter: () => hover(f.to), onmouseleave: () => hover(null) }, ...children); li.dataset.to = f.to; return li; };
const headLine = f => {
  const c = showSaved && isSaved(f) ? checkOf(f) : null;
  const label = c?.state === 'gone' ? t('goneLeg') : money(c?.state === 'ok' ? c.price : f.price, f.currency);
  const cls = c?.state === 'gone' ? 'price gonePill' : 'price ' + toneOf(f);
  return el('span', { className: 'head' }, el('span', { className: 'place' }, cityOf(f.to)), el('span', { className: cls }, label));
};
function row(f, change, label) {
  const gain = split(f) && !showSaved ? Math.min(...(placesByKey.get(f.to)?.same ?? []).map(x => x.price)) - f.price : 0;
  const w = weather(f);
  const about = [country(f.country), state.from.length > 1 || showSaved ? t('fromAirport', { x: cityOf(f.from) }) : '', mixed(f) && !gain ? t('homeTo', { x: cityOf(f.home) }) : '', f.back ? nights(f.nights) : '', w ? t('usually', { t: w.high }) : '',
    state.sort === 'value' && !showSaved ? t('per100', { p: money((f.price / f.km / (f.back ? 2 : 1)) * 100, f.currency) }) : ''].filter(Boolean);
  return listItem(f,
    el('button', { type: 'button', className: 'row', onclick: () => openDetail(f) }, photo(f.to, true),
      el('span', { className: 'body' }, headLine(f), el('small', {}, badges(f), about.join(', ')), legRows(f),
        f.back && !showSaved && (isWeekend() || state.sort === 'stay') ? el('span', { className: 'stayLength' }, t('stayHours', { h: hoursThere(f) })) : null,
        gain > 0 ? el('span', { className: 'tag saving' }, `${mixed(f) ? t('homeTo', { x: cityOf(f.home) }) : t('twoAirlines')}, ${t('saves', { p: money(gain, f.currency) })}`) : label ? el('span', { className: 'tag' }, label) : null, change ?? null)),
    keepButton(f));
}
function tipCard(f, cheap) {
  const first = placesByKey.get(f.to).fares[0];
  const trade = f === first ? '' : t(f.price === first.price ? 'pickSame' : 'pickExtra', {
    h: Math.floor(localHours(f) - localHours(first)), p: money(f.price - first.price, f.currency)
  });
  const w = weather(f), why = [trade, f.back ? t('whyStay', { x: stayText(f) }) : '', f.price <= cheap ? t('whyCheap') : '', w ? `${t('high', { t: w.high })}, ${t('rain', { n: w.rain })}` : '', easyHours(f) ? t('whyDay') : ''].filter(Boolean);
  const route = [country(f.country), state.from.length > 1 ? t('fromAirport', { x: cityOf(f.from) }) : '', mixed(f) ? t('homeTo', { x: cityOf(f.home) }) : ''].filter(Boolean);
  const upper = s => s[0].toUpperCase() + s.slice(1);
  const li = listItem(f, el('button', { type: 'button', className: 'row tip', onclick: () => openDetail(f) }, photo(f.to), headLine(f), el('small', {}, badges(f), route.join(' · ')),
    el('span', { className: 'why' }, ...why.slice(0, 3).map(x => el('span', {}, upper(x)))), legRows(f)));
  return li;
}
function note(title, hint, button, action) {
  return el('li', { className: 'note' }, el('strong', {}, t(title)), el('p', {}, t(hint)), button ? el('button', { type: 'button', className: 'button', onclick: action }, t(button)) : null);
}
/** An invitation to sign in. What someone wanted goes on afterwards. */
function loginCard(text, then) {
  return el('li', { className: 'login' }, el('strong', {}, t('fullTitle')), el('p', {}, t(text)), el('button', { type: 'button', className: 'button', onclick: () => askLogin(then) }, t('signInFree')));
}
const withLogin = rows => { if (guest() && rows.length > 4) rows.splice(4, 0, loginCard('fullHint', search)); return rows; };
function render(newResults = false) {
  syncFilterState();
  $('savedButton').textContent = saved.length ? `${t('saved')} (${saved.length})` : t('saved');
  $('savedButton').setAttribute('aria-pressed', String(showSaved));
  $('miniSaved').setAttribute('aria-pressed', String(showSaved)); $('miniSaved').setAttribute('aria-label', $('savedButton').textContent);
  $('miniCount').textContent = saved.length || '';
  $('searchDone').textContent = status === 'ready' && places.length && !allStale() ? t('showPlaces', { n: current(visible()).length }) : t('showFlights');
  const ready = status === 'ready' && places.length > 0;
  $('budget').hidden = showSaved || !ready;
  $('csv').hidden = showSaved ? !saved.length : !ready || places.some(p => p.fares[0].stale);
  $('share').hidden = showSaved;
  const field = document.activeElement?.dataset?.plan;
  $('savedHead').hidden = !showSaved;
  if (showSaved) plansHead();
  const pastSaved = showSaved ? saved.filter(isPastTrip) : [];
  const showNotice = showSaved && saved.length >= MAX_SAVED - 5;
  $('savedNotice').hidden = !showNotice;
  if (showNotice) {
    const msg = saved.length > MAX_SAVED ? t('plansOverLimit', { n: saved.length, max: MAX_SAVED })
      : saved.length === MAX_SAVED ? t('plansFullHint', { max: MAX_SAVED })
      : t('plansNearLimit', { n: saved.length, max: MAX_SAVED });
    $('savedNotice').replaceChildren(el('p', {}, msg), el('div', { className: 'planTools' },
      ...(pastSaved.length ? [el('button', { type: 'button', className: 'link', onclick: () => removePlans(pastSaved) }, t('removePast', { n: pastSaved.length }))] : []),
      el('button', { type: 'button', className: 'link', onclick: () => openPlansFull(null) }, t('cleanPlans'))));
  }
  if (newResults) {
    const codes = [...new Set(places.map(p => p.fares[0].country))].map(c => [c, country(c)]).sort((a, b) => a[1].localeCompare(b[1], locale()));
    const keep = initialCountry || $('country').value;
    initialCountry = '';
    fillSelect($('country'), [['', t('allCountries')], ...codes], codes.some(c => c[0] === keep) ? keep : '');
  }
  updateToCount();
  renderBudget(); renderProgress(); oneAirline(); weekendStrip(); compareBar();
  $('budget').classList.toggle('short', tips != null);
  const known = THEMES.filter(x => places.some(p => facts[p.key]?.themes.includes(x)));
  const at = [...$('themes').children].indexOf(document.activeElement);
  $('themes').replaceChildren(...(ready ? [choice(t('weekends'), isWeekend(), toggleWeekend), el('button', { type: 'button', className: 'ask', 'aria-pressed': String(tips != null), onclick: () => { tips = tips == null ? 0 : null; render(); } }, t('tips')), ...(hasExtras() ? [choice(t('meetTitle'), false, () => needPremium(openMeet)), choice(t('toursTitle'), false, () => needPremium(openTours))] : []),
    ...known.map(x => choice(t(x), theme === x, () => { theme = theme === x ? '' : x; if (tips != null) tips = 0; syncUrl(); render(); }))] : []));
  $('themes').children[at]?.focus({ preventScroll: true });
  let list = $('list');
  // A new list takes the place of the waiting card. The browser would see the old one jump down as the filters appear above it.
  if (status !== 'loading' && list.querySelector('.waiting')) { const next = list.cloneNode(false); list.replaceWith(next); list = next; }
  if (showSaved) {
    list.replaceChildren(...(saved.length ? [...(guest() ? [loginCard('fullSaved', checkSaved)] : []), ...planList()] : [note('noSaved', 'noSavedHint', 'planFind', leavePlans)]));
    if (field) [...$('listView').querySelectorAll('[data-plan]')].find(x => x.dataset.plan === field)?.focus({ preventScroll: true });
  } else if (status === 'loading') {
    list.replaceChildren(waitingCard(), ...Array.from({ length: 3 }, () => el('li', { className: 'skeleton' })));
  } else if (status === 'empty') {
    list.replaceChildren(note('noFrom', 'noFromHint', 'chooseDeparture', openDeparturePicker));
  } else if (status === 'busy' && guest()) {
    list.replaceChildren(loginCard('guestLimit', search));
  } else if (status !== 'ready') {
    list.replaceChildren(note('failed', !navigator.onLine ? 'offline' : status === 'failed' ? 'failedHint' : status, 'retry', start));
  } else if (!places.length) {
    list.replaceChildren(activeTimes().length ? note('none', 'noneTimes', 'resetTimes', () => { TIMES.forEach(k => (state[k] = null)); timePop(); search(); }) : isWeekend() && state.when.includes('_')
      ? note('none', 'otherWeekend', 'anyWeekend', () => setWeekend({ when: '3' })) : note('none', 'noneHint'));
  } else if (tips != null && visible().length) {
    list.replaceChildren(...tipFares().map(f => tipCard(f, cheapLimit())),
      ...(visible().length > 3 ? [el('li', { className: 'note' }, el('button', { type: 'button', className: 'button quiet', onclick: () => { tips++; render(); scroller().scrollTop = listTop(); } }, t('more')))] : []));
  } else {
    const shown = visible(), marked = labelsFor(shown.map(p => p.fares[0]).filter(f => !f.stale)), photos = new Map([...list.querySelectorAll('[data-to] img.photo')].map(n => [n.closest('[data-to]').dataset.to, n]));
    const rows = (shown.length ? withLogin(shown.map(p => row(p.fares[0], null, marked.get(p.key)))) : [note('noneFilter', 'noneFilterHint', 'clear', () => { max = null; $('q').value = ''; $('country').value = ''; theme = ''; tips = null; summaries(); syncUrl(); render(); })]);
    for (const li of rows) {
      const to = li.dataset.to, was = photos.get(to), img = li.querySelector('img.photo');
      if (was && img && was.src === img.src) img.replaceWith(was);     // the picture is there already, so it does not blink
      if (to && placesByKey.get(to)?.fares[0].stale) { li.classList.add('stale'); li.inert = true; }
    }
    list.replaceChildren(...rows);
  }
  drawMap();
}
function renderBudget() {
  const prices = current(places.filter(matches)).map(p => p.fares[0].price);
  const all = current(places).map(p => p.fares[0].price);
  if (!all.length) { $('reach').textContent = status === 'loading' ? t('loading') : ''; $('bars').replaceChildren(); $('max').disabled = true; return; }
  const low = Math.floor(Math.min(...all)), high = Math.max(Math.ceil(Math.max(...all)), low + 1), slider = $('max');
  slider.disabled = false; slider.min = low; slider.max = high; slider.value = max ?? high;
  slider.setAttribute('aria-valuetext', money(max ?? high, undefined, true));
  const n = prices.filter(p => max == null || p <= max).length;
  $('budget').classList.toggle('stale', allStale());
  if (allStale()) $('reach').textContent = t('loading');
  else if (tips != null && prices.length) $('reach').textContent = t('tipsTitle');
  else $('reach').textContent = !prices.length ? t('noneFilter') : max == null ? t('reachAll', { all: prices.length, p: money(Math.min(...prices)) })
    : n ? t('reach', { p: money(max, undefined, true), n, all: prices.length }) : t('reachNone', { p: money(max, undefined, true) });
  const bins = Array(26).fill(0), size = (high - low) / bins.length;
  prices.forEach(p => bins[Math.min(bins.length - 1, Math.floor((p - low) / size))]++);
  const top = Math.max(...bins, 1), scale = scaleNow();
  $('bars').replaceChildren(...bins.map((b, i) => { const bar = el('i', { className: max != null && low + i * size > max ? 'over' : scale?.tone(low + (i + 0.5) * size) ?? '' }); bar.style.height = b ? `${Math.max(10, (b / top) * 100)}%` : '2px'; return bar; }));
}

/* ---------- Saved trips: is the price still the same? ---------- */
const checkOf = f => checks.get(tripId(f));
function describeCheck(f, withRetry = false) {
  const id = tripId(f), c = checks.get(id);
  if (!c) return el('span', { className: 'change' }, t('checking'));
  if (c.state === 'error') {
    const key = c.reason === 'paused' ? 'checkPausedCarrier' : c.reason === 'busy' ? 'checkBusyCarrier' : 'checkFailedCarrier';
    const text = t(key, { x: AIRLINES[c.carrier] ?? c.carrier ?? '', p: money(f.price, f.currency) });
    return el('span', { className: 'change warn' }, text, withRetry ? el('button', { type: 'button', className: 'link inlineRetry', 'data-day': 'recheck', onclick: e => { e.stopPropagation(); checkSaved([id]); } }, t('recheck')) : null);
  }
  if (c.state === 'gone') {
    const who = (c.carriers ?? []).map(a => AIRLINES[a] ?? a).join(' + ') || airlineNames(f);
    const reason = c.reason === 'past' ? t('gonePast')
      : c.outGone && !c.backGone && f.back ? t('goneOut', { x: AIRLINES[by(f.out)] })
      : c.backGone && !c.outGone && f.back ? t('goneBack', { x: AIRLINES[by(f.back)] })
      : t('goneDesc', { x: who });
    return el('span', { className: 'change gone' }, `${t('gone')}. ${reason}`);
  }
  const diff = c.price - f.price;
  if (Math.abs(diff) < 0.01) return el('span', { className: 'change' }, t('same'));
  return el('span', { className: 'change ' + (diff < 0 ? 'cheaper' : 'dearer') }, `${money(c.price, f.currency)}. ${t(diff < 0 ? 'cheaper' : 'dearer', { p: money(Math.abs(diff), f.currency) })} (${t('savedAt', { p: money(f.price, f.currency) })})`);
}
function priceChange(f) { return describeCheck(f, true); }
async function checkSaved(onlyIds = null) {
  const targets = onlyIds ? saved.filter(f => onlyIds.includes(tripId(f))) : saved;
  if (!onlyIds) checks = new Map();
  else for (const id of onlyIds) checks.delete(id);
  render();
  if (open && showSaved) renderDetail();
  if (guest()) return;
  const checkLeg = async (from, to, leg, currency, back) => {
    if (leg.departs.slice(0, 10) < today) return { state: 'gone', reason: 'past', carrier: by(leg) };
    try {
      // Ask only the saved leg's carrier so an outage at the other airline never looks like a sold-out flight.
      const list = await ask('flights', { from, to, date: leg.departs.slice(0, 10), back, currency, airlines: by(leg) });
      const found = list.find(x => by(x) === by(leg) && x.departs.slice(0, 16) === leg.departs.slice(0, 16));
      return found?.price != null ? { state: 'ok', price: found.price, carrier: by(leg) } : { state: 'gone', reason: 'missing', carrier: by(leg) };
    } catch (e) {
      return { state: 'error', reason: e.status === 503 ? 'paused' : e.status === 429 ? 'busy' : 'failed', carrier: by(leg) };
    }
  };
  await Promise.all(targets.map(async f => {
    const id = tripId(f);
    const outRes = await checkLeg(f.from, f.to, f.out, f.currency, false);
    const backRes = f.back ? await checkLeg(f.to, f.home ?? f.from, f.back, f.currency, true) : { state: 'ok', price: 0, carrier: null };
    if (checks.has(id)) return;
    let result;
    if (outRes.state === 'error' || backRes.state === 'error') {
      const err = outRes.state === 'error' ? outRes : backRes;
      result = {
        state: 'error', reason: err.reason, carrier: err.carrier,
        outPrice: outRes.state === 'ok' ? outRes.price : null,
        backPrice: f.back && backRes.state === 'ok' ? backRes.price : null,
        outGone: outRes.state === 'gone', backGone: backRes.state === 'gone',
      };
    } else if (outRes.state === 'gone' || backRes.state === 'gone') {
      result = {
        state: 'gone', reason: outRes.reason === 'past' || backRes.reason === 'past' ? 'past' : 'missing',
        outGone: outRes.state === 'gone', backGone: backRes.state === 'gone',
        outPrice: outRes.state === 'ok' ? outRes.price : null,
        backPrice: f.back && backRes.state === 'ok' ? backRes.price : null,
        carriers: [...new Set([outRes.state === 'gone' ? outRes.carrier : null, backRes.state === 'gone' ? backRes.carrier : null].filter(Boolean))],
      };
    } else {
      result = { state: 'ok', price: outRes.price + backRes.price, outPrice: outRes.price, backPrice: f.back ? backRes.price : null };
    }
    checks.set(id, result);
  }));
  if (showSaved) render();
  if (open && showSaved) renderDetail();
}

/* ---------- Plans: a note, other costs and a comparison ---------- */
const COMPARE = 3;
/** Today's price where verified, null when confirmed unavailable, otherwise the saved price. */
const priceNow = f => {
  const c = checkOf(f);
  if (c?.state === 'ok') return c.price;
  if (c?.state === 'gone') return null;
  return f.price;
};
const extraOf = f => (Number(f.extra) > 0 ? Number(f.extra) : 0);
const picked3 = () => saved.filter(f => picks.has(tripId(f)));
function editPlan(id, change) {
  const f = saved.find(s => tripId(s) === id);
  if (!f) return;
  Object.assign(f, change, { editedAt: Date.now() });
  savePlans();
}
let comparing = false;     // choosing trips to compare: the cards turn into choices
let pastShown = false;
const keyed = (node, key) => { node.dataset.plan = key; return node; };
const daysTo = f => nightsBetween(today, f.out.departs.slice(0, 10));
/** "in 45 days", "tomorrow" in the language of the page. */
const countdown = f => { const s = cached('until', () => new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' })).format(daysTo(f), 'day'); return s[0].toUpperCase() + s.slice(1); };
const byDate = (a, b) => (a.out.departs < b.out.departs ? -1 : 1);
function leavePlans() { comparing = false; picks.clear(); showSaved = false; render(); scroller().scrollTop = 0; }
/** Removes plans and offers to take it back. */
function removePlans(list) {
  removeSavedByIds(list.map(tripId));
  toast(list.length > 1 ? t('removedPast', { n: list.length }) : t('wasRemoved'), 7000, t('undo'), () => restorePlans(list));
  render();
}
function restorePlans(list) {
  saved = [...list.filter(f => !isSaved(f)).map(f => ({ ...f, savedAt: Date.now() })), ...saved].slice(0, MAX_SAVED);
  savePlans();
  document.dispatchEvent(new CustomEvent('trips-changed', { detail: null }));
  render(); if (open) renderDetail();
}
function plansHead() {
  const ahead = saved.filter(f => !isPastTrip(f)), cheaper = ahead.filter(f => checkOf(f)?.state === 'ok' && checkOf(f).price < f.price - 0.01).length;
  const back = keyed(el('button', { type: 'button', className: 'planBack', 'aria-label': t('back'), title: t('back'), onclick: leavePlans }), 'back');
  back.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.500 5.500 8 12l6.500 6.500"/></svg>';
  $('savedHead').replaceChildren(back,
    el('div', {}, el('h2', { id: 'savedTitle' }, t('savedTrips')), saved.length ? el('p', {}, t('plansAhead', { n: ahead.length }), cheaper ? el('b', {}, t('plansCheaper', { n: cheaper })) : null) : null),
    ...(ahead.length > 1 ? [keyed(el('button', { type: 'button', className: 'planCompare', 'aria-pressed': String(comparing), onclick: () => { comparing = !comparing; editing = null; picks.clear(); render(); } }, t(comparing ? 'planStop' : 'compare')), 'compare')] : []));
}
/** The next trip large, the others by month, the past ones folded at the end. */
function planList() {
  const ahead = saved.filter(f => !isPastTrip(f)).sort(byDate), past = saved.filter(isPastTrip).sort(byDate).reverse(), out = [];
  let month = '';
  ahead.forEach((f, i) => {
    const m = f.out.departs.slice(0, 7);
    if (i && m !== month) out.push(el('li', { className: 'planMonth' }, el('h3', {}, monthName(m))));
    month = i ? m : '';
    out.push(planRow(f, !i && !comparing));
  });
  if (past.length && !comparing) {
    out.push(el('li', { className: 'planPast' }, keyed(el('button', { type: 'button', 'aria-expanded': String(pastShown), onclick: () => { pastShown = !pastShown; render(); } }, t('plansPast', { n: past.length })), 'past'),
      pastShown ? el('button', { type: 'button', className: 'link', onclick: () => removePlans(past) }, t('planRemoveAll')) : null));
    if (pastShown) out.push(...past.map(f => planRow(f)));
  }
  return out;
}
function planRow(f, next = false) {
  const id = tripId(f), c = checkOf(f), past = isPastTrip(f), gone = !past && c?.state === 'gone', on = picks.has(id), full = comparing && picks.size >= COMPARE && !on;
  const now = gone ? null : past ? f.price : priceNow(f), moved = !past && c?.state === 'ok' && Math.abs(c.price - f.price) >= 0.01;
  const leg = (l, label) => (l ? el('span', {}, el('small', {}, label), el('b', {}, date(l.departs)), el('span', {}, `${clock(l.departs)} – ${clock(l.arrives)}`)) : null);
  const main = keyed(el('button', { type: 'button', className: 'planOpen', disabled: full, ...(comparing ? { 'aria-pressed': String(on) } : {}), onclick: () => { if (!comparing) return openDetail(f); if (!picks.delete(id)) picks.add(id); render(); } },
    el('span', { className: 'planPhoto' }, photo(f.to, !next), next ? el('span', { className: 'plate' }, countdown(f)) : null),
    el('span', { className: 'planBody' },
      el('span', { className: 'planTop' }, el('span', { className: 'place' }, cityOf(f.to)),
        el('span', { className: 'cost' + (gone ? ' gone' : moved ? (c.price < f.price ? ' cheaper' : ' dearer') : '') }, moved ? el('s', {}, money(f.price, f.currency)) : null, gone ? t('goneLeg') : money(now, f.currency))),
      el('small', { className: 'about' }, badges(f), [t('fromAirport', { x: cityOf(f.from) }), mixed(f) ? t('homeTo', { x: cityOf(f.home) }) : '', f.back ? nights(f.nights) : '', next || past ? '' : countdown(f).toLowerCase()].filter(Boolean).join(', ')),
      el('span', { className: 'planLegs' }, leg(f.out, t('outbound')), leg(f.back, t('inbound')))),
    comparing ? el('i', { className: 'pick', 'aria-hidden': 'true' }) : null), 'open' + id);
  const li = listItem(f, main);
  li.className = 'plan' + (next ? ' next' : '') + (past ? ' past' : '') + (on ? ' picked' : '');
  if (comparing) return li;
  const foot = el('div', { className: 'planFoot' });
  if (!guest() && !past) foot.append(priceChange(f));
  if (editing === id) {
    const sent = () => document.dispatchEvent(new CustomEvent('trips-changed', { detail: null }));
    const name = keyed(el('input', { type: 'text', maxLength: 80, value: String(f.note ?? ''), placeholder: t('planNoteHint'), oninput: e => editPlan(id, { note: e.target.value.trim().slice(0, 80) }), onchange: sent }), 'name' + id);
    const cost = keyed(el('input', { type: 'number', min: 0, max: 99999, step: 'any', inputMode: 'decimal', value: extraOf(f) || '', oninput: e => editPlan(id, { extra: Math.min(99999, Math.max(0, Number(e.target.value) || 0)) }), onchange: sent }), 'cost' + id);
    foot.append(el('form', { onsubmit: e => { e.preventDefault(); editing = null; render(); } }, el('label', {}, t('planNote'), name), el('label', {}, `${t('planExtra')}, ${f.currency}`, cost), el('button', { type: 'submit', className: 'button' }, t('planDone'))));
  } else {
    if (f.note || extraOf(f)) foot.append(el('p', { className: 'planNote' }, f.note ? el('b', {}, String(f.note)) : null, extraOf(f) && !gone ? el('span', {}, t('planTotal', { p: money(now + extraOf(f), f.currency) })) : null));
    foot.append(el('div', { className: 'planTools' },
      past ? null : keyed(el('button', { type: 'button', onclick: () => { editing = id; render(); $('list').querySelector('.planFoot input')?.focus(); } }, t('planEdit')), 'pen' + id),
      keyed(el('button', { type: 'button', 'aria-label': `${t('planRemove')}: ${cityOf(f.to)}, ${date(f.out.departs)}`, onclick: () => removePlans([f]) }, t('planRemove')), 'drop' + id)));
  }
  li.append(foot);
  return li;
}
function compareBar() {
  const n = picked3().length, box = $('compareBar');
  if (picks.size !== n) picks = new Set(picked3().map(tripId));
  if (!showSaved) comparing = false;
  box.hidden = !showSaved || !comparing;
  if (!box.hidden) box.replaceChildren(el('button', { type: 'button', className: 'button', disabled: n < 2, onclick: openCompare }, n < 2 ? t('planPick') : t('compareNow', { n })));
}
function openCompare() {
  const trips = picked3(), sold = f => checkOf(f)?.state === 'gone', total = f => (sold(f) ? null : priceNow(f) + extraOf(f)), box = $('compare');
  const alike = new Set(trips.map(f => f.currency)).size === 1;
  const least = (value, on = true) => { const all = trips.map(value).filter(v => v != null), low = Math.min(...all); return on && all.length > 1 && Math.max(...all) > low ? low : null; };
  const line = (label, show, value, best) => (trips.some(f => show(f)) ? el('tr', {}, el('th', { scope: 'row' }, label), ...trips.map(f => el('td', { className: best != null && value(f) === best ? 'best' : '' }, show(f) || '–'))) : null);
  const leg = l => (l ? el('span', {}, date(l.departs), el('br'), `${clock(l.departs)} – ${clock(l.arrives)}`) : null);
  const air = f => ([f.out, f.back].some(l => l && l.minutes == null) ? null : f.out.minutes + (f.back?.minutes ?? 0));
  const price = f => {
    const c = checkOf(f);
    if (c?.state === 'gone') return t('gone');
    const main = money(priceNow(f), f.currency);
    if (c?.state === 'ok' && Math.abs(c.price - f.price) >= 0.01) return el('span', {}, main, el('br'), el('small', {}, t('savedAt', { p: money(f.price, f.currency) })));
    return main;
  }, extras = trips.some(extraOf);
  box.replaceChildren(el('h2', { id: 'compareTitle' }, t('compareTitle')),
    el('div', { className: 'tableWrap' }, el('table', {},
      el('thead', {}, el('tr', {}, el('td'), ...trips.map(f => el('th', { scope: 'col' }, photo(f.to, true), el('button', { type: 'button', className: 'link', onclick: () => { box.close(); openDetail(f); } }, cityOf(f.to)), el('small', {}, String(f.note || t('fromAirport', { x: cityOf(f.from) }))))))),
      el('tbody', {}, ...[
        line(t('planFlights'), price, total, extras ? null : least(total, alike)),
        extras ? line(t('planExtra'), f => (extraOf(f) ? money(extraOf(f), f.currency) : null)) : null,
        extras ? line(t('planSum'), f => (sold(f) ? null : money(total(f), f.currency)), total, least(total, alike)) : null,
        line(t('outbound'), f => leg(f.out)), line(t('inbound'), f => leg(f.back)),
        line(t('stay'), f => (f.back ? stayText(f) : null)),
        line(t('planAir'), f => (air(f) == null ? null : duration(air(f))), air, least(air)),
        line(t('weather'), f => { const w = weather(f); return w && `${t('high', { t: w.high })}, ${t('rain', { n: w.rain })}`; }),
        line(t('airline'), f => badges(f)),
      ].filter(Boolean)))),
    el('button', { type: 'button', className: 'button', onclick: () => box.close() }, t('close')));
  if (!box.open) box.showModal();
}

/* ---------- Stays and services ---------- */
/**
 * Links to other companies. To earn a commission, put the link from their partner programme here, with {url} where the page
 * address goes, for example 'https://partner.example/click?id=123&to={url}'. Links with a partner are then labelled as adverts.
 */
const PARTNERS = { stay: '', todo: '', data: 'https://tp.media/r?campaign_id=541&marker=832882&p=8310&trs=628299&u={url}' };
/** Cities whose airport has a different name. Everywhere else the airport is named after the city. */
const CITY = { AMM: 'Amman', GRO: 'Girona', REU: 'Reus', MLH: 'Basel', BFS: 'Belfast', BER: 'Berlin', BZR: 'Beziers', FRL: 'Forli', CRL: 'Brussels', BBU: 'Bucharest', OTP: 'Bucharest', SPX: 'Cairo', CDT: 'Castellon de la Plana', CIY: 'Comiso', NRN: 'Dusseldorf', EMA: 'Nottingham', FSC: 'Figari', HHN: 'Frankfurt', PIK: 'Glasgow', GOT: 'Gothenburg', HER: 'Heraklion', XRY: 'Jerez de la Frontera', FKB: 'Baden-Baden', KSF: 'Kassel', RVN: 'Rovaniemi', LBA: 'Leeds', LGW: 'London', LTN: 'London', STN: 'London', FNC: 'Funchal', BGY: 'Milan', MXP: 'Milan', RMU: 'Murcia', NQY: 'Newquay', SZY: 'Olsztyn', TRF: 'Oslo', BVA: 'Paris', ORY: 'Paris', XCR: 'Chalons-en-Champagne', TAT: 'Poprad', PVK: 'Preveza', CIA: 'Rome', FCO: 'Rome', QSR: 'Salerno', ARN: 'Stockholm', NYO: 'Stockholm', VST: 'Stockholm', TFN: 'Tenerife', TFS: 'Tenerife', TUF: 'Tours', TPS: 'Trapani', VXO: 'Vaxjo', VCE: 'Venice', TSF: 'Venice', VIT: 'Vitoria-Gasteiz', WAW: 'Warsaw', WMI: 'Warsaw', RDO: 'Radom' };
/** Outside the EU roaming can be dear, so a data plan is worth a mention there. */
const DATA = { GB: 'united-kingdom', CH: 'switzerland', TR: 'turkey', EG: 'egypt', MA: 'morocco', IL: 'israel', JO: 'jordan', AE: 'united-arab-emirates', SA: 'saudi-arabia', AL: 'albania', RS: 'serbia', ME: 'montenegro', BA: 'bosnia-and-herzegovina', GE: 'georgia', AM: 'armenia', AZ: 'azerbaijan' };
function services(f) {
  const city = CITY[f.to] ?? f.city, land = new Intl.DisplayNames('en', { type: 'region' }).of(f.country);
  // After a landing in the small hours you need the room from the evening before.
  const landed = f.out.arrives.slice(0, 10), first = clock(f.out.arrives) < '05:00' ? addDays(landed, -1) : landed, last = f.back?.departs.slice(0, 10);
  const stay = new URLSearchParams({ ss: `${city}, ${land}`, ...(last > first ? { checkin: first, checkout: last } : {}), group_adults: 1, no_rooms: 1, lang });
  const todo = new URLSearchParams({ q: city, date_from: landed, ...(last ? { date_to: last } : {}) });
  const link = (key, url, icon) => {
    const partner = PARTNERS[key], a = el('a', { href: partner ? partner.replace('{url}', encodeURIComponent(url)) : url, target: '_blank', rel: partner ? 'sponsored noopener' : 'noopener', 'data-day': 'svc-' + key });
    a.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`;
    a.append(el('span', {}, el('b', {}, t('svc_' + key)), el('small', {}, t('svc_' + key + 'Hint', { c: country(f.country), d: last > first ? `${date(first)} – ${date(last)}` : date(first) }))));
    return a;
  };
  return el('section', { className: 'services' }, el('h3', {}, t('services')),
    link('stay', 'https://www.booking.com/searchresults.html?' + stay, '<path d="M3 19V6M3 15h18v4M21 15v-2a4 4 0 0 0-4-4h-6v6"/><circle cx="7" cy="11" r="2"/>'),
    link('todo', 'https://www.getyourguide.com/s/?' + todo, '<path d="M4 7h16v3.500a1.500 1.500 0 0 0 0 3V17H4v-3.500a1.500 1.500 0 0 0 0-3zM14 7v10"/>'),
    DATA[f.country] ? link('data', `https://www.airalo.com/${DATA[f.country]}-esim`, '<path d="M4 20h2v-4H4zM10 20h2v-8h-2zM16 20h2V6h-2z"/>') : null,
    el('p', {}, t(PARTNERS.stay || PARTNERS.todo || (PARTNERS.data && DATA[f.country]) ? 'servicesPaid' : 'servicesNote')));
}

/* ---------- Premium: meet a friend, and the whole year ---------- */
/** terms.html still has blanks for the seller's name and address. Set to true once they are filled in: that shows every link to it. */
const TERMS = false;
let premium = { offered: false, active: false, price: null };
/** Opened from the Google Play app (folder android). Google allows subscriptions there only through its own payments,
 *  so that app does not sell Premium. People who already have it can use it after signing in. */
const inStore = params.get('app') === 'android' || document.referrer.startsWith('android-app://com.socialstrats.app') || (() => { try { return sessionStorage.getItem('ss-store') === '1'; } catch { return false; } })();
if (inStore) try { sessionStorage.setItem('ss-store', '1'); } catch {}
/** Asks our server, which asks Stripe. The server also checks it for every premium search. */
async function loadPremium() {
  try { premium = await api('premium', {}); } catch { return; }
  if (inStore) premium.offered = false;
  accountButton(); if ($('account').open) openAccount();
  render(); if (open) renderDetail();
}
async function send(path, body) {
  await ensureAwake();
  const r = await fetchWithTimeout(`${SERVER}api/premium/${path}?lang=${lang}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(session ? { Authorization: `Bearer ${session.token}` } : {}) }, body: JSON.stringify(body ?? {}) }, 25000);
  if (r.status === 401) dropSession();
  if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
  return r.json();
}
const hasExtras = () => premium.offered || premium.active;
const needPremium = then => (premium.active ? then() : openPremium());
/** Goes to Stripe's page to pay, or to manage what was bought. Cards are never typed in here. */
async function toStripe(path, button) {
  button.disabled = true;
  try {
    const { url } = await send(path);
    if (!url.startsWith('https://')) throw new Error('address');
    location.href = url;
  } catch { button.disabled = false; button.nextElementSibling.textContent = t('payFailed'); }   // a toast would be behind the window
}
function openPremium() {
  if (inStore) return;
  const box = $('premium'), p = premium.price, buy = el('button', { type: 'button', className: 'button', onclick: () => {
    if (guest()) { box.close(); askLogin(async () => { search(); await loadPremium(); if (!premium.active) openPremium(); }); } else toStripe(premium.active ? 'portal' : 'checkout', buy);
  } }, t(premium.active ? 'premiumManage' : guest() ? 'premiumSignIn' : 'premiumBuy'));
  box.replaceChildren(el('h2', { id: 'premiumTitle' }, 'SocialStrats Premium'),
    el('ul', {}, ...['meet', 'tours', 'year', 'stays'].map(k => el('li', {}, el('b', {}, t(k + 'Title')), el('span', {}, t(k === 'stays' ? 'staysPitch' : k + 'Hint'))))),
    ...(p && !premium.active ? [el('p', { className: 'cost' }, el('strong', {}, money(p.amount, p.currency)), ` ${t(p.interval === 'year' ? 'perYear' : 'perMonth')}`)] : []),
    ...(premium.gift ? [] : [buy]), el('p', { className: 'small', role: 'status' }, t(premium.gift ? 'premiumGift' : premium.active ? 'premiumOn' : 'premiumTerms'), ' ', TERMS ? el('a', { href: 'terms.html#' + lang, target: '_blank', rel: 'noopener' }, t('terms')) : null),
    el('button', { type: 'button', className: 'link', onclick: () => box.close() }, t('close')));
  if (!box.open) box.showModal();
}
/** The message for a premium search that did not work. */
const extraError = e => { if (e.status === 402 || e.status === 401) { premium.active = false; openPremium(); } return t({ 429: 'busy', 503: 'paused' }[e.status] ?? 'failed'); };
/** One month as the server wants it. The current month starts today. */
const monthQuery = month => ({ start: month + '-01' < today ? today : month + '-01', end: addDays(addMonths(month, 1) + '-01', -1), trip: 'return', nightsMin: state.nights[0], nightsMax: state.nights[1], currency: state.currency, lang });

let meet = { friends: [], month: '' }, meeting = 0;
/** The window for a search of one month: your airport, the month and whatever else the search needs. */
function monthSearch(title, hint, fields, wait, find) {
  const box = $('meet'), months = Array.from({ length: 12 }, (_, i) => addMonths(today.slice(0, 7), i));
  if (!state.from.length) return toast(t('noFrom'));
  const start = el('select'), when = el('select');
  fillSelect(start, state.from.map(c => [c, cityOf(c)]), state.from[0]);
  fillSelect(when, months.map(m => [m, monthName(m)]), meet.month || (pickedMonths()[0] ?? months[1]));
  const out = el('div', { className: 'meetings', 'aria-live': 'polite' }), go = el('button', { type: 'submit', className: 'button' }, t('meetGo'));
  const submit = async e => {
    e.preventDefault();
    const turn = ++meeting;
    meet.month = when.value;
    const job = find(start.value, { ...monthQuery(when.value), from: start.value }, text => out.replaceChildren(el('p', {}, text)));
    if (!job) return;
    go.disabled = true; out.replaceChildren(flying(), el('p', {}, t(wait)));
    try { const rows = await job; if (turn === meeting) out.replaceChildren(...(rows.length ? rows : [el('p', {}, t('meetNone'))])); }
    catch (e) { if (turn === meeting) out.replaceChildren(el('p', {}, extraError(e))); }
    finally { go.disabled = false; }
  };
  meeting++;
  box.replaceChildren(el('h2', { id: 'meetTitle' }, t(title)), el('p', {}, t(hint)),
    el('form', { onsubmit: submit }, el('label', {}, t('meetMe'), start), el('label', {}, t('when'), when), ...fields(), go), out,
    el('button', { type: 'button', className: 'link', onclick: () => box.close() }, t('close')));
  if (!box.open) box.showModal();
}
const airportName = a => `${a.name} (${a.code})`;
function findAirport(text) {
  const q = plain(text.trim()), all = [...airports.values()];
  return q && (all.find(a => plain(airportName(a)) === q || a.code.toLowerCase() === q) ?? all.find(a => plain(a.name).startsWith(q)));
}
function openMeet() {
  const people = el('div', { className: 'people' }), inputs = () => [...people.querySelectorAll('input')];
  const more = el('button', { type: 'button', className: 'link', onclick: () => { add(''); inputs().at(-1).focus(); } }, t('meetMore'));
  const add = code => {
    const i = el('input', { type: 'text', value: airports.has(code) ? airportName(airports.get(code)) : '', placeholder: t('addAirport') });
    i.setAttribute('list', 'meetPlaces');
    people.append(el('label', {}, t('meetFriend'), i));
    more.hidden = inputs().length > 2;
  };
  for (const code of meet.friends.length ? meet.friends : ['']) add(code);
  monthSearch('meetTitle', 'meetHint', () => [people, more, el('datalist', { id: 'meetPlaces' }, ...[...airports.values()].map(a => el('option', { value: airportName(a) })))], 'meetWait', (from, query, say) => {
    const filled = inputs().filter((i, n) => !n || i.value.trim()), hits = filled.map(i => findAirport(i.value)), wrong = hits.findIndex((h, n) => !h || h.code === from || hits.indexOf(h) < n);
    if (wrong >= 0) { say(t(hits[wrong] ? 'meetSame' : 'noAirport')); filled[wrong].focus(); return null; }
    hits.forEach((h, n) => (filled[n].value = airportName(h)));
    meet.friends = hits.map(h => h.code);
    return ask('premium/meet', { ...query, friend: meet.friends.join(','), ...only(), ...(isWeekend() ? { outDays: 'FRIDAY', backDays: 'SUNDAY' } : {}) }).then(found => {
      const scale = priceScale(found.map(m => m.price));
      return found.map(({ trips, price }) => el('button', { type: 'button', className: 'meeting', onclick: () => { $('meet').close(); openDetail(trips[0]); } },
        photo(trips[0].to, true), el('span', {}, el('b', {}, cityOf(trips[0].to)), el('small', {}, `${date(trips[0].out.departs)} – ${date(trips[0].back.departs)}`),
          ...trips.map(f => el('small', {}, `${cityOf(f.from)}: `, el('span', {}, `${money(f.price, f.currency)}, ${clock(f.out.departs)} – ${clock(f.out.arrives)}`)))),
        el('strong', { className: 'price ' + scale.tone(price) }, money(price, trips[0].currency, true))));
    });
  });
}
/** Home, one city, another city, and home again. Each flight is booked on its own. */
function openTours() {
  monthSearch('toursTitle', 'toursHint', () => [], 'toursWait', (from, query) => ask('premium/tours', { ...query, nightsMin: Math.min(query.nightsMin, 10), nightsMax: Math.min(query.nightsMax, 10) }).then(found => {
    const scale = priceScale(found.map(x => x.price));
    return found.map(({ flights, price }) => el('details', { className: 'tour' },
      el('summary', { className: 'meeting' }, photo(flights[0].to, true),
        el('span', {}, el('b', {}, `${cityOf(flights[0].to)}, ${cityOf(flights[1].to)}`), el('small', {}, `${date(flights[0].out.departs)} – ${date(flights[2].out.arrives)}`)),
        el('strong', { className: 'price ' + scale.tone(price) }, money(price, flights[0].currency, true))),
      ...flights.map(f => el('a', { href: bookingLink(f), target: '_blank', rel: 'noopener' }, el('b', {}, `${cityOf(f.from)} – ${cityOf(f.to)}`),
        el('small', {}, `${date(f.out.departs)}, ${clock(f.out.departs)} – ${clock(f.out.arrives)}, ${money(f.price, f.currency)}`))),
      el('p', {}, t('toursNote'))));
  }));
}
/** The cheapest trip for each length of stay in the month of this trip. */
const lengths = new Map();
const lengthKey = f => [f.from, f.to, f.out.departs.slice(0, 7), f.currency, state.airlines, lang].join();
async function loadLengths(f) {
  const key = lengthKey(f), show = () => { if (open && lengthKey(open.trip) === key) renderDetail(); };
  lengths.set(key, null); show();
  try { lengths.set(key, await ask('premium/stays', { ...monthQuery(f.out.departs.slice(0, 7)), from: f.from, to: f.to, currency: f.currency, ...only() })); }
  catch (e) { lengths.delete(key); toast(extraError(e)); }
  show();
}
function lengthBox() {
  const f = open.trip;
  if (!hasExtras() || !open.backMonth || mixed(f)) return null;
  const key = lengthKey(f), found = lengths.get(key), box = el('section', { className: 'year' }, el('h3', {}, t('staysTitle'), el('span', { className: 'tag' }, 'Premium')));
  if (!lengths.has(key)) { box.append(el('p', {}, t('staysHint', { m: monthName(f.out.departs.slice(0, 7)) })), el('button', { type: 'button', className: 'button quiet', 'data-day': 'staysGo', onclick: () => needPremium(() => loadLengths(f)) }, t('staysGo'))); return box; }
  const scale = priceScale((found ?? []).map(x => x.price));
  box.append(el('p', {}, t('staysNights', { m: monthName(f.out.departs.slice(0, 7)) })), el('div', { className: 'yearGrid nights' }, ...Array.from({ length: 14 }, (_, i) => {
    const x = found?.find(x => x.nights === i + 1);
    const b = el('button', { type: 'button', disabled: !x, className: x ? scale.tone(x.price) : found ? '' : 'wait', 'aria-pressed': String(!!x && tripId(x) === tripId(f)), onclick: () => openDetail(x) }, String(i + 1), el('b', {}, x ? money(x.price, x.currency, true) : found ? '–' : '…'));
    b.setAttribute('aria-label', `${nights(i + 1)}, ${x ? money(x.price, x.currency) : t(found ? 'noDays' : 'loading')}`);
    b.dataset.day = 'stay' + i;
    return b;
  })));
  return box;
}
/** The cheapest trip in each of the next twelve months. Loaded only when asked for, three months at a time. */
const years = new Map();
const yearKey = f => [f.from, f.to, state.nights.join('-'), f.currency, lang].join();
async function loadYear(f) {
  const key = yearKey(f), found = {}, months = Array.from({ length: 12 }, (_, i) => addMonths(today.slice(0, 7), i)), left = [...months];
  years.set(key, { months, found });
  const show = () => { if (open && yearKey(open.trip) === key) renderDetail(); };
  show();
  let stopped = false;
  await Promise.all([1, 2, 3].map(async () => {
    while (left.length && !stopped) {
      const m = left.shift();
      try { found[m] = (await ask('premium/year', { ...monthQuery(m), from: f.from, to: f.to, currency: f.currency, ...only() })).trip; }
      catch (e) { if (!stopped && (e.status === 402 || e.status === 401)) { stopped = true; years.delete(key); extraError(e); } found[m] = undefined; }
      show();
    }
  }));
  if (!stopped) { years.get(key).done = true; show(); }
}
function yearBox() {
  const f = open.trip;
  if (!hasExtras() || !open.backMonth || mixed(f)) return null;
  const y = years.get(yearKey(f)), box = el('section', { className: 'year' }, el('h3', {}, t('yearTitle'), el('span', { className: 'tag' }, 'Premium')));
  if (!y) { box.append(el('p', {}, t('yearHint')), el('button', { type: 'button', className: 'button quiet', 'data-day': 'yearGo', onclick: () => needPremium(() => loadYear(f)) }, t('yearGo'))); return box; }
  const prices = Object.values(y.found).filter(Boolean).map(x => x.price).sort((a, b) => a - b), scale = priceScale(prices);
  box.append(el('div', { className: 'yearGrid' }, ...y.months.map(m => {
    const x = y.found[m], waiting = !(m in y.found);
    const b = el('button', { type: 'button', disabled: !x, className: x ? scale.tone(x.price) : waiting ? 'wait' : '', 'aria-pressed': String(!!x && tripId(x) === tripId(f)), onclick: () => openDetail(x) },
      new Intl.DateTimeFormat(locale(), { month: 'short', timeZone: 'UTC' }).format(day(m + '-01')), el('b', {}, x ? money(x.price, x.currency, true) : waiting ? '…' : '–'));
    b.setAttribute('aria-label', `${monthName(m)}, ${x ? money(x.price, x.currency) : t(waiting ? 'loading' : 'noDays')}`);
    b.dataset.day = 'year' + m;
    return b;
  })), y.done ? el('p', {}, prices.length ? t('yearFound', { p: money(prices[0], f.currency), m: monthName(y.months.find(m => y.found[m]?.price === prices[0])) }) : t('noDays')) : null);
  return box;
}

/* ---------- One trip ---------- */
const calendars = new Map();
function ask(path, query) {
  const key = path + JSON.stringify(query);
  if (!calendars.has(key)) {
    const p = api(path, query);
    calendars.set(key, p);
    p.catch(() => calendars.delete(key));
    setTimeout(() => calendars.delete(key), 10 * 60e3);
  }
  return calendars.get(key);
}
const only = () => (showSaved || state.airlines === 'all' ? {} : { airlines: state.airlines });
const limits = side => (showSaved ? {} : { ...only(), takeOff: spanText(state[side + 'Off']), land: spanText(state[side + 'Land']) });
const flightsOn = (from, to, day, currency, back) => ask('flights', { from, to, date: day, back, currency, ...only() });
// On a phone the whole page scrolls; on a wide screen only the panel does.
const scroller = () => (phone.matches ? document.scrollingElement : $('panel'));
/** Where the list begins, below the bar that stays at the top of a phone. */
const listTop = () => (phone.matches ? $('panel').offsetTop - $('mini').offsetHeight : 0);
/** On a phone the map changes size with what is open, so it has to be told. */
function layout() {
  document.body.classList.toggle('trip', !!open);
  if (open) document.body.classList.remove('wide');
  switchLabel();
  map?.invalidateSize({ pan: false });
}
let listScroll = 0, listView = null;
function openDetail(f) {
  if (f.stale) return;      // belongs to the dates before
  if (!open) { listScroll = scroller().scrollTop; listView = map && [map.getCenter(), map.getZoom()]; pushLayer(); }
  const place = showSaved ? null : places.find(p => p.key === f.to), pairs = place && f.back && anyHome() && !guest();
  const other = (place?.fares ?? []).filter(x => !!x.back === !!f.back && x.currency === f.currency);
  open = { trip: f, side: 'out', place, pairs, options: other.some(x => x.from === f.from) ? other : [f], outMonth: f.out.departs.slice(0, 7), backMonth: f.back?.departs.slice(0, 7), days: {}, flights: {}, usual: {} };
  $('listView').hidden = true; $('detail').hidden = false;
  layout();
  renderDetail(); loadMonths(); drawMap();
  frameTrip();
  scroller().scrollTop = 0;                            // on a phone the map stays in view, so the plane is seen flying
  $('detail').querySelector('.return').focus({ preventScroll: true });
  if (pairs && !place.pairs) setTimeout(() => loadPairs(place), 250);
}
/** Prices every way to combine the chosen airports for the open place. */
async function loadPairs(place) {
  if (open?.place !== place || place.pairs) return;
  let list = null;
  const from = asked, spans = windows();
  try { list = await twice(async () => { const all = []; for (const span of spans) all.push(...await ask('combinations', { ...from, ...span, to: place.key })); return all; }); } catch { /* shown below the table */ }
  if (list && places.includes(place)) {
    place.pairs = list;
    const best = list.filter(split).sort((a, b) => a.price - b.price)[0];
    if (best) { place.mixed = best; blend(place); }
  }
  if (open?.place === place) { open.pairsFailed = !list; renderDetail(); }
}
/** From (rows) and back to (columns): one press picks a combination. */
function pairTable() {
  const { place, trip } = open, best = new Map(), id = (a, b) => a + b;
  for (const f of [...place.same, ...(place.mixed ? [place.mixed] : []), ...(place.pairs ?? [])]) {
    const k = id(f.from, f.home ?? f.from);
    if (!best.has(k) || f.price < best.get(k).price) best.set(k, f);
  }
  const loading = !place.pairs && !open.pairsFailed;
  const rows = state.from.filter(a => loading || state.from.some(b => best.has(id(a, b)))), cols = state.from.filter(b => loading || state.from.some(a => best.has(id(a, b))));
  const least = Math.min(...[...best.values()].map(f => f.price)), at = id(trip.from, trip.home ?? trip.from), scale = priceScale([...best.values()].map(f => f.price));
  const cell = (a, b) => {
    const f = best.get(id(a, b));
    if (!f) return el('td', {}, el('span', { className: loading ? 'wait' : '' }, loading ? '' : '–'));
    const button = el('button', { type: 'button', className: scale.tone(f.price) + (f.price === least ? ' least' : ''), 'aria-pressed': String(id(a, b) === at), 'aria-label': `${cityOf(a)}, ${t('homeTo', { x: cityOf(b) })}, ${money(f.price, f.currency)}`,
      onclick: () => { openDetail(f); $('detail').querySelector(`[data-day="way${id(a, b)}"]`)?.focus({ preventScroll: true }); } }, money(f.price, f.currency, f.price >= 100));
    button.dataset.day = 'way' + id(a, b);
    return el('td', {}, button);
  };
  return el('div', { className: 'pairs' }, el('table', {},
    el('thead', {}, el('tr', {}, el('td', {}), el('th', { colSpan: cols.length, scope: 'colgroup' }, t('backTo'))), el('tr', {}, el('th', { scope: 'col' }, t('alsoFrom')), ...cols.map(c => el('th', { scope: 'col' }, cityOf(c))))),
    el('tbody', {}, ...rows.map(a => el('tr', {}, el('th', { scope: 'row' }, cityOf(a)), ...cols.map(b => cell(a, b)))))),
    open.pairsFailed && rows.some(a => cols.some(b => !best.has(id(a, b)))) ? el('p', {}, t('failed') + '. ', el('button', { type: 'button', className: 'link', 'data-day': 'retryPairs', onclick: () => { open.pairsFailed = false; renderDetail(); loadPairs(place); } }, t('retry'))) : null);
}
function closeDetail(redraw = true) {
  if (!open) return;
  const to = open.trip.to;
  open = null;
  $('listView').hidden = false; $('detail').hidden = true;
  layout(); popLayer();
  if (!redraw) return;
  if (listView && map) map.setView(...listView); else fit();
  render();
  scroller().scrollTop = listScroll;
  $('list').querySelector(`[data-to="${to}"] .row`)?.focus({ preventScroll: true });
  hover(null);
}
const ends = (trip, side) => (side === 'out' ? [trip.from, trip.to] : [trip.to, trip.home ?? trip.from]);
/** One more try after a moment. Most failures are a server waking up or an airline that was busy for a second. */
async function twice(ask) {
  try { return await ask(); } catch (e) {
    if (e.status >= 400 && e.status < 500 && e.status !== 429) throw e;
    await new Promise(go => setTimeout(go, 2500));
    return ask();
  }
}
async function loadMonths() {
  if (guest()) return;
  const mine = open;
  const monthOf = side => (side === 'out' ? mine.outMonth : mine.backMonth);
  await Promise.all(['out', 'back'].flatMap(side => {
    const month = monthOf(side), [from, to] = ends(mine.trip, side), on = mine.trip[side]?.departs.slice(0, 10), jobs = [];
    const after = side === 'back' && mine.trip.out?.arrives ? mine.trip.out.arrives.slice(0, 16) : '';
    if (month && (mine.days[side]?.month !== month || (mine.days[side]?.after ?? '') !== after)) jobs.push((async () => {
      let days = null;
      const before = mine.days[side];
      try { days = await twice(() => ask('calendar', { from, to, back: side === 'back', month, currency: mine.trip.currency, ...(after ? { after } : {}), ...limits(side) })); } catch { if (before?.month === month) days = before.days; /* prices already shown stay */ }
      if (open === mine && month === monthOf(side) && (side !== 'back' || (mine.trip.out?.arrives?.slice(0, 16) ?? '') === after)) { mine.days[side] = { month, after, days }; renderDetail(); }
    })());
    if (on && mine.flights[side]?.on !== on) jobs.push((async () => {
      let list = [];
      try { list = await flightsOn(from, to, on, mine.trip.currency, side === 'back'); } catch { /* the chosen flight is still shown above */ }
      if (open === mine && mine.trip[side]?.departs.startsWith(on)) { mine.flights[side] = { on, list }; renderDetail(); }
    })());
    return jobs;
  }));
}
const middle = list => { const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
/** Compares a trip with a middling day of the same month on the same route. It says nothing when too few days are on sale. */
function verdict() {
  const f = open.trip, sides = open.backMonth ? ['out', 'back'] : ['out'];
  const c = showSaved && isSaved(f) ? checkOf(f) : null;
  if (showSaved && isSaved(f) && (c?.state !== 'ok' || Math.abs(c.price - f.price) >= 0.01)) return null;     // an old or unverified price says nothing about today
  let usual = 0;
  for (const side of sides) {
    const month = f[side]?.departs.slice(0, 7), data = open.days[side];
    if (!month) return null;
    if (data?.month === month && data.days) open.usual[side] = { month, prices: data.days.filter(d => d.date >= today).map(d => d.price) };
    const known = open.usual[side];
    if (known?.month !== month || known.prices.length < 6) return null;
    usual += middle(known.prices);
  }
  const share = f.price / usual, kind = share <= 0.85 ? 'good' : share >= 1.15 ? 'high' : 'fair';
  return el('span', { className: 'verdict ' + kind }, t('price_' + kind), el('small', {}, t('usualPrice', { p: money(usual, f.currency, true) })));
}
function pickFlight(side, d) {
  const leg = { departs: d.departs, arrives: d.arrives, price: d.price, minutes: d.minutes ?? open.trip[side]?.minutes ?? null, flight: d.number ?? '', airline: by(d), exact: d.exact ?? true, charged: d.charged ?? null };
  if (leg.minutes != null && !d.minutes && by(d) !== by(open.trip[side] ?? d)) leg.minutes = null;
  const { note: _, extra: __, editedAt: ___, ...same } = open.trip, next = { ...same, [side]: leg };     // a different trip gets its own note
  if (side === 'out' && open.backMonth) {
    const arrMonth = d.arrives.slice(0, 7);
    if (open.backMonth < arrMonth) open.backMonth = arrMonth;
    if (!next.back || next.back.departs.slice(0, 16) <= d.arrives.slice(0, 16)) {
      next.back = null;                                  // the flight back would leave before you land
      open.side = 'back';
    }
  }
  next.price = next.out.price + (next.back?.price ?? 0);
  next.nights = next.back ? nightsBetween(next.out.departs, next.back.departs) : null;
  open.trip = next;
  renderDetail(); loadMonths(); drawMap();
}
/** Every flight on the chosen day, so that a different hour is one press away. */
function flightList(side) {
  const chosen = open.trip[side], data = open.flights[side];
  if (!chosen || data?.on !== chosen.departs.slice(0, 10) || data.list.length < 2) return [];
  const fits = (key, at) => { const v = state[key], m = Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16)); return showSaved || !v || (m >= v[0] && m <= v[1]); };
  return [el('div', { className: 'flights', role: 'group', 'aria-label': t('flightsOn', { x: date(data.on) }) }, ...data.list.map(f => {
    const early = side === 'back' && f.departs.slice(0, 16) <= open.trip.out.arrives.slice(0, 16), inTime = fits(side + 'Off', f.departs) && fits(side + 'Land', f.arrives);
    const b = el('button', { type: 'button', disabled: f.price == null || early, 'aria-pressed': String(f.departs === chosen.departs && by(f) === by(chosen)), onclick: () => pickFlight(side, f) },
      el('b', {}, `${clock(f.departs)} – ${clock(f.arrives)}`), el('b', {}, f.price == null ? t('soldOut') : f.exact === false ? t('fromPrice', { p: money(f.price, open.trip.currency) }) : money(f.price, open.trip.currency)),
      el('small', {}, duration(f.minutes) + (inTime ? '' : `, ${t('outside').toLowerCase()}`)), el('small', {}, f.number));
    b.dataset.day = side + f.departs + by(f);
    return b;
  }))];
}
function monthGrid(side) {
  const month = side === 'out' ? open.outMonth : open.backMonth, data = open.days[side];
  const after = side === 'back' && open.trip.out?.arrives ? open.trip.out.arrives.slice(0, 16) : '';
  const busy = data?.month !== month || (data?.after ?? '') !== after;
  const chosen = open.trip[side]?.departs.slice(0, 10), first = side === 'back' ? open.trip.out.arrives.slice(0, 10) : today;
  const days = new Map((busy ? [] : data.days ?? []).filter(d => side === 'out' || d.departs.slice(0, 16) > after).map(d => [d.date, d]));
  const usable = [...days.values()].filter(d => d.date >= first).map(d => d.price).sort((a, b) => a - b);
  const scale = priceScale(usable);
  const go = n => { open[side === 'out' ? 'outMonth' : 'backMonth'] = addMonths(month, n); renderDetail(); loadMonths(); };
  const grid = el('div', { className: 'cal' + (busy ? ' busy' : '') });
  for (let i = 0; i < 7; i++) grid.append(el('span', {}, new Intl.DateTimeFormat(locale(), { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 1 + i)))));
  const count = nightsBetween(month + '-01', addMonths(month, 1) + '-01');
  for (let i = 1; i <= count; i++) {
    const key = `${month}-${String(i).padStart(2, '0')}`, d = days.get(key);
    const b = el('button', { type: 'button', disabled: !d || key < first, 'aria-pressed': String(key === chosen), className: d && key >= first ? scale.tone(d.price) : '', onclick: () => pickFlight(side, d) }, String(i));
    b.setAttribute('aria-label', d ? `${date(key)}, ${money(d.price, open.trip.currency)}` : date(key));
    if (d && key >= first) b.append(el('b', {}, money(d.price, open.trip.currency, true)));
    b.dataset.day = side + key;
    if (i === 1) b.style.gridColumnStart = ((day(key).getUTCDay() + 6) % 7) + 1;
    grid.append(b);
  }
  const box = [el('div', { className: 'month' },
    el('button', { type: 'button', 'aria-label': t('prevMonth'), disabled: month <= first.slice(0, 7), onclick: () => go(-1), 'data-day': side + 'prev' }, '‹'),
    el('span', {}, monthName(month)),
    el('button', { type: 'button', 'aria-label': t('nextMonth'), disabled: month >= LAST_MONTH, onclick: () => go(1), 'data-day': side + 'next' }, '›')), grid];
  if (!busy && !data.days) box.push(el('p', {}, t('failed') + '. ', el('button', { type: 'button', className: 'link', 'data-day': 'retry' + side, onclick: () => { open.days[side] = null; renderDetail(); loadMonths(); } }, t('retry'))));
  else if (!busy && !usable.length) box.push(el('p', {}, t(!showSaved && (state[side + 'Off'] || state[side + 'Land']) ? 'noTimes' : 'noDays')));
  return box;
}
function bookingLink(f, side) {
  if (by(f[side ?? 'out']) === 'W6') {
    const [from, to] = ends(f, side ?? 'out');
    return `https://www.wizzair.com/${{ en: 'en-gb', sk: 'sk-sk', de: 'de-de' }[lang]}/booking/select-flight/${from}/${to}/${f[side ?? 'out'].departs.slice(0, 10)}/${side || !f.back ? 'null' : f.back.departs.slice(0, 10)}/1/0/0/null`;
  }
  const site = { en: 'gb/en', sk: 'sk/en', de: 'de/de' }[lang];   // Ryanair has no Slovak-language site
  const [from, to] = ends(f, side ?? 'out'), back = side ? null : f.back;
  return `https://www.ryanair.com/${site}/trip/flights/select?` + new URLSearchParams({
    adults: 1, teens: 0, children: 0, infants: 0, dateOut: f[side ?? 'out'].departs.slice(0, 10), dateIn: back?.departs.slice(0, 10) ?? '',
    isConnectedFlight: false, discount: 0, isReturn: !!back, promoCode: '', originIata: from, destinationIata: to,
  });
}
function shareBase() { return location.origin + pagePath(); }
async function shareLink(url, title, text) {
  if (navigator.share) {
    try { await navigator.share({ title, text, url }); return; }
    catch (e) { if (e?.name === 'AbortError') return; }
  }
  navigator.clipboard.writeText(url).then(() => toast(t('copied')), () => toast(t('copyFailed')));
}
function shareFlight(f) {
  const url = shareBase() + toLink({
    to: f.to, tFrom: f.from, tHome: mixed(f) ? f.home : '',
    tOut: f.out.departs.slice(0, 16), tBack: f.back?.departs.slice(0, 16) ?? '', tAir: airlinesOf(f).join(','),
  }, true);
  const dates = f.back ? `${date(f.out.departs)} – ${date(f.back.departs)}` : date(f.out.departs);
  const shownPrice = showSaved && isSaved(f) && priceNow(f) != null ? priceNow(f) : f.price;
  const text = t('shareTripText', { a: cityOf(f.from), b: cityOf(f.to), d: dates, p: money(shownPrice, f.currency), x: airlineNames(f) });
  shareLink(url, `${cityOf(f.from)} → ${cityOf(f.to)}`, text);
}
function renderDetail() {
  const f = open.trip, isReturn = !!open.backMonth, complete = !isReturn || f.back, side = isReturn ? open.side : 'out';
  const inside = $('detail').contains(document.activeElement), active = inside ? document.activeElement?.dataset?.day : null;
  const w = weather(f), about = facts[f.to];
  const savedCheck = showSaved && isSaved(f) ? checkOf(f) : null;
  const legNow = key => (savedCheck ? (key === 'out' ? savedCheck.outPrice : savedCheck.backPrice) : null);
  const legGone = key => !!savedCheck && (key === 'out' ? savedCheck.outGone : savedCheck.backGone);
  const tab = key => {
    const leg = f[key], [a, b] = ends(f, key), nowLegPrice = legNow(key), goneHere = legGone(key);
    const node = el(isReturn ? 'button' : 'div', { className: 'tab' + (key === 'back' && mixed(f) ? ' diff' : ''), ...(isReturn ? { type: 'button', 'aria-pressed': String(side === key), onclick: () => { open.side = key; renderDetail(); } } : {}) },
      el('strong', { className: 'routeCodes' }, `${a} → ${b}`),
      el('small', { className: 'routeNames' }, `${cityOf(a)} – ${cityOf(b)}`),
      ...(key === 'back' && mixed(f) ? [el('span', { className: 'tag diffHome' }, t('differentReturn'))] : []),
      ...(leg ? [el('b', {}, `${clock(leg.departs)} – ${clock(leg.arrives)}`),
        el('span', {}, `${date(leg.departs)}, ${goneHere ? t('goneLeg') : money(nowLegPrice ?? leg.price, f.currency)}`),
        ...(nowLegPrice != null && Math.abs(nowLegPrice - leg.price) >= 0.01 ? [el('span', { className: 'wasPrice' }, t('savedAt', { p: money(leg.price, f.currency) }))] : []),
        badge(by(leg))] : [el('b', {}, t('pickBack'))]));
    node.dataset.day = 'tab' + key;
    return node;
  };
  const link = (key, at) => el('a', { className: 'button', href: bookingLink(f, at), target: '_blank', rel: 'noopener', 'data-day': at ? 'book' + at : 'book' }, t(key, { x: AIRLINES[by(f[at ?? 'out'])] }));
  const shareBtn = el('button', { type: 'button', className: 'shareBtn', 'aria-label': t('shareTrip'), 'data-day': 'shareTrip', onclick: () => shareFlight(f) });
  shareBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13"/></svg>';
  const legs = [f.out, f.back].filter(Boolean), charged = legs.map(l => l.charged).filter(Boolean);
  const terms = [t(split(f) ? 'mixedNote' : 'bagNote'), legs.some(l => l.exact === false) ? t('dayPrice') : '', charged.length ? t('chargedIn', { x: [...new Set(charged)].join(' + ') }) : ''].filter(Boolean).join(' ');
  const sumPrice = savedCheck?.state === 'ok' ? savedCheck.price : f.price;
  const priceChanged = savedCheck?.state === 'ok' && Math.abs(savedCheck.price - f.price) >= 0.01;
  const sumLeft = !complete ? el('div', {}, t('chooseBoth'))
    : savedCheck?.state === 'gone' ? el('div', {}, el('strong', { className: 'goneText' }, t('gone')), el('small', {}, t('savedAt', { p: money(f.price, f.currency) })), describeCheck(f, false))
    : savedCheck?.state === 'error' ? el('div', {}, el('small', {}, t('savedAt', { p: money(f.price, f.currency) })), el('strong', {}, money(f.price, f.currency)), describeCheck(f, true))
    : el('div', {}, el('small', {}, t('total') + (f.back ? `, ${nights(f.nights)}` : '')), el('strong', {}, money(sumPrice, f.currency)),
      priceChanged ? el('small', { className: 'wasPrice' }, t('savedAt', { p: money(f.price, f.currency) })) : null, verdict());
  $('detail').replaceChildren(...[
    el('header', { className: 'hero' }, photo(f.to),
      el('button', { type: 'button', className: 'return', 'data-day': 'return', onclick: () => closeDetail() }, t(showSaved ? 'savedTrips' : tips != null ? 'tipsTitle' : 'back')),
      complete ? el('div', { className: 'heroActions' }, shareBtn, keepButton(f)) : null),
    el('div', { className: 'where' }, el('h2', {}, cityOf(f.to)), el('p', {}, badges(f), `${country(f.country)}, ${f.km.toLocaleString(locale())} km`)),
    el('dl', { className: 'facts' },
      ...(w ? [el('div', {}, el('dt', {}, `${t('weather')}, ${monthName(f.out.departs.slice(0, 7)).replace(/ \d{4}$/, '')}`), el('dd', {}, t('high', { t: w.high })), el('dd', {}, t('rain', { n: w.rain })))] : []),
      ...(f.back ? [el('div', {}, el('dt', {}, t('stay')), el('dd', {}, stayText(f)), el('dd', {}, nights(f.nights)))] : [])),
    open.pairs ? pairTable() : open.options.length > 1 ? el('div', { className: 'origins' }, t('alsoFrom'), ...open.options.map(o =>
      el('button', { type: 'button', 'data-day': `origin:${o.from}:${airlinesOf(o).join('')}`, 'aria-pressed': String(o.from === f.from && airlineNames(o) === airlineNames(f)), onclick: () => openDetail(o) }, badges(o), `${cityOf(o.from)} ${money(o.price, o.currency)}`))) : null,
    el('div', { className: 'tabs', role: 'group' }, tab('out'), isReturn ? tab('back') : null),
    ...(guest() ? [el('div', { className: 'login' }, ...loginCard('fullTrip', () => { if (open) { renderDetail(); loadMonths(); } }).children)] : [...monthGrid(side), ...flightList(side)]),
    yearBox(), lengthBox(), complete ? services(f) : null,
    complete ? el('p', { className: 'terms' }, terms) : null,
    about?.photo ? el('p', { className: 'credit' }, el('a', { href: about.source, target: '_blank', rel: 'noopener', 'data-day': 'credit' }, t('photoBy', { x: about.by }))) : null,
    el('div', { className: 'sum' + (split(f) ? ' both' : '') }, sumLeft,
      ...(!complete ? [] : split(f) ? [el('div', { className: 'pair' }, link('bookOut', 'out'), link('bookBack', 'back'))] : [link('book')]))].filter(Boolean));
  if (active) {
    const again = $('detail').querySelector(`[data-day="${active}"]`);
    if (again && !again.disabled) again.focus({ preventScroll: true });
    else $('detail').querySelector('.return')?.focus({ preventScroll: true });
  }
}

/* ---------- Map ---------- */
let map, marks, lines, base;
/** The map comes after the list, so its big library never holds up the prices. */
async function loadMap() {
  const cdn = 'https://cdn.jsdelivr.net/npm/';
  // The browser refuses these files if a single letter in them has changed.
  const sums = {
    'leaflet@1.9.4/dist/leaflet.css': 'sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H',
    'leaflet@1.9.4/dist/leaflet.js': 'cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH',
    'maplibre-gl@4.7.1/dist/maplibre-gl.js': 'SYKAG6cglRMN0RVvhNeBY0r3FYKNOJtznwA0v7B5Vp9tr31xAHsZC0DqkQ/pZDmj',
    'maplibre-gl@4.7.1/dist/maplibre-gl.css': 'MinO0mNliZ3vwppuPOUnGa+iq619pfMhLVUXfC4LHwSCvF9H+6P/KO4Q7qBOYV5V',
    '@maplibre/maplibre-gl-leaflet@0.0.22/leaflet-maplibre-gl.js': '4CB9Vtol9LN6lGgBCvmPLbUEZwilrqIvPieSRurgAXAB7FVJaLS9n8WyAIA5wjQ+',
  };
  const sealed = file => ({ crossOrigin: 'anonymous', integrity: 'sha384-' + sums[file] });
  const css = file => new Promise(done => document.head.prepend(el('link', { rel: 'stylesheet', ...sealed(file), href: cdn + file, onload: done, onerror: done })));
  const js = file => new Promise((done, fail) => document.head.append(el('script', { ...sealed(file), src: cdn + file, onload: done, onerror: fail })));
  try {
    const drawn = js('maplibre-gl@4.7.1/dist/maplibre-gl.js');
    drawn.catch(() => {});
    await Promise.all([css('leaflet@1.9.4/dist/leaflet.css'), js('leaflet@1.9.4/dist/leaflet.js')]);
    startMap(); mapLanguage(); drawMap();
    if (open) frameTrip(); else if (places.length) fit(true);
    await Promise.all([drawn, css('maplibre-gl@4.7.1/dist/maplibre-gl.css')]);
    await js('@maplibre/maplibre-gl-leaflet@0.0.22/leaflet-maplibre-gl.js');
    base = L.maplibreGL({ style: mapStyle(lang) }).addTo(map);
  } catch { $('key').textContent = t('noMap'); }       // no network or no WebGL: the list still works
}
const icons = new Map();   // destination -> marker
function startMap() {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  map = L.map('map', { zoomControl: false, minZoom: 3, maxZoom: 12, zoomSnap: 0.5, zoomAnimation: !calm, fadeAnimation: !calm, maxBounds: [[0, -110], [78, 90]] }).setView([48, 6], 4.5);
  const zoom = L.control.zoom({ position: 'bottomright' }).addTo(map).getContainer();
  const all = el('a', { href: '#', role: 'button', id: 'showAll', onclick: e => { e.preventDefault(); fit(); } });
  all.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/></svg>';
  zoom.prepend(all);
  L.DomEvent.disableClickPropagation(zoom);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>')
    .addAttribution('<a href="https://openfreemap.org">OpenFreeMap</a> <a href="https://www.openmaptiles.org/">© OpenMapTiles</a> <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>');
  lines = L.layerGroup().addTo(map);
  marks = L.layerGroup().addTo(map);
  map.on('zoomend', () => { closeCluster(); drawMap(); });
  map.on('click', closeCluster);
}
function mapLanguage() {
  if (!map) return;
  base?.getMaplibreMap()?.setStyle(mapStyle(lang));
  for (const [selector, key] of [['#showAll', 'showAll'], ['.leaflet-control-zoom-in', 'zoomIn'], ['.leaflet-control-zoom-out', 'zoomOut']]) {
    const n = document.querySelector(selector); n.title = t(key); n.setAttribute('aria-label', t(key));
  }
}
/** Sorts prices into five steps, 0 (green, cheap) to 4 (red, dear). Steps are even in ratio, and the dearest tenth shares the last. */
const STEPS = 5;
function priceScale(prices) {
  const sorted = [...prices].sort((a, b) => a - b), low = Math.max(1, sorted[0] ?? 1), high = Math.max(low * 1.2, sorted[Math.floor((sorted.length - 1) * 0.9)] ?? 1);
  const step = price => Math.max(0, Math.min(STEPS - 1, Math.floor((Math.log(Math.max(1, price) / low) / Math.log(high / low)) * STEPS)));
  return { low, high, step, tone: price => 'p' + step(price) };
}
/** The scale the list and the map share, cached per render pass. Saved trips in different currencies have none. */
function scaleNow() {
  const key = showSaved ? `S:${saved.length}:${saved[0]?.currency ?? ''}` : `P:${places.length}:${activeQuery}:${activeCountry}:${theme}`;
  if (activeScaleKey === key) return activeScale;
  const fares = showSaved ? saved : current(places.filter(matches)).map(p => p.fares[0]);
  activeScaleKey = key;
  activeScale = fares.length && new Set(fares.map(f => f.currency)).size === 1 ? priceScale(fares.map(f => f.price)) : null;
  return activeScale;
}
const toneOf = f => scaleNow()?.tone(f.price) ?? '';
/** The small key on the map: what the shades and the tail fins mean. */
function mapKey(fares, scale) {
  const flown = Object.keys(AIRLINES).filter(a => fares.some(f => airlinesOf(f).includes(a))), box = $('mapKey');
  box.hidden = !fares.length;
  box.replaceChildren(...(scale && fares.length > 2 ? [el('span', { className: 'shades' }, money(scale.low, fares[0].currency, true), el('span', { className: 'steps' }, ...Array.from({ length: STEPS }, (_, i) => el('i', { className: 'p' + i }))), money(scale.high, fares[0].currency, true) + '+')] : []),
    ...flown.map(a => el('span', { className: 'who' }, el('i', { className: 'tile ' + a, 'aria-hidden': 'true' }, TILE[a]), AIRLINES[a])));
}
let clusterCard = null;
function closeCluster() { clusterCard?.remove(); clusterCard = null; }
function openCluster(group) {
  closeCluster();
  const sorted = group.fares.filter(f => !f.stale).sort((a, b) => a.price - b.price), scale = scaleNow();
  const card = el('div', { className: 'clusterCard', role: 'dialog', 'aria-label': t('clusterTitle', { n: sorted.length }) },
    el('div', { className: 'clusterHead' }, el('b', {}, t('clusterTitle', { n: sorted.length })),
      el('button', { type: 'button', 'aria-label': t('close'), onclick: closeCluster }, '×')),
    el('ul', {}, ...sorted.map(f => el('li', {},
      el('button', { type: 'button', onclick: () => { closeCluster(); openDetail(f); } },
        el('span', { className: 'clusterName' }, badges(f), el('b', {}, cityOf(f.to)), el('small', {}, f.to)),
        el('strong', { className: 'price ' + (scale ? scale.tone(f.price) : '') }, money(f.price, f.currency, true)))))));
  document.querySelector('.mapWrap').append(card);
  clusterCard = card;
  card.querySelector('ul button')?.focus({ preventScroll: true });
}
/** Puts prices on the map, cheapest first. Colliding in-budget markers group via a spatial hash grid in amortized O(N) time. */
const drawn = new Map();   // what is on the map now: id -> marker
function drawMap() {
  if (!map) return;
  icons.clear();
  const left = new Set(drawn.keys()), calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let arrived = 0;
  const taken = [];
  const boxOf = (p, w, h) => [p.x - w / 2, p.y - h / 2, p.x + w / 2, p.y + h / 2];
  const hits = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const free = (p, w, h) => {
    const box = boxOf(p, w, h);
    if (taken.some(b => hits(box, b))) return false;
    return taken.push(box);
  };
  const ptCache = new Map();
  const project = f => {
    let p = ptCache.get(f.to);
    if (!p) { p = map.latLngToLayerPoint([f.lat, f.lng]); ptCache.set(f.to, p); }
    return p;
  };
  /** Puts a mark on the map. One that is there already stays: only its price, colour or place changes. */
  const add = (id, lat, lng, cls, content, z, { title = '', label = '', stale = false, act, over, out, ...options } = {}) => {
    let m = drawn.get(id), node = m?.getElement();
    const look = cls + content.outerHTML;
    left.delete(id);
    if (!node) {
      m = L.marker([lat, lng], { icon: L.divIcon({ className: 'mark arrive ' + cls, html: content, iconSize: [0, 0] }), zIndexOffset: z, ...options }).addTo(marks);
      m.on('click', e => m.act?.(e)).on('mouseover', () => m.over?.()).on('mouseout', () => m.out?.());
      node = m.getElement(); drawn.set(id, m);
      if (!id.startsWith('home')) node.style.setProperty('--wait', Math.min(arrived++, 14) * 18 + 'ms');
    } else {
      const at = m.getLatLng();
      if (at.lat !== lat || at.lng !== lng) {
        const p = map.latLngToLayerPoint(at), q = map.latLngToLayerPoint([lat, lng]), far = Math.hypot(p.x - q.x, p.y - q.y);
        m.setLatLng([lat, lng]);
        if (!calm && far > 1 && far < 400) node.firstChild.animate({ translate: [`${p.x - q.x}px ${p.y - q.y}px`, '0 0'] }, { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
      if (m.look !== look) {
        const now = node.firstChild, text = now.textContent;
        node.classList.remove('hot', 'landed', ...m.cls.split(' ').filter(Boolean)); node.classList.add(...cls.split(' ').filter(Boolean));
        if (now.tagName === content.tagName && content.tagName === 'B') {
          now.className = content.className; now.replaceChildren(...content.childNodes);      // the same tag, so its colour can glide
          if (!calm && !stale && text !== now.textContent) now.animate({ scale: [1, 1.14, 1] }, { duration: 340, easing: 'ease-out' });
        } else node.replaceChildren(content);
      }
      if (m.options.zIndexOffset !== z && !node.classList.contains('hot')) m.setZIndexOffset(z);
    }
    m.look = look; m.cls = cls; m.act = act; m.over = over; m.out = out;
    node.classList.toggle('stale', stale);
    node.title = title; if (label) node.setAttribute('aria-label', label);
    return m;
  };
  const ahead = saved.some(f => !isPastTrip(f)) ? saved.filter(f => !isPastTrip(f)) : saved;
  const homes = showSaved && !open ? [...new Set(ahead.map(f => f.from))] : open ? [...new Set([open.trip.from, open.trip.home ?? open.trip.from])] : state.from;
  for (const code of homes) {
    const a = airports.get(code);
    if (!a) continue;
    const p = map.latLngToLayerPoint([a.lat, a.lng]);
    free(p, 24, 24);
    const named = free({ x: p.x, y: p.y + 26 }, a.name.length * 8 + 16, 22);
    add('home' + code, a.lat, a.lng, 'home', el('div', {}, el('u'), named ? el('strong', {}, a.name) : null), 2000, { interactive: false, keyboard: false });
  }
  const source = showSaved ? [...new Map([...ahead].sort((a, b) => b.price - a.price).map(f => [f.to, f])).values()] : tips != null ? tipFares() : places.filter(matches).map(p => p.fares[0]);
  const fares = source.map(f => (open?.trip.to === f.to ? open.trip : f)).sort((a, b) => a.price - b.price);
  const scale = scaleNow();
  mapKey(source, scale);
  const named = map.getZoom() >= 6;
  const activeFares = [], overFares = [], openBoxes = [];
  for (const f of fares) {
    if (open?.trip.to === f.to) {
      const price = money(f.price, f.currency, true), full = `${cityOf(f.to)} ${price}`, point = project(f);
      const pinBox = boxOf(point, 26, 26);
      const labelBox = boxOf({ x: point.x, y: point.y + 30 }, full.length * 8 + 26 + 18 * airlinesOf(f).length, 34);
      taken.push(pinBox, labelBox);
      openBoxes.push(pinBox, labelBox);
      const marker = add(f.to, f.lat, f.lng, 'on', pin(full, f), 1500, { title: `${cityOf(f.to)}, ${airlineNames(f)}`, label: `${full}, ${airlineNames(f)}`, act: () => openDetail(f) });
      marker.fare = f; marker.label = full; marker.full = full;
      icons.set(f.to, marker);
    } else if (!showSaved && !within(f)) overFares.push(f);
    else activeFares.push(f);
  }
  // Spatial hash grid for amortized O(1) overlap checks against existing clusters.
  const CELL_X = 160, CELL_Y = 48;
  const grid = new Map(), clusters = new Set();
  const labelFor = c => {
    const f = c.minFare, price = money(f.price, f.currency, true);
    if (c.fares.length > 1) return `${c.fares.length} · ${price}+`;
    return c.full && named ? `${cityOf(f.to)} ${price}` : price;
  };
  const sizeFor = c => {
    const s = labelFor(c);
    return [s.length * 7.6 + 20 + 18 * c.airlines.size, 30];
  };
  const boxFor = c => { const [w, h] = sizeFor(c); return boxOf(c.point, w + 4, h + 4); };
  const cellRange = b => [Math.floor(b[0] / CELL_X), Math.floor(b[2] / CELL_X), Math.floor(b[1] / CELL_Y), Math.floor(b[3] / CELL_Y)];
  const insert = c => {
    const b = boxFor(c); c.box = b;
    const [x0, x1, y0, y1] = cellRange(b);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const k = `${x},${y}`;
      let bucket = grid.get(k);
      if (!bucket) { bucket = new Set(); grid.set(k, bucket); }
      bucket.add(c);
    }
    clusters.add(c);
  };
  const remove = c => {
    if (c.box) {
      const [x0, x1, y0, y1] = cellRange(c.box);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) grid.get(`${x},${y}`)?.delete(c);
    }
    clusters.delete(c);
  };
  const findHit = (box, skip) => {
    const [x0, x1, y0, y1] = cellRange(box);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const bucket = grid.get(`${x},${y}`);
      if (!bucket) continue;
      for (const c of bucket) if (c !== skip && hits(box, c.box)) return c;
    }
    return null;
  };
  const mergeInto = (target, other) => {
    remove(target);
    remove(other);
    target.fares.push(...other.fares);
    if (other.minFare.price < target.minFare.price) target.minFare = other.minFare;
    for (const a of other.airlines) target.airlines.add(a);
    target.sumX += other.sumX;
    target.sumY += other.sumY;
    target.point = L.point(target.sumX / target.fares.length, target.sumY / target.fares.length);
    target.full = false;
    insert(target);
  };
  for (const f of activeFares) {
    const point = project(f);
    if (openBoxes.some(b => hits(boxOf(point, 24, 24), b))) continue;
    const item = { fares: [f], minFare: f, airlines: new Set(airlinesOf(f)), sumX: point.x, sumY: point.y, point, full: named, box: null };
    const [fw, fh] = sizeFor(item);
    if (taken.some(b => hits(boxOf(point, fw + 4, fh + 4), b))) item.full = false;
    item.box = boxFor(item);
    const hit = findHit(item.box, null);
    if (hit) {
      mergeInto(hit, item);
      let other;
      while ((other = findHit(hit.box, hit))) mergeInto(hit, other);
    } else {
      insert(item);
    }
  }
  for (const c of clusters) {
    if (openBoxes.some(b => hits(c.box, b))) continue;
    const f = c.minFare, [w, h] = sizeFor(c);
    taken.push(boxOf(c.point, w, h));
    if (c.fares.length === 1) {
      const price = money(f.price, f.currency, true), full = `${cityOf(f.to)} ${price}`, text = labelFor(c);
      const marker = add(f.to, f.lat, f.lng, '', el('b', { className: scale ? scale.tone(f.price) : '' }, tiles(f), el('em', {}, text)), 500, { title: `${cityOf(f.to)}, ${airlineNames(f)}`, label: `${full}, ${airlineNames(f)}`, stale: f.stale, act: () => openDetail(f), over: () => hover(f.to, true), out: () => hover(null, true) });
      marker.fare = f; marker.label = text; marker.full = full;
      icons.set(f.to, marker);
    } else {
      const latlng = map.layerPointToLatLng(c.point);
      const airTiles = el('span', { className: 'tiles', 'aria-hidden': 'true' }, ...[...c.airlines].map(a => el('i', { className: 'tile ' + a }, TILE[a])));
      const text = labelFor(c), price = money(f.price, f.currency, true);
      add('group' + c.fares.map(x => x.to).sort()[0], latlng.lat, latlng.lng, 'cluster', el('b', { className: scale ? scale.tone(f.price) : '' }, airTiles, el('em', {}, text)), 700, { title: t('clusterTitle', { n: c.fares.length }), label: t('clusterAria', { n: c.fares.length, p: price }), stale: f.stale, act: e => { L.DomEvent.stopPropagation(e); if (!f.stale) openCluster(c); } });
    }
  }
  for (const f of overFares) {
    const point = project(f);
    if (!free(point, 18, 18)) continue;
    const price = money(f.price, f.currency, true), full = `${cityOf(f.to)} ${price}`;
    const marker = add(f.to, f.lat, f.lng, 'over dot', el('b', {}, tiles(f), el('em', {}, price)), -500, { title: `${cityOf(f.to)}, ${airlineNames(f)}`, label: `${full}, ${airlineNames(f)}`, stale: f.stale, act: () => openDetail(f), over: () => hover(f.to, true), out: () => hover(null, true) });
    marker.fare = f; marker.label = price; marker.full = full;
    icons.set(f.to, marker);
  }
  for (const id of left) {
    const m = drawn.get(id); drawn.delete(id);
    m.act = m.over = m.out = null;
    m.getElement()?.classList.add('leave');
    setTimeout(() => m.remove(), calm ? 0 : 200);
  }
  showRoute();
}
const pin = (name, f) => el('div', {}, el('u'), el('strong', {}, tiles(f), name));
let hovered = null;
function hover(to, fromMap = false) {
  const set = (code, on) => {
    const m = icons.get(code), node = m?.getElement();
    if (node && open?.trip.to !== code) { node.classList.toggle('hot', on); node.querySelector('em').textContent = on ? m.full : m.label; m.setZIndexOffset(on ? 1800 : 500); }
    if (fromMap) $('list').querySelectorAll(`[data-to="${code}"]`).forEach(li => li.classList.toggle('hot', on));
  };
  if (hovered) set(hovered, false);
  hovered = to;
  if (to) set(to, true);
  showRoute();
}
let flight = null;        // the open trip's journey on the map: { key, start, time, legs, plane, landed }
const PLANE = '<svg viewBox="0 0 24 24"><path d="M21 12c0-.8-.7-1.500-1.500-1.500H15L9.500 2h-2l2.700 8.500H5.500L3.800 8H2.200l1.100 4-1.100 4h1.600l1.700-2.500h4.700L7.500 22h2l5.500-8.500h4.500c.8 0 1.500-.7 1.500-1.500z"/></svg>';
function showRoute() {
  if (!map) return;
  lines.clearLayers();
  const f = open?.trip ?? icons.get(hovered)?.fare, a = f && airports.get(f.from), home = f && mixed(f) && airports.get(f.home);
  if (!open || !a) flight = null;
  if (!a) return;
  const legs = [curve(a, f), ...(home ? [curve(f, home, true)] : [])].map(path => {
    const line = (color, weight) => arc(path, { color, weight, className: 'way', opacity: 1, interactive: false, noClip: true }).addTo(lines);
    line('#fff', 7.5);
    if (open) line('#bdb8ef', 3.5);                          // the way ahead, pale until the plane has flown it
    return { path, line: line('#4a3fd1', 3.5) };
  });
  if (!open) return;
  const key = [f.from, f.to, f.home].join(), calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fresh = flight?.key !== key;
  // It takes off once the map has finished zooming. Redrawing the map meanwhile does not start it over.
  if (fresh) flight = { key, start: performance.now() + 380, time: calm ? 0 : Math.min(1900, 900 + f.km * 0.4), landed: calm ? 9 : 0 };
  flight.legs = legs;
  flight.plane = flight.landed >= legs.length ? null : L.marker(legs[0].path[0], { icon: L.divIcon({ className: 'plane', html: PLANE, iconSize: [0, 0] }), zIndexOffset: 1700, interactive: false, keyboard: false }).addTo(lines);
  if (fresh && !calm) requestAnimationFrame(() => fly(flight)); else moveTo(flight);
}
function fly(mine) {
  if (flight !== mine) return;
  moveTo(mine);
  if (mine.landed < mine.legs.length) requestAnimationFrame(() => fly(mine));
}
/** Puts the plane, and the line behind it, where they belong at this moment. */
function moveTo(mine) {
  const passed = Math.max(0, performance.now() - mine.start) / (mine.time || 1);
  mine.legs.forEach((leg, i) => {
    const x = mine.time ? Math.max(0, Math.min(1, passed - i * 1.15)) : 1, p = x < 0.5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2;
    const node = leg.line.getElement();
    if (node) { node.setAttribute('pathLength', 1); node.style.strokeDasharray = `${p} 2`; node.style.visibility = p ? '' : 'hidden'; }
    if (node && mine.plane && (i === 0 || x > 0) && x < 1) {
      // Read from the drawn line itself, so the plane is always exactly at its end.
      const long = node.getTotalLength(), here = node.getPointAtLength(p * long), u = node.getPointAtLength(p * long - 1), v = node.getPointAtLength(p * long + 1);
      mine.plane.setLatLng(map.layerPointToLatLng([here.x, here.y]));
      const icon = mine.plane.getElement()?.firstChild, put = map.latLngToLayerPoint(mine.plane.getLatLng());
      // Leaflet puts markers on whole pixels, which makes a slow plane tremble. This adds the rest.
      if (icon) { icon.style.translate = `${here.x - put.x}px ${here.y - put.y}px`; icon.style.rotate = Math.atan2(v.y - u.y, v.x - u.x) + 'rad'; icon.style.scale = 0.75 + 0.45 * Math.sin(Math.PI * p); icon.style.opacity = Math.min(1, x * 12, (1 - x) * 12); }
    }
    if (x === 1 && mine.landed === i) { mine.landed = i + 1; if (!i) icons.get(open?.trip.to)?.getElement()?.classList.add('landed'); }
  });
  if (mine.plane && mine.landed >= mine.legs.length) { mine.plane.remove(); mine.plane = null; }
}
/** One true curve through start, bend and end. Leaflet's own lines are short straight pieces with every joint on a whole pixel, which looks jagged. */
let Arc = null;
function arc(path, options) {
  Arc ??= L.Polyline.extend({
    _updatePath() {
      const origin = this._map.getPixelOrigin();
      const [a, m, b] = this.getLatLngs().map(at => { const q = this._map.project(at).subtract(origin); return `${q.x.toFixed(2)} ${q.y.toFixed(2)}`; });
      this._path.setAttribute('d', `M${a}Q${m} ${b}`);
    },
  });
  return new Arc(path, options);
}
/** A gently bowed line between two points: its start, the point it bends towards, and its end. */
function curve(a, b, down) {
  const p = map.project([a.lat, a.lng], 8), q = map.project([b.lat, b.lng], 8), d = q.subtract(p), side = (d.x >= 0 ? 1 : -1) * (down ? -1 : 1) * 0.17;
  const mid = p.add(q).divideBy(2).add(L.point(d.y * side, -d.x * side));
  return [p, mid, q].map(pt => map.unproject(pt, 8));
}
/** Shows all the given points in the part of the map the panel leaves free. */
function frame(points, maxZoom, still = false) {
  if (!map || points.length < 2) return;
  const top = phone.matches ? 34 : $('search').offsetHeight + 60, side = open ? 84 : 46;
  map.fitBounds(points.map(p => [p.lat, p.lng]), { paddingTopLeft: [phone.matches ? side : 500, top], paddingBottomRight: [phone.matches ? side : 70, phone.matches ? 74 : 60], maxZoom, ...(still ? { animate: false } : {}) });
}
const frameTrip = () => { const f = open.trip; frame([airports.get(f.from), mixed(f) && airports.get(f.home), f].filter(Boolean), 7); };
let fitted = '';
const view = () => map && map.getCenter().toString() + map.getZoom();
/** Shows every place. While results still arrive it follows them, unless someone has moved the map. */
/* ---------- Phone ---------- */
// The phone's own Back button closes what is open instead of leaving the page.
let layers = 0, skip = 0;
function pushLayer() { if (phone.matches) { layers++; history.pushState({ layer: layers }, '', location.href); } }
function popLayer() { if (layers) { layers--; skip++; history.back(); } }
addEventListener('popstate', () => {
  if (skip) skip--;
  else if (layers) {
    layers--;
    const kept = layers; layers = 0;                   // already gone from the history, so closing must not go back again
    if (document.body.classList.contains('searching')) closeSearch(); else closeDetail();
    layers = kept;
  }
  history.replaceState(null, '', pagePath() + toLink());            // the search may have changed since
});
let searchOpener = null;
function searchBackdrops() { return [$('mini'), $('panel'), document.querySelector('.mapWrap'), $('viewSwitch'), $('cookies'), $('offer'), $('update')].filter(Boolean); }
function updateToCount() {
  syncFilterState();
  const box = $('toCount'), text = $('q').value.trim();
  const show = phone.matches && document.body.classList.contains('searching') && !!text && status === 'ready' && places.length > 0;
  box.hidden = !show;
  if (show) {
    const n = visible().length;
    const form = 'matchingPlaces_' + new Intl.PluralRules(locale()).select(n);
    box.textContent = n ? t(form in TEXT[lang] ? form : 'matchingPlaces_other', { n }) : t('matchingNone');
    if (document.activeElement === $('q')) $('searchDoneTop').textContent = t('showPlaces', { n });
  } else if (document.body.classList.contains('typing-to') && places.length && status === 'ready') {
    $('searchDoneTop').textContent = t('showPlaces', { n: visible().length });
  }
}
function updateViewport() {
  const searchingOpen = phone.matches && document.body.classList.contains('searching');
  const vv = window.visualViewport;
  const active = document.activeElement;
  const typing = searchingOpen && $('search').contains(active) && (active.tagName === 'INPUT' && !['range', 'checkbox'].includes(active.type));
  const shrunk = searchingOpen && vv && vv.height < innerHeight * 0.78;
  const kbd = !!(searchingOpen && (shrunk || typing));
  document.body.classList.toggle('kbd', kbd);
  document.body.classList.toggle('typing-from', kbd && active === $('airport'));
  document.body.classList.toggle('typing-to', kbd && active === $('q'));
  if (vv && searchingOpen) {
    document.documentElement.style.setProperty('--vv', `${Math.round(vv.height)}px`);
    document.documentElement.style.setProperty('--vv-top', `${Math.round(vv.offsetTop)}px`);
  } else {
    document.documentElement.style.removeProperty('--vv');
    document.documentElement.style.removeProperty('--vv-top');
  }
  const topDone = $('searchDoneTop');
  topDone.hidden = !kbd;
  topDone.textContent = active === $('q') && places.length && status === 'ready' ? t('showPlaces', { n: visible().length }) : t('done');
  updateToCount();
}
function openSearch(opener = null) {
  if (document.body.classList.contains('searching')) return;
  searchOpener = opener ?? document.activeElement ?? $('miniOpen');
  document.body.classList.add('searching');
  const form = $('search');
  form.setAttribute('role', 'dialog'); form.setAttribute('aria-modal', 'true'); form.setAttribute('aria-labelledby', 'searchTitle');
  for (const node of searchBackdrops()) node.inert = true;
  form.scrollTop = 0;
  updateViewport();
  pushLayer(); $('searchClose').focus({ preventScroll: true });
}
function closeSearch(showResults = false) {
  if (!document.body.classList.contains('searching')) return;
  document.body.classList.remove('searching', 'kbd', 'typing-from', 'typing-to');
  const form = $('search');
  form.removeAttribute('role'); form.removeAttribute('aria-modal'); form.removeAttribute('aria-labelledby');
  for (const node of searchBackdrops()) node.inert = false;
  document.documentElement.style.removeProperty('--vv');
  document.documentElement.style.removeProperty('--vv-top');
  $('searchDoneTop').hidden = true;
  $('toCount').hidden = true;
  openPop(null); popLayer();
  if (showResults && showSaved) {
    showSaved = false;
    closeDetail(false);
    render();
    scroller().scrollTop = listTop();
  }
  const target = searchOpener && searchOpener.isConnected && !searchOpener.closest('[hidden]') ? searchOpener : $('miniOpen');
  searchOpener = null;
  target?.focus({ preventScroll: true });
}
function openDeparturePicker() {
  if (phone.matches) {
    openSearch(document.activeElement);
    document.querySelector('.seg.from')?.scrollIntoView({ block: 'start' });
    $('airport').focus({ preventScroll: true });
  } else {
    $('airport').focus();
    suggest();
  }
}
phone.addEventListener('change', () => { closeSearch(); layout(); });
/** The button that swaps a big map for the list. */
function switchLabel() { const on = x => document.body.classList.contains(x); $('viewSwitch').textContent = t(on('wide') ? 'showList' : on('atTop') ? 'bigMap' : 'showMap'); }
function atTop() { document.body.classList.toggle('atTop', scrollY < 80); switchLabel(); }
addEventListener('scroll', atTop, { passive: true });
function switchView() {
  const wide = document.body.classList.toggle('wide');
  switchLabel(); map?.invalidateSize({ pan: false });
  scrollTo(0, wide ? 0 : listTop());
  if (wide) fit(true);
}
const refit = () => { if (map && !open && view() === fitted) fit(true); };
const fit = (still = false) => { frame([...state.from.map(c => airports.get(c)).filter(Boolean), ...places.map(p => p.fares[0])], 6, still); fitted = view(); };

/* ---------- Extras ---------- */
let toastTimer;
/** A short message. It may offer one step, such as taking a removal back. */
function toast(text, time = 3500, action, act) {
  $('toast').replaceChildren(text, ...(action ? [el('button', { type: 'button', onclick: () => { $('toast').classList.remove('show'); act(); } }, action)] : []));
  $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), time);
}
let renderRaf = 0, urlTimer = 0;
function rafRender() {
  if (renderRaf) return;
  renderRaf = requestAnimationFrame(() => { renderRaf = 0; render(); });
}
function syncUrl() { clearTimeout(urlTimer); urlTimer = 0; history.replaceState(null, '', pagePath() + toLink()); }
function syncUrlSoon() { clearTimeout(urlTimer); urlTimer = setTimeout(syncUrl, 200); }
function downloadCsv() {
  const cell = v => `"${String(v ?? '').replace(/^[=+@\t\r-]/, "'$&").replace(/"/g, '""')}"`;   // a leading = would run as a formula in Excel
  const trips = showSaved ? saved : visible().map(p => p.fares[0]);
  const rows = [['from', 'to', 'city', 'country', 'departs', 'returns', 'nights', 'price', 'currency', 'km', 'returns_to', 'airline', 'separate_tickets', 'booking', 'booking_back'],
    ...trips.map(f => {
      const two = split(f);
      return [f.from, f.to, cityOf(f.to), country(f.country), f.out.departs, f.back?.departs, f.nights, f.price.toFixed(2), f.currency, f.km, f.back ? f.home ?? f.from : '', airlineNames(f), two ? 'yes' : 'no', bookingLink(f, two ? 'out' : undefined), two && f.back ? bookingLink(f, 'back') : ''];
    })];
  const url = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  el('a', { href: url, download: `flights-${today}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- Start ---------- */
const input = $('airport'), airportList = $('airports');
airportList.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') e.preventDefault();   // keep focus on desktop without blocking touch scroll
  pickingAirport = true;
  airportDrag = { x: e.clientX, y: e.clientY, moved: false };
});
airportList.addEventListener('pointermove', e => {
  if (airportDrag && (Math.abs(e.clientX - airportDrag.x) > 8 || Math.abs(e.clientY - airportDrag.y) > 8)) airportDrag.moved = true;
});
for (const ev of ['pointerup', 'pointercancel']) airportList.addEventListener(ev, () => {
  setTimeout(() => { pickingAirport = false; airportDrag = null; }, 220);
});
input.addEventListener('input', () => { picked = 0; suggest(); });
input.addEventListener('focus', suggest);
input.addEventListener('blur', () => {
  if (pickingAirport) {
    clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      if (document.activeElement !== input) { input.value = ''; $('airports').hidden = true; input.setAttribute('aria-expanded', 'false'); }
    }, 240);
    return;
  }
  input.value = ''; $('airports').hidden = true; input.setAttribute('aria-expanded', 'false');
});
input.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); picked += e.key === 'ArrowDown' ? 1 : -1; suggest(); }
  else if (e.key === 'Enter') { e.preventDefault(); const a = suggest()[picked]; if (a) choose(a); }
  else if (e.key === 'Escape') { input.blur(); }
  else if (e.key === 'Backspace' && !input.value && state.from.length) setFrom(state.from.slice(0, -1));
});
$('search').addEventListener('submit', e => e.preventDefault());
$('search').addEventListener('focusin', e => {
  if (!phone.matches || !document.body.classList.contains('searching')) return;
  setTimeout(() => {
    updateViewport();
    if (e.target.matches('input[type=search], input#airport, input[type=date]')) e.target.closest('.seg')?.scrollIntoView({ block: 'start' });
  }, 50);
});
$('search').addEventListener('focusout', () => setTimeout(updateViewport, 80));
$('search').addEventListener('keydown', e => {
  if (e.key !== 'Tab' || !phone.matches || !document.body.classList.contains('searching')) return;
  const focusable = [...$('search').querySelectorAll('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])')]
    .filter(n => !n.closest('[hidden]') && n.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0], last = focusable.at(-1);
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
window.visualViewport?.addEventListener('resize', updateViewport);
window.visualViewport?.addEventListener('scroll', updateViewport);
$('currency').addEventListener('change', e => { state.currency = e.target.value; search(); });
document.querySelectorAll('.open').forEach(b => b.addEventListener('click', () => openPop(b.dataset.pop)));
document.addEventListener('pointerdown', e => { if (!phone.matches && !e.target.closest('.seg')) openPop(null); });
document.querySelectorAll('#langPages a').forEach(a => a.addEventListener('click', () => store.set('ss2-lang', a.lang)));
$('langButton').addEventListener('click', () => openLangs($('langMenu').hidden));
$('langPick').addEventListener('keydown', e => {
  if ($('langMenu').hidden) { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openLangs(true); } return; }
  const all = [...$('langMenu').children], at = all.indexOf(document.activeElement);
  const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key];
  if (to !== undefined) { e.preventDefault(); all.at(to % all.length).focus(); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); openLangs(false); $('langButton').focus(); }
  else if (e.key === 'Tab') openLangs(false);
});
document.addEventListener('pointerdown', e => { if (!e.target.closest('#langPick')) openLangs(false); });
$('max').addEventListener('input', e => { max = +e.target.value >= +e.target.max ? null : +e.target.value; syncUrlSoon(); rafRender(); });
$('q').addEventListener('input', () => { summaries(); syncUrlSoon(); rafRender(); });
$('q').addEventListener('keydown', e => { if (e.key === 'Enter' && phone.matches && document.body.classList.contains('searching')) { e.preventDefault(); closeSearch(true); } });
$('country').addEventListener('change', () => { syncUrl(); render(); });
$('sort').addEventListener('change', e => { state.sort = e.target.value; store.set('ss3-search', state); syncUrl(); render(); });
for (const id of ['savedButton', 'miniSaved']) $(id).addEventListener('click', () => { closeDetail(false); document.body.classList.remove('wide'); layout(); showSaved = !showSaved; tips = null; if (showSaved) checkSaved(); else render(); scroller().scrollTop = showSaved ? listTop() : 0; });
$('miniOpen').addEventListener('click', () => openSearch($('miniOpen')));
$('searchClose').addEventListener('click', () => closeSearch(false));
$('searchDone').addEventListener('click', () => closeSearch(true));
$('searchDoneTop').addEventListener('pointerdown', e => e.preventDefault());
$('searchDoneTop').addEventListener('click', () => {
  if (document.activeElement === $('q')) closeSearch(true);
  else document.activeElement?.blur();
});
$('viewSwitch').addEventListener('click', switchView);
$('csv').addEventListener('click', downloadCsv);
$('share').addEventListener('click', () => {
  const url = shareBase() + toLink({}, true);
  shareLink(url, document.title, t('shareSearchText', { a: state.from.map(cityOf).join(', ') }));
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const shown = document.querySelector('.open[aria-expanded=true]');
  if (clusterCard) closeCluster(); else if (shown) { openPop(null); shown.focus(); } else if (document.body.classList.contains('searching')) closeSearch(false); else if (open) closeDetail();
});

function useAirports(list) {
  airportTermsCache.clear(); dateCache.clear(); monthCache.clear(); countryCache.clear();
  airports = new Map(list.map(x => {
    const a = { ...x, name: x.name.trim() };
    const slovak = SLOVAK_AIRPORTS[a.code];             // found by either name, in any language
    return [a.code, { ...a, name: (lang === 'sk' && slovak) || a.name, aliases: [...a.aliases, a.name, ...(slovak ? [slovak] : [])] }];
  }));
}
/* ---------- The nearest airport ---------- */
let locating = false;
/** Asked once, on a first visit. A shared link or airports someone chose before are left alone. */
const mayLocate = () => !store.get('ss7-located', false) && !!navigator.geolocation && state.from.join() === 'BTS'
  && (!params.has('from') || performance.getEntriesByType('navigation')[0]?.type === 'reload');
let welcome = '';                                      // the airport chosen by location, until we have said so
function greet() { if (welcome) toast(t('nearest', { x: cityOf(welcome) })); welcome = ''; }
/** Starts from the nearest airport, in the language spoken there. Without an answer it starts from Bratislava, and a late yes still counts until something is chosen. */
function locate(asked = false) {
  return new Promise(go => {
    let late = false;
    const done = () => { store.set('ss7-located', true); go(); };
    setTimeout(() => { late = true; go(); }, 8000);
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      const here = { lat: coords.latitude, lng: coords.longitude };
      const [km, near] = [...airports.values()].map(a => [kmBetween(here, a), a]).sort((a, b) => a[0] - b[0])[0] ?? [];
      const found = near && km < 500, moved = found && state.from.join() === 'BTS' && near.code !== 'BTS';
      const speak = found && !chosenLang && !zoneLang && !store.get('ss2-lang') && !open ? LANDS[near.country] : null, other = speak && speak !== lang;
      if (moved) { state.from = [near.code]; chips(); summaries(); }
      if (moved || (asked && found && state.from.join() === near.code)) welcome = near.code;
      if (other) { lang = speak; mapLanguage(); }
      done();
      if (!late) return;                               // start() goes on from here
      if (other) return start();
      greet();
      if (moved && !open) search();
    }, () => { if (asked) toast(t('noPlace', { x: state.from.map(cityOf).join(', ') })); done(); }, { maximumAge: 36e5, timeout: 20000 });
  });
}

/* ---------- Welcome ---------- */
/** Nobody has been here yet with this browser. Somebody who opens a link to one trip came to see that trip, so they get it at once. */
const newcomer = !store.get('ss9-welcomed', false) && !store.get('ss6-consent', null) && !initialTrip && !params.has('from');
// Let first-time visitors choose dates before asking airlines for fares. Returning visitors and shared searches start immediately.
const firstPlan = newcomer && !store.get('ss3-search', null);
let beginSearch;
const planReady = firstPlan ? new Promise(resolve => {
  beginSearch = resolve;
  // If account.js fails to load, leave ordinary search usable.
  document.addEventListener('DOMContentLoaded', () => {
    if (!$('hello').open) { beginSearch = null; resolve(); }
  }, { once: true });
}) : null;
const SCENE = `<svg viewBox="0 0 440 170" aria-hidden="true"><g class="way"><path pathLength="1" d="M70 128Q120 40 214 44"/><path pathLength="1" d="M70 128Q190 70 322 88"/><path pathLength="1" d="M70 128Q210 160 372 136"/></g><circle cx="70" cy="128" r="9"/>${
  [[214, 44, 0, 'R', '30'], [322, 88, 2, 'W', '57'], [372, 136, 4, 'R', '92']].map(([x, y, p, a, n]) => `<g class="tag p${p}"><rect x="${x - 36}" y="${y - 15}" width="72" height="30" rx="10"/><rect class="${a}" x="${x - 32}" y="${y - 11}" width="22" height="22" rx="7"/><text class="${a}" x="${x - 21}" y="${y + 5}">${a}</text><text x="${x + 12}" y="${y + 5}">${n} €</text></g>`).join('')}</svg>`;
/** What the page does and how to begin. The browser asks for the location only after a click here, and the cookie choice waits until this is closed. */
function openHello(then = () => {}) {
  const box = $('hello'), plan = firstPlan && !!beginSearch, ask = plan && mayLocate(), scene = el('div', { className: 'scene' });
  let after = Promise.resolve();
  const mode = (key, selected) => el('label', {},
    el('input', { type: 'radio', name: 'helloMode', checked: selected, value: key }),
    el('b', {}, t(key)), el('span', {}, t(key + 'Text')));
  const modes = el('div', { className: 'helloModes', role: 'radiogroup', 'aria-label': t('when') },
    mode('helloWeekend', true), mode('helloFlexible', false));
  scene.innerHTML = SCENE;
  const button = (key, quiet, act) => el('button', { type: 'button', className: 'button' + (quiet ? ' quiet' : ''), onclick: () => {
    if (plan) {
      const weekend = modes.querySelector('input:checked').value === 'helloWeekend';
      Object.assign(state, weekend ? weekendPreset() : { outDays: [], backDays: [], nights: [...defaults.nights] });
      summaries(); whenPop(); tripPop();
    }
    act?.(); box.close();
  } }, t(key));
  if (plan) box.replaceChildren(scene, el('h2', { id: 'helloTitle' }, t('helloPlan')), el('p', {}, t('helloFares')), modes,
    ...(ask ? [button('helloLocate', false, () => { after = locate(true); })] : []),
    button('helloChoose', ask, () => { state.from = []; chips(); summaries(); after = null; }), button('helloExample', true, () => {
      state.from = [{ sk: 'BTS', de: 'FMM', en: 'STN' }[lang]];
      if (lang === 'en') { state.currency = 'GBP'; $('currency').value = state.currency; }
      chips(); summaries();
    }));
  else box.replaceChildren(scene, el('h2', { id: 'helloTitle' }, t('helloTitle')), el('p', {}, t('helloText')),
    el('ol', {}, ...[1, 2, 3].map(n => el('li', {}, el('b', {}, t('hello' + n)), el('span', {}, t('hello' + n + 'Text'))))),
    button('helloGo', false));
  box.onclose = async () => {
    store.set('ss9-welcomed', true); store.set('ss7-located', true);
    if (plan && beginSearch) { beginSearch(after); beginSearch = null; }
    if (after) await after;
    else if (phone.matches) {
      openDeparturePicker();
      while (document.body.classList.contains('searching')) await new Promise(r => setTimeout(r, 400));   // the cookie choice would cover it
    } else $('airport').focus();
    then();
  };
  box.onclick = e => { if (e.target === box) box.close(); };
  box.showModal();
}
$('helloAgain').addEventListener('click', () => openHello());

/* ---------- Installed on a phone or a computer ---------- */
const asApp = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const iPhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
/** Android phones get the app from Google Play. Nothing is offered inside that app. */
const PLAY = /Android/.test(navigator.userAgent) && !asApp && !inStore ? 'https://play.google.com/store/apps/details?id=com.socialstrats.app' : '';
let installer = null;      // the browser's own install window, once it offers one
function offerInstall() {
  $('install').hidden = false;
  $('installTip').hidden = !phone.matches || newcomer || !!store.get('ss10-install');      // someone new first looks around
}
async function install() {
  store.set('ss10-install', 1); $('installTip').hidden = true;
  if (PLAY) return void window.open(PLAY, '_blank', 'noopener');
  if (!installer) return toast(t('installIos'), 9000);
  const mine = installer; installer = null;            // it works only once
  mine.prompt();
  $('install').hidden = (await mine.userChoice).outcome === 'accepted';
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); if (inStore) return; installer = e; offerInstall(); });
addEventListener('appinstalled', () => { $('install').hidden = $('installTip').hidden = true; toast(t('installed')); });
if (PLAY || (iPhone && !asApp && !/FBAN|FBAV|Instagram/.test(navigator.userAgent))) offerInstall();
$('install').addEventListener('click', install); $('installNow').addEventListener('click', install);
$('installLater').addEventListener('click', () => { store.set('ss10-install', 1); $('installTip').hidden = true; });
navigator.serviceWorker?.register(new URL('sw.js', document.baseURI)).catch(() => {});

/**
 * An installed app can stay open for days, so it looks for a new version of the website: when someone comes back to it,
 * when the connection returns, and every half an hour. Coming back to it takes the new version at once.
 * In the middle of something it only offers it, so nobody loses what they were doing.
 */
let leftAt = 0, lookedAt = Date.now(), newer = false;
const inUse = () => document.hidden || open || editing || document.querySelector('dialog[open]') || document.body.classList.contains('searching') || document.activeElement?.matches('input, select, textarea');
async function lookForUpdate(cameBack = false) {
  if (!newer && Date.now() - lookedAt > 60e3) {
    lookedAt = Date.now();
    const mine = document.querySelector('script[src*="app.js?"]')?.getAttribute('src');
    const page = mine && await fetch(new URL(document.baseURI).pathname, { cache: 'no-store' }).then(x => (x.ok ? x.text() : ''), () => '');
    newer = !!page && page.includes('app.js?') && !page.includes(mine);
  }
  if (!newer) return;
  if (cameBack && !inUse()) return location.reload();       // the search is in the address, so it stays
  offerUpdate();
}
function offerUpdate() {
  const box = $('update');
  box.replaceChildren(el('span', {}, t('updateReady')), el('div', {},
    el('button', { type: 'button', onclick: () => { box.hidden = true; } }, t('installLater')),
    el('button', { type: 'button', className: 'yes', onclick: () => location.reload() }, t('updateNow'))));
  box.hidden = false;
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) leftAt = Date.now();
  else if (leftAt) lookForUpdate(Date.now() - leftAt > 60e3);
});
addEventListener('online', () => lookForUpdate());
setInterval(() => { if (!document.hidden && $('update').hidden) lookForUpdate(); }, 30 * 60e3);
document.addEventListener('lang-changed', () => { if (!$('update').hidden) offerUpdate(); });
async function start() {
  labels(); status = 'loading'; progress = null; render();
  const key = 'ss5-airports-' + lang, kept = store.get(key, null), mine = lang;
  // A copy of the airport list comes with the page, so everything can be picked before the server answers.
  const copy = () => fetch(`airports/${mine}.json`).then(x => (x.ok ? x.json() : null), () => null);
  const load = async () => { const list = await api('airports', { lang: mine }); store.set(key, { at: Date.now(), list }); return list; };
  try {
    useAirports(kept?.list ?? await copy() ?? await load());
  } catch (e) {
    status = { 429: 'busy', 503: 'paused' }[e.status] ?? 'failed';
    return render();
  }
  if (lang !== mine) return;
  if (kept && Date.now() - kept.at > 864e5) load().catch(() => {});   // ready for the next visit
  state.from = state.from.filter(c => airports.has(c));
  chips();
  if (firstPlan) await planReady;
  if (!newcomer && !params.has('from') && mayLocate()) { locating = true; render(); await locate(); locating = false; }
  if (lang !== mine) return start();
  greet();
  await search(initialMax != null);
  initialMax = null;
}
if (initialQ) { $('q').value = initialQ; initialQ = ''; }
// Photos and weather are an extra: without them the list still works.
fetch('places.json').then(x => (x.ok ? x.json() : {})).then(d => { facts = d; if (!open) render(); }, () => {});
document.querySelectorAll('link[media=print]').forEach(l => (l.media = 'all'));   // the font, loaded without holding up the page
atTop();
start().then(loadPremium);
loadMap();
