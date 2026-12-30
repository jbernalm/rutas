// enlaces.js — Rutas compartidas: las que aún son solo un enlace (de Wikiloc u otra web), unir su GPX y marcar como hecha.
// Un enlace se guarda en el almacén «rutas» con «enlace» y sin «resumen» (no tiene track). La app no lee la web enlazada.
'use strict';

const Enlaces = (() => {
  const MAX_URL = 2000;
  const esPendiente = (r) => !r.resumen;       // solo enlace, sin GPX

  // ---------- Direcciones ----------
  function limpiarURL(s) {
    if (typeof s !== 'string' || s.length > MAX_URL) return null;
    try {
      const u = new URL(s.trim());
      if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return null;
      u.username = u.password = '';
      return u.href;
    } catch (e) { return null; }
  }
  // Primer enlace que haya en un texto
  function buscarURL(t) {
    const m = String(t || '').slice(0, 20000).match(/https?:\/\/[^\s<>"«»]+/i);
    return m ? limpiarURL(m[0].replace(/[.,;:!?)\]}'’”]+$/, '')) : null;
  }
  // Número de la ruta de Wikiloc: no cambia con el idioma de la web
  function numWikiloc(url) {
    try {
      const u = new URL(url), h = u.hostname.toLowerCase();
      if (h === 'loc.wiki') return (u.pathname.match(/^\/t\/(\d+)/) || [])[1] || null;
      if (h !== 'wikiloc.com' && !h.endsWith('.wikiloc.com')) return null;
      if (/\/view\.do$/.test(u.pathname)) return (u.searchParams.get('id') || '').match(/^\d+$/) ? u.searchParams.get('id') : null;
      return (u.pathname.match(/-(\d{3,})\/?$/) || [])[1] || null;
    } catch (e) { return null; }
  }
  function clave(url) {
    const n = numWikiloc(url);
    if (n) return 'w' + n;
    try { const u = new URL(url); return u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/$/, '') + u.search.replace(/[?&]utm_[^&]*/g, ''); } catch (e) { return ''; }
  }
  const sitio = (url) => { try { return /(^|\.)(wikiloc\.com|loc\.wiki)$/.test(new URL(url).hostname) ? 'Wikiloc' : new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return 'la web'; } };

  // ---------- Nombre ----------
  const limpio = (t) => String(t || '').replace(/https?:\/\/\S+/gi, ' ').replace(/^\s*wikiloc\s*[|:–-]\s*/i, '').replace(/\s*[|–-]\s*wikiloc.*$/i, '').replace(/\s+/g, ' ').trim().replace(/[\s:–-]+$/, '');
  const generico = (t) => t.length < 3 || /wikiloc|echa un vistazo|mira (esta|la|mi)|check out|take a look|te comparto|he encontrado/i.test(t);
  const lineas = (t) => String(t || '').slice(0, 20000).split(/\r?\n/);
  function nombreDe(url, titulo, texto) {
    for (const t of [titulo].concat(lineas(texto))) {
      const comillas = String(t || '').match(/[«“"]([^»”"]{3,150})[»”"]/);
      for (const c of [comillas && comillas[1], t]) { const n = limpio(c); if (n && n.length <= 150 && !generico(n)) return n; }
    }
    let n = '';
    try { n = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || ''); } catch (e) { }
    n = n.replace(/\.\w{2,5}$/, '').replace(/-?\d{5,}$/, '').replace(/[-_+]+/g, ' ').trim().slice(0, 150);
    if (n.length > 2 && /[a-z]/i.test(n)) return n[0].toUpperCase() + n.slice(1);
    const w = numWikiloc(url);
    return w ? 'Ruta de Wikiloc ' + w : 'Ruta de ' + sitio(url);
  }
  // Lo que venga en el texto además del enlace, el nombre y las frases hechas
  function notaDe(nombre, texto) {
    return lineas(texto).map(limpio).filter(l => l && l !== nombre && !(l.length < 120 && (generico(l) || (l.includes(nombre) && l.length < nombre.length + 40)))).join('\n').slice(0, 5000);
  }
  const VACIAS = new Set('de la el los las del por para con una uno ruta track gpx wikiloc senderismo circular desde hasta www com'.split(' '));
  const palabras = (s) => new Set(String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(p => p.length > 2 && !VACIAS.has(p)));
  function parecido(entrada, g) {
    const a = palabras(entrada.nombre);
    let comunes = 0;
    const b = palabras(g.nombre + ' ' + (g.archivo || ''));
    for (const p of a) if (b.has(p)) comunes++;
    return a.size && b.size ? comunes / Math.min(a.size, b.size) : 0;
  }

  // ---------- Guardar un enlace ----------
  async function guardar(url, titulo, texto, imagen) {
    const k = clave(url);
    const ya = (await DB.rutas()).find(r => r.enlace && clave(r.enlace) === k);
    if (ya) {
      if (imagen && !Imagenes.tiene(ya)) { try { await Imagenes.guardar(ya.id, imagen); } catch (err) { } }
      toast('Ya la tenías guardada');
      return esPendiente(ya) ? abrir(ya.id) : abrirRuta(ya.id);
    }
    const id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const nombre = nombreDe(url, titulo, texto);
    let foto = {};
    if (imagen) { try { foto = await Imagenes.preparar(imagen); } catch (err) { } }
    await DB.guardarRuta(Object.assign({ id, nombre, desc: notaDe(nombre, texto), enlace: url, importada: Date.now(), offline: null, salidas: [] }, foto));
    irA('compartidas');
    await pintarLista();
    toast('Guardada en Compartidas');
    abrir(id);
  }
  async function pedir() {
    const t = await preguntar({ titulo: 'Añadir un enlace', texto: 'Pega la dirección de la ruta, por ejemplo de Wikiloc. Se queda en Compartidas hasta que importes su GPX o la marques como hecha.', valor: '', si: 'Añadir' });
    if (t == null) return;
    const url = buscarURL(t) || limpiarURL('https://' + t);
    if (!url) return preguntar({ titulo: 'No es un enlace', texto: 'La dirección tiene que empezar por https://', si: 'Vale', soloAviso: true });
    return guardar(url, '', t);
  }

  // ---------- Captura compartida desde otra app ----------
  async function recibirCaptura(archivo) {
    const l = (await DB.rutas()).filter(esPendiente).sort((a, b) => b.importada - a.importada);
    if (!l.length) return preguntar({ titulo: 'No se ha guardado nada', texto: 'Las imágenes se añaden a una ruta compartida y no tienes ninguna. Comparte primero la ruta y después la captura.', si: 'Vale', soloAviso: true });
    let p;
    try { p = await Imagenes.preparar(archivo); }
    catch (err) { return preguntar({ titulo: 'No se ha guardado nada', texto: `«${archivo.name}»: ${err.message}.`, si: 'Vale', soloAviso: true }); }
    Imagenes.pintar($('#ele-img'), p.captura); $('#ele-img').hidden = false;
    const id = await elegirDe(l, { titulo: '¿De qué ruta es esta imagen?', texto: '', no: 'Cancelar' });
    $('#ele-img').hidden = true; Imagenes.pintar($('#ele-img'), null);
    if (!id) return toast('No se ha guardado la imagen');
    const m = await DB.ruta(id);
    if (!m) return;
    await DB.guardarRuta(Object.assign(m, p));
    await pintarLista();
    await abrir(id);
    Imagenes.ajustar(id, alCambiarImagen);
  }

  // ---------- Ficha del enlace ----------
  let actual = null;
  async function abrir(id) {
    actual = await DB.ruta(id);
    if (!actual) return;
    const s = sitio(actual.enlace);
    $('#enl-nombre').value = actual.nombre; $('#enl-nota').value = actual.desc || '';
    $('#enl-web').href = limpiarURL(actual.enlace) || '#';
    $('#enl-web span').textContent = 'Abrir en ' + s;
    pintarImagen();
    pintarHechas();
    if (!$('#dlg-enlace').open) abrirDialogo($('#dlg-enlace'));
  }
  function pintarImagen() {
    const hay = Imagenes.tiene(actual);
    $('#enl-ver').hidden = $('#enl-ajustar').hidden = !hay;
    $('#enl-imagen').hidden = $('#enl-pegar-img').hidden = hay;
    Imagenes.pintarEncuadrada($('#enl-img'), actual);
  }
  // La imagen se guarda aparte: aquí solo se actualiza la ficha, sin tocar lo que se esté escribiendo
  function alCambiarImagen(p) {
    if (!actual) return;
    if (p.captura) Object.assign(actual, p); else { delete actual.captura; delete actual.capMini; delete actual.capEnc; }
    pintarImagen();
  }
  async function pegarNota() {
    let t = '';
    try { t = (await navigator.clipboard.readText()).trim(); }
    catch (err) { $('#enl-nota').focus(); return toast('Mantén pulsado el recuadro y elige «Pegar»', 4000); }
    if (!t) return toast('No hay texto copiado');
    const ta = $('#enl-nota');
    ta.value = (ta.value.trim() ? ta.value.trim() + '\n\n' : '') + t.slice(0, 20000);
    await guardarFicha();
    toast('Texto pegado en la nota');
  }
  function pintarHechas() {
    const sal = actual.salidas || [];
    $('#enl-hechas').innerHTML = sal.map((x, i) => `<div class="salida-fila">
      <div>${x.estrellas ? txtEstrellas(x.estrellas) + ' ' : ''}Hecha el ${fmtFecha(x.fecha)}</div>
      ${x.comentario ? `<div class="salida-com">${esc(x.comentario)}</div>` : ''}
      <div class="salida-botones"><button class="mini mini-peligro" data-quitar="${i}">${ico('trash')}Quitar</button></div></div>`).join('');
    $('#enl-hecha span').textContent = sal.length ? 'Otra vez hecha' : 'Marcar como hecha';
  }
  async function guardarFicha() {
    if (!actual) return;
    const nombre = $('#enl-nombre').value.trim().slice(0, 500) || actual.nombre, desc = $('#enl-nota').value.trim().slice(0, 100000);
    if (nombre === actual.nombre && desc === (actual.desc || '')) return;
    actual.nombre = nombre; actual.desc = desc;
    await DB.guardarRuta(actual);
  }

  // ---------- Unir un GPX a su enlace ----------
  async function unir(id, g) {
    const m = await DB.ruta(id);
    if (!m) return null;
    const t = Geo.preparar(g.puntos);
    const meta = Object.assign({}, m, { resumen: Geo.resumen(t), mini: hacerMini(t), nWpts: g.waypoints.length, desc: [m.desc, g.desc].filter(Boolean).join('\n\n') });
    const track = { id, puntos: g.puntos, waypoints: g.waypoints };
    anotarGrabada(meta, track, g);
    await DB.guardarRuta(meta, track);
    irA('mias', meta);
    return meta;
  }
  // ¿Qué enlace pendiente trae ya este GPX? Por el número de la ruta, sin preguntar
  async function delGPX(g, enlace) {
    const ks = [enlace].concat(g.enlaces || []).filter(u => u && numWikiloc(u)).map(clave);
    return ks.length ? (await DB.rutas()).find(r => esPendiente(r) && r.enlace && ks.includes(clave(r.enlace))) || null : null;
  }
  // Si puede ser de un enlace pendiente, pregunta de cuál. Devuelve el id o null (ruta nueva)
  async function elegir(g) {
    const l = (await DB.rutas()).filter(esPendiente).map(r => ({ r, p: parecido(r, g) })).sort((a, b) => b.p - a.p || b.r.importada - a.r.importada);
    if (!l.length || !(/wikiloc/i.test(g.creador || '') || l[0].p >= 0.5)) return null;
    return elegirDe(l.map(x => x.r), { titulo: '¿De qué ruta compartida es?', no: 'Es otra ruta',
      texto: `Has importado «${g.nombre}». Si es una de tus rutas compartidas, elígela: conserva su nombre, su nota y su enlace.` });
  }
  function elegirDe(l, { titulo, texto, no }) {
    const dlg = $('#dlg-elegir');
    $('#ele-titulo').textContent = titulo; $('#ele-nueva').textContent = no;
    $('#ele-texto').textContent = texto; $('#ele-texto').hidden = !texto;
    $('#ele-lista').innerHTML = l.map(r => `<button data-id="${esc(r.id)}">${Imagenes.mini(r) ? `<img class="mini-img" alt="" src="${Imagenes.mini(r)}">` : ico('link-simple')}<span>${esc(r.nombre)}</span></button>`).join('');
    abrirDialogo(dlg);
    $('#ele-lista').scrollTop = 0;
    return new Promise(ok => {
      let res = null;
      const fin = () => {
        dlg.removeEventListener('close', fin); $('#ele-lista').onclick = $('#ele-nueva').onclick = null;
        const listo = () => setTimeout(() => ok(res), 0);
        if (history.state && history.state.d === dlg.id) addEventListener('popstate', listo, { once: true }); else listo();
      };
      $('#ele-lista').onclick = (e) => { const b = e.target.closest('[data-id]'); if (b) { res = b.dataset.id; cerrarDialogo(dlg); } };
      $('#ele-nueva').onclick = () => cerrarDialogo(dlg);
      dlg.addEventListener('close', fin);
    });
  }

  // ---------- Marcar como hecha (sin grabarla) ----------
  async function marcarHecha(meta) {
    const v = await valorar({ titulo: 'Marcar como hecha', resumen: '', fecha: Date.now() });
    if (!v || v === 'descartar') return false;
    // se relee por si ha cambiado mientras tanto
    const m = await DB.ruta(meta.id);
    m.salidas = (m.salidas || []).concat({ id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), fecha: v.fecha, duracion: 0, enMov: 0,
      distancia: m.resumen ? m.resumen.distancia : 0, estrellas: v.estrellas, comentario: v.comentario, origen: 'manual' }).sort((a, b) => a.fecha - b.fecha);
    await DB.guardarRuta(m);
    meta.salidas = m.salidas;
    if (esPendiente(m)) irA('mias', m);
    toast(esPendiente(m) ? 'Hecha: ya está en «Mis rutas»' : 'Marcada como hecha');
    return true;
  }

  function iniciar() {
    const dlg = $('#dlg-enlace');
    dlg.addEventListener('close', async () => { Imagenes.pintar($('#enl-img'), null); await guardarFicha(); if (pantallaActual === 'inicio') pintarLista(); });
    $('#enl-ver').addEventListener('click', () => Imagenes.ver(actual, alCambiarImagen));
    $('#enl-imagen').addEventListener('click', () => Imagenes.elegir(actual.id, alCambiarImagen));
    $('#enl-pegar-img').addEventListener('click', () => Imagenes.pegar(actual.id, alCambiarImagen));
    $('#enl-ajustar').addEventListener('click', () => Imagenes.ajustar(actual.id, alCambiarImagen));
    // pegar una imagen con el menú o el teclado del móvil, en cualquier parte de la ficha
    dlg.addEventListener('paste', (ev) => {
      const f = [...((ev.clipboardData || {}).files || [])].find(x => x.type.startsWith('image/'));
      if (f && actual) { ev.preventDefault(); Imagenes.poner(actual.id, f, alCambiarImagen); }
    });
    $('#enl-pegar').addEventListener('click', pegarNota);
    $('#enl-cerrar').addEventListener('click', () => cerrarDialogo(dlg));
    $('#enl-gpx').addEventListener('click', () => $('#archivo-enlace').click());
    $('#archivo-enlace').addEventListener('change', async (e) => {
      const f = (e.target.files || [])[0];
      e.target.value = '';
      if (!f || !actual) return;
      const id = actual.id;
      await guardarFicha();
      await cerrarDialogo(dlg);
      let g;
      try { comprobarArchivo(f); g = Geo.leerGPX(await f.text(), f.name); }
      catch (err) { return preguntar({ titulo: 'No se pudo leer el GPX', texto: f.name + ': ' + err.message, si: 'Vale', soloAviso: true }); }
      const m = await unir(id, g);
      await pintarLista();
      if (m) { toast('GPX unido a «' + m.nombre + '»'); abrirRuta(id); }
    });
    $('#enl-hecha').addEventListener('click', async () => {
      await guardarFicha();
      await cerrarDialogo(dlg);
      await marcarHecha(actual);
      await pintarLista();
    });
    $('#enl-hechas').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-quitar]');
      if (!b) return;
      const x = actual.salidas[+b.dataset.quitar];
      await guardarFicha();
      await cerrarDialogo(dlg);
      if (await preguntar({ titulo: 'Quitar esta salida', texto: `Se borrará la salida del ${fmtFecha(x.fecha)} con su valoración. No se puede deshacer.`, si: 'Quitar', peligro: true })) {
        actual.salidas = actual.salidas.filter(y => y !== x);
        await DB.guardarRuta(actual);
        if (!actual.salidas.length) irA('compartidas');
      }
      abrir(actual.id);
    });
    $('#enl-borrar').addEventListener('click', async () => {
      await cerrarDialogo(dlg);
      if (!await preguntar({ titulo: 'Borrar el enlace', texto: `Se borrará «${actual.nombre}» de tus rutas. No se puede deshacer.`, si: 'Borrar', peligro: true })) return;
      await DB.borrarRuta(actual.id);
      actual = null;
      await pintarLista(); toast('Enlace borrado');
    });
    $('#anadir-enlace').addEventListener('click', pedir);
  }
  return { iniciar, esPendiente, limpiarURL, buscarURL, numWikiloc, clave, sitio, nombreDe, notaDe, recibirCaptura, guardar, abrir, unir, delGPX, elegir, marcarHecha };
})();
