// perfil.js — Perfil de altitud en canvas, con tu posición y cursor táctil
'use strict';

class Perfil {
  constructor(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.t = null;
    this.wpts = [];        // [{ d, nombre }]
    this.posicion = null;  // metros desde el inicio
    this.cursor = null;
    this.alCursor = null;  // callback(distancia | null)
    this.colores = {};
    new ResizeObserver(() => this.pintar()).observe(canvas);
    const mover = (e) => {
      if (!this.t) return;
      const r = this.cv.getBoundingClientRect();
      const x = e.clientX - r.left;
      const m = this._margenes(r.width);
      const f = Math.max(0, Math.min(1, (x - m.izq) / (r.width - m.izq - m.der)));
      this.cursor = f * this.t.total;
      this.pintar();
      if (this.alCursor) this.alCursor(this.cursor);
    };
    canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); mover(e); });
    canvas.addEventListener('pointermove', (e) => { if (e.buttons || e.pointerType === 'touch') mover(e); });
    const soltar = () => { this.cursor = null; this.pintar(); if (this.alCursor) this.alCursor(null); };
    canvas.addEventListener('pointerup', soltar);
    canvas.addEventListener('pointercancel', soltar);
  }
  set(t, wpts) { this.t = t; this.wpts = wpts || []; this.cursor = null; this.pintar(); }
  setPosicion(d) { this.posicion = d; this.pintar(); }
  _margenes() { return { izq: 38, der: 10, arriba: 10, abajo: 20 }; }

  pintar() {
    const cv = this.cv, ctx = this.ctx, t = this.t;
    const r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, r.width, r.height);
    if (!t || !t.tieneEle) return;
    const est = getComputedStyle(document.documentElement);
    const c = (v) => est.getPropertyValue(v).trim();
    const m = this._margenes();
    const W = r.width - m.izq - m.der, H = r.height - m.arriba - m.abajo;
    // escala vertical con números redondos
    let e0 = t.minEle, e1 = t.maxEle;
    if (e1 - e0 < 50) { const mid = (e0 + e1) / 2; e0 = mid - 25; e1 = mid + 25; }
    const pasoE = [10, 20, 25, 50, 100, 200, 250, 500, 1000].find(p => (e1 - e0) / p <= 4) || 1000;
    e0 = Math.floor(e0 / pasoE) * pasoE; e1 = Math.ceil(e1 / pasoE) * pasoE;
    const X = (d) => m.izq + d / t.total * W;
    const Y = (e) => m.arriba + (1 - (e - e0) / (e1 - e0)) * H;

    ctx.font = '600 11px Manrope, system-ui, sans-serif';
    ctx.fillStyle = c('--c-tinta-suave');
    ctx.strokeStyle = c('--c-borde');
    ctx.lineWidth = 1;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let e = e0; e <= e1 + 0.1; e += pasoE) {
      const y = Math.round(Y(e)) + 0.5;
      ctx.beginPath(); ctx.moveTo(m.izq, y); ctx.lineTo(m.izq + W, y); ctx.stroke();
      ctx.fillText(Math.round(e), m.izq - 4, y);
    }
    const km = t.total / 1000;
    const pasoD = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50].find(p => km / p <= 6) || 100;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let d = 0; d <= km + 1e-9; d += pasoD) {
      const x = X(d * 1000);
      ctx.fillText((pasoD < 1 ? d.toFixed(1) : Math.round(d)) + (d === 0 ? '' : ''), x, m.arriba + H + 4);
    }
    ctx.textAlign = 'right';
    ctx.fillText('km', m.izq + W, m.arriba + H + 4 + 0);

    // relleno y línea (un punto por píxel como mucho)
    const pts = [];
    let ultX = -1;
    for (let i = 0; i < t.n; i++) {
      const x = X(t.dist[i]);
      if (x - ultX >= 0.7 || i === t.n - 1) { pts.push([x, Y(t.ele[i])]); ultX = x; }
    }
    const dibujarArea = (hastaX, relleno, linea) => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], m.arriba + H);
      for (const [x, y] of pts) { if (x > hastaX) break; ctx.lineTo(x, y); }
      const ultimo = pts.filter(p => p[0] <= hastaX).pop() || pts[0];
      ctx.lineTo(ultimo[0], m.arriba + H);
      ctx.closePath();
      ctx.fillStyle = relleno; ctx.fill();
      ctx.beginPath();
      pts.forEach(([x, y], i) => { if (x <= hastaX) i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.strokeStyle = linea; ctx.lineWidth = 1.6; ctx.stroke();
    };
    dibujarArea(Infinity, c('--perfil-relleno'), c('--perfil-linea'));
    if (this.posicion != null) dibujarArea(X(this.posicion), c('--perfil-hecho'), c('--perfil-hecho-linea'));

    // waypoints
    ctx.fillStyle = c('--c-acento-trazo');
    for (const w of this.wpts) {
      const x = X(w.d);
      ctx.beginPath(); ctx.moveTo(x, m.arriba + H); ctx.lineTo(x - 4, m.arriba + H - 7); ctx.lineTo(x + 4, m.arriba + H - 7); ctx.closePath(); ctx.fill();
    }

    const marcador = (d, color, etiqueta) => {
      const p = Geo.enDistancia(t, t.ele, d);
      const x = X(d), y = Y(p);
      ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x, m.arriba); ctx.lineTo(x, m.arriba + H); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
      if (etiqueta) {
        const txt = (d / 1000).toFixed(2).replace('.', ',') + ' km · ' + Math.round(p) + ' m';
        ctx.font = '700 12px Manrope, system-ui, sans-serif';
        const tw = ctx.measureText(txt).width + 12;
        let bx = Math.max(m.izq, Math.min(m.izq + W - tw, x - tw / 2));
        ctx.fillStyle = c('--c-superficie'); ctx.globalAlpha = 0.95;
        ctx.fillRect(bx, m.arriba, tw, 18); ctx.globalAlpha = 1;
        ctx.fillStyle = c('--c-tinta'); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(txt, bx + 6, m.arriba + 9);
      }
    };
    if (this.posicion != null) marcador(this.posicion, c('--c-posicion'), this.cursor == null);
    if (this.cursor != null) marcador(this.cursor, c('--c-tinta'), true);
  }
}
