// mapa.js — Visor de mapa en canvas (teselas, desplazar, zoom, giro con dos dedos)
'use strict';

class Mapa {
  constructor(canvas, opciones) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.o = Object.assign({
      zMin: 5, zMax: 19, zNativo: 17, tam: 256,
      url: null,             // (z, x, y) => url
      offline: null,         // async (clave) => Blob | undefined
      fondo: '#ece8dc',
      permitirGiro: true
    }, opciones);
    this.cx = Geo.lon2x(-3.7); this.cy = Geo.lat2y(40.4); this.z = 6; this.rot = 0;
    this.capas = [];          // funciones (ctx, mapa) que pintan encima
    this.cache = new Map();   // clave -> { img, estado, uso, reintento }
    this.cola = [];
    this.activas = 0;
    this.maxActivas = 6;
    this.maxCache = 400;
    this.marco = 0;
    this.pendiente = false;
    this.anim = null;
    this.alInteractuar = null; // callback cuando el usuario mueve el mapa
    this.alTocar = null;       // callback (x, y) en un toque simple
    this.alCambiar = null;     // callback tras cada pintado (rotación, zoom...)
    this.w = 1; this.h = 1; this.dpr = 1;
    this._gestos();
    this._ro = new ResizeObserver(() => this.redimensionar());
    this._ro.observe(canvas);
    this.redimensionar();
  }

  // ---------- Transformaciones ----------
  get W() { return this.o.tam * Math.pow(2, this.z); }
  aPantalla(nx, ny) {
    const W = this.W, dx = (nx - this.cx) * W, dy = (ny - this.cy) * W;
    const c = Math.cos(this.rot), s = Math.sin(this.rot);
    return [this.w / 2 + dx * c - dy * s, this.h / 2 + dx * s + dy * c];
  }
  aMundo(x, y) {
    const W = this.W, dx = x - this.w / 2, dy = y - this.h / 2;
    const c = Math.cos(-this.rot), s = Math.sin(-this.rot);
    return [this.cx + (dx * c - dy * s) / W, this.cy + (dx * s + dy * c) / W];
  }
  latLonAPantalla(lat, lon) { return this.aPantalla(Geo.lon2x(lon), Geo.lat2y(lat)); }
  // metros por píxel en el centro
  metrosPorPixel() { return Geo.metrosPorUnidad(Geo.y2lat(this.cy)) / this.W; }

  limitarZ(z) { return Math.max(this.o.zMin, Math.min(this.o.zMax, z)); }
  normalizarRot(r) { r = r % (2 * Math.PI); if (r > Math.PI) r -= 2 * Math.PI; if (r < -Math.PI) r += 2 * Math.PI; return r; }

  setVista(cx, cy, z, rot) {
    this.anim = null;
    this.cx = cx; this.cy = Math.max(0, Math.min(1, cy));
    if (z != null) this.z = this.limitarZ(z);
    if (rot != null) this.rot = this.normalizarRot(rot);
    this.pintar();
  }
  // Encaja una caja normalizada en pantalla (con márgenes en px)
  vistaParaCaja(caja, margen) {
    const m = Object.assign({ arriba: 40, abajo: 40, izq: 40, der: 40 }, margen || {});
    const ancho = Math.max(1e-9, caja.maxX - caja.minX), alto = Math.max(1e-9, caja.maxY - caja.minY);
    const disponibleW = Math.max(50, this.w - m.izq - m.der), disponibleH = Math.max(50, this.h - m.arriba - m.abajo);
    // con rotación, usar el tamaño girado de la caja
    const c = Math.abs(Math.cos(this.rot)), s = Math.abs(Math.sin(this.rot));
    const bw = ancho * c + alto * s, bh = ancho * s + alto * c;
    const W = Math.min(disponibleW / bw, disponibleH / bh);
    let z = this.limitarZ(Math.min(17, Math.log2(W / this.o.tam)));
    const Wz = this.o.tam * Math.pow(2, z);
    // desplazar el centro para compensar márgenes asimétricos
    const ox = (m.izq - m.der) / 2, oy = (m.arriba - m.abajo) / 2;
    const cr = Math.cos(-this.rot), sr = Math.sin(-this.rot);
    const cx = (caja.minX + caja.maxX) / 2 - (ox * cr - oy * sr) / Wz;
    const cy = (caja.minY + caja.maxY) / 2 - (ox * sr + oy * cr) / Wz;
    return { cx, cy, z };
  }
  encuadrar(caja, margen, animar) {
    const v = this.vistaParaCaja(caja, margen);
    if (animar) this.animarA(v.cx, v.cy, v.z, this.rot, 450); else this.setVista(v.cx, v.cy, v.z);
  }

  animarA(cx, cy, z, rot, ms) {
    const ini = { cx: this.cx, cy: this.cy, z: this.z, rot: this.rot };
    z = this.limitarZ(z);
    let drot = this.normalizarRot((rot == null ? this.rot : rot) - ini.rot);
    const t0 = performance.now();
    const paso = (ahora) => {
      if (this.anim !== paso) return;
      let f = Math.min(1, (ahora - t0) / (ms || 300));
      const e = 1 - Math.pow(1 - f, 3);
      // interpolar en el espacio de zoom para que el movimiento se vea natural
      this.z = ini.z + (z - ini.z) * e;
      this.cx = ini.cx + (cx - ini.cx) * e;
      this.cy = ini.cy + (cy - ini.cy) * e;
      this.rot = this.normalizarRot(ini.rot + drot * e);
      this._pintarAhora();
      if (f < 1) requestAnimationFrame(paso); else this.anim = null;
    };
    this.anim = paso;
    requestAnimationFrame(paso);
  }
  pararAnimacion() { this.anim = null; }

  redimensionar() {
    const r = this.cv.getBoundingClientRect();
    this.dpr = Math.min(3, window.devicePixelRatio || 1);
    this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
    this.cv.width = Math.round(this.w * this.dpr);
    this.cv.height = Math.round(this.h * this.dpr);
    this._pintarAhora();
  }

  pintar() {
    if (this.pendiente) return;
    this.pendiente = true;
    requestAnimationFrame(() => { this.pendiente = false; this._pintarAhora(); });
  }

  // ---------- Teselas ----------
  _zTesela() { return Math.max(this.o.zMin, Math.min(this.o.zNativo, Math.round(this.z))); }

  _pedir(k, z, x, y, prioridad) {
    let t = this.cache.get(k);
    if (t) {
      t.uso = this.marco;
      if (t.estado === 'error' && performance.now() > t.reintento) { t.estado = 'nuevo'; }
      else return t;
    } else {
      t = { estado: 'nuevo', uso: this.marco, img: null };
      this.cache.set(k, t);
    }
    if (t.estado === 'nuevo') { t.estado = 'cola'; this.cola.push({ k, z, x, y, p: prioridad }); }
    return t;
  }

  _procesarCola() {
    // descartar las que ya no se ven, y ordenar por cercanía al centro
    this.cola = this.cola.filter(it => {
      const t = this.cache.get(it.k);
      if (!t) return false;
      if (t.uso < this.marco - 1) { t.estado = 'nuevo'; return false; }
      return true;
    });
    this.cola.sort((a, b) => a.p - b.p);
    while (this.activas < this.maxActivas && this.cola.length) {
      const it = this.cola.shift();
      this._cargar(it);
    }
  }

  async _cargar({ k, z, x, y }) {
    const t = this.cache.get(k);
    if (!t) return;
    t.estado = 'cargando';
    this.activas++;
    try {
      let blob = this.o.offline ? await this.o.offline(k) : null;
      if (!blob) {
        const r = await fetch(this.o.url(z, x, y));
        if (!r.ok) throw new Error('HTTP ' + r.status);
        blob = await r.blob();
      }
      t.img = await createImageBitmap(blob);
      t.estado = 'ok';
      this.pintar();
    } catch (e) {
      t.estado = 'error';
      t.reintento = performance.now() + 8000;
    } finally {
      this.activas--;
      this._procesarCola();
    }
  }

  _limpiarCache() {
    if (this.cache.size <= this.maxCache) return;
    const lista = Array.from(this.cache.entries()).filter(([, t]) => t.estado === 'ok' || t.estado === 'error');
    lista.sort((a, b) => a[1].uso - b[1].uso);
    let sobran = this.cache.size - this.maxCache;
    for (const [k, t] of lista) {
      if (sobran <= 0 || t.uso >= this.marco) break;
      if (t.img && t.img.close) t.img.close();
      this.cache.delete(k); sobran--;
    }
  }

  // Busca un antecesor cargado para rellenar mientras llega la tesela
  _antecesor(z, x, y) {
    for (let d = 1; d <= 5 && z - d >= 0; d++) {
      const pz = z - d, px = x >> d, py = y >> d;
      const t = this.cache.get(pz + '/' + px + '/' + py);
      if (t && t.estado === 'ok') {
        t.uso = this.marco;
        const n = 1 << d, sub = this.o.tam / n;
        return { img: t.img, sx: (x - (px << d)) * sub, sy: (y - (py << d)) * sub, s: sub };
      }
    }
    return null;
  }

  _pintarAhora() {
    const ctx = this.ctx, dpr = this.dpr;
    this.marco++;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = this.o.fondo;
    ctx.fillRect(0, 0, this.w, this.h);

    const tz = this._zTesela(), N = 1 << tz, W = this.W;
    // caja de la pantalla en coordenadas del mundo (contando el giro)
    const esq = [this.aMundo(0, 0), this.aMundo(this.w, 0), this.aMundo(0, this.h), this.aMundo(this.w, this.h)];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of esq) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    const x0 = Math.floor(minX * N), x1 = Math.floor(maxX * N);
    const y0 = Math.max(0, Math.floor(minY * N)), y1 = Math.min(N - 1, Math.floor(maxY * N));
    const lado = W / N;
    const cxT = this.cx * N, cyT = this.cy * N;

    ctx.save();
    ctx.translate(this.w / 2, this.h / 2);
    ctx.rotate(this.rot);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (x1 - x0 < 64 && y1 - y0 < 64) {
      for (let ty = y0; ty <= y1; ty++) {
        for (let txr = x0; txr <= x1; txr++) {
          const tx = ((txr % N) + N) % N;
          const k = tz + '/' + tx + '/' + ty;
          const dx = (txr - cxT) * lado, dy = (ty - cyT) * lado;
          const prioridad = Math.hypot(txr + 0.5 - cxT, ty + 0.5 - cyT);
          const t = this._pedir(k, tz, tx, ty, prioridad);
          if (t.estado === 'ok') {
            ctx.drawImage(t.img, dx, dy, lado + 0.6, lado + 0.6);
          } else {
            const a = this._antecesor(tz, tx, ty);
            if (a) ctx.drawImage(a.img, a.sx, a.sy, a.s, a.s, dx, dy, lado + 0.6, lado + 0.6);
          }
        }
      }
    }
    ctx.restore();
    this._procesarCola();
    this._limpiarCache();

    for (const capa of this.capas) { ctx.save(); capa(ctx, this); ctx.restore(); }
    if (this.alCambiar) this.alCambiar(this);
  }

  // ---------- Gestos ----------
  _gestos() {
    const cv = this.cv;
    const punteros = new Map();
    let g = null; // estado del gesto
    let ultimoToque = 0, ultimoToquePos = null;
    let vel = { x: 0, y: 0, t: 0 };

    const pos = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const iniciar = () => {
      const ps = Array.from(punteros.values());
      if (ps.length === 1) {
        g = { tipo: 'mover', x: ps[0][0], y: ps[0][1], ancla: this.aMundo(ps[0][0], ps[0][1]), movido: 0, t: performance.now() };
      } else if (ps.length >= 2) {
        const [a, b] = ps;
        const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        g = {
          tipo: 'pellizco', ancla: this.aMundo(mx, my),
          d0: Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
          ang0: Math.atan2(b[1] - a[1], b[0] - a[0]),
          z0: this.z, rot0: this.rot, girando: false, movido: 99
        };
      }
    };
    const fijarAncla = (ancla, sx, sy) => {
      const W = this.W, dx = sx - this.w / 2, dy = sy - this.h / 2;
      const c = Math.cos(-this.rot), s = Math.sin(-this.rot);
      this.cx = ancla[0] - (dx * c - dy * s) / W;
      this.cy = Math.max(0, Math.min(1, ancla[1] - (dx * s + dy * c) / W));
    };

    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      this.pararAnimacion();
      punteros.set(e.pointerId, pos(e));
      vel = { x: 0, y: 0, t: performance.now() };
      iniciar();
    });
    cv.addEventListener('pointermove', (e) => {
      if (!punteros.has(e.pointerId) || !g) return;
      const p = pos(e);
      const ant = punteros.get(e.pointerId);
      punteros.set(e.pointerId, p);
      if (g.tipo === 'mover' && punteros.size === 1) {
        g.movido += Math.hypot(p[0] - ant[0], p[1] - ant[1]);
        if (g.movido < 6) return;
        const ahora = performance.now(), dt = Math.max(1, ahora - vel.t);
        vel = { x: 0.7 * (p[0] - ant[0]) / dt + 0.3 * vel.x, y: 0.7 * (p[1] - ant[1]) / dt + 0.3 * vel.y, t: ahora };
        fijarAncla(g.ancla, p[0], p[1]);
        if (this.alInteractuar) this.alInteractuar('mover');
        this.pintar();
      } else if (g.tipo === 'pellizco' && punteros.size >= 2) {
        const [a, b] = Array.from(punteros.values());
        const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
        this.z = this.limitarZ(g.z0 + Math.log2(d / g.d0));
        if (this.o.permitirGiro) {
          const dAng = this.normalizarRot(ang - g.ang0);
          // el giro solo empieza tras un ángulo claro, para no girar al hacer zoom
          if (!g.girando && Math.abs(dAng) > 0.21) { g.girando = true; g.ang0 = ang; g.rot0 = this.rot; }
          if (g.girando) this.rot = this.normalizarRot(g.rot0 + this.normalizarRot(ang - g.ang0));
        }
        fijarAncla(g.ancla, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        if (this.alInteractuar) this.alInteractuar('pellizco');
        this.pintar();
      }
    });
    const fin = (e) => {
      if (!punteros.has(e.pointerId)) return;
      const p = punteros.get(e.pointerId);
      punteros.delete(e.pointerId);
      const eraMover = g && g.tipo === 'mover';
      const toque = eraMover && g.movido < 6 && performance.now() - g.t < 400;
      if (punteros.size) { iniciar(); if (g) g.movido = 99; return; }
      g = null;
      if (toque) {
        const ahora = performance.now();
        if (ahora - ultimoToque < 320 && ultimoToquePos && Math.hypot(p[0] - ultimoToquePos[0], p[1] - ultimoToquePos[1]) < 30) {
          ultimoToque = 0;
          this.zoomEn(p[0], p[1], 1);
          if (this.alInteractuar) this.alInteractuar('zoom');
        } else {
          ultimoToque = ahora; ultimoToquePos = p;
          if (this.alTocar) this.alTocar(p[0], p[1]);
        }
        return;
      }
      // inercia
      if (eraMover && performance.now() - vel.t < 80 && Math.hypot(vel.x, vel.y) > 0.25) {
        let vx = vel.x * 16, vy = vel.y * 16;
        const paso = () => {
          if (this.anim !== paso) return;
          vx *= 0.92; vy *= 0.92;
          const ancla = this.aMundo(this.w / 2 - vx, this.h / 2 - vy);
          this.cx = ancla[0]; this.cy = Math.max(0, Math.min(1, ancla[1]));
          this._pintarAhora();
          if (Math.hypot(vx, vy) > 0.4) requestAnimationFrame(paso); else this.anim = null;
        };
        this.anim = paso; requestAnimationFrame(paso);
      }
    };
    cv.addEventListener('pointerup', fin);
    cv.addEventListener('pointercancel', fin);
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const [x, y] = pos(e);
      const ancla = this.aMundo(x, y);
      this.z = this.limitarZ(this.z - e.deltaY * 0.0025);
      fijarAncla(ancla, x, y);
      if (this.alInteractuar) this.alInteractuar('zoom');
      this.pintar();
    }, { passive: false });
  }

  zoomEn(x, y, delta) {
    const ancla = this.aMundo(x, y);
    const z = this.limitarZ(this.z + delta);
    const W = this.o.tam * Math.pow(2, z), dx = x - this.w / 2, dy = y - this.h / 2;
    const c = Math.cos(-this.rot), s = Math.sin(-this.rot);
    this.animarA(ancla[0] - (dx * c - dy * s) / W, ancla[1] - (dx * s + dy * c) / W, z, this.rot, 250);
  }
}
