// app.js — Pantallas, importación, mapa, GPS, brújula, perfil y mapas sin conexión
'use strict';

// ================= Utilidades =================
const $ = (s) => document.querySelector(s);
const fmtNum = (n, dec = 0) => n.toLocaleString('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec });
const fmtKm = (m) => m < 1000 ? fmtNum(Math.round(m)) + ' m' : fmtNum(m / 1000, m < 10000 ? 2 : 1) + ' km';
const fmtM = (m) => fmtNum(Math.round(m)) + ' m';
const fmtFecha = (t) => { const d = new Date(t); return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear(); };
const fmtDuracion = (ms) => { const min = Math.round(ms / 60000); return Math.floor(min / 60) + ' h ' + String(min % 60).padStart(2, '0') + ' min'; };
const fmtCrono = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 3600) + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
const fmtCorta = (ms) => { const min = Math.max(0, Math.round(ms / 60000)); return min < 60 ? min + ' min' : Math.floor(min / 60) + ' h ' + String(min % 60).padStart(2, '0'); };
const fmtHora = (t) => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const fmtMB = (b) => fmtNum(b / 1048576, b < 10485760 ? 1 : 0) + ' MB';
const PUNTOS_CARDINALES = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
const cardinal = (g) => PUNTOS_CARDINALES[Math.round(g / 45) % 8];
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const ico = (n, c = 'i') => `<svg class="${c}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
function toast(txt, ms = 2600) {
  const t = $('#toast');
  t.textContent = txt; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

// ================= Ajustes =================
const AJ_DEF = { tema: 'auto', color: '#e6331a', grosor: '5', gpsAuto: true, pantalla: true, giro: true, fuera: '50', zmax: '16', margen: '500', filtro: 'todas', apartado: 'mias' };
let aj = Object.assign({}, AJ_DEF);
try { Object.assign(aj, JSON.parse(localStorage.getItem('rutas-ajustes') || '{}')); } catch (e) { }
if (!['todas', 'pendientes', 'hechas'].includes(aj.filtro)) aj.filtro = 'todas';
if (!['mias', 'compartidas'].includes(aj.apartado)) aj.apartado = 'mias';
const guardarAjustes = () => localStorage.setItem('rutas-ajustes', JSON.stringify(aj));

function aplicarTema() {
  const oscuro = aj.tema === 'oscuro' || (aj.tema === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.tema = oscuro ? 'oscuro' : 'claro';
  document.querySelector('meta[name=theme-color]').content = oscuro ? '#121714' : '#ebdcc8';
  if (perfil) perfil.pintar();
  if (pantallaActual === 'inicio' && typeof pintarLista === 'function') pintarLista();
  if (mapa) mapa.pintar();
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', aplicarTema);

// ================= Navegación (con botón atrás de Android) =================
let pantallaActual = 'inicio';
function mostrar(id) {
  document.querySelectorAll('.pantalla').forEach(p => p.classList.toggle('activa', p.id === id));
  const antes = pantallaActual;
  pantallaActual = id;
  if (antes === 'mapa' && id !== 'mapa') salirDelMapa();
  if (id === 'inicio') pintarLista();
  if (id === 'ajustes') cargarAjustesUI();
}
function ir(id) { history.pushState({ p: id }, ''); mostrar(id); }
history.replaceState({ p: 'inicio' }, '');
addEventListener('popstate', (e) => {
  const st = e.state || { p: 'inicio' };
  // cerrar diálogos abiertos que no correspondan al estado actual
  document.querySelectorAll('dialog[open]').forEach(d => { if (st.d !== d.id) d.close(); });
  if (st.d) return;
  if (st.p !== pantallaActual) mostrar(st.p);
});
document.querySelectorAll('[data-ir]').forEach(b => b.addEventListener('click', () => ir(b.dataset.ir)));
document.querySelectorAll('[data-atras]').forEach(b => b.addEventListener('click', () => history.back()));

function abrirDialogo(dlg) {
  dlg.showModal();
  history.pushState(Object.assign({}, history.state, { d: dlg.id }), '');
}
document.querySelectorAll('dialog').forEach(d => {
  d.addEventListener('close', () => { if (history.state && history.state.d === d.id) history.back(); });
  // tocar fuera del diálogo lo cierra
  d.addEventListener('click', (e) => { if (e.target === d && !d.dataset.bloqueado) d.close(); });
  d.addEventListener('cancel', (e) => { if (d.dataset.bloqueado) e.preventDefault(); });
});
function cerrarDialogo(dlg) {
  return new Promise(ok => {
    if (!dlg.open) return ok();
    if (history.state && history.state.d === dlg.id) {
      addEventListener('popstate', () => ok(), { once: true });
      dlg.close();
    } else { dlg.close(); ok(); }
  });
}

function preguntar({ titulo, texto, valor, si = 'Aceptar', no = 'Cancelar', peligro = false, soloAviso = false }) {
  const dlg = $('#dlg-confirmar');
  $('#conf-titulo').textContent = titulo;
  $('#conf-texto').textContent = texto || '';
  $('#conf-texto').hidden = !texto;
  const inp = $('#conf-input');
  inp.hidden = valor == null; inp.value = valor || '';
  const bSi = $('#conf-si');
  bSi.textContent = si;
  bSi.className = 'boton' + (peligro ? ' peligro' : '');
  $('#conf-no').hidden = soloAviso;
  $('#conf-no').textContent = no;
  abrirDialogo(dlg);
  if (valor != null) setTimeout(() => { inp.focus(); inp.select(); }, 50);
  return new Promise(ok => {
    let res = null;
    const fin = () => {
      bSi.onclick = null; $('#conf-no').onclick = null; dlg.removeEventListener('close', fin);
      const listo = () => setTimeout(() => ok(res), 0);
      if (history.state && history.state.d === dlg.id) addEventListener('popstate', listo, { once: true }); else listo();
    };
    bSi.onclick = async () => { res = valor != null ? inp.value.trim() : true; await cerrarDialogo(dlg); };
    $('#conf-no').onclick = () => cerrarDialogo(dlg);
    dlg.addEventListener('close', fin);
  });
}

// ================= Lista de rutas =================
// Deja el inicio en un apartado. Con «r», quita el filtro si no dejaría verla
function irA(apartado, r) {
  aj.apartado = apartado;
  if (r && aj.filtro !== 'todas' && (aj.filtro === 'hechas') !== ((r.salidas || []).length > 0)) aj.filtro = 'todas';
  guardarAjustes();
}
async function pintarLista() {
  const turno = pintarLista._n = (pintarLista._n || 0) + 1;
  const rutas = (await DB.rutas()).sort((a, b) => b.importada - a.importada);
  if (turno !== pintarLista._n) return;      // hay otro repintado más reciente en marcha
  const ul = $('#lista');
  ul.innerHTML = '';
  $('#vacio').hidden = rutas.length > 0;
  // Compartidas: solo el enlace y sin hacer. Todo lo demás (con GPX, grabado o ya hecho) está en Mis rutas
  const hecha = (r) => (r.salidas || []).length > 0;
  const compartidas = rutas.filter(r => Enlaces.esPendiente(r) && !hecha(r));
  const mias = rutas.filter(r => !compartidas.includes(r));
  const enMias = aj.apartado === 'mias';
  $('#apartados').hidden = !rutas.length;
  $('#apartados').querySelectorAll('[data-a]').forEach(b => {
    const on = b.dataset.a === aj.apartado;
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    b.querySelector('span').textContent = fmtNum((b.dataset.a === 'mias' ? mias : compartidas).length);
  });
  const grupos = { todas: mias, pendientes: mias.filter(r => !hecha(r)), hechas: mias.filter(hecha) };
  const visibles = enMias ? grupos[aj.filtro] : compartidas;
  $('#filtro').hidden = !enMias || !mias.length;
  $('#filtro').querySelectorAll('[data-v]').forEach(b => {
    const on = b.dataset.v === aj.filtro;
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    b.querySelector('span').textContent = fmtNum(grupos[b.dataset.v].length);
  });
  $('#anadir-enlace').hidden = !!rutas.length && enMias;
  $('#sin-filtro').hidden = !rutas.length || visibles.length > 0;
  $('#sin-filtro').textContent = !enMias ? 'No tienes rutas compartidas por hacer. Comparte una desde Wikiloc y elige «Rutas».'
    : !mias.length ? 'Todavía no has cargado ninguna ruta. Importa su GPX con el botón de abajo.'
    : aj.filtro === 'hechas' ? 'Todavía no has hecho ninguna.' : 'No te queda ninguna pendiente.';
  Copia.pintarAviso();
  const enc = $('#en-curso');
  const rc = salida && !salida.libre && rutas.find(x => x.id === salida.rutaId);
  if (salida && !salida.libre && !rc) { salida = null; guardarSalida(); }
  enc.hidden = !salida;
  $('#grabar span').textContent = salida && salida.libre ? 'Grabando…' : 'Grabar ruta';
  $('#grabar').classList.toggle('activa', !!(salida && salida.libre));
  if (salida) {
    const nombre = salida.libre ? 'Grabación sin ruta' : esc(rc.nombre);
    enc.innerHTML = `<span class="lead">${ico(salida.pausadaDesde ? 'pause-f' : salida.libre ? 'record-f' : 'play-f')}</span>
      <span class="g"><span class="etq">${salida.libre ? 'Grabación en curso' : 'Ruta en curso'}${salida.pausadaDesde ? ' · en pausa' : ''}</span><b>${nombre}</b>
      <span>${fmtCrono(tiempoSalida())} · ${fmtKm(salida.distancia)} andados</span></span>${ico('caret-right')}`;
    enc.onclick = () => salida.libre ? abrirGrabacion() : abrirRuta(rc.id);
  }
  for (const r of visibles) {
    const li = document.createElement('li');
    li.className = 'ruta';
    const s = r.resumen;
    if (Enlaces.esPendiente(r)) {
      li.innerHTML = `${Imagenes.mini(r) ? `<img class="mini-captura" alt="" src="${Imagenes.mini(r)}">` : `<span class="mini-enlace">${ico('link-simple')}</span>`}
        <div class="cuerpo"><div class="nombre">${esc(r.nombre)}</div>
        <div class="cifras">Enlace de ${esc(Enlaces.sitio(r.enlace))}</div>
        ${r.desc ? `<div class="desc-corta">${esc(r.desc.split('\n')[0])}</div>` : ''}
        <div class="etiquetas">${mediaEstrellas(r.salidas) ? `<span class="etiqueta estrellas-tag">${ico('star-f')}${fmtNum(mediaEstrellas(r.salidas), 1)}</span>` : ''}
        ${hecha(r) ? `<span class="etiqueta destacada">${ico('check')}Hecha ${r.salidas.length === 1 ? '1 vez' : r.salidas.length + ' veces'}</span>` : ''}
        <span class="etiqueta">Falta el GPX</span></div></div>
        <span class="abrir">${ico('caret-right')}</span>`;
      li.addEventListener('click', () => Enlaces.abrir(r.id));
      ul.appendChild(li);
      continue;
    }
    const cifras = [fmtKm(s.distancia)];
    if (s.subida) cifras.push('↑ ' + fmtM(s.subida), '↓ ' + fmtM(s.bajada));
    li.innerHTML = `<canvas width="128" height="128"></canvas>
      <div class="cuerpo"><div class="nombre">${esc(r.nombre)}</div>
      <div class="cifras">${cifras.join(' · ')}</div>
      ${r.desc ? `<div class="desc-corta">${esc(r.desc.split('\n')[0])}</div>` : ''}
      <div class="etiquetas">${mediaEstrellas(r.salidas) ? `<span class="etiqueta estrellas-tag">${ico('star-f')}${fmtNum(mediaEstrellas(r.salidas), 1)}</span>` : ''}
      ${(r.salidas || []).length ? `<span class="etiqueta destacada">${ico('check')}Hecha ${r.salidas.length === 1 ? '1 vez' : r.salidas.length + ' veces'}</span>` : ''}
      ${r.offline ? `<span class="etiqueta destacada">${ico('download-simple')}Mapa guardado</span>` : ''}
      ${r.origen === 'grabada' ? `<span class="etiqueta grabada">${ico('record-f')}Grabada por ti</span>` : ''}
      ${s.circular ? '<span class="etiqueta">Circular</span>' : ''}
      ${r.nWpts ? `<span class="etiqueta">${r.nWpts} punto${r.nWpts > 1 ? 's' : ''}</span>` : ''}</div></div>
      <span class="abrir">${ico('caret-right')}</span>`;
    dibujarMini(li.querySelector('canvas'), r.mini);
    li.addEventListener('click', () => abrirRuta(r.id));
    ul.appendChild(li);
  }
}

$('#apartados').addEventListener('click', (e) => {
  const b = e.target.closest('[data-a]');
  if (b) { irA(b.dataset.a); pintarLista(); }
});
$('#filtro').addEventListener('click', (e) => {
  const b = e.target.closest('[data-v]');
  if (b) { aj.filtro = b.dataset.v; guardarAjustes(); pintarLista(); }
});

function dibujarMini(cv, mini) {
  const ctx = cv.getContext('2d');
  const est = getComputedStyle(document.documentElement);
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.strokeStyle = est.getPropertyValue('--c-secundario').trim();
  ctx.lineWidth = 7; ctx.lineJoin = ctx.lineCap = 'round';
  ctx.beginPath();
  mini.forEach(([x, y], i) => { const px = 14 + x * 100, py = 14 + y * 100; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
  ctx.stroke();
  ctx.beginPath(); ctx.arc(14 + mini[0][0] * 100, 14 + mini[0][1] * 100, 10, 0, 7);
  ctx.fillStyle = est.getPropertyValue('--c-acento').trim(); ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = est.getPropertyValue('--c-tinta').trim(); ctx.stroke();
}

function hacerMini(t) {
  const c = t.caja, lado = Math.max(c.maxX - c.minX, c.maxY - c.minY) || 1e-9;
  const ox = (lado - (c.maxX - c.minX)) / 2, oy = (lado - (c.maxY - c.minY)) / 2;
  const paso = Math.max(1, Math.floor(t.n / 80)), mini = [];
  for (let i = 0; i < t.n; i += paso) mini.push([+((t.nx[i] - c.minX + ox) / lado).toFixed(3), +((t.ny[i] - c.minY + oy) / lado).toFixed(3)]);
  mini.push([+((t.nx[t.n - 1] - c.minX + ox) / lado).toFixed(3), +((t.ny[t.n - 1] - c.minY + oy) / lado).toFixed(3)]);
  return mini;
}

// ================= Importar GPX =================
const MAX_GPX = 20 * 1048576;
$('#importar').addEventListener('click', () => $('#archivo').click());
$('#archivo').addEventListener('change', async (e) => {
  const archivos = Array.from(e.target.files || []);
  e.target.value = '';
  await importarArchivos(archivos);
});

// Un GPX con horas que viene de una app de grabar es algo que ya has andado: se guarda también como salida
const APPS_GRABAR = /geo ?tracker|opentracks|osmand/i;
function anotarGrabada(meta, track, g) {
  if (!APPS_GRABAR.test(g.creador || '')) return;
  const rec = datosRecorrido(g.puntos);
  if (!rec.conHoras) return;
  const id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  meta.salidas = (meta.salidas || []).concat({ id, fecha: rec.fecha, duracion: rec.duracion, enMov: rec.enMov, distancia: rec.t.total, estrellas: 0, comentario: '', origen: 'gpx' });
  track.grabaciones = (track.grabaciones || []).concat({ id, puntos: rec.pts });
}

async function importarTexto(xml, nombreArchivo, enlace) {
  return guardarGPX(Geo.leerGPX(xml, nombreArchivo), enlace);
}
async function guardarGPX(g, enlace) {
  const t = Geo.preparar(g.puntos);
  const id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const meta = { id, nombre: g.nombre, desc: g.desc, resumen: Geo.resumen(t), mini: hacerMini(t), nWpts: g.waypoints.length, importada: Date.now(), offline: null };
  const web = [enlace].concat(g.enlaces).map(u => Enlaces.limpiarURL(u)).find(u => u && Enlaces.numWikiloc(u));
  if (web) meta.enlace = web;
  const track = { id, puntos: g.puntos, waypoints: g.waypoints };
  anotarGrabada(meta, track, g);
  await DB.guardarRuta(meta, track);
  irA('mias', meta);
  return meta;
}

function comprobarArchivo(f) {
  if (/\.(kmz|kml|fit|tcx)$/i.test(f.name)) throw new Error('solo se admiten archivos GPX');
  if (f.size > MAX_GPX) throw new Error('el archivo es demasiado grande (máximo 20 MB)');
}

// «enlace»: dirección de Wikiloc que ha llegado junto con el archivo; «avisos»: archivos que ya se han rechazado
async function importarArchivos(archivos, enlace = null, avisos = []) {
  if (!archivos.length && !avisos.length) return;
  let ok = 0, ultima = null, unida = false;
  const errores = avisos.slice();
  for (const f of archivos) {
    try {
      comprobarArchivo(f);
      const g = Geo.leerGPX(await f.text(), f.name);
      const e = archivos.length === 1 ? enlace : null;
      // 1. ¿Es el GPX de un enlace pendiente? (mismo número de ruta de Wikiloc)
      let p = await Enlaces.delGPX(g, e);
      if (!p && archivos.length === 1) {
        // 2. ¿Es el recorrido de una ruta que ya tengo? (por ejemplo, grabado con otra app)
        const m = await buscarRutaParecida(Geo.preparar(g.puntos));
        if (m && await preguntar({
          titulo: '¿Es un recorrido de una ruta tuya?',
          texto: `Este GPX coincide con «${m.r.nombre}» (pasa por el ${Math.round(m.f2 * 100)} % de la ruta). Puedes añadirlo como una salida de esa ruta, con sus km reales y tu valoración, o guardarlo como una ruta nueva.`,
          si: 'Añadir como salida', no: 'Ruta nueva'
        })) {
          const reg = await anadirRecorrido(m.r.id, g);
          await pintarLista();
          if (reg) { await abrirRuta(m.r.id); verRecorrido(reg.id); toast('Salida añadida a «' + m.r.nombre + '»'); }
          return;
        }
        // 3. ¿Puede ser de algún enlace pendiente?
        const id = m ? null : await Enlaces.elegir(g);
        if (id) p = { id };
      }
      ultima = p ? await Enlaces.unir(p.id, g) : await guardarGPX(g, e);
      unida = !!p;
      ok++;
    } catch (err) { errores.push(`«${f.name}»: ${err.message}`); }
  }
  await pintarLista();
  if (errores.length) await preguntar({ titulo: ok ? `${ok === 1 ? 'Importada 1 ruta' : 'Importadas ' + ok + ' rutas'}; ${errores.length === 1 ? '1 archivo' : errores.length + ' archivos'} con errores` : 'No se ha guardado nada', texto: errores.join('\n'), si: 'Vale', soloAviso: true });
  else if (ok === 1) {
    const s = !unida && (ultima.salidas || [])[0];
    toast(unida ? 'GPX unido a «' + ultima.nombre + '»' : s ? 'Ruta guardada como hecha el ' + fmtFecha(s.fecha) : 'Ruta guardada');
    abrirRuta(ultima.id);
  } else toast(`${ok} rutas guardadas`);
}

// ---------- Recorridos grabados con otras apps ----------
// Datos de un recorrido: distancia, desnivel, duración y tiempo en movimiento (si el GPX trae horas)
function datosRecorrido(puntos) {
  const pts = puntos.map(p => [p[0], p[1], p[2], p[3]]);
  const t = Geo.preparar(pts, UMBRAL_GPS);
  let enMov = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1][3], b = pts[i][3];
    if (a == null || b == null) continue;
    const dt = b - a;
    if (dt <= 0 || dt > 300000) continue;            // huecos de más de 5 min no cuentan
    if ((t.dist[i] - t.dist[i - 1]) / (dt / 1000) >= 0.3) enMov += dt;   // parado no cuenta
  }
  const t0 = pts[0][3], t1 = pts[pts.length - 1][3];
  return { pts, t, duracion: t0 && t1 && t1 > t0 ? t1 - t0 : 0, enMov, fecha: t0 || Date.now(), conHoras: !!(t0 && t1 && t1 > t0) };
}
// Fracción de puntos de tB (una muestra de 60) que pasan a menos de 80 m de tA
function coincidencia(tA, tB) {
  const paso = Math.max(1, tB.n / 60);
  let cerca = 0, total = 0;
  for (let i = 0; i < tB.n; i += paso) {
    const k = Math.floor(i);
    if (Geo.proyectar(tA, tB.lat[k], tB.lon[k], null).d < 80) cerca++;
    total++;
  }
  return total ? cerca / total : 0;
}
function cajasSeTocan(a, b, m) { return a.minX - m < b.maxX && b.minX - m < a.maxX && a.minY - m < b.maxY && b.minY - m < a.maxY; }
async function buscarRutaParecida(tNuevo) {
  let mejor = null;
  for (const r of await DB.rutas()) {
    if (!r.resumen || !r.resumen.caja || !cajasSeTocan(r.resumen.caja, tNuevo.caja, 0.00002)) continue;
    const d = await DB.track(r.id);
    if (!d) continue;
    const tR = Geo.preparar(d.puntos, r.umbral);
    const f1 = coincidencia(tR, tNuevo), f2 = coincidencia(tNuevo, tR);
    // el recorrido va casi todo por la ruta y cubre buena parte de ella
    if (f1 >= 0.6 && f2 >= 0.4 && (!mejor || f1 + f2 > mejor.s)) mejor = { r, f1, f2, s: f1 + f2 };
  }
  return mejor;
}
function esSalidaRepetida(meta, reg) {
  return (meta.salidas || []).some(s => Math.abs(s.fecha - reg.fecha) < 120000 && Math.abs(s.distancia - reg.distancia) < Math.max(50, reg.distancia * 0.03));
}
// Añade un GPX como salida de una ruta. Devuelve la salida o null si no se añade.
async function anadirRecorrido(rutaId, g) {
  const meta = await DB.ruta(rutaId), datos = await DB.track(rutaId);
  if (!meta || !datos) return null;
  const rec = datosRecorrido(g.puntos);
  const reg = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), fecha: rec.fecha, duracion: rec.duracion, enMov: rec.enMov,
    distancia: rec.t.total, estrellas: 0, comentario: '', origen: 'gpx' };
  if (esSalidaRepetida(meta, reg)) {
    await preguntar({ titulo: 'Ya tienes esta salida', texto: `«${meta.nombre}» ya tiene una salida del ${fmtFecha(reg.fecha)} con la misma distancia. No se añade otra vez.`, si: 'Vale', soloAviso: true });
    return null;
  }
  // Si ese día ya estaba marcada a mano, puede ser la misma salida
  let manual = (meta.salidas || []).find(s => s.origen === 'manual' && fmtFecha(s.fecha) === fmtFecha(reg.fecha));
  if (manual && !await preguntar({ titulo: '¿Es la misma salida?', texto: `Marcaste «${meta.nombre}» como hecha el ${fmtFecha(reg.fecha)}. Si es la misma, el recorrido se une a ella y conserva tu valoración.`, si: 'Es la misma', no: 'Es otra' })) manual = null;
  let resumen = `Fecha: ${fmtFecha(reg.fecha)}\nDistancia: ${fmtKm(reg.distancia)}`;
  if (rec.conHoras) resumen += `\nTiempo total: ${fmtCorta(reg.duracion)}\nEn movimiento: ${fmtCorta(reg.enMov)}`;
  else resumen += '\nEl GPX no trae horas, así que no se sabe el tiempo.';
  if (rec.t.tieneEle) resumen += `\nDesnivel: ↑ ${fmtM(rec.t.desnivelSubida)} · ↓ ${fmtM(rec.t.desnivelBajada)}`;
  const v = await valorar({ titulo: 'Salida de «' + meta.nombre + '»', resumen, estrellas: manual ? manual.estrellas : 0, comentario: manual ? manual.comentario : '' });
  if (manual) { reg.estrellas = manual.estrellas; reg.comentario = manual.comentario; }
  if (v && v !== 'descartar') { reg.estrellas = v.estrellas; reg.comentario = v.comentario; }
  meta.salidas = (meta.salidas || []).filter(s => s !== manual).concat(reg);
  datos.grabaciones = (datos.grabaciones || []).concat({ id: reg.id, puntos: rec.pts });
  await DB.guardarRuta(meta, datos);
  if (ruta && ruta.id === meta.id) ruta.salidas = meta.salidas;
  return reg;
}

// Lo recibido al compartir desde otra app (lo deja el service worker): archivos, un texto con un enlace o los dos
async function importarCompartidos(recibido) {
  if (!('caches' in window)) return;
  const c = await caches.open('rutas-compartidos');
  const claves = await c.keys();
  if (!claves.length && !recibido) return;
  if (!claves.length) return importarArchivos([], null, ['No se ha podido leer lo que has compartido. Prueba otra vez o usa «Importar GPX».']);
  let archivos = [], enlace = null, titulo = '', texto = '';
  const avisos = [];
  for (const req of claves) {
    const r = await c.match(req);
    const partes = new URL(req.url).pathname.split('/');
    try {
      if (partes.includes('compartido-no')) avisos.push(String((await r.json()).aviso));
      else if (partes.includes('compartido-texto')) {
        const d = await r.json();
        const todo = [d.url, d.text, d.title].filter(x => typeof x === 'string');
        const gpx = todo.find(x => /<gpx[\s>]/i.test(x));    // hay apps que mandan el GPX como texto
        if (gpx) archivos.push(new File([gpx.slice(Math.max(0, gpx.search(/<\?xml|<gpx[\s>]/i)))], 'Ruta compartida.gpx'));
        else { titulo = String(d.title || ''); texto = String(d.text || ''); for (const x of todo) enlace = enlace || Enlaces.buscarURL(x); }
      } else archivos.push(await (async () => { const b = await r.blob(); return new File([b], decodeURIComponent(partes.pop()), { type: b.type }); })());
    } catch (e) { }
    await c.delete(req);
  }
  const imagenes = archivos.filter(f => f.type.startsWith('image/'));
  archivos = archivos.filter(f => !imagenes.includes(f));
  if (enlace) {
    // Con un enlace, la imagen que venga con él es la de la ruta; otros archivos que no sean un GPX no importan
    const buenos = [];
    for (const f of archivos) { try { comprobarArchivo(f); Geo.leerGPX(await f.text(), f.name); buenos.push(f); } catch (e) { } }
    if (buenos.length) return importarArchivos(buenos, enlace);
    if (!archivos.length || Enlaces.numWikiloc(enlace)) return Enlaces.guardar(enlace, titulo, texto, imagenes[0]);
  }
  if (imagenes.length && !archivos.length && !avisos.length) return Enlaces.recibirCaptura(imagenes[0]);
  if (!archivos.length && !avisos.length) avisos.push('Lo que has compartido no tiene ningún enlace ni ningún GPX.');
  await importarArchivos(archivos, null, avisos);
}

$('#ejemplo').addEventListener('click', async () => {
  const meta = await importarTexto(gpxEjemplo(), 'ejemplo.gpx');
  await pintarLista();
  abrirRuta(meta.id);
});

// Ruta de ejemplo aproximada: Puerto de Cotos – Peñalara
function gpxEjemplo() {
  const base = [
    [40.82245, -3.96260, 1830], [40.82540, -3.96050, 1880], [40.82930, -3.95820, 1960], [40.83310, -3.95700, 2030],
    [40.83660, -3.95600, 2100], [40.84000, -3.95560, 2180], [40.84380, -3.95600, 2270], [40.84590, -3.95640, 2285],
    [40.84860, -3.95610, 2350], [40.85070, -3.95590, 2428]
  ];
  let trk = '';
  for (let i = 0; i < base.length - 1; i++) {
    const [a, b] = [base[i], base[i + 1]];
    for (let k = 0; k < 12; k++) {
      const f = k / 12;
      const ruido = Math.sin((i * 12 + k) * 1.7) * 0.00012;
      trk += `<trkpt lat="${(a[0] + (b[0] - a[0]) * f + ruido).toFixed(6)}" lon="${(a[1] + (b[1] - a[1]) * f - ruido).toFixed(6)}"><ele>${(a[2] + (b[2] - a[2]) * f).toFixed(1)}</ele></trkpt>`;
    }
  }
  const u = base[base.length - 1];
  trk += `<trkpt lat="${u[0]}" lon="${u[1]}"><ele>${u[2]}</ele></trkpt>`;
  return `<?xml version="1.0"?><gpx version="1.1" creator="Rutas" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="40.82245" lon="-3.96260"><ele>1830</ele><name>Puerto de Cotos</name><desc>Inicio. Aparcamiento y estación de tren.</desc></wpt>
  <wpt lat="40.84590" lon="-3.95640"><ele>2285</ele><name>Dos Hermanas</name><desc>Collado entre las dos cumbres.</desc></wpt>
  <wpt lat="40.85070" lon="-3.95590"><ele>2428</ele><name>Pico de Peñalara</name><desc>Cumbre más alta de la sierra de Guadarrama.</desc></wpt>
  <trk><name>Ejemplo: Cotos – Peñalara (aproximada)</name><desc>Ruta de ejemplo con un trazado aproximado, solo para probar la app.</desc><trkseg>${trk}</trkseg></trk></gpx>`;
}

// ================= Mapa =================
const URL_IGN = (z, x, y) => `https://www.ign.es/wmts/mapa-raster?service=WMTS&request=GetTile&version=1.0.0&layer=MTN&style=default&tilematrixset=GoogleMapsCompatible&format=image/jpeg&TileMatrix=${z}&TileCol=${x}&TileRow=${y}`;

let mapa = null, perfil = null;
let ruta = null;      // meta
let trk = null;       // track preparado
let wpts = [];        // waypoints con su distancia en el track
let cursorPerfil = null;

const gps = { activo: false, siguiendo: false, watch: null, pos: null, progreso: null, sobreRuta: false, distTrack: null };
const brujula = { rumbo: null, t: 0, sx: 0, sy: 0 };

function crearMapa() {
  mapa = new Mapa($('#lienzo'), {
    url: URL_IGN, zNativo: 17, zMin: 5, zMax: 19,
    offline: async (k) => { try { const v = await DB.tesela(k); return v && v.blob; } catch (e) { return null; } },
    permitirGiro: aj.giro
  });
  mapa.capas.push(capaTrack, capaGrabado, capaWaypoints, capaPosicion);
  mapa.alInteractuar = () => { if (gps.siguiendo) { gps.siguiendo = false; pintarBotonGPS(); } };
  mapa.alTocar = tocarMapa;
  mapa.alCambiar = () => { actualizarBrujula(); actualizarEscala(); };
  perfil = new Perfil($('#perfil'));
  perfil.alCursor = (d) => { cursorPerfil = d; mapa.pintar(); };
  new ResizeObserver(() => {
    const h = $('#hoja').getBoundingClientRect().height;
    $('#mapa').style.setProperty('--alto-hoja', h + 'px');
  }).observe($('#hoja'));
}

function margenesMapa() {
  return { arriba: 80, abajo: $('#hoja').getBoundingClientRect().height + 30, izq: 30, der: 70 };
}

async function abrirRuta(id) {
  const meta = await DB.ruta(id), datos = await DB.track(id);
  if (!meta || !datos) return toast('No se encuentra la ruta');
  if (!mapa) crearMapa();
  libre = false; verGrab = null;
  $('#menu-ruta').hidden = false;
  ruta = meta;
  trk = Geo.preparar(datos.puntos, meta.umbral);
  wpts = datos.waypoints.map(w => {
    const p = Geo.proyectar(trk, w.lat, w.lon, null);
    return Object.assign({}, w, { nx: Geo.lon2x(w.lon), ny: Geo.lat2y(w.lat), d: p && p.d < 200 ? p.progreso : null });
  });
  $('#titulo-ruta').textContent = meta.nombre;
  $('#ficha').hidden = true;
  cursorPerfil = null;
  gps.progreso = null; gps.sobreRuta = false;
  if (pantallaActual !== 'mapa') ir('mapa');
  mapa.redimensionar();
  perfil.set(trk, wpts.filter(w => w.d != null));
  $('#sin-ele').hidden = trk.tieneEle;
  $('#perfil').hidden = !trk.tieneEle;
  actualizarDatos();
  actualizarAvisoOffline();
  mapa.rot = 0;
  requestAnimationFrame(() => mapa.encuadrar(trk.caja, margenesMapa(), false));
  pintarSalida();
  if (salidaAqui()) { activarGPS(true); toast('Ruta en curso: sigue contando'); }
  else if (aj.gpsAuto) activarGPS(false);
}

function salirDelMapa() {
  if (salidaAqui()) {
    toast(libre ? 'La grabación sigue en curso. Vuelve a ella desde el inicio.' : 'La ruta sigue en curso. Ábrela otra vez para seguir contando.', 3500);
    salida.ultimo = null; salida.sumarSalto = true; guardarSalida();
  }
  cerrarAhorro();
  clearInterval(pintarSalida._t);
  desactivarGPS();
  pararBrujula();
  $('#ficha').hidden = true;
}

$('#volver').addEventListener('click', () => history.back());
$('#zoom-mas').addEventListener('click', () => mapa.zoomEn(mapa.w / 2, mapa.h / 2, 1));
$('#zoom-menos').addEventListener('click', () => mapa.zoomEn(mapa.w / 2, mapa.h / 2, -1));
$('#brujula').addEventListener('click', () => mapa.animarA(mapa.cx, mapa.cy, mapa.z, 0, 350));
$('#asa').addEventListener('click', () => {
  $('#hoja').classList.toggle('plegada');
  setTimeout(() => perfil.pintar(), 0);
});

function actualizarBrujula() {
  $('#aguja').style.transform = `rotate(${mapa.rot}rad)`;
}
function actualizarEscala() {
  const mpp = mapa.metrosPorPixel();
  const max = mpp * 100;
  const pasos = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000];
  const m = pasos.filter(p => p <= max).pop() || 5;
  $('#escala-barra').style.width = (m / mpp) + 'px';
  $('#escala-texto').textContent = m >= 1000 ? (m / 1000) + ' km' : m + ' m';
}

function actualizarAvisoOffline() {
  const chip = $('#aviso-offline');
  if (navigator.onLine) { chip.hidden = true; return; }
  chip.hidden = false;
  chip.innerHTML = ico('cloud-x') + (ruta && ruta.offline ? 'Sin conexión · mapa descargado' : 'Sin conexión · mapa no descargado');
}
addEventListener('online', actualizarAvisoOffline);
addEventListener('offline', actualizarAvisoOffline);

// ---------- Capas del mapa ----------
function capaTrack(ctx, m) {
  if (!trk) return;
  const pts = [];
  let ux = -1e9, uy = -1e9;
  for (let i = 0; i < trk.n; i++) {
    const [x, y] = m.aPantalla(trk.nx[i], trk.ny[i]);
    if (Math.abs(x - ux) + Math.abs(y - uy) >= 1.5 || i === trk.n - 1) { pts.push(x, y); ux = x; uy = y; }
  }
  const g = +aj.grosor;
  const camino = () => { ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); };
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  camino(); ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = g + 3; ctx.stroke();
  camino(); ctx.strokeStyle = aj.color; ctx.lineWidth = g; ctx.stroke();

  // flechas de sentido cada ~110 px
  ctx.fillStyle = '#fff';
  let acum = 55;
  for (let i = 2; i < pts.length; i += 2) {
    const dx = pts[i] - pts[i - 2], dy = pts[i + 1] - pts[i - 1], l = Math.hypot(dx, dy);
    acum += l;
    if (acum >= 110 && l > 0) {
      acum = 0;
      const a = Math.atan2(dy, dx), x = pts[i], y = pts[i + 1], s = Math.max(3, g * 0.7);
      ctx.save(); ctx.translate(x, y); ctx.rotate(a);
      ctx.beginPath(); ctx.moveTo(s, 0); ctx.lineTo(-s, -s); ctx.lineTo(-s * 0.3, 0); ctx.lineTo(-s, s); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }
  // inicio y final
  const ini = m.aPantalla(trk.nx[0], trk.ny[0]), fin = m.aPantalla(trk.nx[trk.n - 1], trk.ny[trk.n - 1]);
  const punto = (p, color, letra) => {
    ctx.beginPath(); ctx.arc(p[0], p[1], 9, 0, 7); ctx.fillStyle = color; ctx.fill();
    ctx.lineWidth = 2.5; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = '800 10px Manrope, system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(letra, p[0], p[1] + 0.5);
  };
  if (!ruta.resumen.circular) punto(fin, '#a3361f', 'F');
  punto(ini, '#46513a', 'I');

  // punto señalado en el perfil
  if (cursorPerfil != null) {
    const p = Geo.puntoEn(trk, cursorPerfil);
    const [x, y] = m.latLonAPantalla(p.lat, p.lon);
    ctx.beginPath(); ctx.arc(x, y, 8, 0, 7); ctx.fillStyle = '#222'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
  }
}

function capaGrabado(ctx, m) {
  const listas = [];
  if (verGrab) listas.push(verGrab);
  if (salida && salidaAqui() && salida.puntos.length) listas.push(salida.puntos);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  for (const pts of listas) {
    const xy = pts.map(p => m.latLonAPantalla(p[0], p[1]));
    const camino = () => { ctx.beginPath(); xy.forEach(([x, y], i) => (i === 0 || pts[i][4]) ? ctx.moveTo(x, y) : ctx.lineTo(x, y)); };
    camino(); ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 7; ctx.stroke();
    camino(); ctx.strokeStyle = '#0a8f8f'; ctx.lineWidth = 4; ctx.stroke();
    // tramos sin datos (pausa o app cerrada): línea discontinua
    ctx.setLineDash([3, 6]); ctx.lineWidth = 3; ctx.beginPath();
    for (let i = 1; i < pts.length; i++) if (pts[i][4]) { ctx.moveTo(xy[i - 1][0], xy[i - 1][1]); ctx.lineTo(xy[i][0], xy[i][1]); }
    ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(xy[0][0], xy[0][1], 6, 0, 7); ctx.fillStyle = '#0a8f8f'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
  }
}

function capaWaypoints(ctx, m) {
  ctx.font = '700 12px Manrope, system-ui'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  for (const w of wpts) {
    const [x, y] = m.aPantalla(w.nx, w.ny);
    if (x < -40 || y < -40 || x > m.w + 40 || y > m.h + 40) continue;
    // chincheta
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x - 4, y - 8, x - 10, y - 12, x - 10, y - 20);
    ctx.arc(x, y - 20, 10, Math.PI, 0);
    ctx.bezierCurveTo(x + 10, y - 12, x + 4, y - 8, x, y);
    ctx.fillStyle = '#e3a12c'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#46513a'; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y - 20, 4, 0, 7); ctx.fillStyle = '#46513a'; ctx.fill();
    if (m.z >= 14.5) {
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,.9)';
      ctx.strokeText(w.nombre, x + 13, y - 20); ctx.fillStyle = '#46513a'; ctx.fillText(w.nombre, x + 13, y - 20);
    }
  }
}

function capaPosicion(ctx, m) {
  if (!gps.activo || !gps.pos) return;
  const { lat, lon, acc } = gps.pos;
  const [x, y] = m.latLonAPantalla(lat, lon);
  const r = acc / m.metrosPorPixel();
  if (r > 10) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7);
    ctx.fillStyle = 'rgba(26,115,232,.13)'; ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(26,115,232,.45)'; ctx.stroke();
  }
  const rumbo = rumboActual();
  if (rumbo != null) {
    const a = rumbo * Math.PI / 180 + m.rot - Math.PI / 2;
    const gr = ctx.createRadialGradient(x, y, 4, x, y, 46);
    gr.addColorStop(0, 'rgba(26,115,232,.55)'); gr.addColorStop(1, 'rgba(26,115,232,0)');
    ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, 46, a - 0.45, a + 0.45); ctx.closePath();
    ctx.fillStyle = gr; ctx.fill();
  }
  ctx.beginPath(); ctx.arc(x, y, 8, 0, 7);
  ctx.fillStyle = gps.pos.viejo ? '#8a8f99' : '#1a73e8'; ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
}

function tocarMapa(x, y) {
  let mejor = null, dmin = 26;
  for (const w of wpts) {
    const [px, py] = mapa.aPantalla(w.nx, w.ny);
    const d = Math.hypot(px - x, py - 14 - y);
    if (d < dmin) { dmin = d; mejor = w; }
  }
  if (mejor) mostrarFicha(mejor); else $('#ficha').hidden = true;
}

function mostrarFicha(w) {
  $('#ficha-titulo').textContent = w.nombre;
  const datos = [];
  if (w.ele != null) datos.push('Altitud ' + fmtM(w.ele));
  if (w.d != null) datos.push('Km ' + fmtNum(w.d / 1000, 2) + ' de la ruta');
  if (gps.pos) datos.push('A ' + fmtKm(Geo.distancia(gps.pos.lat, gps.pos.lon, w.lat, w.lon)) + ' en línea recta');
  if (w.d != null && gps.sobreRuta && gps.progreso != null) {
    const falta = w.d - gps.progreso;
    datos.push(falta >= 0 ? 'Quedan ' + fmtKm(falta) + ' por la ruta' : 'Ya pasado');
  }
  if (w.tipo) datos.push(w.tipo);
  $('#ficha-datos').innerHTML = datos.map(d => `<span>${esc(d)}</span>`).join('');
  $('#ficha-desc').textContent = w.desc || '';
  $('#ficha-desc').hidden = !w.desc;
  const enl = (w.enlaces || []).filter(u => /^https?:/i.test(u));
  $('#ficha-enlaces').innerHTML = enl.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener">${/\.(jpe?g|png|webp)(\?|$)/i.test(u) ? 'Ver foto' : 'Abrir enlace'}${enl.length > 1 ? ' ' + (i + 1) : ''}</a>`).join('');
  $('#ficha').hidden = false;
}
$('#ficha-cerrar').addEventListener('click', () => { $('#ficha').hidden = true; });

// ---------- Datos de la hoja inferior ----------
function celda(valor, etiqueta) { return `<div class="dato"><b>${valor}</b><span>${etiqueta}</span></div>`; }

function actualizarDatos() {
  pintarAhorro();
  if (libre) return datosGrabacion();
  if (!trk) return;
  const est = $('#estado-gps');
  let html;
  if (salidaAqui()) {
    const p = gps.progreso, est = estimacion();
    const hayP = p != null;
    html = celda(fmtCrono(tiempoSalida()), salida.pausadaDesde ? 'En pausa' : 'Tiempo')
      + celda(fmtKm(salida.distancia), 'Andado')
      + celda(hayP ? fmtKm(trk.total - p) : '—', 'Quedan')
      + celda(est ? fmtHora(Date.now() + est.ms) : '—', est && est.ajustado ? 'Llegada' : 'Llegada MIDE');
    if (trk.tieneEle && hayP) html += celda('↑ ' + fmtM(trk.desnivelSubida - Geo.enDistancia(trk, trk.subida, p)), 'Subida rest.')
      + celda('↓ ' + fmtM(trk.desnivelBajada - Geo.enDistancia(trk, trk.bajada, p)), 'Bajada rest.');
    else html += celda('—', 'Subida rest.') + celda('—', 'Bajada rest.');
    const kmh = salida.enMov > 60000 ? salida.distancia / 1000 / (salida.enMov / 3600000) : null;
    html += celda(est ? fmtCorta(est.ms) : '—', 'Falta') + celda(kmh ? fmtNum(kmh, 1) : '—', 'km/h mov.');
    perfil.setPosicion(hayP ? p : null);
  } else if (gps.activo && gps.pos && gps.sobreRuta && gps.progreso != null) {
    const p = gps.progreso;
    html = celda(fmtKm(p), 'Recorrido') + celda(fmtKm(trk.total - p), 'Quedan');
    if (trk.tieneEle) {
      html += celda('↑ ' + fmtM(trk.desnivelSubida - Geo.enDistancia(trk, trk.subida, p)), 'Subida rest.')
        + celda('↓ ' + fmtM(trk.desnivelBajada - Geo.enDistancia(trk, trk.bajada, p)), 'Bajada rest.');
    } else html += celda(fmtKm(trk.total), 'Total') + celda('—', '');
    perfil.setPosicion(p);
  } else {
    html = celda(fmtKm(trk.total), 'Distancia');
    const mide = fmtCorta(horasMIDE(trk.total, trk.desnivelSubida, trk.desnivelBajada) * 3600000);
    if (trk.tieneEle) html += celda('↑ ' + fmtM(trk.desnivelSubida), 'Desnivel +') + celda('↓ ' + fmtM(trk.desnivelBajada), 'Desnivel −') + celda(mide, 'Tiempo est.');
    else html += celda('—', 'Desnivel') + celda('—', '') + celda(mide, 'Tiempo est.');
    perfil.setPosicion(null);
  }
  $('#datos').innerHTML = html;

  if (!gps.activo) { est.hidden = true; return; }
  est.hidden = false;
  est.classList.remove('fuera');
  const rumbo = rumboActual();
  const txtRumbo = rumbo != null ? ' · Rumbo ' + Math.round(rumbo) + '° ' + cardinal(rumbo) : '';
  if (!gps.pos) { est.textContent = 'Buscando señal GPS…' + txtRumbo; return; }
  const precision = ' · ±' + Math.round(gps.pos.acc) + ' m';
  if (gps.sobreRuta) {
    const alt = trk.tieneEle ? 'Altitud ' + fmtM(Geo.enDistancia(trk, trk.ele, gps.progreso)) : 'En ruta';
    est.textContent = alt + txtRumbo + precision;
  } else {
    est.classList.add('fuera');
    const dIni = Geo.distancia(gps.pos.lat, gps.pos.lon, trk.lat[0], trk.lon[0]);
    est.textContent = (gps.progreso == null && dIni > 1000 && gps.distTrack > 1000)
      ? 'Lejos de la ruta · inicio a ' + fmtKm(dIni) + txtRumbo
      : 'Fuera de ruta · a ' + fmtKm(gps.distTrack) + ' del track' + txtRumbo;
  }
}

function datosGrabacion() {
  const est = $('#estado-gps');
  if (!salida) { $('#datos').innerHTML = ''; est.hidden = true; return; }
  const kmh = salida.enMov > 60000 ? salida.distancia / 1000 / (salida.enMov / 3600000) : null;
  const t = trkGrab && trkGrab.tieneEle ? trkGrab : null;
  $('#datos').innerHTML = celda(fmtCrono(tiempoSalida()), salida.pausadaDesde ? 'En pausa' : 'Tiempo')
    + celda(fmtKm(salida.distancia), 'Andado')
    + celda(kmh ? fmtNum(kmh, 1) : '—', 'km/h mov.')
    + celda(gps.pos && gps.pos.alt != null ? fmtM(gps.pos.alt) : '—', 'Altitud GPS')
    + celda(t ? '↑ ' + fmtM(t.desnivelSubida) : '—', 'Subida')
    + celda(t ? '↓ ' + fmtM(t.desnivelBajada) : '—', 'Bajada')
    + celda(fmtCorta(salida.enMov), 'En movim.')
    + celda(fmtHora(salida.inicio), 'Salida');
  est.hidden = !gps.activo;
  est.classList.remove('fuera');
  if (!gps.activo) return;
  const rumbo = rumboActual();
  const txtRumbo = rumbo != null ? ' · Rumbo ' + Math.round(rumbo) + '° ' + cardinal(rumbo) : '';
  est.textContent = !gps.pos ? 'Buscando señal GPS…' + txtRumbo
    : (salida.pausadaDesde ? 'En pausa: no se graba' : 'Grabando') + txtRumbo + ' · ±' + Math.round(gps.pos.acc) + ' m';
}

// ================= GPS =================
let wakeLock = null;
async function pedirPantalla() {
  if (!aj.pantalla || !gps.activo || !('wakeLock' in navigator) || document.hidden) return;
  try { if (!wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch (e) { }
}
function soltarPantalla() { if (wakeLock) { wakeLock.release().catch(() => { }); wakeLock = null; } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && pantallaActual === 'mapa') { pedirPantalla(); if (gps.activo) iniciarBrujula(); } });

function pintarBotonGPS() {
  const b = $('#gps');
  b.classList.toggle('activo', gps.activo);
  b.classList.toggle('siguiendo', gps.activo && gps.siguiendo);
  b.classList.toggle('buscando', gps.activo && !gps.pos);
}

function activarGPS(seguir) {
  if (!('geolocation' in navigator)) { toast('Este navegador no tiene GPS'); return; }
  gps.activo = true; gps.siguiendo = seguir; gps.pos = null;
  gps.watch = navigator.geolocation.watchPosition(nuevaPosicion, errorGPS, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
  iniciarBrujula();
  pedirPantalla();
  pintarBotonGPS(); actualizarDatos();
}
function desactivarGPS() {
  if (gps.watch != null) navigator.geolocation.clearWatch(gps.watch);
  gps.watch = null; gps.activo = false; gps.siguiendo = false; gps.pos = null; gps.progreso = null; gps.sobreRuta = false;
  soltarPantalla(); pararBrujula();
  pintarBotonGPS();
  if (trk || libre) { actualizarDatos(); mapa.pintar(); }
}
$('#gps').addEventListener('click', () => {
  if (!gps.activo) activarGPS(true);
  else if (!gps.siguiendo) { gps.siguiendo = true; pintarBotonGPS(); if (gps.pos) centrarEnPosicion(true); }
  else if (salidaAqui()) { gps.siguiendo = false; pintarBotonGPS(); toast('Con la ruta empezada, el GPS sigue activo'); }
  else desactivarGPS();
});

function errorGPS(e) {
  if (e.code === 1) { toast('Sin permiso para usar la ubicación. Actívalo en los ajustes del navegador.', 4500); desactivarGPS(); }
  else if (gps.pos) { gps.pos.viejo = true; mapa.pintar(); }
}

function nuevaPosicion(p) {
  const c = p.coords;
  const primera = !gps.pos;
  gps.pos = { lat: c.latitude, lon: c.longitude, acc: c.accuracy || 0, alt: c.altitude, rumboGPS: (c.speed > 0.8 && c.heading != null && !isNaN(c.heading)) ? c.heading : null, t: Date.now() };
  if (trk) {
    const pr = Geo.proyectar(trk, gps.pos.lat, gps.pos.lon, gps.progreso);
    gps.distTrack = pr.d;
    const umbral = +aj.fuera + Math.min(50, gps.pos.acc * 0.5);
    gps.sobreRuta = pr.d <= umbral;
    if (gps.sobreRuta) gps.progreso = pr.progreso;
  }
  registrarSalida(gps.pos);
  if (gps.siguiendo) centrarEnPosicion(!primera);
  else if (primera && trk) {
    // si estás cerca de la ruta, encuadrar ruta y posición juntas
    if (gps.distTrack < 3000) {
      const x = Geo.lon2x(gps.pos.lon), y = Geo.lat2y(gps.pos.lat), c2 = trk.caja;
      mapa.encuadrar({ minX: Math.min(c2.minX, x), maxX: Math.max(c2.maxX, x), minY: Math.min(c2.minY, y), maxY: Math.max(c2.maxY, y) }, margenesMapa(), true);
    }
  }
  pintarBotonGPS();
  actualizarDatos();
  mapa.pintar();
}

function centrarEnPosicion(animar) {
  const x = Geo.lon2x(gps.pos.lon), y = Geo.lat2y(gps.pos.lat);
  const z = Math.max(mapa.z, 15);
  // situar la posición en el centro de la zona visible (entre la barra y la hoja)
  const objetivoY = (64 + (mapa.h - $('#hoja').getBoundingClientRect().height)) / 2;
  const dy = objetivoY - mapa.h / 2;
  const W = 256 * Math.pow(2, z), c = Math.cos(-mapa.rot), s = Math.sin(-mapa.rot);
  const cx = x - (-dy * s) / W, cy = y - (dy * c) / W;
  if (animar) mapa.animarA(cx, cy, z, mapa.rot, 400); else mapa.setVista(cx, cy, z);
}

// ================= Brújula =================
function rumboActual() {
  if (brujula.rumbo != null && Date.now() - brujula.t < 3000) return brujula.rumbo;
  if (gps.pos && gps.pos.rumboGPS != null) return gps.pos.rumboGPS;
  return null;
}
function alOrientar(e) {
  let r = null;
  if (e.webkitCompassHeading != null) r = e.webkitCompassHeading;
  else if (e.absolute && e.alpha != null) r = 360 - e.alpha;
  if (r == null || isNaN(r)) return;
  const giroPantalla = (screen.orientation && screen.orientation.angle) || 0;
  r = (r + giroPantalla + 360) % 360;
  // suavizado con vectores para evitar saltos en 0/360
  const a = r * Math.PI / 180;
  brujula.sx = brujula.sx * 0.8 + Math.sin(a) * 0.2;
  brujula.sy = brujula.sy * 0.8 + Math.cos(a) * 0.2;
  brujula.rumbo = (Math.atan2(brujula.sx, brujula.sy) * 180 / Math.PI + 360) % 360;
  const antes = brujula.t;
  brujula.t = Date.now();
  if (brujula.t - antes > 120) { mapa.pintar(); actualizarDatos(); }
}
function iniciarBrujula() {
  pararBrujula();
  if ('ondeviceorientationabsolute' in window) addEventListener('deviceorientationabsolute', alOrientar);
  else addEventListener('deviceorientation', alOrientar);
}
function pararBrujula() {
  removeEventListener('deviceorientationabsolute', alOrientar);
  removeEventListener('deviceorientation', alOrientar);
  brujula.rumbo = null;
}

// ================= Salida: empezar, pausar, terminar y grabar =================
let salida = null;
try { salida = JSON.parse(localStorage.getItem('rutas-salida') || 'null'); } catch (e) { }
if (salida && !salida.puntos) salida.puntos = [];
// si la app se cerró con una salida en curso, el tramo sin datos se unirá en línea recta
if (salida) { salida.ultimo = null; salida.sumarSalto = !salida.pausadaDesde; }
let libre = false;     // el mapa muestra una grabación sin ruta
let trkGrab = null;    // recorrido grabado preparado (perfil y desnivel de la grabación libre)
let verGrab = null;    // recorrido de una salida anterior que se está viendo en el mapa
const UMBRAL_GPS = 10; // umbral de desnivel para altitudes del GPS (más ruidosas)

function guardarSalida() { if (salida) localStorage.setItem('rutas-salida', JSON.stringify(salida)); else localStorage.removeItem('rutas-salida'); }
function salidaAqui() { return !!(salida && (libre ? salida.libre : (ruta && salida.rutaId === ruta.id))); }
function tiempoSalida() { return salida ? (salida.pausadaDesde || Date.now()) - salida.inicio - salida.pausas : 0; }
function nuevaSalida(extra) {
  return Object.assign({ rutaId: null, libre: false, inicio: Date.now(), pausas: 0, pausadaDesde: null, distancia: 0, enMov: 0, ultimo: null, progresoInicio: null, puntos: [] }, extra);
}

// Método MIDE: 4 km/h en llano, 400 m/h subiendo, 600 m/h bajando (horas)
function horasMIDE(dist, sub, baj) {
  const th = dist / 1000 / 4, tv = sub / 400 + baj / 600;
  return Math.max(th, tv) + Math.min(th, tv) / 2;
}
// Tiempo que falta (ms). Tras 1 km se ajusta a tu ritmo en movimiento.
function estimacion() {
  if (!trk || gps.progreso == null) return null;
  const p = gps.progreso;
  const acum = (arr, d) => Geo.enDistancia(trk, arr, d);
  const h = horasMIDE(trk.total - p, trk.desnivelSubida - acum(trk.subida, p), trk.desnivelBajada - acum(trk.bajada, p));
  let factor = 1;
  if (salidaAqui() && salida.progresoInicio != null && p - salida.progresoInicio >= 1000 && salida.enMov > 600000) {
    const p0 = salida.progresoInicio;
    const hecho = horasMIDE(p - p0, acum(trk.subida, p) - acum(trk.subida, p0), acum(trk.bajada, p) - acum(trk.bajada, p0));
    if (hecho > 0.05) factor = Math.max(0.4, Math.min(2.5, (salida.enMov / 3600000) / hecho));
  }
  return { ms: h * factor * 3600000, ajustado: factor !== 1 };
}

// Suma la distancia andada y guarda el punto, filtrando el ruido del GPS
function registrarSalida(p) {
  if (!salidaAqui() || salida.pausadaDesde || p.acc > 40) return;
  if (!libre && salida.progresoInicio == null && gps.sobreRuta) salida.progresoInicio = gps.progreso;
  const punto = [+p.lat.toFixed(6), +p.lon.toFixed(6), p.alt != null && isFinite(p.alt) ? +p.alt.toFixed(1) : null, p.t];
  const u = salida.ultimo;
  if (!u) {
    if (salida.puntos.length) {
      // vuelta tras una pausa o tras cerrar la app: el tramo se une en línea recta
      const a = salida.puntos[salida.puntos.length - 1];
      const d = Geo.distancia(a[0], a[1], p.lat, p.lon);
      if (d < Math.max(8, p.acc * 0.6)) { salida.ultimo = { lat: a[0], lon: a[1], t: p.t }; guardarSalida(); return; }
      if (salida.sumarSalto) salida.distancia += d;
      punto.push(1);
    }
    salida.sumarSalto = false;
    salida.puntos.push(punto);
    salida.ultimo = { lat: p.lat, lon: p.lon, t: p.t };
    guardarSalida(); despuesDeRegistrar();
    return;
  }
  const d = Geo.distancia(u.lat, u.lon, p.lat, p.lon);
  if (d < Math.max(8, p.acc * 0.6)) return;
  salida.distancia += d;
  salida.enMov += Math.min(p.t - u.t, d / 0.3 * 1000); // no cuenta como movimiento estar parado mucho rato
  salida.ultimo = { lat: p.lat, lon: p.lon, t: p.t };
  salida.puntos.push(punto);
  guardarSalida(); despuesDeRegistrar();
}
function despuesDeRegistrar() {
  if (libre && (!trkGrab || salida.puntos.length - trkGrab.n >= 3 || salida.puntos.length < 30)) rehacerGrab();
}
function rehacerGrab() {
  trkGrab = salida && salida.puntos.length >= 2 ? Geo.preparar(salida.puntos.map(p => p.slice(0, 4)), UMBRAL_GPS) : null;
  if (!libre) return;
  const conEle = !!(trkGrab && trkGrab.tieneEle);
  $('#perfil').hidden = !conEle; $('#sin-ele').hidden = true;
  perfil.set(conEle ? trkGrab : null);
  if (conEle) perfil.setPosicion(trkGrab.total);
}

function pintarSalida() {
  const aqui = salidaAqui();
  $('#sal-empezar').hidden = aqui || libre;
  $('#sal-pausa').hidden = $('#sal-terminar').hidden = $('#sal-ahorro').hidden = !aqui;
  if (aqui) $('#sal-pausa').innerHTML = salida.pausadaDesde ? ico('play-f') + '<span>Seguir</span>' : ico('pause-f') + '<span>Pausar</span>';
  if (!aqui) cerrarAhorro();
  clearInterval(pintarSalida._t);
  if (aqui && !salida.pausadaDesde) pintarSalida._t = setInterval(() => { if (pantallaActual === 'mapa' && !document.hidden) actualizarDatos(); }, 1000);
}

async function confirmarDescartarOtra() {
  if (!salida || salidaAqui()) return true;
  const otra = salida.libre ? { nombre: 'la grabación en curso' } : await DB.ruta(salida.rutaId);
  if (!otra) return true;
  return !!await preguntar({ titulo: 'Hay otra salida en curso', texto: `«${otra.nombre}» está empezada. Si empiezas esta, aquella se descarta sin guardarse.`, si: 'Empezar esta', peligro: true });
}

async function empezarSalida() {
  if (!await confirmarDescartarOtra()) return;
  if (gps.pos) {
    const dIni = Geo.distancia(gps.pos.lat, gps.pos.lon, trk.lat[0], trk.lon[0]);
    const dFin = Geo.distancia(gps.pos.lat, gps.pos.lon, trk.lat[trk.n - 1], trk.lon[trk.n - 1]);
    if (!ruta.resumen.circular && dFin < 300 && dIni > 600) {
      if (await preguntar({ titulo: 'Estás en el final de la ruta', texto: '¿Quieres invertir el sentido para recorrerla desde aquí?', si: 'Invertir' })) await invertirRuta();
    } else if (dIni > 500 && !gps.sobreRuta) {
      if (!await preguntar({ titulo: 'Estás lejos del inicio', texto: `El inicio está a ${fmtKm(dIni)} en línea recta. ¿Empezar igualmente?`, si: 'Empezar' })) return;
    }
  }
  salida = nuevaSalida({ rutaId: ruta.id });
  guardarSalida();
  verGrab = null;
  if (!gps.activo) activarGPS(true);
  else { gps.siguiendo = true; pintarBotonGPS(); if (gps.pos) centrarEnPosicion(true); }
  if (gps.pos) registrarSalida(gps.pos);
  pintarSalida(); actualizarDatos(); mapa.pintar();
  toast('¡Buena ruta! Cronómetro en marcha y recorrido grabándose');
}

// Grabar sin ruta cargada
async function empezarGrabacion() {
  if (salida && salida.libre) return abrirGrabacion();
  if (salida) {
    const otra = await DB.ruta(salida.rutaId);
    if (otra && !await preguntar({ titulo: 'Hay otra salida en curso', texto: `«${otra.nombre}» está empezada. Si empiezas a grabar, aquella se descarta sin guardarse.`, si: 'Grabar', peligro: true })) return;
  }
  salida = nuevaSalida({ libre: true });
  guardarSalida();
  await abrirGrabacion();
  toast('Grabando. Mantén la app abierta para no perder tramos.', 3500);
}

async function abrirGrabacion() {
  if (!mapa) crearMapa();
  libre = true; ruta = null; trk = null; wpts = []; verGrab = null; cursorPerfil = null;
  $('#titulo-ruta').textContent = 'Grabando ruta';
  $('#menu-ruta').hidden = true;
  $('#ficha').hidden = true;
  gps.progreso = null; gps.sobreRuta = false;
  if (pantallaActual !== 'mapa') ir('mapa');
  mapa.redimensionar();
  rehacerGrab();
  if (!trkGrab) { perfil.set(null); $('#perfil').hidden = true; $('#sin-ele').hidden = true; }
  actualizarAvisoOffline();
  mapa.rot = 0;
  const ult = salida.puntos[salida.puntos.length - 1];
  if (ult) mapa.setVista(Geo.lon2x(ult[1]), Geo.lat2y(ult[0]), 16);
  pintarSalida();
  activarGPS(true);
  actualizarDatos();
}

function pausarSalida() {
  if (!salidaAqui()) return;
  if (salida.pausadaDesde) { salida.pausas += Date.now() - salida.pausadaDesde; salida.pausadaDesde = null; salida.ultimo = null; salida.sumarSalto = false; }
  else salida.pausadaDesde = Date.now();
  guardarSalida(); pintarSalida(); actualizarDatos();
}

function textoResumen(reg) {
  let txt = `Tiempo total: ${fmtCorta(reg.duracion)}\nEn movimiento: ${fmtCorta(reg.enMov)}\nDistancia andada: ${fmtKm(reg.distancia)}`;
  if (reg.enMov > 60000) txt += `\nVelocidad media en movimiento: ${fmtNum(reg.distancia / 1000 / (reg.enMov / 3600000), 1)} km/h`;
  return txt;
}

async function terminarSalida() {
  if (!salidaAqui()) return;
  if (!await preguntar({ titulo: libre ? 'Terminar la grabación' : 'Terminar la ruta', texto: `Llevas ${fmtCrono(tiempoSalida())} y ${fmtKm(salida.distancia)} andados. ¿Terminar?`, si: 'Terminar' })) return;
  if (salida.pausadaDesde) { salida.pausas += Date.now() - salida.pausadaDesde; salida.pausadaDesde = null; }
  const reg = { id: 's' + Date.now().toString(36), fecha: salida.inicio, duracion: tiempoSalida(), enMov: salida.enMov, distancia: salida.distancia, estrellas: 0, comentario: '' };
  const puntos = salida.puntos.slice();
  clearInterval(pintarSalida._t);
  const fueLibre = libre;
  if (fueLibre && puntos.length < 2) {
    salida = null; guardarSalida(); pintarSalida();
    await preguntar({ titulo: 'Grabación vacía', texto: 'No se ha registrado ningún recorrido, así que no se guarda nada.', si: 'Vale', soloAviso: true });
    history.back();
    return;
  }
  const v = await valorar({
    titulo: fueLibre ? '¡Ruta grabada!' : '¡Ruta terminada!', resumen: textoResumen(reg),
    nombre: fueLibre ? 'Ruta del ' + fmtFecha(reg.fecha) : null, descartar: true
  });
  if (v === 'descartar') {
    if (!await preguntar({ titulo: fueLibre ? 'Descartar la grabación' : 'Descartar la salida', texto: 'No se guardará nada de esta salida. No se puede deshacer.', si: 'Descartar', peligro: true })) {
      salida.ultimo = null; guardarSalida(); pintarSalida(); return;
    }
    salida = null; guardarSalida(); pintarSalida();
    if (fueLibre) history.back(); else { actualizarDatos(); mapa.pintar(); }
    return;
  }
  if (v) { reg.estrellas = v.estrellas; reg.comentario = v.comentario; }
  salida = null; guardarSalida();
  if (fueLibre) {
    const datos = { puntos: puntos.map(p => p.slice(0, 4)), waypoints: [] };
    const t = Geo.preparar(datos.puntos, UMBRAL_GPS);
    const id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    reg.esLaRuta = true;
    const meta = { id, nombre: (v && v.nombre) || 'Ruta del ' + fmtFecha(reg.fecha), desc: reg.comentario, resumen: Geo.resumen(t), mini: hacerMini(t), nWpts: 0,
      importada: Date.now(), offline: null, origen: 'grabada', umbral: UMBRAL_GPS, salidas: [reg] };
    datos.id = id;
    await DB.guardarRuta(meta, datos);
    irA('mias', meta);
    libre = false;
    await abrirRuta(id);
    toast('Ruta guardada en tu lista');
  } else {
    ruta.salidas = (ruta.salidas || []).concat(reg);
    const datos = await DB.track(ruta.id);
    datos.grabaciones = (datos.grabaciones || []).concat({ id: reg.id, puntos });
    await DB.guardarRuta(ruta, datos);
    verGrab = puntos;
    pintarSalida(); actualizarDatos(); mapa.pintar();
    toast('Salida guardada');
  }
}

$('#sal-empezar').addEventListener('click', empezarSalida);
$('#sal-pausa').addEventListener('click', pausarSalida);
$('#sal-terminar').addEventListener('click', terminarSalida);
$('#sal-ahorro').addEventListener('click', abrirAhorro);
$('#grabar').addEventListener('click', empezarGrabacion);

// ---------- Valoración (estrellas y comentario) ----------
function pintarEstrellas(n) {
  document.querySelectorAll('#val-estrellas button').forEach((b, i) => b.classList.toggle('llena', i < n));
  $('#val-estrellas').dataset.n = n;
}
$('#val-estrellas').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const n = +b.dataset.n;
  pintarEstrellas(+$('#val-estrellas').dataset.n === n ? 0 : n);
});
function valorar({ titulo, resumen, nombre, estrellas = 0, comentario = '', descartar = false, fecha = null }) {
  const dlg = $('#dlg-valorar');
  $('#val-titulo').textContent = titulo;
  $('#val-resumen').textContent = resumen || ''; $('#val-resumen').hidden = !resumen;
  $('#val-nombre-fila').hidden = nombre == null; $('#val-nombre').value = nombre || '';
  $('#val-comentario').value = comentario || '';
  const aISO = (t) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const inF = $('#val-fecha');
  $('#val-fecha-fila').hidden = fecha == null; inF.max = aISO(Date.now()); inF.min = '1950-01-01'; inF.value = fecha == null ? '' : aISO(fecha);
  pintarEstrellas(estrellas);
  $('#val-descartar').hidden = !descartar;
  abrirDialogo(dlg);
  return new Promise(ok => {
    let res = null;
    const fin = () => {
      dlg.removeEventListener('close', fin); $('#val-guardar').onclick = $('#val-descartar').onclick = null;
      const listo = () => setTimeout(() => ok(res), 0);
      if (history.state && history.state.d === dlg.id) addEventListener('popstate', listo, { once: true }); else listo();
    };
    $('#val-guardar').onclick = () => {
      let dia = null;
      if (fecha != null) {
        if (!inF.value || !inF.checkValidity()) return toast('Pon una fecha que no sea futura');
        const [a, m, d] = inF.value.split('-').map(Number);
        dia = new Date(a, m - 1, d, 12).getTime();     // a mediodía, para que no cambie de día
      }
      res = { fecha: dia, estrellas: +$('#val-estrellas').dataset.n || 0, comentario: $('#val-comentario').value.trim(), nombre: $('#val-nombre').value.trim() };
      cerrarDialogo(dlg);
    };
    $('#val-descartar').onclick = () => { res = 'descartar'; cerrarDialogo(dlg); };
    dlg.addEventListener('close', fin);
  });
}
const txtEstrellas = (n) => n ? '<span class="estrellas" aria-label="' + n + ' de 5 estrellas">' + Array.from({ length: 5 }, (_, i) => ico('star-f', i < n ? 'i' : 'i vacia')).join('') + '</span>' : '';
function mediaEstrellas(salidas) {
  const v = (salidas || []).filter(s => s.estrellas);
  return v.length ? v.reduce((a, s) => a + s.estrellas, 0) / v.length : null;
}

// ---------- Pantalla de ahorro ----------
let toqueAhorro = 0;
function abrirAhorro() { $('#ahorro').hidden = false; actualizarDatos(); toast('Toca dos veces la pantalla para volver al mapa', 3000); }
function cerrarAhorro() { $('#ahorro').hidden = true; }
$('#ahorro').addEventListener('pointerup', () => {
  const ahora = Date.now();
  if (ahora - toqueAhorro < 450) { cerrarAhorro(); toqueAhorro = 0; } else toqueAhorro = ahora;
});
function pintarAhorro() {
  if ($('#ahorro').hidden || !salidaAqui()) return;
  const filas = [[fmtCrono(tiempoSalida()), salida.pausadaDesde ? 'en pausa' : 'tiempo'], [fmtKm(salida.distancia), 'andados']];
  if (!libre && gps.progreso != null) {
    filas.push([fmtKm(trk.total - gps.progreso), 'quedan']);
    const e = estimacion();
    if (e) filas.push([fmtHora(Date.now() + e.ms), 'llegada']);
  } else if (libre && trkGrab && trkGrab.tieneEle) filas.push(['↑ ' + fmtM(trkGrab.desnivelSubida), 'subida']);
  let aviso = '';
  if (!libre && gps.pos && !gps.sobreRuta && gps.distTrack != null) aviso = `<p class="ahorro-aviso">Fuera de ruta · a ${fmtKm(gps.distTrack)}</p>`;
  $('#ahorro-datos').innerHTML = filas.map(([v, e]) => `<div><b>${v}</b><span>${e}</span></div>`).join('') + aviso + `<p class="ahorro-hora">${fmtHora(Date.now())}</p>`;
}

$('#archivo-salida').addEventListener('change', async (e) => {
  const f = (e.target.files || [])[0];
  e.target.value = '';
  if (!f || !ruta) return;
  let g;
  try { comprobarArchivo(f); g = Geo.leerGPX(await f.text(), f.name); }
  catch (err) { return preguntar({ titulo: 'No se pudo leer el GPX', texto: f.name + ': ' + err.message, si: 'Vale', soloAviso: true }); }
  const parecido = coincidencia(trk, Geo.preparar(g.puntos));
  if (parecido < 0.3 && !await preguntar({ titulo: 'No parece de esta ruta', texto: `Solo el ${Math.round(parecido * 100)} % del recorrido pasa cerca de «${ruta.nombre}». ¿Añadirlo igualmente como salida?`, si: 'Añadir' })) return;
  const reg = await anadirRecorrido(ruta.id, g);
  if (reg) { verRecorrido(reg.id); toast('Salida añadida'); }
});

// ================= Menú de la ruta =================
$('#menu-ruta').addEventListener('click', () => {
  const web = $('#dlg-menu [data-accion="web"]');
  web.hidden = !Enlaces.limpiarURL(ruta.enlace);
  if (!web.hidden) web.querySelector('span').textContent = 'Abrir en ' + Enlaces.sitio(ruta.enlace);
  abrirDialogo($('#dlg-menu'));
});
$('#dlg-menu').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  await cerrarDialogo($('#dlg-menu'));
  const acc = b.dataset.accion;
  if (acc === 'encuadrar') mapa.encuadrar(trk.caja, margenesMapa(), true);
  else if (acc === 'offline') abrirOffline();
  else if (acc === 'info') mostrarInfo();
  else if (acc === 'recorrido') $('#archivo-salida').click();
  else if (acc === 'hecha') Enlaces.marcarHecha(ruta);
  else if (acc === 'web') window.open(Enlaces.limpiarURL(ruta.enlace), '_blank', 'noopener,noreferrer');
  else if (acc === 'invertir') invertirRuta();
  else if (acc === 'renombrar') {
    const n = await preguntar({ titulo: 'Cambiar el nombre', valor: ruta.nombre, si: 'Guardar' });
    if (n) { ruta.nombre = n; await DB.guardarRuta(ruta); $('#titulo-ruta').textContent = n; }
  } else if (acc === 'borrar') {
    const ok = await preguntar({ titulo: 'Borrar la ruta', texto: `Se borrará «${ruta.nombre}»${ruta.offline ? ' y su mapa descargado' : ''}. No se puede deshacer.`, si: 'Borrar', peligro: true });
    if (ok) { if (salidaAqui()) { salida = null; guardarSalida(); clearInterval(pintarSalida._t); } await DB.borrarRuta(ruta.id); ruta = null; trk = null; history.back(); toast('Ruta borrada'); }
  }
});

function mostrarInfo() {
  const s = ruta.resumen, d = [];
  d.push('Distancia ' + fmtKm(s.distancia));
  if (s.subida) d.push('Desnivel + ' + fmtM(s.subida), 'Desnivel − ' + fmtM(s.bajada), 'Altitud ' + fmtM(s.minEle) + ' – ' + fmtM(s.maxEle));
  d.push(s.circular ? 'Circular' : 'Solo ida');
  d.push('Tiempo MIDE ≈ ' + fmtCorta(horasMIDE(s.distancia, s.subida || 0, s.bajada || 0) * 3600000));
  if (s.duracion) d.push('Tiempo del autor ' + fmtDuracion(s.duracion));
  if (s.fecha) d.push('Grabada el ' + fmtFecha(s.fecha));
  if (ruta.origen !== 'grabada') d.push('Importada el ' + fmtFecha(ruta.importada));
  const media = mediaEstrellas(ruta.salidas);
  if (media) d.push('Valoración media ' + fmtNum(media, 1) + ' de 5');
  $('#info-titulo').textContent = ruta.nombre;
  $('#info-datos').innerHTML = d.map(x => `<span>${esc(x)}</span>`).join('');
  $('#info-desc').textContent = ruta.desc || 'Sin descripción.';
  $('#info-desc').hidden = false; $('#info-texto').hidden = true; $('#info-editar').textContent = 'Editar';
  pintarImagenInfo();
  pintarSalidasInfo();
  abrirDialogo($('#dlg-info'));
}
function pintarImagenInfo() {
  $('#info-ver').hidden = !Imagenes.tiene(ruta);
  Imagenes.pintarEncuadrada($('#info-img'), ruta);
}
$('#info-ver').addEventListener('click', () => Imagenes.ver(ruta, (p) => {
  if (p.captura) Object.assign(ruta, p); else { delete ruta.captura; delete ruta.capMini; delete ruta.capEnc; }
  pintarImagenInfo();
}));
async function pintarSalidasInfo() {
  const sal = (ruta.salidas || []).map((x, i) => [x, i]).reverse();
  const datos = await DB.track(ruta.id);
  const grab = new Set(((datos && datos.grabaciones) || []).map(g => g.id));
  $('#info-salidas').innerHTML = sal.length ? '<strong>Tus salidas</strong>' + sal.map(([x, i]) => `
    <div class="salida-fila">
      <div>${x.estrellas ? txtEstrellas(x.estrellas) + ' ' : ''}${x.esLaRuta ? 'Grabada' : 'Hecha'} el ${fmtFecha(x.fecha)}${x.duracion ? ' en ' + fmtCorta(x.duracion) : ''} ${x.origen === 'manual' ? ' · marcada a mano' : ` · ${fmtKm(x.distancia)} andados`}${x.origen === 'gpx' ? ' · desde GPX' : ''}</div>
      ${x.comentario && !x.esLaRuta ? `<div class="salida-com">${esc(x.comentario)}</div>` : ''}
      <div class="salida-botones"><button class="mini" data-valorar="${i}">${ico('star')}${x.estrellas || x.comentario ? 'Valoración' : 'Valorar'}</button>
      ${grab.has(x.id) ? `<button class="mini" data-ver="${x.id}">${ico('eye')}Ver recorrido</button>` : ''}
      ${x.esLaRuta ? '' : `<button class="mini mini-peligro" data-borrar="${i}">${ico('trash')}Borrar</button>`}</div>
    </div>`).join('') : '';
}
$('#info-salidas').addEventListener('click', async (e) => {
  const bv = e.target.closest('[data-valorar]'), bm = e.target.closest('[data-ver]'), bb = e.target.closest('[data-borrar]');
  if (bb) {
    await guardarDescripcion();
    const x = ruta.salidas[+bb.dataset.borrar];
    await cerrarDialogo($('#dlg-info'));
    if (await preguntar({ titulo: 'Borrar la salida', texto: `Se borrará la salida del ${fmtFecha(x.fecha)}${x.origen === 'manual' ? '' : ` (${fmtKm(x.distancia)})`} con su recorrido y su valoración. No se puede deshacer.`, si: 'Borrar', peligro: true })) {
      const datos = await DB.track(ruta.id);
      const g = (datos.grabaciones || []).find(y => y.id === x.id);
      if (g && verGrab === g.puntos) verGrab = null;
      datos.grabaciones = (datos.grabaciones || []).filter(y => y.id !== x.id);
      ruta.salidas = ruta.salidas.filter(y => y !== x);
      await DB.guardarRuta(ruta, datos);
      verGrab = null; mapa.pintar();
      toast('Salida borrada');
    }
    mostrarInfo();
  } else if (bv) {
    await guardarDescripcion();
    const x = ruta.salidas[+bv.dataset.valorar];
    await cerrarDialogo($('#dlg-info'));
    const v = await valorar({ titulo: 'Salida del ' + fmtFecha(x.fecha), estrellas: x.estrellas || 0, comentario: x.comentario || '' });
    if (v && v !== 'descartar') {
      x.estrellas = v.estrellas; x.comentario = v.comentario;
      if (x.esLaRuta && !ruta.desc) ruta.desc = v.comentario;
      await DB.guardarRuta(ruta);
      toast('Valoración guardada');
    }
    mostrarInfo();
  } else if (bm) {
    await cerrarDialogo($('#dlg-info'));
    verRecorrido(bm.dataset.ver);
  }
});
async function verRecorrido(id) {
  {
    const datos = await DB.track(ruta.id);
    const g = (datos.grabaciones || []).find(x => x.id === id);
    if (!g || g.puntos.length < 2) return toast('Esta salida no tiene recorrido grabado');
    verGrab = g.puntos;
    const t = Geo.preparar(g.puntos.map(p => p.slice(0, 4)), UMBRAL_GPS);
    const c = t.caja, c2 = trk.caja;
    mapa.encuadrar({ minX: Math.min(c.minX, c2.minX), maxX: Math.max(c.maxX, c2.maxX), minY: Math.min(c.minY, c2.minY), maxY: Math.max(c.maxY, c2.maxY) }, margenesMapa(), true);
    toast(`Recorrido real en verde azulado: ${fmtKm(t.total)}`, 3500);
  }
}
async function guardarDescripcion() {
  const ta = $('#info-texto');
  if (ta.hidden) return;
  ruta.desc = ta.value.trim();
  await DB.guardarRuta(ruta);
  ta.hidden = true;
  $('#info-desc').hidden = false; $('#info-desc').textContent = ruta.desc || 'Sin descripción.';
  $('#info-editar').textContent = 'Editar';
  toast('Descripción guardada');
}
$('#info-editar').addEventListener('click', () => {
  const ta = $('#info-texto');
  if (!ta.hidden) return guardarDescripcion();
  ta.value = ruta.desc || ''; ta.hidden = false; $('#info-desc').hidden = true;
  $('#info-editar').textContent = 'Guardar';
  ta.focus();
});
$('#dlg-info').addEventListener('close', guardarDescripcion);
$('#info-cerrar').addEventListener('click', () => cerrarDialogo($('#dlg-info')));

async function invertirRuta() {
  const datos = await DB.track(ruta.id);
  datos.puntos.reverse();
  const t = Geo.preparar(datos.puntos, ruta.umbral);
  ruta.resumen = Geo.resumen(t); ruta.mini = hacerMini(t);
  if (salidaAqui()) { salida.progresoInicio = null; guardarSalida(); }
  await DB.guardarRuta(ruta, datos);
  const vista = { cx: mapa.cx, cy: mapa.cy, z: mapa.z, rot: mapa.rot };
  const gpsAntes = gps.activo;
  await abrirRuta(ruta.id);
  mapa.setVista(vista.cx, vista.cy, vista.z, vista.rot);
  if (!gpsAntes && gps.activo) desactivarGPS();
  toast('Sentido invertido');
}

// ================= Mapas sin conexión =================
const offline = { descargando: false, cancelar: false };
const Z_MIN_OFFLINE = 9;

async function calcularOffline() {
  const zmax = +$('#off-zmax').value, margen = +$('#off-margen').value;
  const claves = Geo.teselasDelTrack(trk, Z_MIN_OFFLINE, zmax, margen, wpts);
  const ya = await DB.existenTeselas(claves);
  return { claves, ya, zmax, margen };
}

async function pintarCalculoOffline() {
  $('#off-calculo').textContent = 'Calculando…';
  const { claves, ya } = await calcularOffline();
  const faltan = claves.length - ya.size;
  $('#off-calculo').textContent = `${fmtNum(claves.length)} teselas` + (ya.size ? `, ${fmtNum(ya.size)} ya guardadas` : '') +
    `. Descarga aproximada: ${faltan ? fmtMB(faltan * 26000) : 'nada'}.`;
  $('#off-descargar').disabled = false;
  $('#off-descargar').textContent = faltan ? 'Descargar' : 'Comprobar';
}

async function abrirOffline() {
  const dlg = $('#dlg-offline');
  const o = ruta.offline;
  $('#off-zmax').value = o ? o.zmax : aj.zmax;
  $('#off-margen').value = o ? o.margen : aj.margen;
  $('#off-estado').textContent = o
    ? `Mapa descargado el ${fmtFecha(o.fecha)}` + (o.fallos ? ` (faltaron ${o.fallos} teselas: vuelve a descargar para completarlo).` : '. La ruta se puede usar sin internet.')
    : 'Descarga el mapa alrededor del track para usarlo sin cobertura. Hazlo con wifi.';
  $('#off-borrar').hidden = !o;
  $('#off-progreso').hidden = true; $('#off-progreso-texto').hidden = true;
  $('#off-cerrar').textContent = 'Cerrar';
  abrirDialogo(dlg);
  pintarCalculoOffline();
}
$('#off-zmax').addEventListener('change', pintarCalculoOffline);
$('#off-margen').addEventListener('change', pintarCalculoOffline);
$('#off-cerrar').addEventListener('click', () => {
  if (offline.descargando) { offline.cancelar = true; return; }
  cerrarDialogo($('#dlg-offline'));
});
$('#off-borrar').addEventListener('click', async () => {
  await DB.borrarTeselasDeRuta(ruta.id);
  ruta.offline = null; await DB.guardarRuta(ruta);
  mapa.cache.clear();
  await cerrarDialogo($('#dlg-offline'));
  toast('Mapa descargado borrado');
  actualizarAvisoOffline();
});

$('#off-descargar').addEventListener('click', async () => {
  if (offline.descargando) return;
  if (!navigator.onLine) { toast('Necesitas conexión a internet para descargar'); return; }
  offline.descargando = true; offline.cancelar = false;
  const dlg = $('#dlg-offline');
  const { claves, ya, zmax, margen } = await calcularOffline();
  const pendientes = claves.filter(k => !ya.has(k));
  dlg.dataset.bloqueado = '1';
  $('#off-descargar').disabled = true; $('#off-borrar').hidden = true;
  $('#off-zmax').disabled = $('#off-margen').disabled = true;
  $('#off-cerrar').textContent = 'Cancelar';
  $('#off-progreso').hidden = false; $('#off-progreso-texto').hidden = false;
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { }
  await DB.marcarTeselas(Array.from(ya), ruta.id);

  let hechas = 0, fallos = 0, bytes = 0;
  const barra = $('#off-progreso div'), txt = $('#off-progreso-texto');
  const pintar = () => {
    const f = pendientes.length ? hechas / pendientes.length : 1;
    barra.style.width = (f * 100).toFixed(1) + '%';
    txt.textContent = `${fmtNum(hechas)} de ${fmtNum(pendientes.length)} · ${fmtMB(bytes)}` + (fallos ? ` · ${fallos} fallos` : '');
  };
  pintar();
  let i = 0;
  const trabajador = async () => {
    while (i < pendientes.length && !offline.cancelar) {
      const k = pendientes[i++];
      const [z, x, y] = k.split('/').map(Number);
      let ok = false;
      for (let intento = 0; intento < 3 && !ok && !offline.cancelar; intento++) {
        try {
          const r = await fetch(URL_IGN(z, x, y));
          if (!r.ok) throw new Error(r.status);
          const b = await r.blob();
          if (!b.size || !/^image\//.test(b.type)) throw new Error('vacía');
          await DB.guardarTesela(k, b, ruta.id);
          bytes += b.size; ok = true;
        } catch (e) { await new Promise(r => setTimeout(r, 600 * (intento + 1))); }
      }
      if (!ok && !offline.cancelar) fallos++;
      hechas++;
      if (hechas % 5 === 0 || hechas === pendientes.length) pintar();
    }
  };
  await Promise.all([1, 2, 3, 4, 5].map(trabajador));
  pintar();
  offline.descargando = false;
  delete dlg.dataset.bloqueado;
  $('#off-zmax').disabled = $('#off-margen').disabled = false;
  $('#off-cerrar').textContent = 'Cerrar';
  if (offline.cancelar) {
    $('#off-progreso-texto').textContent += ' · Cancelado';
    $('#off-descargar').disabled = false;
    $('#off-descargar').textContent = 'Continuar';
    if (ruta.offline) $('#off-borrar').hidden = false;
    return;
  }
  ruta.offline = { fecha: Date.now(), zmax, margen, n: claves.length, fallos };
  await DB.guardarRuta(ruta);
  $('#off-estado').textContent = fallos
    ? `Descarga terminada, pero faltan ${fallos} teselas. Pulsa «Descargar» otra vez para completarlas.`
    : 'Mapa descargado. Ya puedes usar esta ruta sin internet.';
  $('#off-borrar').hidden = false;
  pintarCalculoOffline();
});

// ================= Ajustes =================
async function cargarAjustesUI() {
  Copia.pintarEstado();
  pintarChipsAjustes();
  $('#aj-gps-auto').checked = aj.gpsAuto; $('#aj-pantalla').checked = aj.pantalla; $('#aj-giro').checked = aj.giro;
  $('#aj-version').textContent = 'Rutas ' + (await versionApp() || '');
  const info = await DB.infoTeselas();
  let txt = info.n ? `Mapas descargados: ${fmtNum(info.n)} teselas, ${fmtMB(info.bytes)}.` : 'No hay mapas descargados.';
  try {
    const e = await navigator.storage.estimate();
    if (e.quota) txt += ` Espacio disponible para la app: ${fmtNum(e.quota / 1073741824, 1)} GB.`;
  } catch (err) { }
  $('#aj-almacen').textContent = txt;
}
const CHIPS_AJ = [['#aj-tema', 'tema'], ['#aj-color', 'color'], ['#aj-grosor', 'grosor'], ['#aj-fuera', 'fuera'], ['#aj-zmax', 'zmax'], ['#aj-margen', 'margen']];
const ESCALA_ZMAX = { 15: 'Hasta 1:17.000', 16: 'Hasta 1:8.500', 17: 'Hasta 1:4.000' };
function pintarChipsAjustes() {
  CHIPS_AJ.forEach(([s, k]) => $(s).querySelectorAll('[data-v]').forEach(b => {
    const on = b.dataset.v === String(aj[k]);
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
  }));
  $('#aj-zmax-txt').textContent = ESCALA_ZMAX[aj.zmax] || '';
}
CHIPS_AJ.forEach(([s, k]) => $(s).addEventListener('click', (e) => {
  const b = e.target.closest('[data-v]');
  if (!b) return;
  aj[k] = b.dataset.v; guardarAjustes(); pintarChipsAjustes();
  if (k === 'tema') aplicarTema();
}));
[['#aj-gps-auto', 'gpsAuto'], ['#aj-pantalla', 'pantalla'], ['#aj-giro', 'giro']].forEach(([s, k]) =>
  $(s).addEventListener('change', (e) => { aj[k] = e.target.checked; guardarAjustes(); if (k === 'giro' && mapa) mapa.o.permitirGiro = aj.giro; }));
$('#aj-borrar-mapas').addEventListener('click', async () => {
  if (!await preguntar({ titulo: 'Borrar mapas descargados', texto: 'Las rutas se conservan, pero sin internet no se verá el mapa de fondo.', si: 'Borrar', peligro: true })) return;
  await DB.borrarTodasTeselas(); if (mapa) mapa.cache.clear();
  cargarAjustesUI(); toast('Mapas borrados');
});
$('#aj-borrar-todo').addEventListener('click', async () => {
  if (!await preguntar({ titulo: 'Borrar todo', texto: 'Se borrarán todas las rutas, tus salidas y recorridos grabados (también una salida o grabación en curso) y los mapas descargados. No se puede deshacer.', si: 'Borrar todo', peligro: true })) return;
  await DB.borrarTodo(); if (mapa) mapa.cache.clear();
  Copia.olvidar();
  // también la salida en curso (con sus posiciones GPS) y los GPX compartidos sin importar
  salida = null; guardarSalida(); verGrab = null; trkGrab = null; clearInterval(pintarSalida._t);
  try { await caches.delete('rutas-compartidos'); } catch (e) { }
  cargarAjustesUI(); toast('Datos borrados');
});

// ================= Service worker y versión =================
async function versionApp() {
  if (!('caches' in window)) return '';
  const k = (await caches.keys()).find(n => /^rutas-v\d+$/.test(n));
  return k ? k.replace('rutas-', '') : '';
}
let importando = 'caches' in window;      // hasta comprobar si han compartido algo
if ('serviceWorker' in navigator) {
  const habiaControlador = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(reg => reg.update().catch(() => { })).catch(() => { });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!habiaControlador) return;
    // no se recarga a mitad de una descarga, de una importación o con un diálogo abierto
    const intentar = () => { if (offline.descargando || importando || document.querySelector('dialog[open]')) setTimeout(intentar, 1000); else location.reload(); };
    intentar();
  });
}

// ================= Arranque =================
Copia.iniciar();
Enlaces.iniciar();
Imagenes.iniciar();
aplicarTema();
(async () => {
  await pintarLista();
  $('#version').textContent = await versionApp();
  const recibido = /[?&]compartido=1/.test(location.search);
  if (location.search) history.replaceState(history.state, '', './');
  try { await importarCompartidos(recibido); } finally { importando = false; }
  // por si el service worker aún no había guardado la caché la primera vez
  setTimeout(async () => { $('#version').textContent = await versionApp(); }, 1500);
})();
