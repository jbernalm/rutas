// sw.js — Funcionamiento sin conexión. SUBE LA VERSIÓN EN CADA CAMBIO.
const VERSION = 'v2';
const CACHE = 'rutas-' + VERSION;
const ARCHIVOS = [
  './', 'index.html', 'styles.css', 'geo.js', 'db.js', 'mapa.js', 'perfil.js', 'app.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => /^rutas-v\d+$/.test(k) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Archivos compartidos desde otra app (share target)
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/compartir')) {
    e.respondWith((async () => {
      try {
        const datos = await e.request.formData();
        const c = await caches.open('rutas-compartidos');
        let i = 0;
        for (const f of datos.getAll('gpx')) {
          if (!f || !f.name) continue;
          await c.put(new Request('./compartido/' + Date.now() + '-' + (i++) + '/' + encodeURIComponent(f.name)), new Response(f));
        }
      } catch (err) { }
      return Response.redirect('./?compartido=1', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // las teselas las gestiona la app
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const r = await c.match(e.request, { ignoreSearch: true });
    if (r) return r;
    try { return await fetch(e.request); }
    catch (err) {
      if (e.request.mode === 'navigate') return (await c.match('index.html')) || Response.error();
      return Response.error();
    }
  })());
});
