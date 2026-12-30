'use strict';

/*
 * Cookie choice, signing in and the account. Two ways in, and both end with the price server's own pass (Members.cs):
 * Google proves who someone is, or our own accounts do (web/accounts.js: e-mail with a password, Facebook, Microsoft).
 * Trips of our own accounts are kept in the account. People with Google may let the page keep them in their Google Drive.
 * Nothing is loaded from Google Sign-In before consent.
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
  if (!all && user && !user.own) signOut();
  if (all) loadGoogle().catch(() => {});
  const then = afterConsent; afterConsent = null;
  if (all) then?.();
}
function cookieTexts() {
  $('cookieText').textContent = t('cookieText');
  $('cookieYes').textContent = t('cookieYes'); $('cookieNo').textContent = t('cookieNo');
}

/* ---------- Google ---------- */
let user = store.get('ss6-user', null);      // { name, drive }: drive is true once they let trips be kept there. Our own accounts: { name, own, email, by }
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
/** Where the trips are kept besides this browser: read() gives { ref, data }, write(ref, text) puts them back. */
const inDrive = {
  async read() { const id = await findFile(); return { ref: id, data: id ? await (await askGoogle(`${drive}/${id}?alt=media`)).json().catch(() => ({})) : {} }; },
  async write(id, body) {
    if (id) return askGoogle(`${upload}/${id}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify({ name: FILE, parents: ['appDataFolder'] })], { type: 'application/json' }));
    form.append('file', new Blob([body], { type: 'application/json' }));
    return askGoogle(`${upload}?uploadType=multipart`, { method: 'POST', body: form });
  },
};
const inAccount = {
  async read() { const r = await own('plans'); return { ref: r.rev, data: r.plans }; },
  // Another device was faster: read its trips and join them once more.
  async write(rev, body) { try { await own('keep', { rev, plans: JSON.parse(body) }); } catch (e) { if (e.message !== 'old') throw e; syncAgain = true; } },
};
const keptAway = () => !!(user?.drive || user?.own);
let syncing = null, syncAgain = false;
function sync() {
  if (!keptAway() || !planKey) return Promise.resolve();
  if (syncing) { syncAgain = true; return syncing; }
  const syncKey = planKey, place = user.own ? inAccount : inDrive;
  return syncing = (async () => {
    do {
      syncAgain = false;
      const { ref, data: theirs } = await place.read();
      if (!user || planKey !== syncKey) return;
      const all = merge({ saved, gone }, { saved: Array.isArray(theirs.saved) ? theirs.saved : [], gone: theirs.gone ?? {} });
      saved = all.saved; gone = all.gone;
      savePlans(); saveGone();
      const body = JSON.stringify(all);
      if (body !== JSON.stringify({ saved: theirs.saved, gone: theirs.gone })) await place.write(ref, body);
      if (planKey === syncKey) render();
    } while (syncAgain && keptAway() && planKey === syncKey);
  })().finally(() => { syncing = null; });
}
const syncTrouble = () => toast(t(user?.own ? 'acSyncFailed' : 'syncFailed'));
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
    if (keptAway()) sync().catch(syncTrouble);
  };
  box.replaceChildren(
    el('h2', { id: 'importPlansTitle' }, t('importPlansTitle')),
    el('p', {}, t('importPlansHint', { n: guestSaved.length })),
    el('button', { type: 'button', className: 'button', onclick: () => finish(true) }, t('importCopy')),
    el('button', { type: 'button', className: 'link', onclick: () => finish(false) }, t('importSeparate')));
  if (!box.open) box.showModal();
}
async function signIn({ credential, code, own: mine, quiet }) {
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
    user = mine ? { ...mine, own: true } : { name: name || 'Google' }; store.set('ss6-user', user);
    loadPlansBucket(activeKey());
  } catch (e) { if (mine) throw e; return toast(t('signInFailed')); }
  if (mine) sync().catch(syncTrouble);
  if (quiet) { accountButton(); timePop(); render(); return; }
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
  const away = keptAway(), end = safe => { pass = null; sessionStorage.removeItem('ss6-pass'); $('account').close(); dropSession(safe); };
  if (!user?.own) return end(away);
  // The copy here goes only when the account really has everything.
  sync().then(() => true, () => false).then(async safe => { await own('out').catch(() => {}); end(safe); });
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
    el('header', { className: 'who' }, initial(), el('div', {}, el('h2', { id: 'accountTitle' }, user.name), hasPaid() ? el('span', { className: 'paidTag' }, 'Premium') : null)),
    el('dl', { className: 'mine' },
      user.own && user.email ? row(t('acEmail'), user.email) : null,
      user.own ? row(t('acBy'), WAYS[user.by] ?? t('acPassword')) : null,
      premium.offered ? row(t('planLabel'), plan, hasPaid() && until ? t(ending ? 'planEnds' : 'planRenews', { d: longDay(until) }) : null) : null,
      row(t('savedLabel'), String(saved.length), t(user.own ? 'savedAccount' : user.drive ? 'savedDrive' : 'savedHere')),
      session && !user.own ? row(t('signedUntil'), longDay(session.until)) : null),
  ];
}
/** What signing in is good for, before the button that does it. */
function signInIntro() {
  return [
    el('header', { className: 'signHead' }, el('img', { src: 'logo.svg?2', alt: '', width: 52, height: 52 }), el('h2', { id: 'accountTitle' }, t('loginTitle')), el('p', {}, t('loginText'))),
  ];
}
/** On a phone the bar has no room for the language, so it is chosen here. */
function langRow() {
  const box = el('div', { className: 'langRow' }, ...langChoices('radio'));
  box.setAttribute('role', 'radiogroup'); box.setAttribute('aria-label', t('language'));
  return box;
}
function openAccount(mode = 'login') {
  $('account').setAttribute('aria-label', t(user ? 'account' : 'signIn'));
  const shut = el('button', { type: 'button', className: 'shut', onclick: () => $('account').close() }, '×');
  shut.setAttribute('aria-label', t('close'));
  $('account').replaceChildren(
    shut,
    ...(user ? profile() : signInIntro()),
    ...(user && !user.own ? [el('p', {}, t(user.drive ? 'accountHint' : 'signInHint'))] : []),
    ...(user ? [
      ...(premium.offered && !premium.gift ? [el('button', { type: 'button', className: 'button', onclick: () => { $('account').close(); openPremium(); } }, t(premium.active ? 'premiumManage' : 'premiumSee'))] : []),
      ...(user.own ? [manage()] : user.drive ? [] : [el('button', { type: 'button', className: 'google', onclick: useDrive }, googleMark(), el('span', {}, t('useDrive')))]),
      el('button', { type: 'button', className: 'link', onclick: signOut }, t('signOut')),
      ...(user.own ? [] : user.drive ? [el('button', { type: 'button', className: 'link', onclick: forget }, t('forget'))] : saved.length ? [el('button', { type: 'button', className: 'link', onclick: clearLocalPlans }, t('clearLocalPlans'))] : []),
    ] : [
      el('div', { id: 'ownSign' }),
      el('div', { id: 'googleButton' }, el('button', { type: 'button', className: 'google', onclick: showGoogleButton }, googleMark(), el('span', {}, t('withGoogle')))),
      el('div', { id: 'otherWays' }),
      ...(inStore ? [reviewEntry()] : []),
    ]),
    ...(phone.matches ? [langRow()] : []),
    el('p', { className: 'small legal' }, ...(TERMS ? ['terms', 'privacy'] : ['privacy']).map(k => el('a', { href: `${k}.html#${lang}`, target: '_blank', rel: 'noopener' }, t(k)))));
  if (!$('account').open) $('account').showModal();
  if (!user && consent.get() === 'all') showGoogleButton();
  if (!user) ownWays(mode);
}
/* ---------- Our own accounts ---------- */
const WAYS = { facebook: 'Facebook', microsoft: 'Microsoft' };
let ways = null, signMode = 'login', typedEmail = '';
/** What this website offers besides Google. The backup pages and a computer without the accounts offer nothing. */
const askWays = () => ways ??= fetch('/api/account/options').then(r => (r.ok ? r.json() : {})).then(w => (w.open && (!inStore || w.store) ? w : {})).catch(() => { ways = null; return {}; });
async function own(path, body = {}) {
  const r = await fetch('/api/account/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null), answer = await r?.json().catch(() => null);
  if (!r?.ok) throw new Error(answer?.error ?? 'net');
  return answer;
}
/** The password never leaves the browser. Only what comes out of 600 000 rounds does. */
async function stretch(email, password) {
  const enc = new TextEncoder(), raw = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('socialstrats:' + email.trim().toLowerCase()), iterations: 6e5 }, raw, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const TROUBLE = { taken: 'acTaken', wrong: 'acWrong', email: 'acEmailBad', short: 'acShort', many: 'acMany', link: 'acLinkOld', code: 'acCodeWrong', old_: 'acOldWrong', name: 'acNameBad' };
const linkTo = (key, go) => el('button', { type: 'button', className: 'link', onclick: go }, t(key));
/** One field with its label. A password can be looked at. */
function field(key, props, hint) {
  const input = el('input', { required: true, ...props }), secret = props.type === 'password';
  const eye = secret ? el('button', { type: 'button', className: 'eye', onclick() { const show = input.type === 'password'; input.type = show ? 'text' : 'password'; eye.textContent = t(show ? 'acHide' : 'acShow'); } }, t('acShow')) : null;
  return [input, el('div', { className: 'field' }, el('label', {}, el('span', {}, t(key), hint ? el('small', {}, t(hint)) : null), input), eye)];
}
/** A form that says what is wrong next to its button. act() throws an Error with a key of TROUBLE. */
function ownForm(rows, key, act) {
  const no = el('p', { className: 'wrong', role: 'alert', hidden: true }), go = el('button', { type: 'submit', className: 'button' }, t(key));
  return el('form', { className: 'own', noValidate: true, async onsubmit(e) {
    e.preventDefault(); no.hidden = true; go.disabled = true; go.textContent = t('loading');
    try { await act(); } catch (x) { no.textContent = t(TROUBLE[x.message] ?? 'acFail'); no.hidden = false; }
    go.disabled = false; go.textContent = t(key);
  } }, ...rows, no, go);
}
const checkEmail = input => { if (!input.value.trim() || !input.checkValidity()) { input.focus(); throw new Error('email'); } return input.value.trim(); };
const checkNew = input => { if (input.value.length < 8) { input.focus(); throw new Error('short'); } return input.value; };
/** Signed in with us: now get the price server's pass. */
async function enter(who, quiet = false) { const { credential } = await own('proof'); await signIn({ credential, own: who, quiet }); }
async function ownWays(mode) {
  const w = await askWays(), box = $('ownSign'), more = $('otherWays');
  if (!w.open || !box || user) return;
  signMode = mode;
  const link = mode === 'link' ? resetLink : null, fresh = mode !== 'login';
  const [email, emailRow] = field('acEmail', { type: 'email', name: 'email', autocomplete: 'username', inputMode: 'email', maxLength: 254, value: typedEmail });
  const [password, passwordRow] = field(mode === 'login' || mode === 'join' ? 'acPassword' : 'acNew', { type: 'password', name: 'password', autocomplete: fresh ? 'new-password' : 'current-password' }, fresh ? 'acLength' : null);
  const [code, codeRow] = field('acCode', { type: 'text', autocomplete: 'off', spellcheck: false }, 'acCodeHint');
  email.addEventListener('input', () => { typedEmail = email.value; });
  const to = (key, m) => linkTo(key, () => ownWays(m));
  let form;
  if (mode === 'forgot') form = ownForm([el('p', {}, t('acForgotText')), emailRow], 'acSend', async () => {
    await own('forgot', { email: checkEmail(email), lang }); box.replaceChildren(el('p', { className: 'told', role: 'status' }, t('acSent', { x: email.value.trim() })), el('div', { className: 'others' }, to('acBack', 'login')));
  });
  else form = ownForm([emailRow, ...(mode === 'reset' ? [codeRow] : []), passwordRow], { login: 'signIn', join: 'acJoin' }[mode] ?? 'acReset', async () => {
    const address = checkEmail(email); if (fresh) checkNew(password); else if (!password.value) { password.focus(); throw new Error('wrong'); }
    const r = await own(mode === 'link' ? 'reset' : mode, { email: address, key: await stretch(address, password.value), ...(mode === 'reset' ? { code: code.value } : link ? { link } : {}) }).catch(e => { throw new Error(mode === 'reset' && e.message === 'wrong' ? 'code' : e.message); });
    resetLink = null;
    if (r.code && !w.mail) await showCode(r.code);
    await enter(r.user);
  });
  const others = mode === 'login' ? [to('acForgot', w.mail ? 'forgot' : 'reset'), to('acNoAccount', 'join')] : [...(mode === 'forgot' ? [to('acHaveCode', 'reset')] : []), to('acHave', 'login')];
  box.replaceChildren(form, el('div', { className: 'others' }, ...others), el('p', { className: 'or' }, t('acOr')));
  const plain = mode === 'login' || mode === 'join';
  for (const node of [$('googleButton'), more, box.querySelector('.or')]) node.hidden = !plain;
  more.replaceChildren(...Object.keys(WAYS).filter(k => w[k]).map(k => el('button', { type: 'button', className: 'google', onclick() { location.href = '/api/account/go/' + k; } }, el('span', {}, wayMark(k)), el('span', {}, t('acWith', { x: WAYS[k] })))));
}
/** Until we can send e-mails, this code is the only way back after a forgotten password. */
function showCode(code) {
  return new Promise(done => {
    const shell = $('account'), stay = e => e.preventDefault(); shell.addEventListener('cancel', stay); shell.classList.add('mustRead');
    shell.replaceChildren(el('h2', {}, t('acKeep')), el('p', {}, t('acKeepText')), el('p', { className: 'rescue' }, code),
      el('button', { type: 'button', className: 'button quiet', onclick: () => navigator.clipboard.writeText(code).then(() => toast(t('acCopied')), () => {}) }, t('acCopy')),
      el('button', { type: 'button', className: 'button', onclick(e) { e.target.disabled = true; e.target.textContent = t('loading'); shell.removeEventListener('cancel', stay); shell.classList.remove('mustRead'); done(); } }, t('acKept')));
  });
}
/** Changing and ending an account of ours. */
function manage() {
  const box = el('div', { id: 'manage' }), show = (...nodes) => box.replaceChildren(...nodes), back = () => el('div', { className: 'others' }, linkTo('acBack', list));
  const save = who => { user = { ...user, ...who }; store.set('ss6-user', user); accountButton(); openAccount(); toast(t('acSaved')); };
  const sure = x => { throw new Error(x.message === 'wrong' ? 'old_' : x.message); };
  function name() { const [input, row] = field('acName', { type: 'text', autocomplete: 'nickname', maxLength: 60, value: user.name }); show(ownForm([row], 'acSave', async () => { if (!input.value.trim()) throw new Error('name'); save((await own('name', { name: input.value })).user); }), back()); }
  function secret(change) {                                   // 'email' or 'password'. The password's fingerprint depends on the e-mail, so both need it.
    const [now, nowRow] = field(change === 'email' ? 'acPassword' : 'acOld', { type: 'password', autocomplete: 'current-password' }), [next, nextRow] = change === 'email' ? field('acNewEmail', { type: 'email', autocomplete: 'email', inputMode: 'email', maxLength: 254 }) : field('acNew', { type: 'password', autocomplete: 'new-password' }, 'acLength');
    show(ownForm([el('input', { type: 'email', autocomplete: 'username', value: user.email, hidden: true }), ...(change === 'email' ? [nextRow, nowRow] : [nowRow, nextRow])], 'acSave', async () => {
      const email = change === 'email' ? checkEmail(next) : user.email, password = change === 'email' ? now.value : checkNew(next); if (!now.value) { now.focus(); throw new Error('old_'); }
      const r = await own(change, { ...(change === 'email' ? { email } : {}), old: await stretch(user.email, now.value), key: await stretch(email, password) }).catch(sure);
      if (r.code && !(await askWays()).mail) await showCode(r.code);
      save(r.user);
    }), back());
  }
  function end() {
    if (hasPaid() && !premium.gift) return show(el('p', {}, t('acEndPaid')), back());
    show(el('p', {}, t('acEndText')), ownForm([], 'acEndSure', async () => { await own('delete', { sure: true }); $('account').close(); dropSession(true); toast(t('acEnded')); }), back()); box.querySelector('.button').classList.add('danger');
  }
  const list = () => show(el('div', { className: 'others' }, linkTo('acChangeName', name), ...(user.by === 'password' ? [linkTo('acChangeEmail', () => secret('email')), linkTo('acChangePassword', () => secret('password'))] : []),
    linkTo('acOutAll', async () => { try { await sync(); await own('out', { all: true }); $('account').close(); dropSession(true); toast(t('acOutAllDone')); } catch { toast(t('acFail')); } }), linkTo('acEnd', end)));
  list();
  return box;
}
let resetLink = null;
/** After a visit to Facebook or Microsoft, after a link from an e-mail, and to renew the pass of somebody still signed in. */
async function comeBack() {
  const signed = params.get('signed'), link = params.get('reset');
  if (signed || link) history.replaceState(null, '', location.pathname);
  if (link && /^[\w-]{43}$/.test(link)) { resetLink = link; return openAccount('link'); }
  if (signed === 'fail') return toast(t('acFail'));
  if (signed !== '1' && !wasOwn) return;
  try {
    const { user: who } = await own('who');
    if (!who) { if (wasOwn && user?.own) dropSession(true); return; }
    if (signed === '1') return await enter(who);
    if (guest() || session.until < Date.now() + 7 * 864e5) return await enter(who, true);
    user = { ...who, own: true }; store.set('ss6-user', user); accountButton(); await sync();
  } catch { if (signed) toast(t('acFail')); }
}
function wayMark(k) {
  const box = el('span', { 'aria-hidden': 'true' });
  box.innerHTML = k === 'facebook' ? '<svg viewBox="0 0 24 24" width="20" height="20"><circle cx="12" cy="12" r="12" fill="#1877F2"/><path fill="#fff" d="M16.670 15.470l.53-3.470h-3.330V9.750c0-.95.47-1.880 1.960-1.880h1.510V4.920s-1.370-.24-2.690-.24c-2.740 0-4.530 1.660-4.530 4.670V12H7.080v3.470h3.040v8.390a12.100 12.100 0 0 0 3.750 0v-8.390z"/></svg>'
    : '<svg viewBox="0 0 21 21" width="20" height="20"><path fill="#f25022" d="M0 0h10v10H0z"/><path fill="#7fba00" d="M11 0h10v10H11z"/><path fill="#00a4ef" d="M0 11h10v10H0z"/><path fill="#ffb900" d="M11 11h10v10H11z"/></svg>';
  return box;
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
$('account').addEventListener('click', e => { if (e.target === $('account') && !$('account').classList.contains('mustRead')) $('account').close(); });
$('cookieYes').addEventListener('click', () => answerConsent(true));
$('cookieNo').addEventListener('click', () => answerConsent(false));
$('cookieChange').addEventListener('click', () => askConsent());
document.addEventListener('lang-changed', () => { accountButton(); cookieTexts(); if ($('account').open) openAccount(signMode); });
// Saving, removing and opening the saved trips are clicks, so Google may renew the pass then.
document.addEventListener('trips-changed', e => {
  if (e.detail) gone[e.detail] = Date.now();
  saveGone();
  sync().catch(syncTrouble);
});
for (const id of ['savedButton', 'miniSaved']) $(id).addEventListener('click', () => { if (showSaved) sync().catch(syncTrouble); });
const wasOwn = !!user?.own;
if (guest()) { user = null; timePop(); }
comeBack();

accountButton();
if (newcomer) openHello(() => { if (!consent.get()) askConsent(); }); else if (!consent.get()) askConsent(); else if (user?.drive) loadGoogle().then(() => (fresh() ? sync() : null)).catch(() => {});
