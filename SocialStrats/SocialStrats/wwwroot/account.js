'use strict';

/*
 * Cookie choice and signing in with Google. Google proves who someone is, and our server swaps that for its own pass
 * (Members.cs). Separately, people can let the page keep their saved trips in a private folder of their own Google Drive.
 * There is no user database. Nothing is loaded from Google Sign-In before consent.
 */
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const FILE = 'socialstrats.json';

/* ---------- Cookie choice ---------- */
const consent = { get: () => store.get('ss6-consent', null), set: v => store.set('ss6-consent', v) };
let afterConsent = null;
function askConsent(then = null) { afterConsent = then; cookieTexts(); $('cookies').hidden = false; }
function answerConsent(all) {
  consent.set(all ? 'all' : 'necessary');
  $('cookies').hidden = true;
  if (!all && user) signOut();
  if (all) loadGoogle().catch(() => {});
  const then = afterConsent; afterConsent = null;
  if (all) then?.();
}
function cookieTexts() {
  $('cookieText').textContent = t('cookieText');
  $('cookieYes').textContent = t('cookieYes'); $('cookieNo').textContent = t('cookieNo');
}

/* ---------- Google ---------- */
let user = store.get('ss6-user', null);      // { name, drive }: drive is true once they let trips be kept there
let pass = null;                              // { token, until }
try { pass = JSON.parse(sessionStorage.getItem('ss6-pass')); } catch { /* none */ }
let google_;
function loadGoogle() {
  if (!GOOGLE_ID || consent.get() !== 'all') return Promise.reject(new Error('no consent'));
  return google_ ??= new Promise((done, fail) => document.head.append(el('script', {
    src: 'https://accounts.google.com/gsi/client', async: true, onload: done,
    onerror() { google_ = null; fail(new Error('blocked')); },
  })));
}
const fresh = () => pass && pass.until > Date.now() + 6e4;
/** Gets a pass for an hour. Google shows its window for it, so this has to follow a click. */
async function getPass() {
  if (fresh()) return pass.token;
  await loadGoogle();
  return new Promise((done, fail) => {
    google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_ID, scope: SCOPE, prompt: '',
      callback(r) {
        if (r.error || !google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE.split(' ').at(-1))) return fail(new Error(r.error ?? 'scope'));
        pass = { token: r.access_token, until: Date.now() + r.expires_in * 1000 };
        try { sessionStorage.setItem('ss6-pass', JSON.stringify(pass)); } catch { /* asks once more after a reload */ }
        done(pass.token);
      },
      error_callback: e => fail(new Error(e.type)),
    }).requestAccessToken();
  });
}
async function askGoogle(url, options = {}) {
  const r = await fetch(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${await getPass()}` } });
  if (r.status === 401) { pass = null; sessionStorage.removeItem('ss6-pass'); }
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r;
}
const drive = 'https://www.googleapis.com/drive/v3/files', upload = 'https://www.googleapis.com/upload/drive/v3/files';
const findFile = async () => (await (await askGoogle(`${drive}?spaces=appDataFolder&fields=files(id)&orderBy=createdTime&q=${encodeURIComponent(`name='${FILE}'`)}`)).json()).files[0]?.id;

/** When a trip or its note last changed. */
const stamp = f => Math.max(f.savedAt ?? 0, f.editedAt ?? 0);
/** Trips from both sides, without those removed after they were saved. */
function merge(mine, theirs) {
  const removed = { ...theirs.gone };
  for (const [id, at] of Object.entries(mine.gone)) removed[id] = Math.max(at, removed[id] ?? 0);
  const byId = new Map();
  for (const f of [...mine.saved, ...theirs.saved]) {
    const id = tripId(f), known = byId.get(id);
    if (stamp(f) >= (removed[id] ?? -1) && stamp(f) >= (known ? stamp(known) : -1)) byId.set(id, f);
  }
  for (const id of byId.keys()) delete removed[id];
  // Never drop synced overflow silently; new manual saves check MAX_SAVED explicitly.
  return { saved: [...byId.values()].sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0)), gone: Object.fromEntries(Object.entries(removed).sort((a, b) => b[1] - a[1]).slice(0, 200)) };
}
let syncing = null, syncAgain = false;
function sync() {
  if (!user?.drive || !planKey) return Promise.resolve();
  if (syncing) { syncAgain = true; return syncing; }
  const syncKey = planKey;
  return syncing = (async () => {
    do {
      syncAgain = false;
      const id = await findFile();
      if (!user || planKey !== syncKey) return;
      const theirs = id ? await (await askGoogle(`${drive}/${id}?alt=media`)).json().catch(() => ({})) : {};
      if (!user || planKey !== syncKey) return;
      const all = merge({ saved, gone }, { saved: Array.isArray(theirs.saved) ? theirs.saved : [], gone: theirs.gone ?? {} });
      saved = all.saved; gone = all.gone;
      savePlans(); saveGone();
      const body = JSON.stringify(all);
      if (id) await askGoogle(`${upload}/${id}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
      else {
        const form = new FormData();
        form.append('metadata', new Blob([JSON.stringify({ name: FILE, parents: ['appDataFolder'] })], { type: 'application/json' }));
        form.append('file', new Blob([body], { type: 'application/json' }));
        await askGoogle(`${upload}?uploadType=multipart`, { method: 'POST', body: form });
      }
      if (planKey === syncKey) render();
    } while (syncAgain && user?.drive && planKey === syncKey);
  })().finally(() => { syncing = null; });
}
let afterLogin = null;
/** Opens the sign-in window. What the visitor was after goes on once they are in. */
function askLogin(then = null) { afterLogin = then; openAccount(); }
/** Puts Google's own button into the window. It hands us a proof of who signed in, which our server checks. */
async function showGoogleButton() {
  consent.set('all'); $('cookies').hidden = true;       // the window says that Google sets cookies, and this follows a click there
  const box = $('googleButton');
  box.replaceChildren(el('p', {}, t('loading')));
  try {
    await loadGoogle();
    google.accounts.id.initialize({ client_id: GOOGLE_ID, callback: signIn, ux_mode: 'popup', auto_select: false });
    box.replaceChildren();
    google.accounts.id.renderButton(box, { type: 'standard', theme: 'outline', size: 'large', shape: 'pill', text: 'continue_with', locale: lang, width: Math.min(320, box.clientWidth || 320) });
  } catch { box.replaceChildren(el('p', {}, t('signInFailed'))); }
}
function askImportGuest(guestSaved, guestGone) {
  const box = $('importPlans');
  const finish = copy => {
    box.close();
    if (!copy || !planKey) return;
    const all = merge({ saved, gone }, { saved: guestSaved, gone: guestGone });
    saved = all.saved; gone = all.gone;
    savePlans(); saveGone();
    localStorage.removeItem('ss2-saved');
    localStorage.removeItem('ss6-gone');
    render();
    if (user?.drive) sync().catch(() => toast(t('syncFailed')));
  };
  box.replaceChildren(
    el('h2', { id: 'importPlansTitle' }, t('importPlansTitle')),
    el('p', {}, t('importPlansHint', { n: guestSaved.length })),
    el('button', { type: 'button', className: 'button', onclick: () => finish(true) }, t('importCopy')),
    el('button', { type: 'button', className: 'link', onclick: () => finish(false) }, t('importSeparate')));
  if (!box.open) box.showModal();
}
async function signIn({ credential, code }) {
  const prevKey = planKey;
  const guestSaved = !prevKey ? store.get('ss2-saved', []) : [];
  const guestGone = !prevKey ? store.get('ss6-gone', {}) : {};
  try {
    await ensureAwake();
    const r = await fetch(`${SERVER}api/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(code ? { code } : { credential }) });
    if (code && r.status === 401) return toast(t('reviewWrong'));
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const { token, until, name } = await r.json();
    session = { token, until }; store.set('ss7-session', session);
    user = { name: name || 'Google' }; store.set('ss6-user', user);
    loadPlansBucket(activeKey());
  } catch { return toast(t('signInFailed')); }
  showSaved = false;
  closeDetail(false);
  $('account').close(); accountButton(); timePop(); render();
  toast(t('signedIn')); if (premium.offered || inStore) loadPremium();
  const knownIds = new Set(saved.map(tripId));
  const extraGuest = Array.isArray(guestSaved) ? guestSaved.filter(f => !knownIds.has(tripId(f))) : [];
  if (extraGuest.length) askImportGuest(extraGuest, {});
  const then = afterLogin; afterLogin = null;
  if (then) then(); else search();
}
/** Our server no longer takes the pass, or the user signed out. */
function dropSession(clearAccountLocal = false) {
  const oldKey = planKey;
  if (clearAccountLocal && oldKey) {
    const b = bucketKeys(oldKey);
    localStorage.removeItem(b.saved);
    localStorage.removeItem(b.gone);
  }
  session = null; localStorage.removeItem('ss7-session');
  user = null; localStorage.removeItem('ss6-user');
  if (showSaved) closeDetail(false);
  showSaved = false;
  loadPlansBucket(null);
  if (premium.offered || inStore) premium.active = false;
  accountButton(); timePop(); if (open) renderDetail(); else render();
}
async function useDrive() {
  try {
    await getPass();
    user.drive = true; store.set('ss6-user', user);
    await sync();
    toast(t('driveOn')); openAccount();
  } catch (e) {
    if (!/popup_closed|access_denied/.test(e.message)) toast(t(e.message === 'scope' ? 'needDrive' : 'signInFailed'));
  }
}
function signOut() {
  const hadDrive = !!user?.drive;
  pass = null; sessionStorage.removeItem('ss6-pass');
  $('account').close(); dropSession(hadDrive);
}
function clearLocalPlans() {
  saved = []; gone = {}; checks = new Map(); picks = new Set(); editing = null;
  if (planKey) {
    const b = bucketKeys(planKey);
    localStorage.removeItem(b.saved);
    localStorage.removeItem(b.gone);
  }
  $('account').close();
  if (showSaved) closeDetail(false);
  render();
  toast(t('clearedLocalPlans'));
}
async function forget() {
  try {
    const id = await findFile();
    if (id) await askGoogle(`${drive}/${id}`, { method: 'DELETE' });
    user.drive = false; store.set('ss6-user', user);
    $('account').close(); toast(t('forgotten'));
  } catch { toast(t('signInFailed')); }
}

/* ---------- Buttons ---------- */
function accountButton() {
  for (const b of [$('accountButton'), $('miniAccount')]) accountFace(b);
}
function accountFace(b) {
  b.hidden = !GOOGLE_ID || !SERVER;
  b.classList.toggle('guest', !user);
  b.setAttribute('aria-label', user ? `${t('account')}: ${user.name}` : t('signIn'));
  b.title = user ? user.name : t('signIn');
  const paid = !!user && hasPaid();
  b.classList.toggle('paid', paid);
  if (paid) { b.title += ', Premium'; b.setAttribute('aria-label', `${t('account')}: ${user.name}, Premium`); }
  if (user) b.replaceChildren(initial(), el('span', {}, user.name.trim().split(/\s+/)[0]));
  else {
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c.6-4.500 3.700-7 8-7s7.400 2.500 8 7"/></svg>';
    b.append(el('span', {}, t('signIn')));
  }
}
const initial = () => el('b', { className: hasPaid() ? 'paid' : '' }, user.name.trim()[0].toUpperCase());
/** Someone who really pays, not a copy on one's own computer, where everything is open. */
const hasPaid = () => premium.active && (premium.offered || inStore);
const longDay = ms => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long', year: 'numeric' }).format(ms);
/** Who is signed in, what they have and until when. */
function profile() {
  const row = (name, value, note) => el('div', {}, el('dt', {}, name), el('dd', {}, value, note ? el('small', {}, note) : null));
  const { price, until, ending } = premium;
  const plan = !hasPaid() ? t('planFree') : premium.gift ? t('planGift') : price ? `${money(price.amount, price.currency)} ${t(price.interval === 'year' ? 'perYear' : 'perMonth')}` : 'Premium';
  return [
    el('header', { className: 'who' }, initial(), el('div', {}, el('h2', {}, user.name), hasPaid() ? el('span', { className: 'paidTag' }, 'Premium') : null)),
    el('dl', { className: 'mine' },
      premium.offered ? row(t('planLabel'), plan, hasPaid() && until ? t(ending ? 'planEnds' : 'planRenews', { d: longDay(until) }) : null) : null,
      row(t('savedLabel'), String(saved.length), t(user.drive ? 'savedDrive' : 'savedHere')),
      session ? row(t('signedUntil'), longDay(session.until)) : null),
  ];
}
/** What signing in is good for, before the button that does it. */
function signInIntro() {
  return [
    el('header', { className: 'signHead' }, el('img', { src: 'logo.svg?2', alt: '', width: 52, height: 52 }), el('h2', { id: 'accountTitle' }, t('loginTitle')), el('p', {}, t('loginText'))),
    el('ul', { className: 'gains' }, ...[1, 2, 3, 4].map(n => el('li', {}, t('gain' + n)))),
  ];
}
/** On a phone the bar has no room for the language, so it is chosen here. */
function langRow() {
  const box = el('div', { className: 'langRow' }, ...langChoices('radio'));
  box.setAttribute('role', 'radiogroup'); box.setAttribute('aria-label', t('language'));
  return box;
}
function openAccount() {
  $('account').setAttribute('aria-label', t(user ? 'account' : 'signIn'));
  const shut = el('button', { type: 'button', className: 'shut', onclick: () => $('account').close() }, '×');
  shut.setAttribute('aria-label', t('close'));
  $('account').replaceChildren(
    shut,
    ...(user ? profile() : signInIntro()),
    ...(user ? [el('p', {}, t(user.drive ? 'accountHint' : 'signInHint'))] : []),
    ...(user ? [
      ...(premium.offered && !premium.gift ? [el('button', { type: 'button', className: 'button', onclick: () => { $('account').close(); openPremium(); } }, t(premium.active ? 'premiumManage' : 'premiumSee'))] : []),
      ...(user.drive ? [] : [el('button', { type: 'button', className: 'google', onclick: useDrive }, googleMark(), el('span', {}, t('useDrive')))]),
      el('button', { type: 'button', className: 'link', onclick: signOut }, t('signOut')),
      ...(user.drive ? [el('button', { type: 'button', className: 'link', onclick: forget }, t('forget'))] : saved.length ? [el('button', { type: 'button', className: 'link', onclick: clearLocalPlans }, t('clearLocalPlans'))] : []),
    ] : [
      el('div', { id: 'googleButton' }, el('button', { type: 'button', className: 'google', onclick: showGoogleButton }, googleMark(), el('span', {}, t('withGoogle')))),
      el('p', { className: 'small' }, t('googleCookies')),
      ...(inStore ? [reviewEntry()] : []),
    ]),
    ...(phone.matches ? [langRow()] : []),
    el('p', { className: 'small legal' }, ...(TERMS ? ['terms', 'privacy'] : ['privacy']).map(k => el('a', { href: `${k}.html#${lang}`, target: '_blank', rel: 'noopener' }, t(k)))));
  if (!$('account').open) $('account').showModal();
  if (!user && consent.get() === 'all') showGoogleButton();
}
/** Google Play checks the app without a Google account of its own, so it gets a code. The server decides whether it is right (REVIEW_CODE). */
function reviewEntry() {
  const code = el('input', { type: 'password', id: 'reviewCode', autocomplete: 'off', maxLength: 200, required: true });
  const form = el('form', { className: 'review', hidden: true, onsubmit(e) { e.preventDefault(); signIn({ code: code.value }); } },
    el('label', { htmlFor: 'reviewCode' }, t('reviewCode')), code, el('button', { type: 'submit', className: 'button' }, t('signIn')));
  const more = el('button', { type: 'button', className: 'link', onclick() { more.hidden = true; form.hidden = false; code.focus(); } }, t('review'));
  return el('div', {}, more, form);
}
function googleMark() {
  const box = el('span', { 'aria-hidden': 'true' });
  box.innerHTML = '<svg viewBox="0 0 48 48" width="20" height="20"><path fill="#EA4335" d="M24 9.500c3.540 0 6.710 1.220 9.210 3.600l6.850-6.850C35.900 2.380 30.470 0 24 0 14.620 0 6.510 5.380 2.560 13.220l7.980 6.190C12.430 13.720 17.740 9.500 24 9.500z"/><path fill="#4285F4" d="M46.980 24.550c0-1.570-.15-3.090-.38-4.550H24v9.020h12.940c-.58 2.960-2.260 5.480-4.780 7.180l7.730 6c4.510-4.180 7.090-10.360 7.090-17.650z"/><path fill="#FBBC05" d="M10.530 28.590c-.48-1.450-.76-2.990-.76-4.590s.27-3.140.76-4.590l-7.980-6.190C.92 16.460 0 20.120 0 24c0 3.880.92 7.540 2.560 10.780l7.970-6.190z"/><path fill="#34A853" d="M24 48c6.480 0 11.930-2.130 15.890-5.810l-7.730-6c-2.150 1.450-4.920 2.300-8.160 2.300-6.260 0-11.570-4.220-13.470-9.910l-7.980 6.190C6.510 42.620 14.620 48 24 48z"/></svg>';
  return box;
}
/** Back from Stripe: our server looks at the payment itself, because Stripe's search needs a moment to know about it. */
async function afterPaying(paid) {
  try {
    if (!(await send('confirm', { session: paid })).active) throw new Error('not paid');
    await loadPremium(); toast(t('premiumThanks'));
  } catch { toast(t('payUnknown')); }
}
if (/^cs_\w+$/.test(params.get('premium') ?? '')) {
  history.replaceState(null, '', location.pathname);
  if (session) afterPaying(params.get('premium'));
}
for (const id of ['premium', 'meet', 'plansFull', 'importPlans']) $(id).addEventListener('click', e => { if (e.target === $(id)) $(id).close(); });
for (const id of ['accountButton', 'miniAccount']) $(id).addEventListener('click', () => askLogin());
$('account').addEventListener('click', e => { if (e.target === $('account')) $('account').close(); });
$('cookieYes').addEventListener('click', () => answerConsent(true));
$('cookieNo').addEventListener('click', () => answerConsent(false));
$('cookieChange').addEventListener('click', () => askConsent());
document.addEventListener('lang-changed', () => { accountButton(); cookieTexts(); if ($('account').open) openAccount(); });
// Saving, removing and opening the saved trips are clicks, so Google may renew the pass then.
document.addEventListener('trips-changed', e => {
  if (e.detail) gone[e.detail] = Date.now();
  saveGone();
  sync().catch(() => toast(t('syncFailed')));
});
for (const id of ['savedButton', 'miniSaved']) $(id).addEventListener('click', () => { if (showSaved) sync().catch(() => toast(t('syncFailed'))); });
if (guest()) { user = null; timePop(); }

accountButton();
if (newcomer) openHello(() => { if (!consent.get()) askConsent(); }); else if (!consent.get()) askConsent(); else if (user?.drive) loadGoogle().then(() => (fresh() ? sync() : null)).catch(() => {});
