// copia.js — Copia de seguridad cifrada: guardar en un archivo, restaurar y aviso.
// Archivo: una línea JSON con { app, formato, fecha, comprimido, sobre } y, después, los datos cifrados (AES-GCM).
'use strict';

const Copia = (() => {
  const CLAVE = 'rutas-copia';           // { sobre, ultima, marca, pospuesta }: sin datos de rutas ni la frase
  const DIAS_AVISO = 30, DIAS_POSPONER = 7, DIA = 86400000;
  const MIN_FRASE = 16, MAX_ARCHIVO = 300 * 1048576;
  const EJEMPLO = 'Ejemplo: Cotos – Peñalara (aproximada)';
  const te = new TextEncoder(), td = new TextDecoder();

  const sobreValido = (s) => !!s && typeof s === 'object' && s.v === 1 && Number.isInteger(s.iter) && s.iter >= 100000 && s.iter <= 5000000 &&
    [s.sal, s.dek].every(x => typeof x === 'string' && /^[A-Za-z0-9+/=]{16,200}$/.test(x));
  function estado() {
    let e = {};
    try { e = JSON.parse(localStorage.getItem(CLAVE)) || {}; } catch (err) { }
    const num = (v) => Number.isFinite(v) && v > 0 && v <= Date.now() + DIA ? v : 0;
    return { sobre: sobreValido(e.sobre) ? e.sobre : null, ultima: num(e.ultima), pospuesta: num(e.pospuesta), marca: typeof e.marca === 'string' ? e.marca : '' };
  }
  const guardarEstado = (cambios) => localStorage.setItem(CLAVE, JSON.stringify(Object.assign(estado(), cambios)));
  const olvidar = () => localStorage.removeItem(CLAVE);

  // Resumen corto de lo que hay, para saber si ha cambiado algo desde la última copia
  function marcaDe(rutas) {
    const t = JSON.stringify(rutas.map(r => [r.id, r.nombre, r.desc || '', r.enlace || '', r.nota || '', r.salidas || []].concat(r.captura ? [r.captura.size] : [], r.capEnc ? [r.capEnc] : [])).sort((a, b) => a[0] < b[0] ? -1 : 1));
    let h1 = 5381, h2 = 52711;
    for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); h1 = (h1 * 33 ^ c) >>> 0; h2 = (h2 * 31 + c) >>> 0; }
    return h1.toString(36) + h2.toString(36);
  }

  // ---------- Archivo ----------
  const pasar = async (bytes, flujo) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(flujo)).arrayBuffer());
  const aad = (fecha) => 'rutas-copia:1:' + fecha;

  async function crear(dek, sobre) {
    const rutas = await DB.rutas(), tracks = [];
    for (const r of rutas) { const t = await DB.track(r.id); if (t) tracks.push(t); }
    const datos = { rutas: [], tracks };
    for (const r of rutas) {
      const d = Object.assign({}, r, { offline: null });
      delete d.captura; delete d.capMini;
      if (Imagenes.tiene(r)) d.captura = await Imagenes.aBase64(r.captura);
      datos.rutas.push(d);
    }
    let bytes = te.encode(JSON.stringify(datos));
    const comprimido = typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';
    if (comprimido) bytes = await pasar(bytes, new CompressionStream('gzip'));
    const fecha = new Date().toISOString();
    const cabecera = JSON.stringify({ app: 'rutas', formato: 1, fecha, comprimido, sobre }) + '\n';
    const blob = new Blob([cabecera, await Cripto.cifrarBytes(dek, bytes, aad(fecha))], { type: 'application/octet-stream' });
    // Se comprueba que se puede abrir antes de darla por buena
    const { cab, cuerpo } = await leerCabecera(blob);
    const vuelta = await abrirCuerpo(cab, cuerpo, dek);
    if (vuelta.rutas.length !== datos.rutas.length || vuelta.tracks.length !== tracks.length) throw new Error('La copia no se ha podido comprobar');
    return { blob, rutas };
  }

  async function leerCabecera(archivo) {
    const mala = new Error('Este archivo no es una copia de Rutas.');
    if (archivo.size > MAX_ARCHIVO) throw new Error('El archivo es demasiado grande.');
    const bytes = new Uint8Array(await archivo.arrayBuffer());
    const fin = bytes.subarray(0, 4000).indexOf(10);
    if (fin < 0) throw mala;
    let cab;
    try { cab = JSON.parse(td.decode(bytes.subarray(0, fin))); } catch (e) { throw mala; }
    if (!cab || cab.app !== 'rutas') throw mala;
    if (cab.formato !== 1) throw new Error('La copia es de una versión más nueva de Rutas. Actualiza la app y prueba otra vez.');
    if (!sobreValido(cab.sobre) || typeof cab.fecha !== 'string' || isNaN(Date.parse(cab.fecha))) throw new Error('La copia está dañada.');
    return { cab, cuerpo: bytes.subarray(fin + 1) };
  }
  async function abrirCuerpo(cab, cuerpo, dek) {
    let bytes = await Cripto.descifrarBytes(dek, cuerpo, aad(cab.fecha));
    if (cab.comprimido) bytes = await pasar(bytes, new DecompressionStream('gzip'));
    const d = JSON.parse(td.decode(bytes));
    if (!d || !Array.isArray(d.rutas) || !Array.isArray(d.tracks)) throw new Error('La copia está dañada.');
    return d;
  }

  // ---------- Limpieza de lo que llega ----------
  const ID = /^[\w-]{1,60}$/;
  const txt = (v, max) => typeof v === 'string' ? v.slice(0, max) : '';
  const num = (v, min, max) => Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : 0;
  const T_MAX = 8.64e15;
  function limpiarPuntos(ps) {
    return (Array.isArray(ps) ? ps : []).filter(p => Array.isArray(p) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180)
      .map(p => p.slice(0, 5).map(v => Number.isFinite(v) ? v : null));
  }
  function limpiarSalida(s) {
    if (!s || typeof s !== 'object') return null;
    const l = { id: ID.test(s.id) ? s.id : 's' + Math.round(num(s.fecha, 0, T_MAX)).toString(36), fecha: num(s.fecha, 0, T_MAX), duracion: num(s.duracion, 0, 1e10),
      enMov: num(s.enMov, 0, 1e10), distancia: num(s.distancia, 0, 1e8), estrellas: Math.round(num(s.estrellas, 0, 5)), comentario: txt(s.comentario, 20000) };
    if (['gpx', 'manual'].includes(s.origen)) l.origen = s.origen;
    if (s.esLaRuta) l.esLaRuta = true;
    return l;
  }
  function limpiarRuta(m, t) {
    if (!m || typeof m !== 'object' || !ID.test(m.id)) return null;
    const enlace = Enlaces.limpiarURL(m.enlace);
    if (!t) {                                   // enlace pendiente, todavía sin GPX
      if (!enlace || m.resumen) return null;
      return { meta: { id: m.id, nombre: txt(m.nombre, 500) || 'Ruta sin nombre', desc: txt(m.desc, 100000), enlace, importada: num(m.importada, 0, T_MAX) || Date.now(), offline: null,
        salidas: (Array.isArray(m.salidas) ? m.salidas : []).map(limpiarSalida).filter(Boolean) }, track: null };
    }
    const puntos = limpiarPuntos(t.puntos);
    if (puntos.length < 2) return null;
    const waypoints = (Array.isArray(t.waypoints) ? t.waypoints : []).filter(w => w && typeof w === 'object' && Math.abs(w.lat) <= 90 && Math.abs(w.lon) <= 180);
    const umbral = Number.isFinite(m.umbral) ? num(m.umbral, 0, 100) : undefined;
    const tp = Geo.preparar(puntos, umbral);
    const meta = { id: m.id, nombre: txt(m.nombre, 500) || 'Ruta sin nombre', desc: txt(m.desc, 100000), resumen: Geo.resumen(tp), mini: hacerMini(tp), nWpts: waypoints.length,
      importada: num(m.importada, 0, T_MAX) || Date.now(), offline: null, salidas: (Array.isArray(m.salidas) ? m.salidas : []).map(limpiarSalida).filter(Boolean) };
    if (umbral !== undefined) meta.umbral = umbral;
    if (enlace) meta.enlace = enlace;
    if (m.origen === 'grabada') meta.origen = 'grabada';
    const grabaciones = (Array.isArray(t.grabaciones) ? t.grabaciones : []).filter(g => g && ID.test(g.id)).map(g => ({ id: g.id, puntos: limpiarPuntos(g.puntos) })).filter(g => g.puntos.length);
    return { meta, track: { id: m.id, puntos, waypoints, grabaciones } };
  }

  // ---------- Restaurar: añade lo que falta; no borra ni cambia nada de lo que hay ----------
  const huella = (puntos) => { const f = (p) => p[0].toFixed(5) + ',' + p[1].toFixed(5); return [puntos.length, f(puntos[0]), f(puntos[puntos.length >> 1]), f(puntos[puntos.length - 1])].join('|'); };
  async function anadir(datos) {
    const res = { rutas: 0, salidas: 0, iguales: 0, malas: 0 };
    const aqui = new Map(), porHuella = new Map(), porEnlace = new Map();
    for (const r of await DB.rutas()) {
      aqui.set(r.id, r);
      if (r.enlace) porEnlace.set(Enlaces.clave(r.enlace), r.id);
      const t = await DB.track(r.id);
      if (t && t.puntos.length) porHuella.set(huella(t.puntos), r.id);
    }
    const tracks = new Map(datos.tracks.filter(t => t && typeof t === 'object').map(t => [t.id, t]));
    for (const m of datos.rutas) {
      let l = null;
      try { l = limpiarRuta(m, m && tracks.get(m.id)); } catch (e) { }
      if (!l) { res.malas++; continue; }
      const foto = m.captura ? await Imagenes.deBase64(m.captura, m.capEnc) : null;
      if (foto) Object.assign(l.meta, foto);
      const k = l.meta.enlace && Enlaces.clave(l.meta.enlace);
      let id = aqui.has(l.meta.id) ? l.meta.id : l.track && porHuella.get(huella(l.track.puntos));
      // Por el enlace, solo si alguno de los dos está sin GPX: dos trazados distintos son dos rutas
      if (!id && k && porEnlace.has(k) && (!l.track || Enlaces.esPendiente(aqui.get(porEnlace.get(k))))) id = porEnlace.get(k);
      if (!id) {
        await DB.guardarRuta(l.meta, l.track);
        aqui.set(l.meta.id, l.meta);
        if (l.track) porHuella.set(huella(l.track.puntos), l.meta.id);
        if (k) porEnlace.set(k, l.meta.id);
        res.rutas++; res.salidas += l.meta.salidas.length;
        continue;
      }
      // Ya la tengo (aunque se importara otra vez): solo se añaden las salidas que falten
      const meta = await DB.ruta(id);
      let track = await DB.track(id);
      const ganaTrack = !track && l.track && Enlaces.esPendiente(meta);   // aquí era un enlace y la copia trae su GPX
      if (ganaTrack) {
        track = { id, puntos: l.track.puntos, waypoints: l.track.waypoints };
        Object.assign(meta, { resumen: l.meta.resumen, mini: l.meta.mini, nWpts: l.meta.nWpts });
        if (l.meta.umbral !== undefined) meta.umbral = l.meta.umbral;
        porHuella.set(huella(track.puntos), id); aqui.set(id, meta);
      }
      if (!track && !Enlaces.esPendiente(meta)) { res.malas++; continue; }
      const nuevas = l.meta.salidas.filter(s => !(meta.salidas || []).some(x => x.id === s.id) && !esSalidaRepetida(meta, s));
      const ids = new Set(nuevas.map(s => s.id));
      const faltaDesc = !meta.desc && l.meta.desc;
      const faltaEnlace = !meta.enlace && l.meta.enlace;
      if (faltaEnlace) meta.enlace = l.meta.enlace;
      const faltaFoto = foto && !Imagenes.tiene(meta);
      if (faltaFoto) Object.assign(meta, foto);
      if (nuevas.length || faltaDesc || faltaEnlace || faltaFoto || ganaTrack) {
        meta.salidas = (meta.salidas || []).concat(nuevas).sort((a, b) => a.fecha - b.fecha);
        if (track && l.track) track.grabaciones = (track.grabaciones || []).concat(l.track.grabaciones.filter(g => ids.has(g.id)));
        if (faltaDesc) meta.desc = l.meta.desc;
        await DB.guardarRuta(meta, track);
        if (ganaTrack) { res.rutas++; res.salidas += nuevas.length; continue; }
      }
      if (nuevas.length) res.salidas += nuevas.length; else res.iguales++;
    }
    return res;
  }

  // ---------- Diálogo de la frase ----------
  // «hacer(frase)» trabaja con el diálogo abierto; si lanza un error, se muestra y se puede volver a intentar.
  function pedirFrase({ titulo, texto, nueva, si, trabajando, otra, hacer }) {
    const dlg = $('#dlg-frase'), f1 = $('#fr-1'), f2 = $('#fr-2'), err = $('#fr-error'), bSi = $('#fr-si'), bNo = $('#fr-no'), bOtra = $('#fr-otra');
    $('#fr-titulo').textContent = titulo; $('#fr-texto').textContent = texto;
    $('#fr-aviso').hidden = $('#fr-fila-2').hidden = !nueva;
    bOtra.hidden = !otra;
    f1.value = f2.value = ''; f1.type = f2.type = 'password'; $('#fr-ver').checked = false;
    err.hidden = true; bSi.textContent = si;
    abrirDialogo(dlg);
    setTimeout(() => f1.focus(), 60);
    return new Promise(ok => {
      let res = null;
      const error = (t) => { err.textContent = t; err.hidden = !t; };
      const fin = () => {
        dlg.removeEventListener('close', fin);
        bSi.onclick = bNo.onclick = bOtra.onclick = f1.onkeydown = f2.onkeydown = null;
        f1.value = f2.value = '';
        const listo = () => setTimeout(() => ok(res), 0);
        if (history.state && history.state.d === dlg.id) addEventListener('popstate', listo, { once: true }); else listo();
      };
      bSi.onclick = async () => {
        const frase = f1.value.trim();
        error('');
        if (!frase) { error('Escribe la frase.'); return f1.focus(); }
        if (nueva && frase.length < MIN_FRASE) { error(`Es corta: usa ${MIN_FRASE} caracteres o más, por ejemplo cuatro palabras.`); return f1.focus(); }
        if (nueva && frase !== f2.value.trim()) { error('Las dos frases no coinciden.'); return f2.focus(); }
        const controles = [bSi, bNo, bOtra, f1, f2];
        controles.forEach(c => { c.disabled = true; }); dlg.dataset.bloqueado = '1'; bSi.textContent = trabajando;
        try { res = { valor: await hacer(frase) }; } catch (e) { error(e.message); }
        controles.forEach(c => { c.disabled = false; }); delete dlg.dataset.bloqueado; bSi.textContent = si;
        if (!dlg.open) return;
        if (res) cerrarDialogo(dlg); else f1.focus();
      };
      f1.onkeydown = f2.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); if (nueva && e.target === f1) f2.focus(); else bSi.click(); } };
      bNo.onclick = () => cerrarDialogo(dlg);
      bOtra.onclick = () => { res = { otra: true }; cerrarDialogo(dlg); };
      dlg.addEventListener('close', fin);
    });
  }

  // Una frase mala hace fallar la apertura del sobre
  async function abrirSobre(sobre, frase) {
    try { return await Cripto.abrir(sobre, frase, false); } catch (e) { throw new Error('La frase no es correcta.'); }
  }

  async function guardar() {
    if (!(await DB.rutas()).length) return toast('No hay rutas que guardar');
    const e = estado();
    let nueva = !e.sobre, r;
    do {
      const conNueva = nueva;
      r = await pedirFrase({
        titulo: 'Guardar copia cifrada', nueva,
        texto: nueva ? 'Elige una frase para cifrar la copia. Puede ser la misma que usas en Suscripciones.' : 'Escribe la frase de tus copias.',
        si: 'Guardar', trabajando: 'Cifrando…', otra: !nueva,
        hacer: async (frase) => {
          let sobre = e.sobre, dek;
          if (conNueva) { const k = await Cripto.nuevaDek(); sobre = await Cripto.sobre(k, frase); }
          dek = await abrirSobre(sobre, frase);
          const c = await crear(dek, sobre);
          return Object.assign(c, { sobre });
        }
      });
      if (r && r.otra) {
        nueva = await preguntar({ titulo: 'Elegir otra frase', texto: 'La frase nueva servirá para esta copia y las siguientes. Las copias que ya tienes se siguen abriendo solo con la frase anterior.', si: 'Continuar' });
        if (!nueva) return;
      }
    } while (r && r.otra);
    if (!r) return;
    const { blob, rutas, sobre } = r.valor, hoy = new Date();
    const nombre = `rutas-copia-${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}.rutas`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = nombre;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    guardarEstado({ sobre, ultima: Date.now(), marca: marcaDe(rutas), pospuesta: 0 });
    pintarEstado(); pintarAviso();
    await preguntar({ titulo: 'Copia guardada', texto: `Está en Descargas: ${nombre} (${blob.size < 104858 ? Math.max(1, Math.round(blob.size / 1024)) + ' KB' : fmtMB(blob.size)}).\n\nMientras siga solo en este móvil no te protege si lo pierdes. Súbela a Drive o pásala a otro dispositivo.`, si: 'Vale', soloAviso: true });
  }

  async function restaurar(archivo) {
    let c;
    try { c = await leerCabecera(archivo); } catch (e) { return preguntar({ titulo: 'No se puede restaurar', texto: e.message, si: 'Vale', soloAviso: true }); }
    const r = await pedirFrase({
      titulo: 'Restaurar una copia', si: 'Restaurar', trabajando: 'Abriendo…',
      texto: `Copia del ${fmtFecha(Date.parse(c.cab.fecha))}. Se añadirá lo que falte, también lo que hayas borrado después de esa fecha. Lo que ya tienes no cambia.`,
      hacer: async (frase) => {
        const dek = await abrirSobre(c.cab.sobre, frase);
        let d;
        try { d = await abrirCuerpo(c.cab, c.cuerpo, dek); } catch (e) { throw new Error('La frase es correcta, pero el archivo está dañado o incompleto. No se ha cambiado nada.'); }
        const vacio = !(await DB.rutas()).length;
        if (!$('#dlg-frase').open) return null;          // se ha pulsado «atrás» mientras se abría
        const res = await anadir(d);
        if (!$('#dlg-frase').open) { pintarLista(); toast('Copia restaurada'); }
        return { res, vacio };
      }
    });
    if (!r) return;
    const { res, vacio } = r.valor;
    // En un móvil vacío, lo que hay es exactamente esa copia
    if (vacio) guardarEstado({ sobre: c.cab.sobre, ultima: Date.parse(c.cab.fecha), marca: marcaDe(await DB.rutas()) });
    pintarEstado(); await pintarLista();
    const n = (x, uno, varios) => `${fmtNum(x)} ${x === 1 ? uno : varios}`;
    const l = [];
    if (res.rutas || res.salidas) l.push(`Se han añadido ${n(res.rutas, 'ruta', 'rutas')} y ${n(res.salidas, 'salida', 'salidas')}.`);
    else l.push('No faltaba nada: ya tenías todo lo de esta copia.');
    if (res.malas) l.push(`${n(res.malas, 'elemento', 'elementos')} de la copia no se ${res.malas === 1 ? 'ha' : 'han'} podido leer.`);
    if (res.rutas) l.push('Los mapas sin conexión no van en la copia: descárgalos otra vez en cada ruta.');
    await preguntar({ titulo: res.rutas || res.salidas ? 'Copia restaurada' : 'Todo estaba al día', texto: l.join('\n\n'), si: 'Vale', soloAviso: true });
  }

  // ---------- Estado en Ajustes y aviso en el inicio ----------
  async function pintarEstado() {
    const e = estado(), rutas = await DB.rutas();
    let t = 'Todavía no has guardado ninguna copia.';
    if (e.ultima) t = `Última copia: ${fmtFecha(e.ultima)}. ${!rutas.length ? '' : marcaDe(rutas) === e.marca ? 'No hay cambios desde entonces.' : 'Hay cambios sin guardar en ella.'}`;
    $('#cop-estado').textContent = t;
  }
  async function pintarAviso() {
    const e = estado(), rutas = await DB.rutas(), ahora = Date.now();
    const propias = rutas.filter(r => r.nombre !== EJEMPLO || (r.salidas || []).length);
    const toca = propias.length && ahora - e.ultima > DIAS_AVISO * DIA && ahora - e.pospuesta > DIAS_POSPONER * DIA && marcaDe(rutas) !== e.marca;
    $('#aviso-copia').hidden = !toca;
    if (toca) $('#av-texto').textContent = e.ultima ? `Hay cambios desde la última copia, del ${fmtFecha(e.ultima)}.` : 'Tus rutas solo están en este móvil. Si se pierde o se estropea, no se pueden recuperar.';
  }

  function iniciar() {
    $('#cop-guardar').addEventListener('click', guardar);
    $('#cop-restaurar').addEventListener('click', () => $('#cop-archivo').click());
    $('#cop-archivo').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) restaurar(f); });
    $('#av-guardar').addEventListener('click', guardar);
    $('#av-luego').addEventListener('click', () => { guardarEstado({ pospuesta: Date.now() }); pintarAviso(); toast('Te lo recordaré dentro de una semana'); });
    $('#fr-ver').addEventListener('change', (e) => { $('#fr-1').type = $('#fr-2').type = e.target.checked ? 'text' : 'password'; });
  }
  return { iniciar, pintarEstado, pintarAviso, olvidar };
})();
