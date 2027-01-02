// Lets the app open without internet: the page and its scripts are kept on the device.
// Pages are fetched fresh when online (so updates arrive straight away) and from the copy when not.
const CACHE = 'nt-biz-v13';
const CORE = ['./', './index.html', './cloud.js', './fr.js', './i18n.js', 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(CORE.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const mine = url.origin === location.origin || url.href.startsWith('https://cdn.jsdelivr.net/npm/@supabase/');
  if (!mine || url.hostname.endsWith('supabase.co')) return;   // data calls always go to the network
  if (/\.(mp4|webm)$/i.test(url.pathname)) return;               // videos stream from the network
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});
