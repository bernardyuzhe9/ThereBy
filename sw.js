// Keeps one complete copy of ThereBy on the device, so it opens and plans trips without internet.
// scripts/stamp.mjs fills in the version and file list when publishing. Live data and map pictures are never kept.
const VERSION = '', FILES = [];
const PREFIX = 'thereby-', NAME = PREFIX + VERSION;
self.addEventListener('install', (e) => e.waitUntil((async () => {
  const page = await fetch('./', { cache: 'reload' }), text = page.ok ? await page.clone().text() : '';
  if (!text.includes(`content="${VERSION}"`)) throw new Error('Page and saved copy are different versions'); // tried again on the next visit
  const c = await caches.open(NAME);
  await c.addAll(FILES);
  await c.put('./', page);
  self.skipWaiting();
})()));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== NAME) await caches.delete(k);
  await self.clients.claim();
})()));
const saved = async (what) => (await caches.open(NAME)).match(what);
async function page(request) {
  // The newest page when the connection is good, the saved one when it is slow or missing.
  const fresh = fetch(request).then((r) => { if (!r.ok) throw new Error(r.status); return r; });
  const slow = new Promise((ok) => setTimeout(ok, 4000)).then(() => saved('./')).then((r) => r ?? fresh);
  try { return await Promise.race([fresh, slow]); } catch { return (await saved('./')) ?? Response.error(); }
}
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url), home = new URL('./', self.location).pathname;
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;
  if (e.request.mode === 'navigate') { if (u.pathname === home || u.pathname === home + 'index.html') e.respondWith(page(e.request)); }
  else if (u.searchParams.has('v') || u.pathname.startsWith(home + 'vendor/')) e.respondWith(saved(e.request).then((r) => r ?? fetch(e.request)));
});
