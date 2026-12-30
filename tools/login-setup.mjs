// Switches on Facebook, Microsoft or password e-mails. Run it yourself: node tools/login-setup.mjs
// The keys go straight to Cloudflare and are not written anywhere on this computer.
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
const ALL = {
  facebook: { names: ['FACEBOOK_ID', 'FACEBOOK_SECRET'], how: `developers.facebook.com > My Apps > Create app > Authenticate and request data from users with Facebook Login
  Facebook Login > Settings > Valid OAuth Redirect URIs:  https://socialstrats.com/api/account/back/facebook
  App settings > Basic: Privacy Policy URL https://socialstrats.com/privacy , User data deletion https://socialstrats.com/privacy#delete
  Permissions: add email. Then publish the app. App ID and App secret are in App settings > Basic.` },
  microsoft: { names: ['MICROSOFT_ID', 'MICROSOFT_SECRET'], how: `entra.microsoft.com > App registrations > New registration
  Supported accounts: any organizational directory and personal Microsoft accounts
  Redirect URI, type Web:  https://socialstrats.com/api/account/back/microsoft
  ID: Application (client) ID. Secret: Certificates & secrets > New client secret, the Value. It expires, note the date.` },
  mail: { names: ['MAIL_KEY', 'MAIL_FROM'], how: `resend.com > Domains > Add socialstrats.com and put its records into Cloudflare DNS (do not touch the MX records that are there)
  MAIL_KEY: API Keys > Create, only Sending access. MAIL_FROM: for example  SocialStrats <ucet@socialstrats.com>` },
};
const which = process.argv[2], it = ALL[which];
if (!it) { console.log('node tools/login-setup.mjs facebook | microsoft | mail'); process.exit(1); }
console.log('\n  ' + it.how + '\n');
const ask = createInterface({ input: process.stdin, output: process.stdout }), got = {};
for (const n of it.names) { got[n] = (await ask.question(n + ': ')).trim(); if (!got[n]) { console.log('Nothing changed.'); process.exit(1); } }
ask.close();
const r = spawnSync('npx --yes wrangler@4 secret bulk', { cwd: new URL('../web', import.meta.url), input: JSON.stringify(got), shell: true, stdio: ['pipe', 'inherit', 'inherit'] });
console.log(r.status ? 'It did not work, see above.' : `Done. ${which} is on.`);
