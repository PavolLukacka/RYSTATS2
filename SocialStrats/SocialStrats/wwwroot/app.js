'use strict';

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
const SORTS = ['price', 'date', 'time', 'value', 'warm'];
const THEMES = ['beach', 'city', 'culture', 'nature', 'party', 'ski'];
const CURRENCIES = ['EUR', 'GBP', 'USD', 'CZK', 'PLN', 'HUF', 'CHF', 'SEK'];
const WEEKDAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
const DAY = 1440, MAX_NIGHTS = 21;
const TIMES = ['outOff', 'outLand', 'backOff', 'backLand'];   // each is [from, to] in minutes, or null for any time
const defaults = { from: ['BTS'], trip: 'return', when: '3', nights: [2, 5], outDays: [], backDays: [], outOff: null, outLand: null, backOff: null, backLand: null, currency: 'EUR', sort: 'price' };

const params = new URLSearchParams(location.search);
const state = clean({ ...defaults, ...(params.has('from') ? fromLink(params) : store.get('ss3-search', {})) });
let lang = [params.get('lang'), store.get('ss2-lang'), ...(navigator.languages || []).map(l => l.slice(0, 2)), 'en'].find(l => l in TEXT);
let saved = store.get('ss2-saved', []);
if (!Array.isArray(saved)) saved = [];

/** Drops anything unexpected from an old save or an edited link. */
function clean(s) {
  const pick = (v, allowed, d) => (allowed.includes(v) ? v : d);
  const list = v => (Array.isArray(v) ? v : []);
  const from = [...new Set(list(s.from).map(c => String(c).toUpperCase()).filter(c => /^[A-Z]{3}$/.test(c)))].slice(0, 4);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(s.when) && s.when >= today.slice(0, 7) && s.when <= LAST_MONTH;
  const dates = /^(\d{4}-\d\d-\d\d)_(\d{4}-\d\d-\d\d)$/.exec(s.when);
  const exact = dates && !dates.slice(1).some(d => isNaN(day(d))) && dates[1] >= today && dates[2] >= dates[1] && dates[2].slice(0, 7) <= LAST_MONTH;
  const days = v => [...new Set(list(v).map(Number).filter(d => d >= 1 && d <= 7))].sort();
  const span = v => { const [a, b] = list(v).map(Number); return a >= 0 && b <= DAY && a < b && (a > 0 || b < DAY) ? [a, b] : null; };
  const [n1, n2] = list(s.nights).map(Number);
  return {
    from, trip: pick(s.trip, ['return', 'oneway'], 'return'), when: month || exact ? s.when : pick(String(s.when), ['3', '6'], '3'),
    nights: n1 >= 1 && n2 >= n1 && n2 <= MAX_NIGHTS ? [n1, n2] : [...defaults.nights], outDays: days(s.outDays), backDays: days(s.backDays),
    ...Object.fromEntries(TIMES.map(k => [k, span(s[k])])),
    currency: pick(s.currency, CURRENCIES, 'EUR'), sort: pick(s.sort, SORTS, 'price'),
  };
}
const hhmm = m => String(Math.floor(m / 60)).padStart(2, '0') + String(m % 60).padStart(2, '0');
const spanText = v => (v ? v.map(hhmm).join('-') : '');
function fromLink(p) {
  const list = (k, sep) => (p.get(k) || '').split(sep).filter(Boolean);
  const s = { from: list('from', ','), nights: p.has('nights') ? list('nights', '-') : defaults.nights, outDays: list('outDays', ''), backDays: list('backDays', '') };
  for (const k of ['trip', 'when', 'currency', 'sort']) if (p.has(k)) s[k] = p.get(k);
  for (const k of TIMES) if (p.has(k)) s[k] = list(k, '-').map(x => Number(x.slice(0, 2)) * 60 + Number(x.slice(2)));
  return s;
}
function toLink() {
  const q = { from: state.from.join(','), trip: state.trip, when: state.when, currency: state.currency };
  if (state.trip === 'return') q.nights = state.nights.join('-');
  if (state.outDays.length) q.outDays = state.outDays.join('');
  if (state.trip === 'return' && state.backDays.length) q.backDays = state.backDays.join('');
  for (const k of activeTimes()) q[k] = spanText(state[k]);
  return '?' + new URLSearchParams(q);
}
/** The time limits that apply now. Return times do not count on a one-way trip. */
const activeTimes = () => TIMES.filter(k => state[k] && (state.trip === 'return' || k.startsWith('out')));

let airports = new Map();
let places = [];          // one entry per destination: { key, fares: [cheapest first] }
let status = 'loading';   // loading | ready | failed | busy | empty
let max = null;           // highest price; null means no limit
let open = null;          // the trip shown in detail
let showSaved = false;
let facts = {};           // airport -> { themes, high and rain by month, photo }
let theme = '';
let tips = null;          // which three picks are on show; null means the whole list
let asked = null;         // the last search as it was sent
let checks = new Map();   // saved trip id -> current price, or null when gone

/* ---------- Language and formatting ---------- */
const t = (key, vars = {}) => (TEXT[lang][key] ?? TEXT.en[key]).replace(/\{(\w+)\}/g, (_, v) => vars[v]);
const locale = () => ({ en: 'en-GB', sk: 'sk-SK', de: 'de-DE' })[lang];
const formats = {};
const cached = (name, make) => (formats[lang + name] ??= make());
function money(value, currency = state.currency, round = false) {
  const digits = round || value >= 1000 || currency === 'HUF' ? 0 : 2;
  return cached(currency + digits, () => new Intl.NumberFormat(locale(), { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: digits, maximumFractionDigits: digits })).format(value);
}
const date = s => cached('date', () => new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })).format(day(s));
const monthName = ym => { const s = cached('month', () => new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' })).format(day(ym + '-01')); return s[0].toUpperCase() + s.slice(1); };
const country = code => { try { return cached('country', () => new Intl.DisplayNames(locale(), { type: 'region' })).of(code); } catch { return code; } };
const nights = n => {
  if (n === 0) return t('sameDay');
  const form = 'nights_' + new Intl.PluralRules(locale()).select(n);
  return t(form in TEXT[lang] ? form : 'nights_other', { n });
};
const clock = s => s.slice(11, 16);
const time = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const times = v => (!v ? t('anyTime') : v[0] === 0 ? t('before', { x: time(v[1]) }) : v[1] === DAY ? t('after', { x: time(v[0]) }) : `${time(v[0])} – ${time(v[1])}`);
const weekday = (n, width = 'short') => new Intl.DateTimeFormat(locale(), { weekday: width, timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, n)));
const duration = m => (m == null ? '' : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`);
const cityOf = code => airports.get(code)?.name ?? code;

/* ---------- Server ---------- */
async function api(path, query, signal) {
  const r = await fetch(`api/${path}?${new URLSearchParams(query)}`, { signal });
  if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
  return r.json();
}
function range() {
  if (state.when.includes('_')) { const [start, end] = state.when.split('_'); return { start, end, backBy: end }; }
  if (state.when.length === 7) return { start: state.when + '-01', end: addDays(addMonths(state.when, 1) + '-01', -1) };
  return { start: today, end: iso(new Date(Date.UTC(now.getFullYear(), now.getMonth() + Number(state.when), now.getDate()))) };
}

let searching;
async function search() {
  searching?.abort();
  const mine = (searching = new AbortController());
  store.set('ss3-search', state);
  history.replaceState(null, '', toLink());
  summaries();
  closeDetail(false);
  max = null; places = []; showSaved = false; tips = null;
  if (!state.from.length) { status = 'empty'; return render(true); }
  status = 'loading';
  render(true);
  const days = list => list.map(d => WEEKDAYS[d - 1]).join(',');
  const query = { from: state.from.join(','), ...range(), trip: state.trip, currency: state.currency, lang, outDays: days(state.outDays), outTakeOff: spanText(state.outOff), outLand: spanText(state.outLand) };
  if (state.trip === 'return') Object.assign(query, { nightsMin: state.nights[0], nightsMax: state.nights[1], backDays: days(state.backDays), backTakeOff: spanText(state.backOff), backLand: spanText(state.backLand) });
  try {
    const fares = await api('fares', query, mine.signal);
    const byPlace = new Map();
    for (const f of fares) {
      if (state.from.includes(f.to)) continue;
      if (!byPlace.has(f.to)) byPlace.set(f.to, { key: f.to, fares: [] });
      byPlace.get(f.to).fares.push(f);
    }
    places = [...byPlace.values()];
    status = 'ready';
    asked = query;
  } catch (e) {
    if (mine.signal.aborted) return;
    status = { 429: 'busy', 503: 'paused' }[e.status] ?? 'failed';
  }
  render(true);
  fit();
}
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
  document.querySelectorAll('[data-t]').forEach(n => (n.textContent = t(n.dataset.t)));
  document.querySelectorAll('[data-label]').forEach(n => n.setAttribute('aria-label', t(n.dataset.label)));
  fillSelect($('sort'), [['price', t('byPrice')], ['date', t('byDate')], ['time', t('byTime')], ['value', t('byValue')], ['warm', t('byWarm')]], state.sort);
  fillSelect($('currency'), CURRENCIES.map(c => [c, c]), state.currency);
  $('lang').value = lang;
  $('q').placeholder = t('anywhere');
  $('max').setAttribute('aria-label', t('maxPrice'));
  $('csv').textContent = t('csv'); $('share').textContent = t('share'); $('key').textContent = `${t('green')} ${t('key')}`;
  chips(); summaries(); whenPop(); tripPop(); timePop();
}
function summaries() {
  const { when } = state, days = state.outDays.map(d => weekday(d)).join(', ');
  const span = when.includes('_') ? when.split('_').map(d => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(day(d))).join(' – ') : when.length === 7 ? monthName(when) : t('next' + when);
  $('whenText').textContent = days ? `${span}, ${days}` : span;
  const [a, b] = state.nights;
  $('tripText').textContent = state.trip === 'oneway' ? t('oneway') : `${t('return')}, ${a === b ? nights(a) : `${a} – ${nights(b)}`}`;
  const on = activeTimes();
  $('timeText').textContent = on.length ? `${t(on[0].endsWith('Off') ? 'takeOff' : 'landing')} ${times(state[on[0]])}${on.length > 1 ? ` +${on.length - 1}` : ''}` : t('anyTime');
}

/* Popovers */
function openPop(id) {
  document.querySelectorAll('.open').forEach(b => {
    const on = b.dataset.pop === id && $(id).hidden, pop = $(b.dataset.pop);
    pop.hidden = !on; b.setAttribute('aria-expanded', String(on));
    pop.style.translate = '';
    if (on && !phone.matches) { const over = pop.getBoundingClientRect().right - innerWidth + 16; if (over > 0) pop.style.translate = `${-over}px 0`; }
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
  const weekends = isReturn && state.outDays.join('') === '456' && state.backDays.join('') === '17';
  $('whenPop').replaceChildren(
    el('div', { className: 'opts two' }, ...['3', '6'].map(v => choice(t('next' + v), state.when === v, () => set({ when: v })))),
    el('div', { className: 'opts four' }, ...months.map(m => choice(new Intl.DateTimeFormat(locale(), { month: 'short', timeZone: 'UTC' }).format(day(m + '-01')), state.when === m, () => set({ when: m })))),
    el('h3', {}, t('exact')), el('div', { className: 'dates' }, dateField('leaveFrom', 0), dateField(isReturn ? 'backByLabel' : 'latest', 1)),
    el('h3', {}, t('leaveOn')), week('outDays'),
    ...(isReturn ? [el('h3', {}, t('backOn')), week('backDays'),
      el('div', { className: 'opts two' }, choice(t('weekends'), weekends, () => set({ outDays: [4, 5, 6], backDays: [1, 7], nights: [1, 4] })), choice(t('anyDay'), !state.outDays.length && !state.backDays.length, () => set({ outDays: [], backDays: [] }))),
      el('p', { style: 'margin-top:8px' }, t('weekendNote'))] : []));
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
        v => { state.nights = v; whenPop(); searchSoon(); })] : []));
}
function timePop() {
  const strip = key => {
    const label = t(key.endsWith('Off') ? 'takeOff' : 'landing'), value = el('b');
    return el('div', { className: 'skyRow' }, el('div', {}, el('span', {}, label), value),
      dual('dual sky', state[key] ?? [0, DAY], [0, DAY, 30], [`${label}, ${t('after', { x: '' })}`, `${label}, ${t('before', { x: '' })}`], time, (v, box) => {
        const any = v[0] === 0 && v[1] === DAY;
        value.textContent = times(any ? null : v); box.classList.toggle('any', any);
      }, v => { state[key] = v[0] === 0 && v[1] === DAY ? null : v; reset.hidden = !activeTimes().length; searchSoon(); }));
  };
  const hours = () => el('div', { className: 'hours', 'aria-hidden': 'true' }, ...[0, 6, 12, 18, 24].map(h => el('span', {}, `${h}:00`)));
  const reset = el('button', { type: 'button', className: 'link', hidden: !activeTimes().length, onclick: () => { TIMES.forEach(k => (state[k] = null)); timePop(); searchSoon(); } }, t('resetTimes'));
  $('timePop').replaceChildren(
    el('p', {}, t('timeHint')),
    el('h3', {}, t('outbound')), strip('outOff'), strip('outLand'), hours(),
    ...(state.trip === 'return' ? [el('h3', {}, t('inbound')), strip('backOff'), strip('backLand'), hours()] : []), reset);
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
function setFrom(list) { state.from = list; chips(); search(); }

let picked = 0;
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
  const items = found.map((a, i) => el('li', { id: 'opt' + i, role: 'option', 'aria-selected': i === picked, onpointerdown: e => { e.preventDefault(); choose(a); } },
    el('strong', {}, a.name), el('span', {}, a.code), el('span', {}, q ? country(a.country) : `${Math.round(near[i][0])} km`)));
  box.replaceChildren(...(near.length ? [el('li', { className: 'title', role: 'presentation' }, t('nearList', { x: home.name }))] : []), ...items);
  if (q && !found.length) box.append(el('li', { className: 'empty' }, t('noAirport')));
  box.hidden = !box.children.length || document.activeElement !== input;
  input.setAttribute('aria-expanded', String(!box.hidden));
  if (found.length) input.setAttribute('aria-activedescendant', 'opt' + picked); else input.removeAttribute('aria-activedescendant');
  items[picked]?.scrollIntoView({ block: 'nearest' });
  return found;
}
function choose(a) { $('airport').value = ''; picked = 0; setFrom([...state.from, a.code]); suggest(); }

/* ---------- What we know about a place ---------- */
/** True when the trip ends at a different airport than it began. */
const mixed = f => !!f.back && !!f.home && f.home !== f.from;
/** Usual daytime temperature and rainy days in the month of the trip. */
function weather(f) {
  const p = facts[f.to], m = Number(f.out.departs.slice(5, 7)) - 1;
  return p?.high ? { high: p.high[m], rain: p.rain[m] } : null;
}
/** Hours between landing and taking off again. Both clocks are local to the same place. */
const hoursThere = f => (f.back ? Math.round((new Date(f.back.departs + 'Z') - new Date(f.out.arrives + 'Z')) / 36e5) : null);
const stayText = f => { const h = hoursThere(f); return t('days', { d: Math.floor(h / 24), h: h % 24 }); };
/** Take-offs from 7:00 and landings by 23:00, all on the same day. */
const easyHours = f => [f.out, f.back].every(l => !l || (clock(l.departs) >= '07:00' && clock(l.arrives) <= '23:00' && l.departs.slice(0, 10) === l.arrives.slice(0, 10)));
/** A photo, or a strip of sky where we have none. */
function photo(code, small) {
  const src = facts[code]?.photo;
  return src ? el('img', { className: 'photo', loading: small ? 'lazy' : 'eager', decoding: 'async', alt: '', src: small ? src.replace('/960px-', '/330px-') : src, onerror: e => e.target.replaceWith(el('span', { className: 'photo' })) }) : el('span', { className: 'photo' });
}
/** Orders places by price, weather, time there and flight hours, then keeps neighbouring picks in different countries. */
function ranked() {
  const pool = places.filter(p => matches(p) && within(p.fares[0])).map(p => p.fares[0]).sort((a, b) => a.price - b.price);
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
const tripId = f => [f.from, f.to, f.out.departs.slice(0, 16), f.back?.departs.slice(0, 16) ?? '', f.currency, ...(mixed(f) ? [f.home] : [])].join('-');
const isSaved = f => saved.some(s => tripId(s) === tripId(f));
function toggleSave(f) {
  const id = tripId(f), had = isSaved(f);
  saved = had ? saved.filter(s => tripId(s) !== id) : [f, ...saved].slice(0, 50);
  store.set('ss2-saved', saved);
  if (!had) checks.set(id, f.price);
  toast(t(had ? 'wasRemoved' : 'wasSaved'));
  render();
  if (open) renderDetail();
}
function keepButton(f) {
  const on = isSaved(f);
  const b = el('button', { type: 'button', className: 'keep', 'aria-pressed': String(on), 'aria-label': `${t(on ? 'unsave' : 'save')}: ${cityOf(f.to)}`, onclick: () => toggleSave(f) });
  b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.500h12v17l-6-4.500-6 4.500z"/></svg>';
  return b;
}
function matches(p) {
  const f = p.fares[0], q = plain($('q').value.trim());
  return (!q || plain(`${cityOf(f.to)} ${f.city} ${f.to} ${country(f.country)}`).includes(q)) && (!$('country').value || f.country === $('country').value) && (!theme || !!facts[f.to]?.themes.includes(theme));
}
const within = f => max == null || f.price <= max;
const visible = () => places.filter(p => matches(p) && within(p.fares[0])).sort((a, b) => {
  const x = a.fares[0], y = b.fares[0];
  return ({ date: () => x.out.departs.localeCompare(y.out.departs), time: () => (x.out.minutes ?? 1e4) - (y.out.minutes ?? 1e4), value: () => x.price / x.km - y.price / y.km, warm: () => (weather(y)?.high ?? -99) - (weather(x)?.high ?? -99) })[state.sort]?.() || x.price - y.price;
});
/** Price at or under which a fare is in the cheapest quarter of what is on show. */
function cheapLimit() {
  const prices = (showSaved ? saved : places.filter(matches).map(p => p.fares[0])).map(f => f.price).sort((a, b) => a - b);
  return prices[Math.floor((prices.length - 1) / 4)];
}
const legRows = f => el('span', { className: 'legs' }, ...[f.out, f.back].filter(Boolean).flatMap(l => [el('span', {}, date(l.departs)), el('b', {}, `${clock(l.departs)} – ${clock(l.arrives)}`), el('span', {}, duration(l.minutes))]));
const listItem = (f, ...children) => { const li = el('li', { onmouseenter: () => hover(f.to), onmouseleave: () => hover(null) }, ...children); li.dataset.to = f.to; return li; };
const headLine = (f, cheap) => el('span', { className: 'head' }, el('span', { className: 'place' }, cityOf(f.to)), el('span', { className: 'price' + (f.price <= cheap ? ' low' : '') }, money(f.price, f.currency)));
function row(f, change, cheap, label) {
  const w = weather(f);
  const about = [country(f.country), state.from.length > 1 || showSaved ? t('fromAirport', { x: cityOf(f.from) }) : '', mixed(f) ? t('homeTo', { x: cityOf(f.home) }) : '', f.back ? nights(f.nights) : '', w ? t('usually', { t: w.high }) : '',
    state.sort === 'value' && !showSaved ? t('per100', { p: money((f.price / f.km / (f.back ? 2 : 1)) * 100, f.currency) }) : ''];
  return listItem(f,
    el('button', { type: 'button', className: 'row', onclick: () => openDetail(f) }, photo(f.to, true),
      el('span', { className: 'body' }, headLine(f, cheap), el('small', {}, about.filter(Boolean).join(', ')), legRows(f), label ? el('span', { className: 'tag' }, label) : null, change ?? null)),
    keepButton(f));
}
function tipCard(f, cheap) {
  const w = weather(f), why = [f.price <= cheap ? t('whyCheap') : '', w ? `${t('high', { t: w.high })}, ${t('rain', { n: w.rain })}` : '', f.back ? t('whyStay', { x: stayText(f) }) : '', easyHours(f) ? t('whyDay') : ''].filter(Boolean);
  const upper = s => s[0].toUpperCase() + s.slice(1);
  const li = listItem(f, el('button', { type: 'button', className: 'row tip', onclick: () => openDetail(f) }, photo(f.to), headLine(f, cheap),
    el('span', { className: 'why' }, ...why.slice(0, 3).map(x => el('span', {}, upper(x)))), legRows(f)));
  return li;
}
function note(title, hint, button, action) {
  return el('li', { className: 'note' }, el('strong', {}, t(title)), el('p', {}, t(hint)), button ? el('button', { type: 'button', className: 'button', onclick: action }, t(button)) : null);
}
function render(newResults = false) {
  $('savedButton').textContent = saved.length ? `${t('saved')} (${saved.length})` : t('saved');
  $('savedButton').setAttribute('aria-pressed', String(showSaved));
  const ready = status === 'ready' && places.length > 0;
  $('budget').hidden = showSaved || !['loading', 'ready'].includes(status) || (status === 'ready' && !places.length);
  $('csv').hidden = showSaved ? !saved.length : !ready;
  $('share').hidden = showSaved;
  $('savedTitle').hidden = !showSaved; $('savedTitle').textContent = t('savedTrips');
  if (newResults) {
    const codes = [...new Set(places.map(p => p.fares[0].country))].map(c => [c, country(c)]).sort((a, b) => a[1].localeCompare(b[1], locale()));
    const keep = $('country').value;
    fillSelect($('country'), [['', t('allCountries')], ...codes], codes.some(c => c[0] === keep) ? keep : '');
  }
  renderBudget();
  $('budget').classList.toggle('short', tips != null);
  const known = THEMES.filter(x => places.some(p => facts[p.key]?.themes.includes(x)));
  const at = [...$('themes').children].indexOf(document.activeElement);
  $('themes').replaceChildren(...(known.length ? [el('button', { type: 'button', className: 'ask', 'aria-pressed': String(tips != null), onclick: () => { tips = tips == null ? 0 : null; render(); } }, t('tips')),
    ...known.map(x => choice(t(x), theme === x, () => { theme = theme === x ? '' : x; if (tips != null) tips = 0; render(); }))] : []));
  $('themes').children[at]?.focus({ preventScroll: true });
  const list = $('list');
  if (showSaved) {
    list.replaceChildren(...(saved.length ? saved.map(f => row(f, priceChange(f))) : [note('noSaved', 'noSavedHint')]));
  } else if (status === 'loading') {
    list.replaceChildren(...Array.from({ length: 7 }, () => el('li', { className: 'skeleton' })));
  } else if (status === 'empty') {
    list.replaceChildren(note('noFrom', 'noFromHint'));
  } else if (status !== 'ready') {
    list.replaceChildren(note('failed', status === 'failed' ? 'failedHint' : status, 'retry', start));
  } else if (!places.length) {
    list.replaceChildren(activeTimes().length ? note('none', 'noneTimes', 'resetTimes', () => { TIMES.forEach(k => (state[k] = null)); timePop(); search(); }) : note('none', 'noneHint'));
  } else if (tips != null && visible().length) {
    list.replaceChildren(...tipFares().map(f => tipCard(f, cheapLimit())),
      ...(visible().length > 3 ? [el('li', { className: 'note' }, el('button', { type: 'button', className: 'button quiet', onclick: () => { tips++; render(); scroller().scrollTop = phone.matches ? $('panel').offsetTop : 0; } }, t('more')))] : []));
  } else {
    const shown = visible(), marked = labelsFor(shown.map(p => p.fares[0]));
    list.replaceChildren(...(shown.length ? shown.map(p => row(p.fares[0], null, cheapLimit(), marked.get(p.key))) : [note('noneFilter', 'noneFilterHint', 'clear', () => { max = null; $('q').value = ''; $('country').value = ''; theme = ''; tips = null; render(); })]));
  }
  drawMap();
}
function renderBudget() {
  const prices = places.filter(matches).map(p => p.fares[0].price);
  const all = places.map(p => p.fares[0].price);
  if (!all.length) { $('reach').textContent = status === 'loading' ? t('loading') : ''; $('bars').replaceChildren(); $('max').disabled = true; return; }
  const low = Math.floor(Math.min(...all)), high = Math.max(Math.ceil(Math.max(...all)), low + 1), slider = $('max');
  slider.disabled = false; slider.min = low; slider.max = high; slider.value = max ?? high;
  slider.setAttribute('aria-valuetext', money(max ?? high, undefined, true));
  const n = prices.filter(p => max == null || p <= max).length;
  if (tips != null && prices.length) $('reach').textContent = t('tipsTitle');
  else $('reach').textContent = !prices.length ? t('noneFilter') : max == null ? t('reachAll', { all: prices.length, p: money(Math.min(...prices)) })
    : n ? t('reach', { p: money(max, undefined, true), n, all: prices.length }) : t('reachNone', { p: money(max, undefined, true) });
  const bins = Array(26).fill(0), size = (high - low) / bins.length;
  prices.forEach(p => bins[Math.min(bins.length - 1, Math.floor((p - low) / size))]++);
  const top = Math.max(...bins, 1);
  $('bars').replaceChildren(...bins.map((b, i) => { const bar = el('i', { className: max != null && low + i * size > max ? 'over' : '' }); bar.style.height = b ? `${Math.max(10, (b / top) * 100)}%` : '2px'; return bar; }));
}

/* ---------- Saved trips: is the price still the same? ---------- */
function priceChange(f) {
  const id = tripId(f);
  if (!checks.has(id)) return el('span', { className: 'change' }, t('checking'));
  const price = checks.get(id);
  if (price === undefined) return el('span', { className: 'change' }, t('failed'));
  if (price === null) return el('span', { className: 'change gone' }, t('gone'));
  const diff = price - f.price;
  if (Math.abs(diff) < 0.01) return el('span', { className: 'change' }, t('same'));
  return el('span', { className: 'change ' + (diff < 0 ? 'cheaper' : 'dearer') }, `${money(price, f.currency)}. ${t(diff < 0 ? 'cheaper' : 'dearer', { p: money(Math.abs(diff), f.currency) })}`);
}
async function checkSaved() {
  checks = new Map();
  render();
  const flightPrice = async (from, to, leg, currency) => {
    if (leg.departs.slice(0, 10) < today) return null;
    return (await flightsOn(from, to, leg.departs.slice(0, 10), currency)).find(x => x.departs.slice(0, 16) === leg.departs.slice(0, 16))?.price ?? null;
  };
  await Promise.all(saved.map(async f => {
    let price;
    try {
      const legs = await Promise.all([flightPrice(f.from, f.to, f.out, f.currency), f.back ? flightPrice(f.to, f.home ?? f.from, f.back, f.currency) : 0]);
      price = legs.includes(null) ? null : legs[0] + legs[1];
    } catch { price = undefined; }
    checks.set(tripId(f), price);
  }));
  if (showSaved) render();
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
const limits = side => (showSaved ? {} : { takeOff: spanText(state[side + 'Off']), land: spanText(state[side + 'Land']) });
const flightsOn = (from, to, day, currency) => ask('flights', { from, to, date: day, currency });
// On a phone the whole page scrolls; on a wide screen only the panel does.
const scroller = () => (phone.matches ? document.scrollingElement : $('panel'));
let listScroll = 0, listView = null;
function openDetail(f) {
  if (!open) { listScroll = scroller().scrollTop; listView = map && [map.getCenter(), map.getZoom()]; }
  const other = places.find(p => p.key === f.to)?.fares.filter(x => !!x.back === !!f.back && x.currency === f.currency) ?? [];
  const known = places.find(p => p.key === f.to);
  const options = other.some(x => x.from === f.from) ? [...other, ...(f.back && known?.mixed ? [known.mixed] : [])] : [f];
  open = { trip: f, side: 'out', options, asking: options.length && known?.mixed === null ? 'noMixed' : '', outMonth: f.out.departs.slice(0, 7), backMonth: f.back?.departs.slice(0, 7), days: {}, flights: {} };
  $('listView').hidden = true; $('detail').hidden = false;
  renderDetail(); loadMonths(); drawMap();
  frame([airports.get(f.from), mixed(f) && airports.get(f.home), f].filter(Boolean), 7);
  scroller().scrollTop = phone.matches ? $('panel').offsetTop : 0;
  $('detail').querySelector('.return').focus({ preventScroll: true });
  if (f.back && options.length > 1 && known && known.mixed === undefined && state.from.length > 1 && !showSaved) setTimeout(() => findMixed(known), 500);
}
/** Would it be cheaper to fly home to another of the chosen airports? Asked only for a place someone looks at. */
async function findMixed(place) {
  if (open?.trip.to !== place.key || place.mixed !== undefined || !places.includes(place)) return;
  const here = () => open?.trip.to === place.key && !showSaved;
  open.asking = 'looking'; renderDetail();
  let found = null, failed = false;
  try { found = await ask('mixed', { ...asked, to: place.key }); } catch { failed = true; }
  if (!failed) place.mixed = found;
  if (!here()) return;
  open.asking = failed ? '' : 'noMixed';
  if (!found) return renderDetail();
  open.asking = '';
  open.options = [...open.options.filter(o => !mixed(o)), place.mixed];
  renderDetail();
}
function closeDetail(redraw = true) {
  if (!open) return;
  const to = open.trip.to;
  open = null;
  $('listView').hidden = false; $('detail').hidden = true;
  if (!redraw) return;
  if (listView) map.setView(...listView);
  render();
  scroller().scrollTop = listScroll;
  $('list').querySelector(`[data-to="${to}"] .row`)?.focus({ preventScroll: true });
  hover(null);
}
const ends = (trip, side) => (side === 'out' ? [trip.from, trip.to] : [trip.to, trip.home ?? trip.from]);
async function loadMonths() {
  const mine = open;
  const monthOf = side => (side === 'out' ? mine.outMonth : mine.backMonth);
  await Promise.all(['out', 'back'].flatMap(side => {
    const month = monthOf(side), [from, to] = ends(mine.trip, side), on = mine.trip[side]?.departs.slice(0, 10), jobs = [];
    if (month && mine.days[side]?.month !== month) jobs.push((async () => {
      let days = null;
      try { days = await ask('calendar', { from, to, month, currency: mine.trip.currency, ...limits(side) }); } catch { /* shown as failed */ }
      if (open === mine && month === monthOf(side)) { mine.days[side] = { month, days }; renderDetail(); }
    })());
    if (on && mine.flights[side]?.on !== on) jobs.push((async () => {
      let list = [];
      try { list = await flightsOn(from, to, on, mine.trip.currency); } catch { /* the chosen flight is still shown above */ }
      if (open === mine && mine.trip[side]?.departs.startsWith(on)) { mine.flights[side] = { on, list }; renderDetail(); }
    })());
    return jobs;
  }));
}
function pickFlight(side, d) {
  const leg = { departs: d.departs, arrives: d.arrives, price: d.price, minutes: d.minutes ?? open.trip[side]?.minutes ?? null, flight: d.number ?? '' };
  const next = { ...open.trip, [side]: leg };
  if (side === 'out' && open.backMonth && (!next.back || next.back.departs <= d.arrives)) {
    next.back = null;                                  // the flight back would leave before you land
    open.side = 'back';
    if (open.backMonth < d.departs.slice(0, 7)) open.backMonth = d.departs.slice(0, 7);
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
    const early = side === 'back' && f.departs <= open.trip.out.arrives, inTime = fits(side + 'Off', f.departs) && fits(side + 'Land', f.arrives);
    const b = el('button', { type: 'button', disabled: f.price == null || early, 'aria-pressed': String(f.departs === chosen.departs), onclick: () => pickFlight(side, f) },
      el('b', {}, `${clock(f.departs)} – ${clock(f.arrives)}`), el('b', {}, f.price == null ? t('soldOut') : money(f.price, open.trip.currency)),
      el('small', {}, duration(f.minutes) + (inTime ? '' : `, ${t('outside').toLowerCase()}`)), el('small', {}, f.number));
    b.dataset.day = side + f.departs;
    return b;
  }))];
}
function monthGrid(side) {
  const month = side === 'out' ? open.outMonth : open.backMonth, data = open.days[side], busy = data?.month !== month;
  const chosen = open.trip[side]?.departs.slice(0, 10), first = side === 'back' ? open.trip.out.departs.slice(0, 10) : today;
  const days = new Map((busy ? [] : data.days ?? []).filter(d => side === 'out' || d.departs > open.trip.out.arrives).map(d => [d.date, d]));
  const usable = [...days.values()].filter(d => d.date >= first).map(d => d.price).sort((a, b) => a - b);
  const low = usable[Math.floor((usable.length - 1) / 4)];
  const go = n => { open[side === 'out' ? 'outMonth' : 'backMonth'] = addMonths(month, n); renderDetail(); loadMonths(); };
  const grid = el('div', { className: 'cal' + (busy ? ' busy' : '') });
  for (let i = 0; i < 7; i++) grid.append(el('span', {}, new Intl.DateTimeFormat(locale(), { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 1 + i)))));
  const count = nightsBetween(month + '-01', addMonths(month, 1) + '-01');
  for (let i = 1; i <= count; i++) {
    const key = `${month}-${String(i).padStart(2, '0')}`, d = days.get(key);
    const b = el('button', { type: 'button', disabled: !d || key < first, 'aria-pressed': String(key === chosen), className: d && d.price <= low ? 'low' : '', onclick: () => pickFlight(side, d) }, String(i));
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
  if (!busy && !data.days) box.push(el('p', {}, t('failed') + '. ', el('button', { type: 'button', className: 'link', onclick: () => { open.days[side] = null; renderDetail(); loadMonths(); } }, t('retry'))));
  else if (!busy && !usable.length) box.push(el('p', {}, t(!showSaved && (state[side + 'Off'] || state[side + 'Land']) ? 'noTimes' : 'noDays')));
  return box;
}
function bookingLink(f, side) {
  const site = { en: 'gb/en', sk: 'sk/en', de: 'de/de' }[lang];   // Ryanair has no Slovak-language site
  const [from, to] = ends(f, side ?? 'out'), back = side ? null : f.back;
  return `https://www.ryanair.com/${site}/trip/flights/select?` + new URLSearchParams({
    adults: 1, teens: 0, children: 0, infants: 0, dateOut: f[side ?? 'out'].departs.slice(0, 10), dateIn: back?.departs.slice(0, 10) ?? '',
    isConnectedFlight: false, discount: 0, isReturn: !!back, promoCode: '', originIata: from, destinationIata: to,
  });
}
function renderDetail() {
  const f = open.trip, isReturn = !!open.backMonth, complete = !isReturn || f.back, side = isReturn ? open.side : 'out';
  const active = document.activeElement?.dataset?.day, w = weather(f), about = facts[f.to];
  const sameWay = (a, b) => a.from === b.from && (a.home ?? a.from) === (b.home ?? b.from);
  const cheapest = Math.min(...open.options.filter(o => !mixed(o)).map(o => o.price));
  const tab = key => {
    const leg = f[key], [a, b] = ends(f, key);
    const node = el(isReturn ? 'button' : 'div', { className: 'tab', ...(isReturn ? { type: 'button', 'aria-pressed': String(side === key), onclick: () => { open.side = key; renderDetail(); } } : {}) },
      el('small', {}, `${cityOf(a)} – ${cityOf(b)}`),
      ...(leg ? [el('b', {}, `${clock(leg.departs)} – ${clock(leg.arrives)}`), el('span', {}, `${date(leg.departs)}, ${money(leg.price, f.currency)}`)] : [el('b', {}, t('pickBack'))]));
    node.dataset.day = 'tab' + key;
    return node;
  };
  const link = (key, at) => el('a', { className: 'button', href: bookingLink(f, at), target: '_blank', rel: 'noopener' }, t(key));
  $('detail').replaceChildren(...[
    el('header', { className: 'hero' }, photo(f.to), el('button', { type: 'button', className: 'return', onclick: () => closeDetail() }, t(showSaved ? 'savedTrips' : tips != null ? 'tipsTitle' : 'back')), complete ? keepButton(f) : null,
      el('div', {}, el('h2', {}, cityOf(f.to)), el('p', {}, `${country(f.country)}, ${f.km.toLocaleString(locale())} km`))),
    el('dl', { className: 'facts' },
      ...(w ? [el('div', {}, el('dt', {}, `${t('weather')}, ${monthName(f.out.departs.slice(0, 7)).replace(/ \d{4}$/, '')}`), el('dd', {}, t('high', { t: w.high })), el('dd', {}, t('rain', { n: w.rain })))] : []),
      ...(f.back ? [el('div', {}, el('dt', {}, t('stay')), el('dd', {}, stayText(f)), el('dd', {}, nights(f.nights)))] : [])),
    ...(open.options.length > 1 ? [el('div', { className: 'origins' }, t('alsoFrom'), ...[...open.options].sort((x, y) => mixed(x) - mixed(y) || x.price - y.price).map(o =>
      el('button', { type: 'button', 'aria-pressed': String(sameWay(o, f)), onclick: () => openDetail(o) }, `${cityOf(o.from)}${mixed(o) ? `, ${t('homeTo', { x: cityOf(o.home) })}` : ''} ${money(o.price, o.currency)}`,
        mixed(o) && o.price < cheapest ? el('span', { className: 'saves' }, t('saves', { p: money(cheapest - o.price, o.currency) })) : null)), open.asking ? el('p', {}, t(open.asking)) : null)] : []),
    el('div', { className: 'tabs', role: 'group' }, tab('out'), isReturn ? tab('back') : null),
    ...monthGrid(side), ...flightList(side),
    complete ? el('p', { className: 'terms' }, t(mixed(f) ? 'mixedNote' : 'bagNote')) : null,
    about?.photo ? el('p', { className: 'credit' }, el('a', { href: about.source, target: '_blank', rel: 'noopener' }, t('photoBy', { x: about.by }))) : null,
    el('div', { className: 'sum' + (mixed(f) ? ' both' : '') },
      complete ? el('div', {}, el('small', {}, t('total') + (f.back ? `, ${nights(f.nights)}` : '')), el('strong', {}, money(f.price, f.currency))) : el('div', {}, t('chooseBoth')),
      ...(!complete ? [] : mixed(f) ? [el('div', { className: 'pair' }, link('bookOut', 'out'), link('bookBack', 'back'))] : [link('book')]))].filter(Boolean));
  if (active) $('detail').querySelector(`[data-day="${active}"]`)?.focus({ preventScroll: true });
}

/* ---------- Map ---------- */
let map, marks, lines, base;
const icons = new Map();   // destination -> marker
function startMap() {
  if (!window.L) { $('key').textContent = t('noMap'); return; }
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
  map.on('zoomend', drawMap);
  try { base = L.maplibreGL({ style: mapStyle(lang) }).addTo(map); } catch { $('key').textContent = t('noMap'); }   // no WebGL: prices still show
}
function mapLanguage() {
  if (!map) return;
  base?.getMaplibreMap()?.setStyle(mapStyle(lang));
  for (const [selector, key] of [['#showAll', 'showAll'], ['.leaflet-control-zoom-in', 'zoomIn'], ['.leaflet-control-zoom-out', 'zoomOut']]) {
    const n = document.querySelector(selector); n.title = t(key); n.setAttribute('aria-label', t(key));
  }
}
/** Puts prices on the map, cheapest first. Labels that would overlap become dots. */
function drawMap() {
  if (!map) return;
  marks.clearLayers(); icons.clear();
  const taken = [];
  const free = (p, w, h) => {
    const box = [p.x - w / 2, p.y - h / 2, p.x + w / 2, p.y + h / 2];
    if (taken.some(b => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return false;
    return taken.push(box);
  };
  const add = (lat, lng, cls, text, z, options) => L.marker([lat, lng], { icon: L.divIcon({ className: 'mark ' + cls, html: typeof text === 'string' ? el('b', {}, text) : text, iconSize: [0, 0] }), zIndexOffset: z, ...options }).addTo(marks);
  const homes = showSaved && !open ? [...new Set(saved.map(f => f.from))] : open ? [...new Set([open.trip.from, open.trip.home ?? open.trip.from])] : state.from;
  for (const code of homes) {
    const a = airports.get(code);
    if (!a) continue;
    const p = map.latLngToLayerPoint([a.lat, a.lng]);
    free(p, 24, 24);
    const named = free({ x: p.x, y: p.y + 26 }, a.name.length * 8 + 16, 22);
    add(a.lat, a.lng, 'home', el('div', {}, el('i'), named ? el('span', {}, a.name) : null), 2000, { interactive: false, keyboard: false });
  }
  const source = showSaved ? [...new Map([...saved].sort((a, b) => b.price - a.price).map(f => [f.to, f])).values()] : tips != null ? tipFares() : places.filter(matches).map(p => p.fares[0]);
  const fares = source.map(f => (open?.trip.to === f.to ? open.trip : f)).sort((a, b) => a.price - b.price);
  const selected = fares.findIndex(f => f.to === open?.trip.to);
  if (selected > 0) fares.unshift(...fares.splice(selected, 1));   // the open trip gets its space first
  const cheap = showSaved ? -1 : cheapLimit();
  const named = map.getZoom() >= 6;
  for (const f of fares) {
    const on = open?.trip.to === f.to, over = !showSaved && !within(f), price = money(f.price, f.currency, true), full = `${cityOf(f.to)} ${price}`;
    const point = map.latLngToLayerPoint([f.lat, f.lng]), fits = s => free(point, s.length * 7.5 + 22, 30);
    const text = on || (named && !over && fits(full)) ? full : price;
    const label = (on && (fits(full), true)) || text === full || (!over && fits(price));
    const marker = add(f.lat, f.lng, [on ? 'on' : '', on ? '' : over ? 'over dot' : label ? '' : 'dot', !over && f.price <= cheap ? 'low' : ''].join(' '), on ? pin(full) : text, on ? 1500 : over ? -500 : label ? 500 : 0, { alt: full, title: cityOf(f.to) });
    marker.getElement()?.setAttribute('aria-label', full);
    marker.on('click', () => openDetail(f)).on('mouseover', () => hover(f.to, true)).on('mouseout', () => hover(null, true));
    marker.fare = f; marker.label = text; marker.full = full;
    icons.set(f.to, marker);
  }
  showRoute();
}
const pin = name => el('div', {}, el('i'), el('span', {}, name));
let hovered = null;
function hover(to, fromMap = false) {
  const set = (code, on) => {
    const m = icons.get(code), node = m?.getElement();
    if (node && open?.trip.to !== code) { node.classList.toggle('hot', on); node.firstChild.textContent = on ? m.full : m.label; m.setZIndexOffset(on ? 1800 : 0); }
    if (fromMap) $('list').querySelectorAll(`[data-to="${code}"]`).forEach(li => li.classList.toggle('hot', on));
  };
  if (hovered) set(hovered, false);
  hovered = to;
  if (to) set(to, true);
  showRoute();
}
function showRoute() {
  if (!map) return;
  lines.clearLayers();
  const f = open?.trip ?? icons.get(hovered)?.fare, a = f && airports.get(f.from);
  if (!a) return;
  const home = mixed(f) && airports.get(f.home);
  for (const path of [arc(a, f), ...(home ? [arc(f, home)] : [])]) {
    L.polyline(path, { color: '#fff', weight: 8, interactive: false }).addTo(lines);
    L.polyline(path, { color: '#ff7a5c', weight: 4, interactive: false }).addTo(lines);
  }
  lines.eachLayer(l => { const p = l.getElement(); if (p && open) { p.setAttribute('pathLength', 1); p.classList.add('route'); } });
}
/** The great circle between two points. */
function arc(a, b) {
  const r = Math.PI / 180, vec = p => [Math.cos(p.lat * r) * Math.cos(p.lng * r), Math.cos(p.lat * r) * Math.sin(p.lng * r), Math.sin(p.lat * r)];
  const u = vec(a), v = vec(b), w = Math.acos(Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]));
  if (w < 1e-6) return [[a.lat, a.lng], [b.lat, b.lng]];
  return Array.from({ length: 41 }, (_, i) => {
    const s = Math.sin((1 - i / 40) * w) / Math.sin(w), e = Math.sin((i / 40) * w) / Math.sin(w), p = u.map((x, k) => s * x + e * v[k]);
    return [Math.atan2(p[2], Math.hypot(p[0], p[1])) / r, Math.atan2(p[1], p[0]) / r];
  });
}
/** Shows all the given points in the part of the map the panel leaves free. */
function frame(points, maxZoom) {
  if (!map || points.length < 2) return;
  const top = phone.matches ? 40 : $('search').offsetHeight + 60;
  map.fitBounds(points.map(p => [p.lat, p.lng]), { paddingTopLeft: [phone.matches ? 40 : 500, top], paddingBottomRight: [phone.matches ? 40 : 70, 60], maxZoom });
}
const fit = () => frame([...state.from.map(c => airports.get(c)).filter(Boolean), ...places.map(p => p.fares[0])], 6);

/* ---------- Extras ---------- */
let toastTimer;
function toast(text) { $('toast').textContent = text; $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3500); }
function downloadCsv() {
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const trips = showSaved ? saved : visible().map(p => p.fares[0]);
  const rows = [['from', 'to', 'city', 'country', 'departs', 'returns', 'nights', 'price', 'currency', 'km', 'returns_to', 'booking'],
    ...trips.map(f => [f.from, f.to, cityOf(f.to), country(f.country), f.out.departs, f.back?.departs, f.nights, f.price.toFixed(2), f.currency, f.km, f.back ? f.home ?? f.from : '', bookingLink(f, mixed(f) ? 'out' : undefined)])];
  const url = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  el('a', { href: url, download: `flights-${today}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- Start ---------- */
const input = $('airport');
input.addEventListener('input', () => { picked = 0; suggest(); });
input.addEventListener('focus', suggest);
input.addEventListener('blur', () => { input.value = ''; $('airports').hidden = true; input.setAttribute('aria-expanded', 'false'); });
input.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); picked += e.key === 'ArrowDown' ? 1 : -1; suggest(); }
  else if (e.key === 'Enter') { e.preventDefault(); const a = suggest()[picked]; if (a) choose(a); }
  else if (e.key === 'Escape') { input.blur(); }
  else if (e.key === 'Backspace' && !input.value && state.from.length) setFrom(state.from.slice(0, -1));
});
$('search').addEventListener('submit', e => e.preventDefault());
$('currency').addEventListener('change', e => { state.currency = e.target.value; search(); });
document.querySelectorAll('.open').forEach(b => b.addEventListener('click', () => openPop(b.dataset.pop)));
document.addEventListener('pointerdown', e => { if (!e.target.closest('.seg')) openPop(null); });
$('lang').addEventListener('change', async e => { lang = e.target.value; store.set('ss2-lang', lang); mapLanguage(); await start(); });
$('max').addEventListener('input', e => { max = +e.target.value >= +e.target.max ? null : +e.target.value; render(); });
$('q').addEventListener('input', () => render());
$('country').addEventListener('change', () => render());
$('sort').addEventListener('change', e => { state.sort = e.target.value; store.set('ss3-search', state); render(); });
$('savedButton').addEventListener('click', () => { closeDetail(false); showSaved = !showSaved; tips = null; if (showSaved) checkSaved(); else render(); $('panel').scrollTop = 0; });
$('csv').addEventListener('click', downloadCsv);
$('share').addEventListener('click', () => navigator.clipboard.writeText(location.href).then(() => toast(t('copied')), () => toast(t('copyFailed'))));
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const shown = document.querySelector('.open[aria-expanded=true]');
  if (shown) { openPop(null); shown.focus(); } else if (open) closeDetail();
});

async function start() {
  labels(); status = 'loading'; render();
  try {
    airports = new Map((await api('airports', { lang })).map(a => {
      const slovak = SLOVAK_AIRPORTS[a.code];           // found by either name, in any language
      return [a.code, { ...a, name: (lang === 'sk' && slovak) || a.name, aliases: [...a.aliases, a.name, ...(slovak ? [slovak] : [])] }];
    }));
  } catch (e) {
    status = { 429: 'busy', 503: 'paused' }[e.status] ?? 'failed';
    return render();
  }
  state.from = state.from.filter(c => airports.has(c));
  chips();
  await search();
}
startMap();
mapLanguage();
// Photos and weather are an extra: without them the list still works.
fetch('places.json').then(x => (x.ok ? x.json() : {})).then(d => { facts = d; if (!open) render(); }, () => {});
start();
