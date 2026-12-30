// sw.js — Funcionamiento sin conexión. SUBE LA VERSIÓN EN CADA CAMBIO.
const VERSION = 'v11';
const CACHE = 'rutas-' + VERSION;
const ARCHIVOS = [
  './', 'index.html', 'styles.css', 'geo.js', 'db.js', 'mapa.js', 'perfil.js', 'cripto.js', 'copia.js', 'imagenes.js', 'enlaces.js', 'app.js',
  'manifest.webmanifest', 'manrope.woff2', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'
];

self.addEventListener('install', (e) => {
  // Cada archivo se pide con ?v= y sin caché HTTP, para no guardar una copia antigua de GitHub
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(ARCHIVOS.map(u =>
    fetch(new Request(u + (u.includes('?') ? '&' : '?') + 'v=' + VERSION, { cache: 'reload' })).then(r => {
      if (!r.ok) throw new Error('No se pudo descargar ' + u);
      return c.put(u, r);
    })
  ))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => /^rutas-v\d+$/.test(k) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Lo compartido desde otra app (share target): archivos, texto o enlace. Lo recoge app.js al abrirse.
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/compartir')) {
    e.respondWith((async () => {
      try {
        const datos = await e.request.formData();
        const c = await caches.open('rutas-compartidos');
        const t = Date.now();
        const json = (carpeta, i, v) => c.put(new Request(`./${carpeta}/${t}-${i}`), new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } }));
        let i = 0;
        for (const f of datos.getAll('gpx')) {
          if (!f || typeof f === 'string' || (!f.name && !f.size)) continue;
          const nombre = f.name || 'Ruta compartida.gpx';
          if (/^(audio|video)\//.test(f.type)) await json('compartido-no', i++, { aviso: `«${nombre}» no es un GPX.` });
          else if (f.size > 20 * 1048576) await json('compartido-no', i++, { aviso: `«${nombre}» es demasiado grande (máximo 20 MB).` });
          else await c.put(new Request('./compartido/' + t + '-' + (i++) + '/' + encodeURIComponent(nombre)), new Response(f));
        }
        const v = {};
        for (const k of ['title', 'text', 'url']) { const x = datos.get(k); if (typeof x === 'string' && x.trim() && x.length <= 20 * 1048576) v[k] = x; }
        if (Object.keys(v).length) await json('compartido-texto', i, v);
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
