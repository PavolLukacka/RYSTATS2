// Lets phones install the site and opens the last seen page without a connection.
// The page always comes from the website first, so publishing the website also updates the installed app.
const STORE = 'socialstrats-1';
addEventListener('install', () => skipWaiting());
addEventListener('activate', e => e.waitUntil(caches.keys().then(all => Promise.all(all.filter(k => k !== STORE).map(k => caches.delete(k)))).then(() => clients.claim())));

async function keep(request, answer) {
  if (!answer.ok || answer.type !== 'basic' || answer.redirected) return;
  const store = await caches.open(STORE), url = new URL(request.url);
  const key = request.mode === 'navigate' ? url.pathname : request.url;           // one copy of a page, whatever the search in its address
  await store.put(key, answer);
  for (const old of await store.keys()) { const u = new URL(old.url); if (u.pathname === url.pathname && old.url !== new URL(key, location).href) await store.delete(old); }
}
async function answer(e) {
  const { request } = e, url = new URL(request.url), store = await caches.open(STORE);
  // app.js?1a2b3c4 never changes under the same address
  if (/^\?[0-9a-f]{7,12}$/.test(url.search)) { const had = await store.match(request); if (had) return had; }
  try {
    const got = await fetch(request);
    e.waitUntil(keep(request, got.clone()).catch(() => {}));
    return got;
  } catch (error) {
    const had = request.mode === 'navigate' ? await store.match(url.pathname) ?? await store.match('/') : await store.match(request);
    if (had) return had;
    throw error;
  }
}
addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return;      // prices are never kept here
  e.respondWith(answer(e));
});
