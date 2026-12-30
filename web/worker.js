// socialstrats.com: the page is plain files, only /api/account/ runs this.
import { account } from './accounts.js';
export { Accounts } from './accounts.js';
export default {
  async fetch(request, env) {
    if (!new URL(request.url).pathname.startsWith('/api/account/')) return env.ASSETS.fetch(request);
    try { return await account(request, env); } catch (e) { console.error(e?.message); return Response.json({ error: 'server' }, { status: 500 }); }
  },
};
