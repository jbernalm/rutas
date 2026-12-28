// geo.js — Proyección, lectura de GPX, estadísticas y cálculos sobre el track
'use strict';

const Geo = (() => {
  const R = 6371008.8; // radio medio de la Tierra (m)
  const rad = (g) => g * Math.PI / 180;

  // ---------- Proyección Web Mercator normalizada (0..1) ----------
  function lon2x(lon) { return (lon + 180) / 360; }
  function lat2y(lat) {
    const s = Math.sin(rad(Math.max(-85.0511, Math.min(85.0511, lat))));
    return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  }
  function x2lon(x) { return x * 360 - 180; }
  function y2lat(y) {
    const n = Math.PI - 2 * Math.PI * y;
    return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  }
  // metros por unidad normalizada a una latitud dada
  function metrosPorUnidad(lat) { return 2 * Math.PI * 6378137 * Math.cos(rad(lat)); }

  function distancia(lat1, lon1, lat2, lon2) {
    const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  // ---------- Lectura de GPX ----------
  function texto(el, nombre) {
    if (!el) return '';
    for (const c of el.children) if (c.localName === nombre) return (c.textContent || '').trim();
    return '';
  }
  function hijos(el, nombre) {
    const r = [];
    for (const c of el.children) if (c.localName === nombre) r.push(c);
    return r;
  }
  function todos(doc, nombre) { return Array.from(doc.getElementsByTagNameNS('*', nombre)); }

  function leerGPX(xml, nombreArchivo) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('El archivo no es un GPX válido.');
    const raiz = doc.documentElement;
    if (!raiz || raiz.localName !== 'gpx') throw new Error('El archivo no es un GPX.');

    const pts = []; // [lat, lon, ele|null, tiempo|null]
    const leerPunto = (p) => {
      const lat = parseFloat(p.getAttribute('lat')), lon = parseFloat(p.getAttribute('lon'));
      if (!isFinite(lat) || !isFinite(lon)) return;
      const e = parseFloat(texto(p, 'ele'));
      const t = Date.parse(texto(p, 'time'));
      pts.push([lat, lon, isFinite(e) ? e : null, isFinite(t) ? t : null]);
    };
    // Tracks (todos los segmentos seguidos) y, si no hay, rutas
    const trks = todos(doc, 'trk');
    for (const trk of trks) for (const seg of hijos(trk, 'trkseg')) for (const p of hijos(seg, 'trkpt')) leerPunto(p);
    if (!pts.length) for (const rte of todos(doc, 'rte')) for (const p of hijos(rte, 'rtept')) leerPunto(p);

    const wpts = [];
    for (const w of hijos(raiz, 'wpt')) {
      const lat = parseFloat(w.getAttribute('lat')), lon = parseFloat(w.getAttribute('lon'));
      if (!isFinite(lat) || !isFinite(lon)) continue;
      const e = parseFloat(texto(w, 'ele'));
      const enlaces = hijos(w, 'link').map(l => l.getAttribute('href')).filter(Boolean);
      wpts.push({
        lat, lon, ele: isFinite(e) ? e : null,
        nombre: texto(w, 'name') || 'Punto',
        desc: limpiarHTML(texto(w, 'desc') || texto(w, 'cmt')),
        tipo: texto(w, 'type') || texto(w, 'sym'),
        enlaces
      });
    }
    if (pts.length < 2 && !wpts.length) throw new Error('El GPX no tiene ningún track ni puntos.');
    if (pts.length < 2) throw new Error('El GPX solo tiene puntos sueltos, sin track.');

    let nombre = texto(trks[0], 'name') || texto(hijos(raiz, 'metadata')[0], 'name');
    if (!nombre) nombre = (nombreArchivo || 'Ruta').replace(/\.gpx$/i, '');
    const desc = limpiarHTML(texto(trks[0], 'desc') || texto(hijos(raiz, 'metadata')[0], 'desc'));
    // Quién lo ha creado y sus direcciones (para reconocer de qué enlace es)
    const enlaces = [raiz, hijos(raiz, 'metadata')[0]].concat(trks).filter(Boolean)
      .flatMap(el => hijos(el, 'link').map(l => l.getAttribute('href')).concat(texto(el, 'url'))).filter(Boolean).slice(0, 20);
    return { nombre, desc, puntos: pts, waypoints: wpts, creador: (raiz.getAttribute('creator') || '').slice(0, 200), enlaces, archivo: nombreArchivo || '' };
  }

  function limpiarHTML(s) {
    if (!s) return '';
    if (!/[<&]/.test(s)) return s;
    const d = new DOMParser().parseFromString('<div>' + s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n') + '</div>', 'text/html');
    return (d.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  }

  // ---------- Preparar un track para usarlo ----------
  // Devuelve arrays tipados con todo lo necesario para pintar y calcular.
  function preparar(puntos, umbral) {
    const n = puntos.length;
    const lat = new Float64Array(n), lon = new Float64Array(n);
    const nx = new Float64Array(n), ny = new Float64Array(n);  // Mercator normalizado
    const dist = new Float64Array(n);                           // distancia acumulada (m)
    const ele = new Float64Array(n);
    const subida = new Float64Array(n), bajada = new Float64Array(n); // acumulados
    let conEle = 0;
    for (let i = 0; i < n; i++) {
      lat[i] = puntos[i][0]; lon[i] = puntos[i][1];
      nx[i] = lon2x(lon[i]); ny[i] = lat2y(lat[i]);
      if (i) dist[i] = dist[i - 1] + distancia(lat[i - 1], lon[i - 1], lat[i], lon[i]);
      if (puntos[i][2] != null) conEle++;
    }
    const tieneEle = conEle > n * 0.5;
    // Rellenar huecos de altitud interpolando
    if (tieneEle) {
      let ultimo = -1;
      for (let i = 0; i < n; i++) {
        const e = puntos[i][2];
        if (e != null) {
          if (ultimo === -1) for (let j = 0; j < i; j++) ele[j] = e;
          else if (i - ultimo > 1) {
            const e0 = ele[ultimo];
            for (let j = ultimo + 1; j < i; j++) {
              const f = (dist[j] - dist[ultimo]) / Math.max(1e-6, dist[i] - dist[ultimo]);
              ele[j] = e0 + (e - e0) * f;
            }
          }
          ele[i] = e; ultimo = i;
        }
      }
      for (let j = ultimo + 1; j < n; j++) ele[j] = ele[ultimo];
      // Desnivel con umbral (filtra el ruido del GPS)
      const UMBRAL = umbral || 4;
      let ref = ele[0], sub = 0, baj = 0;
      for (let i = 0; i < n; i++) {
        const d = ele[i] - ref;
        if (d >= UMBRAL) { sub += d; ref = ele[i]; }
        else if (d <= -UMBRAL) { baj -= d; ref = ele[i]; }
        subida[i] = sub; bajada[i] = baj;
      }
    }
    // Coordenadas locales en metros (equirectangular) para buscar el punto más cercano
    const lat0 = lat[0], lon0 = lon[0], kx = Math.cos(rad(lat0)) * 111320, ky = 110574;
    const mx = new Float64Array(n), my = new Float64Array(n);
    for (let i = 0; i < n; i++) { mx[i] = (lon[i] - lon0) * kx; my[i] = (lat[i] - lat0) * ky; }

    let minE = Infinity, maxE = -Infinity;
    if (tieneEle) for (let i = 0; i < n; i++) { if (ele[i] < minE) minE = ele[i]; if (ele[i] > maxE) maxE = ele[i]; }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      if (nx[i] < minX) minX = nx[i]; if (nx[i] > maxX) maxX = nx[i];
      if (ny[i] < minY) minY = ny[i]; if (ny[i] > maxY) maxY = ny[i];
    }
    const t0 = puntos[0][3], t1 = puntos[n - 1][3];
    return {
      n, lat, lon, nx, ny, dist, ele, subida, bajada, tieneEle, mx, my, lat0, lon0, kx, ky,
      total: dist[n - 1], desnivelSubida: subida[n - 1], desnivelBajada: bajada[n - 1],
      minEle: tieneEle ? minE : null, maxEle: tieneEle ? maxE : null,
      caja: { minX, minY, maxX, maxY },
      duracion: (t0 && t1 && t1 > t0) ? t1 - t0 : null,
      fecha: t0 || null
    };
  }

  function resumen(t) {
    return {
      distancia: t.total, subida: t.desnivelSubida, bajada: t.desnivelBajada,
      minEle: t.minEle, maxEle: t.maxEle, duracion: t.duracion, fecha: t.fecha,
      circular: distancia(t.lat[0], t.lon[0], t.lat[t.n - 1], t.lon[t.n - 1]) < 250,
      caja: t.caja
    };
  }

  // Valor interpolado de un array acumulado en una distancia dada
  function enDistancia(t, arr, d) {
    if (d <= 0) return arr[0];
    if (d >= t.total) return arr[t.n - 1];
    let lo = 0, hi = t.n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t.dist[m] <= d) lo = m; else hi = m; }
    const f = (d - t.dist[lo]) / Math.max(1e-9, t.dist[hi] - t.dist[lo]);
    return arr[lo] + (arr[hi] - arr[lo]) * f;
  }

  // Punto (lat, lon) a una distancia del inicio
  function puntoEn(t, d) {
    return { lat: enDistancia(t, t.lat, d), lon: enDistancia(t, t.lon, d), ele: t.tieneEle ? enDistancia(t, t.ele, d) : null };
  }

  // Proyecta una posición sobre el track. Si hay varios tramos cerca (ida y vuelta,
  // bucles), elige el más coherente con el progreso anterior.
  function proyectar(t, lat, lon, progresoAnterior) {
    const px = (lon - t.lon0) * t.kx, py = (lat - t.lat0) * t.ky;
    let mejor = null;
    const candidatos = [];
    for (let i = 0; i < t.n - 1; i++) {
      const ax = t.mx[i], ay = t.my[i], bx = t.mx[i + 1], by = t.my[i + 1];
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
      let f = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
      f = Math.max(0, Math.min(1, f));
      const qx = ax + f * dx, qy = ay + f * dy;
      const d = Math.hypot(px - qx, py - qy);
      const c = { d, progreso: t.dist[i] + f * (t.dist[i + 1] - t.dist[i]) };
      if (!mejor || d < mejor.d) mejor = c;
      if (d < 60) candidatos.push(c);
    }
    if (progresoAnterior != null && candidatos.length > 1) {
      // Entre los tramos cercanos, el más próximo al progreso anterior (prefiriendo avanzar)
      let elegido = null, coste = Infinity;
      for (const c of candidatos) {
        const delta = c.progreso - progresoAnterior;
        const k = Math.abs(delta) * (delta < 0 ? 2 : 1) + c.d * 5;
        if (k < coste) { coste = k; elegido = c; }
      }
      if (elegido && elegido.d < mejor.d + 40) mejor = elegido;
    }
    return mejor; // { d: metros al track, progreso: metros desde el inicio }
  }

  // Teselas que cubren el track con un margen (pasillo, no la caja entera)
  function teselasDelTrack(t, zMin, zMax, margenM, extra) {
    const claves = new Set();
    const puntos = [];
    // Densificar: un punto cada 50 m como mucho
    for (let i = 0; i < t.n; i++) {
      puntos.push([t.nx[i], t.ny[i], t.lat[i]]);
      if (i < t.n - 1) {
        const seg = t.dist[i + 1] - t.dist[i];
        const pasos = Math.floor(seg / 50);
        for (let k = 1; k <= pasos; k++) {
          const f = k / (pasos + 1);
          puntos.push([t.nx[i] + (t.nx[i + 1] - t.nx[i]) * f, t.ny[i] + (t.ny[i + 1] - t.ny[i]) * f, t.lat[i]]);
        }
      }
    }
    for (const w of (extra || [])) puntos.push([lon2x(w.lon), lat2y(w.lat), w.lat]);
    for (let z = zMin; z <= zMax; z++) {
      const N = 2 ** z;
      for (const [x, y, la] of puntos) {
        const m = margenM / metrosPorUnidad(la); // margen en unidades normalizadas
        const x0 = Math.floor((x - m) * N), x1 = Math.floor((x + m) * N);
        const y0 = Math.floor((y - m) * N), y1 = Math.floor((y + m) * N);
        for (let tx = x0; tx <= x1; tx++) for (let ty = y0; ty <= y1; ty++) {
          if (ty < 0 || ty >= N) continue;
          claves.add(z + '/' + ((tx % N + N) % N) + '/' + ty);
        }
      }
    }
    return Array.from(claves);
  }

  return { lon2x, lat2y, x2lon, y2lat, metrosPorUnidad, distancia, leerGPX, preparar, resumen, enDistancia, puntoEn, proyectar, teselasDelTrack };
})();
