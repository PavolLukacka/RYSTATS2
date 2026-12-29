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

/* ---------- State ---------- */
const TRIPS = ['return', 'weekend', 'oneway'];
const STAYS = ['1-3', '2-5', '4-7', '7-10', '10-14'];
const SORTS = ['price', 'date', 'time', 'value'];
const CURRENCIES = ['EUR', 'GBP', 'USD', 'CZK', 'PLN', 'HUF', 'CHF', 'SEK'];
const defaults = { from: ['BTS'], trip: 'return', when: '3', stay: '2-5', currency: 'EUR', sort: 'price' };

const params = new URLSearchParams(location.search);
const state = clean({ ...defaults, ...store.get('ss2-search', {}), ...Object.fromEntries(params), ...(params.has('from') && { from: params.get('from').split(',') }) });
let lang = [params.get('lang'), store.get('ss2-lang'), ...(navigator.languages || []).map(l => l.slice(0, 2)), 'en'].find(l => l in TEXT);
let saved = store.get('ss2-saved', []);
if (!Array.isArray(saved)) saved = [];

let airports = new Map();
let places = [];          // one entry per destination: { key, fares: [cheapest first] }
let status = 'loading';   // loading | ready | failed | busy | empty
let max = null;           // highest price; null means no limit
let open = null;          // the trip shown in detail
let showSaved = false;
let checks = new Map();   // saved trip id -> current price, or null when gone

/** Drops anything unexpected from an old save or an edited link. */
function clean(s) {
  const pick = (v, allowed, d) => (allowed.includes(v) ? v : d);
  const from = [...new Set((Array.isArray(s.from) ? s.from : []).map(c => String(c).toUpperCase()).filter(c => /^[A-Z]{3}$/.test(c)))].slice(0, 4);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(s.when) && s.when >= today.slice(0, 7) && s.when <= LAST_MONTH;
  return {
    from, trip: pick(s.trip, TRIPS, defaults.trip), when: month ? s.when : pick(String(s.when), ['3', '6'], defaults.when),
    stay: pick(s.stay, STAYS, defaults.stay), currency: pick(s.currency, CURRENCIES, defaults.currency), sort: pick(s.sort, SORTS, defaults.sort),
  };
}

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
const duration = m => (m == null ? '' : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`);
const cityOf = code => airports.get(code)?.name ?? code;

/* ---------- Server ---------- */
async function api(path, query, signal) {
  const r = await fetch(`api/${path}?${new URLSearchParams(query)}`, { signal });
  if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
  return r.json();
}
function range() {
  if (state.when.length === 7) return { start: state.when + '-01', end: addDays(addMonths(state.when, 1) + '-01', -1) };
  return { start: today, end: iso(new Date(Date.UTC(now.getFullYear(), now.getMonth() + Number(state.when), now.getDate()))) };
}

let searching;
async function search() {
  searching?.abort();
  const mine = (searching = new AbortController());
  store.set('ss2-search', state);
  history.replaceState(null, '', '?' + new URLSearchParams({ ...state, from: state.from.join(',') }));
  closeDetail(false);
  max = null; places = [];
  if (!state.from.length) { status = 'empty'; return render(true); }
  status = 'loading';
  render(true);
  const { start, end } = range();
  const [nightsMin, nightsMax] = state.stay.split('-');
  const query = { from: state.from.join(','), start, end, trip: state.trip === 'oneway' ? 'oneway' : 'return', currency: state.currency, lang };
  Object.assign(query, state.trip === 'weekend'
    ? { nightsMin: 1, nightsMax: 4, outDays: 'THURSDAY,FRIDAY,SATURDAY', backDays: 'SUNDAY,MONDAY' } : { nightsMin, nightsMax });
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
  } catch (e) {
    if (mine.signal.aborted) return;
    status = e.status === 429 ? 'busy' : 'failed';
  }
  render(true);
  fit();
}

/* ---------- Search bar ---------- */
function fillSelect(select, options, value) {
  select.replaceChildren(...options.map(([v, text]) => el('option', { value: v }, text)));
  select.value = value;
}
function labels() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-t]').forEach(n => (n.textContent = t(n.dataset.t)));
  document.querySelectorAll('[data-label]').forEach(n => n.setAttribute('aria-label', t(n.dataset.label)));
  tripTabs();
  fillSelect($('when'), [['3', t('next3')], ['6', t('next6')], ...Array.from({ length: 12 }, (_, i) => addMonths(today.slice(0, 7), i)).map(m => [m, monthName(m)])], state.when);
  fillSelect($('nights'), STAYS.map(v => { const [a, b] = v.split('-'); return [v, t('nightsRange', { a, b })]; }), state.stay);
  fillSelect($('sort'), [['price', t('byPrice')], ['date', t('byDate')], ['time', t('byTime')], ['value', t('byValue')]], state.sort);
  fillSelect($('currency'), CURRENCIES.map(c => [c, c]), state.currency);
  $('lang').value = lang;
  $('q').placeholder = t('anywhere');
  foldLabel();
  $('max').setAttribute('aria-label', t('maxPrice'));
  $('csv').textContent = t('csv'); $('share').textContent = t('share'); $('key').replaceChildren(el('b', {}, t('green')), ' ' + t('key'));
  $('nights').hidden = state.trip !== 'return';
  chips();
}
const TRIP_ICONS = {
  return: '<path d="M4 8h14m-4-4 4 4-4 4M20 16H6m4-4-4 4 4 4"/>',
  weekend: '<path d="M4 6h16v14H4zM4 10.500h16M8 3v4m8-4v4m-3.500 7h3.500v2.500h-3.500z"/>',
  oneway: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
};
function tripTabs() {
  $('trip').replaceChildren(...TRIPS.map(v => {
    const b = el('button', { type: 'button', role: 'radio', 'aria-checked': String(v === state.trip), tabIndex: v === state.trip ? 0 : -1, onclick: () => setTrip(v) });
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${TRIP_ICONS[v]}</svg>`;
    b.append(t(v));
    return b;
  }));
}
function setTrip(v) {
  state.trip = v; showSaved = false;
  tripTabs(); $('nights').hidden = v !== 'return';
  $('trip').querySelector('[aria-checked=true]').focus();
  search();
}
function foldLabel() {
  const folded = document.body.classList.contains('folded');
  $('fold').innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>';
  $('fold').setAttribute('aria-label', t(folded ? 'showPanel' : 'hidePanel'));
  $('fold').setAttribute('aria-expanded', String(!folded));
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
  $('near').replaceChildren();
  const home = airports.get(state.from[0]);
  if (!home || state.from.length >= 4) return;
  const [km, near] = [...airports.values()].filter(a => !state.from.includes(a.code)).map(a => [kmBetween(home, a), a]).sort((x, y) => x[0] - y[0])[0];
  if (km < 200) $('near').append(el('button', { type: 'button', onclick: () => setFrom([...state.from, near.code]) }, t('nearby', { x: near.name, km: Math.round(km) })));
}
function setFrom(list) { state.from = list; chips(); search(); }

let picked = 0;
function suggest() {
  const input = $('airport'), box = $('airports'), q = plain(input.value.trim());
  const score = a => {
    const names = [a.name, ...a.aliases].map(plain);
    return a.code.toLowerCase() === q ? 0 : names.some(n => n.startsWith(q)) ? 1 : names.some(n => n.includes(q)) ? 2 : plain(country(a.country)).startsWith(q) ? 3 : 9;
  };
  const found = q ? [...airports.values()].filter(a => !state.from.includes(a.code)).map(a => [score(a), a]).filter(x => x[0] < 9)
    .sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name)).slice(0, 30).map(x => x[1]) : [];
  picked = Math.max(0, Math.min(picked, found.length - 1));
  box.replaceChildren(...found.map((a, i) => el('li', { id: 'opt' + i, role: 'option', 'aria-selected': i === picked, onpointerdown: e => { e.preventDefault(); choose(a); } },
    el('strong', {}, a.name), el('span', {}, a.code), el('span', {}, country(a.country)))));
  if (q && !found.length) box.append(el('li', { className: 'empty' }, t('noAirport')));
  box.hidden = !q;
  input.setAttribute('aria-expanded', String(!box.hidden));
  if (found.length) input.setAttribute('aria-activedescendant', 'opt' + picked); else input.removeAttribute('aria-activedescendant');
  box.children[picked]?.scrollIntoView({ block: 'nearest' });
  return found;
}
function choose(a) { $('airport').value = ''; picked = 0; setFrom([...state.from, a.code]); suggest(); }

/* ---------- List ---------- */
const tripId = f => [f.from, f.to, f.out.departs.slice(0, 10), f.back?.departs.slice(0, 10) ?? '', f.currency].join('-');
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
  return (!q || plain(`${cityOf(f.to)} ${f.city} ${f.to} ${country(f.country)}`).includes(q)) && (!$('country').value || f.country === $('country').value);
}
const within = f => max == null || f.price <= max;
const visible = () => places.filter(p => matches(p) && within(p.fares[0])).sort((a, b) => {
  const x = a.fares[0], y = b.fares[0];
  return ({ date: () => x.out.departs.localeCompare(y.out.departs), time: () => (x.out.minutes ?? 1e4) - (y.out.minutes ?? 1e4), value: () => x.price / x.km - y.price / y.km })[state.sort]?.() || x.price - y.price;
});
function describe(f) {
  return f.back ? `${date(f.out.departs)} – ${date(f.back.departs)}, ${nights(f.nights)}` : `${date(f.out.departs)}, ${clock(f.out.departs)}`;
}
/** Price at or under which a fare is in the cheapest quarter of what is on show. */
function cheapLimit() {
  const prices = (showSaved ? saved : places.filter(matches).map(p => p.fares[0])).map(f => f.price).sort((a, b) => a - b);
  return prices[Math.floor((prices.length - 1) / 4)];
}
function row(f, change, cheap) {
  const under = state.sort === 'value' && !showSaved ? t('per100', { p: money((f.price / f.km / (f.back ? 2 : 1)) * 100, f.currency) }) : duration(f.out.minutes);
  const where = state.from.length > 1 || showSaved ? `${country(f.country)}, ${t('fromAirport', { x: cityOf(f.from) })}` : country(f.country);
  const li = el('li', { onmouseenter: () => hover(f.to), onmouseleave: () => hover(null) },
    el('button', { type: 'button', className: 'row', onclick: () => openDetail(f) },
      el('span', { className: 'place' }, cityOf(f.to)), el('span', { className: 'price' + (f.price <= cheap ? ' low' : '') }, money(f.price, f.currency)),
      el('small', {}, where), el('small', {}, under),
      el('small', { className: 'dates' }, describe(f)), change ?? null),
    keepButton(f));
  li.dataset.to = f.to;
  return li;
}
function note(title, hint, button, action) {
  return el('li', { className: 'note' }, el('strong', {}, t(title)), el('p', {}, t(hint)), button ? el('button', { type: 'button', className: 'button', onclick: action }, t(button)) : null);
}
function render(newResults = false) {
  $('savedButton').textContent = saved.length ? `${t('saved')} (${saved.length})` : t('saved');
  $('savedButton').setAttribute('aria-pressed', String(showSaved));
  const ready = status === 'ready' && places.length > 0;
  $('country').hidden = $('sort').hidden = showSaved || !ready;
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
  const list = $('list');
  if (showSaved) {
    list.replaceChildren(...(saved.length ? saved.map(f => row(f, priceChange(f))) : [note('noSaved', 'noSavedHint')]));
  } else if (status === 'loading') {
    list.replaceChildren(...Array.from({ length: 7 }, () => el('li', { className: 'skeleton' })));
  } else if (status === 'empty') {
    list.replaceChildren(note('noFrom', 'noFromHint'));
  } else if (status !== 'ready') {
    list.replaceChildren(note('failed', status === 'busy' ? 'busy' : 'failedHint', 'retry', start));
  } else if (!places.length) {
    list.replaceChildren(note('none', 'noneHint'));
  } else {
    const shown = visible();
    list.replaceChildren(...(shown.length ? shown.map(p => row(p.fares[0], null, cheapLimit())) : [note('noneFilter', 'noneFilterHint', 'clear', () => { max = null; $('q').value = ''; $('country').value = ''; render(); })]));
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
  $('reach').textContent = !prices.length ? t('noneFilter') : max == null ? t('reachAll', { all: prices.length, p: money(Math.min(...prices)) })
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
  const dayPrice = async (from, to, leg, currency) => {
    if (leg.departs.slice(0, 10) < today) return null;
    return (await calendar(from, to, leg.departs.slice(0, 7), currency)).find(d => d.date === leg.departs.slice(0, 10))?.price ?? null;
  };
  await Promise.all(saved.map(async f => {
    let price;
    try {
      const legs = await Promise.all([dayPrice(f.from, f.to, f.out, f.currency), f.back ? dayPrice(f.to, f.from, f.back, f.currency) : 0]);
      price = legs.includes(null) ? null : legs[0] + legs[1];
    } catch { price = undefined; }
    checks.set(tripId(f), price);
  }));
  if (showSaved) render();
}

/* ---------- One trip ---------- */
const calendars = new Map();
function calendar(from, to, month, currency) {
  const key = [from, to, month, currency].join();
  if (!calendars.has(key)) {
    const p = api('calendar', { from, to, month, currency });
    calendars.set(key, p);
    p.catch(() => calendars.delete(key));
    setTimeout(() => calendars.delete(key), 10 * 60e3);
  }
  return calendars.get(key);
}
// On a phone the whole page scrolls; on a wide screen only the panel does.
const phone = matchMedia('(max-width: 760px)');
const scroller = () => (phone.matches ? document.scrollingElement : $('panel'));
let listScroll = 0, listView = null;
function openDetail(f) {
  if (!open) { listScroll = scroller().scrollTop; listView = map && [map.getCenter(), map.getZoom()]; }
  const other = places.find(p => p.key === f.to)?.fares.filter(x => !!x.back === !!f.back && x.currency === f.currency) ?? [];
  open = { trip: f, options: other.some(x => x.from === f.from) ? other : [f], outMonth: f.out.departs.slice(0, 7), backMonth: f.back?.departs.slice(0, 7), days: {} };
  $('listView').hidden = true; $('detail').hidden = false;
  renderDetail(); loadMonths(); drawMap();
  frame([airports.get(f.from), f].filter(Boolean), 7);
  scroller().scrollTop = phone.matches ? $('panel').offsetTop : 0;
  $('detail').querySelector('.link').focus({ preventScroll: true });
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
async function loadMonths() {
  const mine = open;
  const one = async (side, from, to, month) => {
    if (!month || mine.days[side]?.month === month) return;
    let days = null;
    try { days = await calendar(from, to, month, mine.trip.currency); } catch { /* shown as failed below */ }
    if (open === mine && month === (side === 'out' ? mine.outMonth : mine.backMonth)) { mine.days[side] = { month, days }; renderDetail(); }
  };
  await Promise.all([one('out', mine.trip.from, mine.trip.to, mine.outMonth), one('back', mine.trip.to, mine.trip.from, mine.backMonth)]);
}
function pickDay(side, d) {
  const old = open.trip;
  const leg = { departs: d.departs, arrives: d.arrives, price: d.price, minutes: old[side]?.minutes ?? null, flight: '' };
  const next = { ...old, [side]: leg };
  if (side === 'out' && old.back !== undefined && open.backMonth && (!next.back || next.back.departs <= d.arrives)) {
    next.back = null;                                  // the flight back would leave before you land
    if (open.backMonth < d.date.slice(0, 7)) open.backMonth = d.date.slice(0, 7);
  }
  next.price = next.out.price + (next.back?.price ?? 0);
  next.nights = next.back ? nightsBetween(next.out.departs, next.back.departs) : null;
  open.trip = next;
  renderDetail(); loadMonths();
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
    const b = el('button', { type: 'button', disabled: !d || key < first, 'aria-pressed': String(key === chosen), className: d && d.price <= low ? 'low' : '', onclick: () => pickDay(side, d) }, String(i));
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
  else if (!busy && !usable.length) box.push(el('p', {}, t('noDays')));
  return box;
}
function bookingLink(f) {
  const site = { en: 'gb/en', sk: 'sk/en', de: 'de/de' }[lang];   // Ryanair has no Slovak-language site
  return `https://www.ryanair.com/${site}/trip/flights/select?` + new URLSearchParams({
    adults: 1, teens: 0, children: 0, infants: 0, dateOut: f.out.departs.slice(0, 10), dateIn: f.back?.departs.slice(0, 10) ?? '',
    isConnectedFlight: false, discount: 0, isReturn: !!f.back, promoCode: '', originIata: f.from, destinationIata: f.to,
  });
}
function renderDetail() {
  const f = open.trip, isReturn = !!open.backMonth, complete = !isReturn || f.back;
  const active = document.activeElement?.dataset?.day;
  const legText = leg => (leg ? [date(leg.departs), `${clock(leg.departs)} – ${clock(leg.arrives)}`, duration(leg.minutes), money(leg.price, f.currency)].filter(Boolean).join(', ') : null);
  $('detail').replaceChildren(
    el('button', { type: 'button', className: 'link', onclick: () => closeDetail() }, t(showSaved ? 'savedTrips' : 'back')),
    el('header', {}, el('div', {}, el('h2', {}, cityOf(f.to)), el('p', {}, `${country(f.country)}, ${f.km.toLocaleString(locale())} km`)), complete ? keepButton(f) : null),
    ...(open.options.length > 1 ? [el('div', { className: 'origins' }, t('alsoFrom'), ...open.options.map(o =>
      el('button', { type: 'button', 'aria-pressed': String(o.from === f.from), onclick: () => openDetail(o) }, `${cityOf(o.from)} ${money(o.price, o.currency)}`)))] : []),
    el('section', { className: 'leg' }, el('h3', {}, isReturn ? `${t('outbound')}: ${cityOf(f.from)} – ${cityOf(f.to)}` : `${cityOf(f.from)} – ${cityOf(f.to)}`), el('p', {}, legText(f.out) ?? t('pickOut')), ...monthGrid('out')),
    ...(isReturn ? [el('section', { className: 'leg' }, el('h3', {}, `${t('inbound')}: ${cityOf(f.to)} – ${cityOf(f.from)}`), el('p', {}, legText(f.back) ?? t('pickBack')), ...monthGrid('back'))] : []),
    el('div', { className: 'sum' },
      complete ? el('div', {}, el('small', {}, t('total') + (f.back ? `, ${nights(f.nights)}` : '')), el('strong', {}, money(f.price, f.currency))) : el('div', {}, t('chooseBoth')),
      complete ? el('a', { className: 'button', href: bookingLink(f), target: '_blank', rel: 'noopener' }, t('book')) : null, complete ? el('small', {}, t('bagNote')) : null));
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
    const box = [p.x - w / 2, p.y - h, p.x + w / 2, p.y];
    if (taken.some(b => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return false;
    return taken.push(box);
  };
  const add = (lat, lng, cls, text, z, options) => L.marker([lat, lng], { icon: L.divIcon({ className: 'mark ' + cls, html: typeof text === 'string' ? el('b', {}, text) : text, iconSize: [0, 0] }), zIndexOffset: z, ...options }).addTo(marks);
  const homes = showSaved && !open ? [...new Set(saved.map(f => f.from))] : open ? [open.trip.from] : state.from;
  for (const code of homes) {
    const a = airports.get(code);
    if (!a) continue;
    const p = map.latLngToLayerPoint([a.lat, a.lng]);
    free({ x: p.x, y: p.y + 12 }, 24, 24);
    const named = free({ x: p.x, y: p.y + 30 }, a.name.length * 8, 17);
    add(a.lat, a.lng, 'home', el('div', {}, el('i'), named ? el('span', {}, a.name) : null), 2000, { interactive: false, keyboard: false });
  }
  const source = showSaved ? [...new Map([...saved].sort((a, b) => b.price - a.price).map(f => [f.to, f])).values()] : places.filter(matches).map(p => p.fares[0]);
  const fares = source.sort((a, b) => a.price - b.price);
  const selected = fares.findIndex(f => f.to === open?.trip.to);
  if (selected > 0) fares.unshift(...fares.splice(selected, 1));   // the open trip gets its space first
  const cheap = showSaved ? -1 : cheapLimit();
  const named = map.getZoom() >= 6;
  for (const f of fares) {
    const on = open?.trip.to === f.to, over = !showSaved && !within(f), price = money(f.price, f.currency, true), full = `${cityOf(f.to)} ${price}`;
    const point = map.latLngToLayerPoint([f.lat, f.lng]), fits = s => free(point, s.length * 7.5 + 20, 36);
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
function pin(name) {
  const box = el('div');
  box.innerHTML = '<svg viewBox="0 0 24 31" aria-hidden="true"><path d="M12 0A11.500 11.500 0 0 0 .5 11.500C.5 20 12 30 12 30s11.500-10 11.500-18.500A11.500 11.500 0 0 0 12 0z"/><circle cx="12" cy="11.500" r="4.200" fill="#7a0c06"/></svg>';
  box.append(el('span', { className: 'name' }, name));
  return box;
}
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
  const path = arc(a, f);
  L.polyline(path, { color: '#fff', weight: 8, interactive: false }).addTo(lines);
  L.polyline(path, { color: '#1a73e8', weight: 5, interactive: false }).addTo(lines);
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
  const left = phone.matches || document.body.classList.contains('folded') ? 40 : 460;
  map.fitBounds(points.map(p => [p.lat, p.lng]), { paddingTopLeft: [left, phone.matches ? 50 : 90], paddingBottomRight: [phone.matches ? 40 : 70, 50], maxZoom });
}
const fit = () => frame([...state.from.map(c => airports.get(c)).filter(Boolean), ...places.map(p => p.fares[0])], 6);

/* ---------- Extras ---------- */
let toastTimer;
function toast(text) { $('toast').textContent = text; $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3500); }
function downloadCsv() {
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const trips = showSaved ? saved : visible().map(p => p.fares[0]);
  const rows = [['from', 'to', 'city', 'country', 'departs', 'returns', 'nights', 'price', 'currency', 'km', 'booking'],
    ...trips.map(f => [f.from, f.to, cityOf(f.to), country(f.country), f.out.departs, f.back?.departs, f.nights, f.price.toFixed(2), f.currency, f.km, bookingLink(f)])];
  const url = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  el('a', { href: url, download: `flights-${today}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- Start ---------- */
const input = $('airport');
input.addEventListener('input', () => { picked = 0; suggest(); });
input.addEventListener('focus', suggest);
input.addEventListener('blur', () => { $('airports').hidden = true; input.setAttribute('aria-expanded', 'false'); });
input.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); picked += e.key === 'ArrowDown' ? 1 : -1; suggest(); }
  else if (e.key === 'Enter') { e.preventDefault(); const a = suggest()[picked]; if (a) choose(a); }
  else if (e.key === 'Escape') { input.value = ''; suggest(); }
  else if (e.key === 'Backspace' && !input.value && state.from.length) setFrom(state.from.slice(0, -1));
});
$('search').addEventListener('submit', e => e.preventDefault());
const leaveSaved = () => { showSaved = false; };
for (const [id, key] of [['when', 'when'], ['nights', 'stay'], ['currency', 'currency']]) {
  $(id).addEventListener('change', e => { state[key] = e.target.value; $('nights').hidden = state.trip !== 'return'; leaveSaved(); search(); });
}
$('lang').addEventListener('change', async e => { lang = e.target.value; store.set('ss2-lang', lang); mapLanguage(); await start(); });
$('max').addEventListener('input', e => { max = +e.target.value >= +e.target.max ? null : +e.target.value; render(); });
$('q').addEventListener('input', () => render());
$('country').addEventListener('change', () => render());
$('sort').addEventListener('change', e => { state.sort = e.target.value; store.set('ss2-search', state); render(); });
$('savedButton').addEventListener('click', () => { closeDetail(false); showSaved = !showSaved; if (showSaved) checkSaved(); else render(); $('panel').scrollTop = 0; });
$('trip').addEventListener('keydown', e => {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (step) { e.preventDefault(); setTrip(TRIPS[(TRIPS.indexOf(state.trip) + step + TRIPS.length) % TRIPS.length]); }
});
function fold(on) {
  document.body.classList.toggle('folded', on);
  $('search').inert = $('panel').inert = on;           // no tabbing into a hidden panel
  foldLabel();
}
$('fold').addEventListener('click', () => fold(!document.body.classList.contains('folded')));
phone.addEventListener('change', () => fold(false));    // phones have no fold button
$('csv').addEventListener('click', downloadCsv);
$('share').addEventListener('click', () => navigator.clipboard.writeText(location.href).then(() => toast(t('copied')), () => toast(t('copyFailed'))));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && open) closeDetail(); });

async function start() {
  labels(); status = 'loading'; render();
  try {
    airports = new Map((await api('airports', { lang })).map(a => {
      const slovak = SLOVAK_AIRPORTS[a.code];           // found by either name, in any language
      return [a.code, { ...a, name: (lang === 'sk' && slovak) || a.name, aliases: [...a.aliases, a.name, ...(slovak ? [slovak] : [])] }];
    }));
  } catch (e) {
    status = e.status === 429 ? 'busy' : 'failed';
    return render();
  }
  state.from = state.from.filter(c => airports.has(c));
  chips();
  await search();
}
startMap();
mapLanguage();
start();
