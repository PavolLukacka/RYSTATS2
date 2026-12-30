// Tries our own accounts on your own computer, as a visitor and as an attacker. See README.md. Never point it at the live site.
const [A = 'http://127.0.0.1:8812', P = 'http://127.0.0.1:5391', SITE = 'https://socialstrats.com', MAIL = 'http://127.0.0.1:8811'] = process.argv.slice(2);
let bad = 0, n = Date.now() % 1e6; const ok = (name, got, want = true) => { const p = JSON.stringify(got) === JSON.stringify(want); if (!p) bad++; console.log(p ? 'pass' : 'FAIL', name, p ? '' : JSON.stringify(got)); };
const ip = () => `10.${(++n >> 16) % 250}.${(n >> 8) % 250}.${n % 250}`, k = c => c.repeat(43), mail = x => `${x}${process.pid}-${n}@example.com`;
async function call(path, body = {}, { cookie = '', from = ip(), origin = SITE, method = 'POST', type = 'application/json' } = {}) {
  const r = await fetch(`${A}/api/account/${path}`, { method, redirect: 'manual', headers: { 'CF-Connecting-IP': from, ...(origin ? { Origin: origin } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(method === 'POST' ? { 'Content-Type': type } : {}) }, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined });
  const set = r.headers.getSetCookie(), text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { /* a redirect */ }
  return { s: r.status, j, set, to: r.headers.get('Location'), cookie: set.map(c => c.split(';')[0]).filter(c => !c.endsWith('=')).join('; ') };
}
const session = async credential => { const r = await fetch(P + '/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip() }, body: JSON.stringify({ credential }) }); return { s: r.status, j: await r.json().catch(() => null) }; };
const sub = token => JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).sub;

const e1 = mail('jana'), j1 = await call('join', { email: ' ' + e1.toUpperCase(), key: k('a') });
ok('joining works', [j1.s, j1.j.user.email, j1.j.user.by, /^(\w{5}-){3}\w{5}$/.test(j1.j.code)], [200, e1, 'password', true]);
ok('the cookie is locked away', /__Host-ss=.*HttpOnly; Secure; SameSite=Lax/.test(j1.set[0]));
ok('the same address again', (await call('join', { email: e1, key: k('b') })).j.error, 'taken');
for (const [name, b] of Object.entries({ 'no @': { email: 'x', key: k('a') }, 'html in address': { email: '<b>@example.com', key: k('a') }, 'plain password': { email: mail('x'), key: 'password' }, 'no body': {} })) ok('joining refused: ' + name, (await call('join', b)).s, 400);
ok('wrong password', (await call('login', { email: e1, key: k('b') })).s, 401); ok('unknown address looks the same', (await call('login', { email: mail('nobody'), key: k('b') })).j, { error: 'wrong' });
const d2 = await call('login', { email: e1, key: k('a') }); ok('signing in on a second device', d2.s, 200);
ok('who', (await call('who', {}, { cookie: d2.cookie })).j.user.email, e1); ok('who without a cookie', (await call('who')).j.user, null);

const proof = (await call('proof', {}, { cookie: d2.cookie })).j.credential, s1 = await session(proof);
ok('the price server takes the proof', s1.s, 200); const pass = s1.j.token; ok('the pass holds only a code', /^[A-F0-9]{24}$/.test(sub(pass)));
ok('both devices are one person', sub((await session((await call('proof', {}, { cookie: j1.cookie })).j.credential)).j.token) === sub(pass));
ok('the pass opens locked prices', (await fetch(`${P}/api/calendar?from=BTS&to=STN&month=2027-03&airlines=XX`, { headers: { Authorization: 'Bearer ' + pass } })).status !== 401);
const [h, b, g] = proof.split('.'), pay = JSON.parse(Buffer.from(b, 'base64url')), enc = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const evil = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']), sign = async t => `${t}.${Buffer.from(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, evil.privateKey, Buffer.from(t))).toString('base64url')}`;
for (const [name, t] of Object.entries({ 'another person': `${h}.${enc({ ...pay, sub: 'x' })}.${g}`, 'no signature': `${enc({ alg: 'none' })}.${b}.`, 'signed by somebody else': await sign(`${h}.${b}`), 'another issuer': await sign(`${h}.${enc({ ...pay, iss: 'https://accounts.google.com' })}`), 'our own pass': pass, garbage: 'x.y.z' })) ok('proof refused: ' + name, (await session(t)).s, 401);

ok('other website', (await call('who', {}, { cookie: d2.cookie, origin: 'https://evil.example' })).s, 403); ok('no origin', (await call('who', {}, { cookie: d2.cookie, origin: '' })).s, 403); ok('form instead of JSON', (await call('login', 'a=1', { type: 'text/plain' })).s, 403);
const c = { cookie: d2.cookie }, trips = { saved: [{ id: 1, note: 'Rím' }], gone: {} };
ok('trips start empty', (await call('plans', {}, c)).j, { plans: {}, rev: 0 }); ok('trips are kept', (await call('keep', { rev: 0, plans: trips }, c)).j, { rev: 1 }); ok('a late device must read first', (await call('keep', { rev: 0, plans: trips }, c)).j.error, 'old');
ok('the other device sees them', (await call('plans', {}, { cookie: j1.cookie })).j.plans, trips); ok('odd trips refused', (await call('keep', { rev: 1, plans: [1] }, c)).s, 400); ok('too much', (await call('keep', { rev: 1, plans: { saved: ['x'.repeat(3e5)], gone: {} } }, c)).s, 413);
ok('name without tags', (await call('name', { name: ' <i>Jana ' }, c)).j.user.name, 'iJana');

ok('password change needs the old one', (await call('password', { key: k('c'), old: k('z') }, c)).s, 401);
const p1 = await call('password', { key: k('c'), old: k('a') }, c); ok('password changed', p1.s, 200); ok('other devices are out', (await call('who', {}, { cookie: j1.cookie })).j.user, null); ok('this one stays', (await call('who', {}, c)).j.user.email, e1);
ok('old password is dead', (await call('login', { email: e1, key: k('a') })).s, 401); ok('old recovery code is dead', (await call('reset', { email: e1, key: k('d'), code: j1.j.code })).s, 401);
const r1 = await call('reset', { email: e1, key: k('d'), code: p1.j.code.toLowerCase().replaceAll('-', ' ') }); ok('recovery code works', r1.s, 200); ok('and only once', (await call('reset', { email: e1, key: k('d'), code: p1.j.code })).s, 401);
const other = await call('join', { email: mail('peter'), key: k('p') }), c2 = { cookie: r1.cookie }, e2 = mail('nova');
ok('e-mail of somebody else', (await call('email', { email: other.j.user.email, key: k('d'), old: k('d') }, c2)).j.error, 'taken'); ok('e-mail changed', (await call('email', { email: e2, key: k('e'), old: k('d') }, c2)).j.user.email, e2); ok('new e-mail signs in', (await call('login', { email: e2, key: k('e') })).s, 200); ok('old e-mail does not', (await call('login', { email: e1, key: k('d') })).s, 401);

const opt = (await call('options', {}, { method: 'GET' })).j;
if (opt.mail) {
  ok('forgotten password', (await call('forgot', { email: e2, lang: 'sk' })).j, { ok: true }); const m = await (await fetch(MAIL + '/last')).json(), link = m.text.match(/reset=([\w-]{43})/)[1]; ok('the letter goes to the owner', m.to, [e2]);
  ok('unknown address gets the same answer', (await call('forgot', { email: mail('nobody') })).j, { ok: true }); ok('the link is only for its owner', (await call('reset', { email: other.j.user.email, key: k('f'), link })).s, 401);
  ok('the link works', (await call('reset', { email: e2, key: k('f'), link })).s, 200); ok('and only once', (await call('reset', { email: e2, key: k('g'), link })).s, 401);
} else ok('no letters without the service', (await call('forgot', { email: e2 })).s, 404);

const get = { method: 'GET', origin: '' };
for (const w of ['facebook', 'microsoft']) if (opt[w]) {
  const g1 = await call('go/' + w, {}, get), state = new URL(g1.to).searchParams.get('state'), q = c => `back/${w}?code=${c}&state=${state}`, cc = { ...get, cookie: g1.cookie };
  const b1 = await call(q('good'), {}, cc), me = await call('who', {}, { cookie: b1.cookie }); ok(w + ' signs in', [b1.to, me.j.user?.by], [SITE + '/?signed=1', w]); console.log('     ', JSON.stringify(me.j.user));
  ok(w + ': foreign state', (await call(`back/${w}?code=good&state=x`, {}, cc)).to, SITE + '/?signed=fail'); ok(w + ': no cookie', (await call(q('good'), {}, get)).to, SITE + '/?signed=fail'); ok(w + ': bad code', (await call(q('bad'), {}, cc)).to, SITE + '/?signed=fail'); ok(w + ': said no', (await call(`back/${w}?error=access_denied`, {}, cc)).to, SITE + '/?signed=no');
  if (w === 'microsoft') ok('microsoft: made for another app', (await call(q('foreign'), {}, cc)).to, SITE + '/?signed=fail');
  const again = await call(q('good'), {}, cc); ok(w + ': the same person next time', sub((await session((await call('proof', {}, { cookie: again.cookie })).j.credential)).j.token) === sub((await session((await call('proof', {}, { cookie: b1.cookie })).j.credential)).j.token));
}
const l = await call('login', { email: e2, key: opt.mail ? k('f') : k('e') }), cl = { cookie: l.cookie };
ok('deleting needs a yes', (await call('delete', {}, cl)).s, 400); ok('sign out everywhere', (await call('out', { all: true }, cl)).s, 200); ok('and it is so', (await call('who', {}, cl)).j.user, null);
const l2 = await call('login', { email: e2, key: opt.mail ? k('f') : k('e') }); ok('deleted', (await call('delete', { sure: true }, { cookie: l2.cookie })).s, 200); ok('nobody is left', (await call('login', { email: e2, key: opt.mail ? k('f') : k('e') })).s, 401);
const from = ip(), got = []; for (let i = 0; i < 14; i++) got.push((await call('login', { email: other.j.user.email, key: k('x') }, { from })).s); ok('guessing is stopped', got.filter(s => s === 429).length, 4); ok('the owner still gets in from home', (await call('login', { email: other.j.user.email, key: k('p') })).s, 200);
const many = []; for (let i = 0; i < 13; i++) many.push((await call('join', { email: mail('robot' + i), key: k('r') }, { from })).s); ok('making many accounts is stopped', many.filter(s => s === 429).length, 3);
console.log('\nfailed:', bad); process.exit(bad ? 1 : 0);
