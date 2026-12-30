// Accounts of SocialStrats: an e-mail with a password, Facebook or Microsoft. (Google goes straight to the price server.)
// The browser stretches the password (PBKDF2) and sends only the result, and we keep only a keyed fingerprint of that.
// The price server learns nothing but a signed proof with the account's number and name. It checks it with the public key at /api/account/keys.
import { DurableObject } from 'cloudflare:workers';
const MIN = 6e4, HOUR = 36e5, DAY = 864e5, SESSION = 180 * DAY, COOKIE = '__Host-ss', STEP = '__Host-ss-step', PLANS = 200_000;
const enc = new TextEncoder(), b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = n => b64(crypto.getRandomValues(new Uint8Array(n))), hash = async x => b64(await crypto.subtle.digest('SHA-256', enc.encode(x)));
const ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ', newCode = () => [...crypto.getRandomValues(new Uint8Array(20))].map((x, i) => (i && i % 5 === 0 ? '-' : '') + ABC[x % 32]).join('');
const plainCode = x => String(x ?? '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '').slice(0, 40);

/** One object holds all accounts, so two devices can never disagree about who somebody is. */
export class Accounts extends DurableObject {
  constructor(state, env) {
    super(state, env); this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE, pw TEXT, code TEXT, outer_ TEXT UNIQUE, mail TEXT, name TEXT, made INTEGER, plans TEXT DEFAULT '{}', rev INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user TEXT NOT NULL, seen INTEGER);
      CREATE TABLE IF NOT EXISTS tries (k TEXT PRIMARY KEY, n INTEGER, until INTEGER);
      CREATE TABLE IF NOT EXISTS links (token TEXT PRIMARY KEY, user TEXT NOT NULL, until INTEGER);
      CREATE TABLE IF NOT EXISTS own (k TEXT PRIMARY KEY, v TEXT);`);
    // Both keys are made here on the first start and never leave this object.
    state.blockConcurrencyWhile(async () => {
      if (!this.one("SELECT v FROM own WHERE k = 'sign'")) {
        const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
        this.sql.exec("INSERT INTO own VALUES ('sign', ?), ('pepper', ?)", JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)), random(32));
      }
      const get = k => this.one('SELECT v FROM own WHERE k = ?', k).v, jwk = JSON.parse(get('sign'));
      this.key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
      this.open_ = { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, use: 'sig', alg: 'ES256', kid: (await hash(jwk.x + jwk.y)).slice(0, 16) };
      this.pepper = await crypto.subtle.importKey('raw', enc.encode(get('pepper')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    });
  }
  async mark(x) { return b64(await crypto.subtle.sign('HMAC', this.pepper, enc.encode(x))); }
  one(q, ...a) { return this.sql.exec(q, ...a).toArray()[0] ?? null; }
  full(k, max) { const t = this.one('SELECT n FROM tries WHERE k = ? AND until > ?', k, Date.now()); return !!t && t.n >= max; }
  count(k, time) { const now = Date.now(); this.sql.exec('DELETE FROM tries WHERE until <= ?', now); this.sql.exec('INSERT INTO tries VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = n + 1', k, now + time); }
  show(u) { return { name: u.name, email: u.email ?? u.mail, by: u.outer_ ? u.outer_.split(':')[0] : 'password' }; }
  start(id, session) {
    const now = Date.now(); this.sql.exec('DELETE FROM sessions WHERE seen < ?', now - SESSION); this.sql.exec('INSERT INTO sessions VALUES (?, ?, ?)', session, id, now);
    this.sql.exec('DELETE FROM sessions WHERE user = ? AND token NOT IN (SELECT token FROM sessions WHERE user = ? ORDER BY seen DESC LIMIT 20)', id, id);
    return { user: this.show(this.one('SELECT * FROM users WHERE id = ?', id)) };
  }
  /** Wrong passwords and codes are counted for the connection together with the e-mail, and more loosely for the e-mail alone. */
  guess(b, column, value) {
    const near = `g:${b.email}:${b.ip}`, all = 'g:' + b.email; if (this.full(near, 10) || this.full(all, 60)) return { error: 'many' };
    const u = value && this.one(`SELECT * FROM users WHERE email = ? AND ${column} = ?`, b.email, value); if (u) return { u };
    this.count(near, 15 * MIN); this.count(all, HOUR); return { error: 'wrong' };
  }
  keys() { return { keys: [this.open_] }; }
  /** A proof for the price server, good for two minutes. */
  async proof(u, site) {
    const now = Math.floor(Date.now() / 1000), j = x => b64(enc.encode(JSON.stringify(x))), text = `${j({ alg: 'ES256', typ: 'JWT', kid: this.open_.kid })}.${j({ iss: site, aud: 'socialstrats-api', sub: u.id, name: u.name, iat: now, exp: now + 120 })}`;
    return { credential: `${text}.${b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.key, enc.encode(text)))}` };
  }
  /** Fingerprints are made first, so that everything after them happens in one go. */
  async run(b) {
    const pw = (email, key) => key ? this.mark(`pw:${email}:${key}`) : null, was = b.token && this.one('SELECT u.email FROM sessions s JOIN users u ON u.id = s.user WHERE s.token = ?', await this.mark('session:' + b.token))?.email;
    const x = { ...b, ip: await this.mark('ip:' + b.ip), token: b.token && await this.mark('session:' + b.token), session: b.fresh && await this.mark('session:' + b.fresh), pw: await pw(b.email ?? was, b.key), old: await pw(was ?? '', b.old), code: b.code && await this.mark(`code:${b.email}:${plainCode(b.code)}`), link: b.link && await this.mark('link:' + b.link) };
    const code = ['join', 'reset', 'password', 'email'].includes(b.op) ? newCode() : null; x.newCode = code && await this.mark(`code:${b.email ?? was}:${plainCode(code)}`);
    const r = this.act(x); if (r.prove) return this.proof(r.prove, b.site);
    return code && !r.error ? { ...r, code } : r;
  }
  act(b) {
    if (b.op === 'join') {
      if (this.full('j:' + b.ip, 10)) return { error: 'many' }; this.count('j:' + b.ip, DAY);
      if (this.one('SELECT id FROM users WHERE email = ?', b.email)) return { error: 'taken' };
      this.sql.exec('INSERT INTO users (id, email, pw, code, name, made) VALUES (?, ?, ?, ?, ?, ?)', b.id, b.email, b.pw, b.newCode, b.name, Date.now()); return this.start(b.id, b.session);
    }
    if (b.op === 'login') { const g = this.guess(b, 'pw', b.pw); return g.u ? this.start(g.u.id, b.session) : g; }
    if (b.op === 'reset') {
      let u;
      if (b.link) { u = this.one('SELECT u.* FROM links l JOIN users u ON u.id = l.user WHERE l.token = ? AND l.until > ? AND u.email = ?', b.link, Date.now(), b.email); if (!u) return { error: 'link' }; }
      else { const g = this.guess(b, 'code', b.code); if (!g.u) return g; u = g.u; }
      this.sql.exec('UPDATE users SET pw = ?, code = ? WHERE id = ?', b.pw, b.newCode, u.id); this.sql.exec('DELETE FROM sessions WHERE user = ?', u.id); this.sql.exec('DELETE FROM links WHERE user = ?', u.id); return this.start(u.id, b.session);
    }
    if (b.op === 'forgot') {   // the same answer whether we know the address or not
      const k = 'f:' + b.email, j = 'f:' + b.ip; if (this.full(k, 3) || this.full(j, 10)) return { error: 'many' }; this.count(k, HOUR); this.count(j, DAY);
      const u = this.one('SELECT id FROM users WHERE email = ?', b.email); if (!u) return {}; this.sql.exec('DELETE FROM links WHERE until < ?', Date.now()); this.sql.exec('INSERT INTO links VALUES (?, ?, ?)', b.link, u.id, Date.now() + HOUR); return { send: true };
    }
    if (b.op === 'outer') {    // Facebook or Microsoft. Their e-mail is only shown, never used to find somebody, because nobody proved it to us.
      let u = this.one('SELECT id FROM users WHERE outer_ = ?', b.outer);
      if (!u) { u = { id: b.id }; this.sql.exec('INSERT INTO users (id, outer_, mail, name, made) VALUES (?, ?, ?, ?, ?)', b.id, b.outer, b.mail, b.name, Date.now()); }
      return this.start(u.id, b.session);
    }
    // Everything below needs somebody signed in
    const s = b.token && this.one('SELECT * FROM sessions WHERE token = ? AND seen > ?', b.token, Date.now() - SESSION); if (!s) return { error: 'out' };
    const u = this.one('SELECT * FROM users WHERE id = ?', s.user), others = () => this.sql.exec('DELETE FROM sessions WHERE user = ? AND token != ?', u.id, b.token), now = () => ({ user: this.show(this.one('SELECT * FROM users WHERE id = ?', u.id)) });
    if (b.op === 'who') { const renew = Date.now() - s.seen > DAY; if (renew) this.sql.exec('UPDATE sessions SET seen = ? WHERE token = ?', Date.now(), b.token); return { ...now(), renew }; }
    if (b.op === 'proof') return { prove: u };
    if (b.op === 'plans') return { plans: JSON.parse(u.plans), rev: u.rev };
    if (b.op === 'keep') { if (b.rev !== u.rev) return { error: 'old' }; this.sql.exec('UPDATE users SET plans = ?, rev = rev + 1 WHERE id = ?', b.plans, u.id); return { rev: u.rev + 1 }; }
    if (b.op === 'name') { this.sql.exec('UPDATE users SET name = ? WHERE id = ?', b.name, u.id); return now(); }
    if (b.op === 'password' || b.op === 'email') {
      if (!u.pw) return { error: 'path' }; const g = this.guess({ ...b, email: u.email }, 'pw', b.old); if (!g.u) return g;
      if (b.op === 'email' && b.email !== u.email && this.one('SELECT id FROM users WHERE email = ?', b.email)) return { error: 'taken' };
      this.sql.exec('UPDATE users SET email = ?, pw = ?, code = ? WHERE id = ?', b.op === 'email' ? b.email : u.email, b.pw, b.newCode, u.id); this.sql.exec('DELETE FROM links WHERE user = ?', u.id); others(); return now();
    }
    if (b.op === 'out') { this.sql.exec(b.all ? 'DELETE FROM sessions WHERE user = ?' : 'DELETE FROM sessions WHERE token = ?', b.all ? u.id : b.token); return {}; }
    if (b.op === 'delete') { for (const t of ['sessions', 'links']) this.sql.exec(`DELETE FROM ${t} WHERE user = ?`, u.id); this.sql.exec('DELETE FROM users WHERE id = ?', u.id); return {}; }
    return { error: 'path' };
  }
}

/* ---------- The part that talks to the browser ---------- */
const STATUS = { many: 429, taken: 409, old: 409, wrong: 401, out: 401, link: 401, path: 404 };
const cookieOf = (request, name) => (request.headers.get('Cookie') ?? '').split(/;\s*/).find(x => x.startsWith(name + '='))?.slice(name.length + 1) ?? '';
const keep = (token, age = SESSION / 1000) => `${COOKIE}=${token}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`;
const reply = (o, status = 200, cookie, more = {}) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...more, ...(cookie ? { 'Set-Cookie': cookie } : {}) } });
const emailOf = x => { const e = typeof x === 'string' ? x.trim().toLowerCase() : ''; return e.length <= 254 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;.]{2,}$/.test(e) ? e : null; };
const nameOf = x => String(x ?? '').replace(/[\p{C}<>]/gu, '').trim().slice(0, 60);
/** An IPv6 home has countless addresses, so its first half stands for all of them. */
const homeOf = ip => ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
const all = env => env.ACCOUNTS.get(env.ACCOUNTS.idFromName('all'));
const mailOn = env => !!env.MAIL_KEY && !!env.MAIL_FROM;

export async function account(request, env) {
  const url = new URL(request.url), path = url.pathname.slice('/api/account/'.length), site = env.SITE, ip = homeOf(request.headers.get('CF-Connecting-IP') ?? '');
  if (path === 'keys') return reply(await all(env).keys(), 200, undefined, { 'Cache-Control': 'public, max-age=300' });
  if (path === 'options') return reply({ open: env.ACCOUNTS_OPEN === 'true', store: env.ACCOUNTS_IN_STORE === 'true', mail: mailOn(env), facebook: ready(env, 'facebook'), microsoft: ready(env, 'microsoft') });
  if (env.ACCOUNTS_OPEN !== 'true') return reply({ error: 'path' }, 404);
  const step = path.match(/^(go|back)\/(facebook|microsoft)$/);
  if (step) return request.method !== 'GET' || !ready(env, step[2]) ? reply({ error: 'path' }, 404) : step[1] === 'go' ? go(env, step[2]) : back(request, env, step[2], url, ip);
  if (request.method !== 'POST' || request.headers.get('Origin') !== site || !/^application\/json/.test(request.headers.get('Content-Type') ?? '')) return reply({ error: 'path' }, 403);
  const text = await request.text(); if (text.length > PLANS + 1000) return reply({ error: 'long' }, 413);
  let b; try { b = JSON.parse(text); } catch { /* answered below */ } if (!b || typeof b !== 'object') return reply({ error: 'data' }, 400);
  const sent = cookieOf(request, COOKIE), token = /^[\w-]{43}$/.test(sent) ? sent : null, good = k => typeof k === 'string' && /^[\w-]{43}$/.test(k), run = o => all(env).run({ ip, token, site, ...o });
  const answer = (r, cookie) => r.error ? reply({ error: r.error }, STATUS[r.error] ?? 400, r.error === 'out' && sent ? keep('', 0) : undefined) : reply(r, 200, cookie);

  if (['join', 'login', 'reset', 'forgot'].includes(path)) {
    const email = emailOf(b.email); if (!email) return reply({ error: 'email' }, 400);
    if (path === 'forgot') {
      if (!mailOn(env)) return reply({ error: 'path' }, 404); const link = random(32), r = await run({ op: 'forgot', email, link });
      return r.error ? answer(r) : r.send && !(await sendLink(env, email, `${site}/?reset=${link}`, b.lang)) ? reply({ error: 'mail' }, 502) : reply({ ok: true });
    }
    if (!good(b.key)) return reply({ error: 'data' }, 400);
    const fresh = random(32), r = await run({ op: path, email, key: b.key, fresh, id: random(12), name: nameOf(b.name) || email.split('@')[0].slice(0, 60), ...(path !== 'reset' ? {} : good(b.link) ? { link: b.link } : { code: String(b.code ?? '').slice(0, 60) || '-' }) });
    return answer(r, keep(fresh));
  }
  if (!token) return path === 'who' ? reply({ user: null }) : reply({ error: 'out' }, 401);
  if (path === 'who') { const r = await run({ op: 'who' }); return r.error === 'out' ? reply({ user: null }, 200, keep('', 0)) : answer({ user: r.user }, r.renew ? keep(sent) : undefined); }
  if (path === 'proof' || path === 'plans') return answer(await run({ op: path }));
  if (path === 'keep') {
    const p = b.plans, plans = p && Array.isArray(p.saved) && p.saved.length <= 200 && p.gone && typeof p.gone === 'object' && !Array.isArray(p.gone) ? JSON.stringify({ saved: p.saved, gone: p.gone }) : null;
    return !plans || !Number.isInteger(b.rev) ? reply({ error: 'data' }, 400) : answer(await run({ op: 'keep', plans, rev: b.rev }));
  }
  if (path === 'name') { const name = nameOf(b.name); return name ? answer(await run({ op: 'name', name })) : reply({ error: 'data' }, 400); }
  if (path === 'password') return good(b.key) && good(b.old) ? answer(await run({ op: 'password', key: b.key, old: b.old })) : reply({ error: 'data' }, 400);
  if (path === 'email') { const email = emailOf(b.email); return !email ? reply({ error: 'email' }, 400) : good(b.key) && good(b.old) ? answer(await run({ op: 'email', email, key: b.key, old: b.old })) : reply({ error: 'data' }, 400); }
  if (path === 'out') { await run({ op: 'out', all: b.all === true }); return reply({ ok: true }, 200, keep('', 0)); }
  if (path === 'delete') return b.sure === true ? answer(await run({ op: 'delete' }), keep('', 0)) : reply({ error: 'data' }, 400);
  return reply({ error: 'path' }, 404);
}

/* ---------- The forgotten password, through resend.com ---------- */
const MAIL = {
  sk: ['Nové heslo do SocialStrats', x => `Dobrý deň,\n\nna tejto adrese si nastavíte nové heslo:\n${x}\n\nPlatí jednu hodinu. Ak ste o to nežiadali, nič nerobte, heslo ostáva rovnaké.\n\nSocialStrats`],
  en: ['Your new SocialStrats password', x => `Hello,\n\nset a new password here:\n${x}\n\nThe link works for one hour. If you did not ask for it, do nothing and your password stays the same.\n\nSocialStrats`],
  de: ['Dein neues SocialStrats-Passwort', x => `Hallo,\n\nhier legst du ein neues Passwort fest:\n${x}\n\nDer Link gilt eine Stunde. Wenn du das nicht wolltest, musst du nichts tun, dein Passwort bleibt gleich.\n\nSocialStrats`],
};
async function sendLink(env, to, link, lang) {
  const [subject, text] = MAIL[lang] ?? MAIL.en;
  const r = await fetch((env.MAIL_API ?? 'https://api.resend.com') + '/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + env.MAIL_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, text: text(link) }) }).catch(() => null);
  return !!r?.ok;
}

/* ---------- Facebook and Microsoft ---------- */
const OUTER = {
  facebook: { ask: 'https://www.facebook.com/dialog/oauth', scope: 'public_profile,email', token: 'https://graph.facebook.com/oauth/access_token',
    async who(t, env) { const r = await fetch(`${env.OUTER_TEST ?? 'https://graph.facebook.com'}/me?fields=id,name,email`, { headers: { Authorization: 'Bearer ' + t.access_token } }), p = await r.json(); return r.ok ? { id: p.id, name: p.name, mail: p.email } : null; } },
  microsoft: { ask: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', scope: 'openid profile email', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    // The statement comes straight from Microsoft over https in answer to our secret, so its origin is certain. We still check whom it is for.
    async who(t, env) { const p = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)))); return p.aud === env.MICROSOFT_ID && p.exp * 1000 > Date.now() ? { id: p.sub, name: p.name, mail: p.email } : null; } },
};
const key = (env, who, what) => env[`${who.toUpperCase()}_${what}`], ready = (env, who) => !!key(env, who, 'ID') && !!key(env, who, 'SECRET');
const away = (to, cookies) => { const h = new Headers({ Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); for (const c of cookies) h.append('Set-Cookie', c); return new Response(null, { status: 303, headers: h }); };
async function go(env, who) {
  const state = random(32), proof = random(32), q = new URLSearchParams({ client_id: key(env, who, 'ID'), redirect_uri: `${env.SITE}/api/account/back/${who}`, response_type: 'code', scope: OUTER[who].scope, state, code_challenge: await hash(proof), code_challenge_method: 'S256' });
  return away(`${OUTER[who].ask}?${q}`, [`${STEP}=${who}.${state}.${proof}; Path=/; Max-Age=900; HttpOnly; Secure; SameSite=Lax`]);
}
async function back(request, env, who, url, ip) {
  const gone = `${STEP}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`, [w, state, proof] = cookieOf(request, STEP).split('.'), end = (x, ...c) => away(`${env.SITE}/?signed=${x}`, [gone, ...c]);
  if (url.searchParams.get('error') === 'access_denied') return end('no');
  const code = url.searchParams.get('code'); if (w !== who || !state || url.searchParams.get('state') !== state || !code) return end('fail');
  try {
    const r = await fetch(env.OUTER_TEST ? env.OUTER_TEST + '/token' : OUTER[who].token, { method: 'POST', body: new URLSearchParams({ client_id: key(env, who, 'ID'), client_secret: key(env, who, 'SECRET'), code, redirect_uri: `${env.SITE}/api/account/back/${who}`, grant_type: 'authorization_code', code_verifier: proof }) });
    const p = r.ok && await OUTER[who].who(await r.json(), env); if (!p || typeof p.id !== 'string' || !p.id) return end('fail');
    const fresh = random(32); await all(env).run({ op: 'outer', outer: `${who}:${p.id}`, mail: emailOf(p.mail), name: nameOf(p.name) || 'SocialStrats', id: random(12), fresh, ip }); return end('1', keep(fresh));
  } catch { return end('fail'); }
}
