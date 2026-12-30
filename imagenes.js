// imagenes.js — Captura de una ruta (compartida desde otra app o elegida del móvil).
// Se guarda en el registro de la ruta: «captura» (JPEG reducido, siempre entera), «capMini» (miniatura en data:)
// y «capEnc» (encuadre elegido: [centro x, centro y, ampliación], los dos primeros de 0 a 1; null = automático).
'use strict';

const Imagenes = (() => {
  const LADO = 1200, MAX_BYTES = 200 * 1024, MINI = 160;
  const MINI_OK = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]{20,60000}$/;

  const aJPEG = (cv, q) => new Promise((ok, mal) => cv.toBlob(b => b ? ok(b) : mal(new Error('No se ha podido guardar la imagen')), 'image/jpeg', q));
  // Lee la imagen y la vuelve a dibujar: así se reduce y se quitan los metadatos (también la ubicación)
  async function preparar(archivo, yaReducida = false, enc = null) {
    if (archivo.size > 20 * 1048576) throw new Error('la imagen es demasiado grande (máximo 20 MB)');
    let bmp;
    try { bmp = await createImageBitmap(archivo); } catch (e) { throw new Error('no se puede leer la imagen'); }
    try {
      const w = bmp.width, h = bmp.height;
      let captura = archivo;
      if (!yaReducida) {
        const f = Math.min(1, LADO / Math.max(w, h));
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(w * f)); cv.height = Math.max(1, Math.round(h * f));
        const c = cv.getContext('2d');
        c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
        c.drawImage(bmp, 0, 0, cv.width, cv.height);
        for (const q of [0.82, 0.68, 0.52]) { captura = await aJPEG(cv, q); if (captura.size <= MAX_BYTES) break; }
      }
      return { captura, capMini: hacerMiniatura(bmp, w, h, enc), capEnc: enc };
    } finally { bmp.close(); }
  }
  // ---------- Encuadre ----------
  const ASPECTO = 2.1, ZMAX = 6;        // marco de la ficha (ancho / alto), igual que en styles.css
  const entre = (v, a, b) => Math.min(b, Math.max(a, v));
  function limpiarEnc(e) {
    return Array.isArray(e) && e.length === 3 && e.every(Number.isFinite) ? [entre(e[0], 0, 1), entre(e[1], 0, 1), entre(e[2], 0.02, ZMAX)] : null;
  }
  // Dónde va la imagen (w × h) en un marco (fw × fh). Con ampliación 1 lo llena; con menos, puede verse entera
  function colocar(w, h, fw, fh, enc) {
    const llena = Math.max(fw / w, fh / h), cabe = Math.min(fw / w, fh / h);
    const esc = enc ? Math.max(cabe, llena * enc[2]) : llena;
    const aw = w * esc, ah = h * esc;
    // Sin encuadre elegido, algo por encima del centro: en una captura vertical suele estar ahí el mapa
    const x = aw <= fw + 0.01 ? (fw - aw) / 2 : enc ? entre(fw / 2 - enc[0] * aw, fw - aw, 0) : (fw - aw) / 2;
    const y = ah <= fh + 0.01 ? (fh - ah) / 2 : enc ? entre(fh / 2 - enc[1] * ah, fh - ah, 0) : (fh - ah) * 0.3;
    return { x, y, w: aw, h: ah };
  }
  function hacerMiniatura(fuente, w, h, enc) {
    const mc = document.createElement('canvas');
    mc.width = mc.height = MINI;
    // la miniatura siempre va llena, sin franjas
    const p = colocar(w, h, MINI, MINI, enc && [enc[0], enc[1], Math.max(1, enc[2])]);
    mc.getContext('2d').drawImage(fuente, p.x, p.y, p.w, p.h);
    return mc.toDataURL('image/jpeg', 0.75);
  }
  function situar(img, enc) {
    if (!img.naturalWidth) return;
    const p = colocar(img.naturalWidth, img.naturalHeight, ASPECTO, 1, enc);
    img.style.left = p.x / ASPECTO * 100 + '%'; img.style.top = p.y * 100 + '%';
    img.style.width = p.w / ASPECTO * 100 + '%'; img.style.height = p.h * 100 + '%';
  }
  // Imagen de la ficha, con su encuadre
  function pintarEncuadrada(img, r) {
    const hay = tiene(r), enc = limpiarEnc(r.capEnc);
    img.onload = () => situar(img, enc);
    pintar(img, hay ? r.captura : null);
  }
  const tiene = (r) => r.captura instanceof Blob;
  const mini = (r) => tiene(r) && MINI_OK.test(r.capMini || '') ? r.capMini : '';

  // Pone la imagen en un <img> y suelta la anterior
  function pintar(img, blob) {
    if (img._url) { URL.revokeObjectURL(img._url); img._url = null; }
    if (blob instanceof Blob) img.src = img._url = URL.createObjectURL(blob); else img.removeAttribute('src');
  }

  async function aBase64(blob) { return Cripto.b64(new Uint8Array(await blob.arrayBuffer())); }
  // De una copia: solo se acepta si de verdad es una imagen
  async function deBase64(s, enc) {
    if (typeof s !== 'string' || s.length > 6 * 1048576) return null;
    try { return await preparar(new Blob([Cripto.deb64(s)], { type: 'image/jpeg' }), true, limpiarEnc(enc)); } catch (e) { return null; }
  }

  async function guardar(id, archivo) {
    const p = await preparar(archivo);
    const m = await DB.ruta(id);
    if (!m) throw new Error('la ruta ya no existe');
    await DB.guardarRuta(Object.assign(m, p));
    return p;
  }

  // Pone una imagen nueva y abre el ajuste
  async function poner(id, archivo, alCambiar) {
    try {
      const p = await guardar(id, archivo);
      if ($('#dlg-imagen').open) await cerrarDialogo($('#dlg-imagen'));
      alCambiar(p);
      ajustar(id, alCambiar);
    } catch (err) { toast('No se ha guardado: ' + err.message, 4000); }
  }
  async function pegar(id, alCambiar) {
    let items;
    try { items = await navigator.clipboard.read(); }
    catch (err) { return toast('No se puede leer lo copiado. Usa «Añadir imagen»', 4000); }
    for (const it of items) {
      const t = it.types.find(x => x.startsWith('image/'));
      if (t) { try { return await poner(id, await it.getType(t), alCambiar); } catch (err) { } }
    }
    toast('No hay ninguna imagen copiada', 4000);
  }

  // ---------- Ajustar: mover y ampliar ----------
  let aj2 = null;           // { id, alCambiar, enc, tocado }
  async function ajustar(id, alCambiar) {
    const r = await DB.ruta(id);
    if (!r || !tiene(r)) return;
    const img = $('#aju-img');
    aj2 = { id, alCambiar, enc: null, zmin: 1 };
    img.onload = () => {
      const w = img.naturalWidth, h = img.naturalHeight;
      aj2.zmin = Math.min(ASPECTO / w, 1 / h) / Math.max(ASPECTO / w, 1 / h);     // se ve entera
      aj2.auto = automatico(w, h);
      aj2.enc = limpiarEnc(r.capEnc) || aj2.auto.slice();
      aj2.tocado = !!limpiarEnc(r.capEnc);
      refrescar();
    };
    pintar(img, r.captura);
    abrirDialogo($('#dlg-ajustar'));
  }
  // El encuadre automático, escrito como si lo hubiera elegido el usuario
  function automatico(w, h) {
    const p = colocar(w, h, ASPECTO, 1, null);
    return [(ASPECTO / 2 - p.x) / p.w, (0.5 - p.y) / p.h, 1];
  }
  function refrescar() {
    const img = $('#aju-img');
    if (!aj2 || !aj2.enc || !img.naturalWidth) return;
    const e = aj2.enc, w = img.naturalWidth, h = img.naturalHeight;
    e[2] = entre(e[2], aj2.zmin, ZMAX);
    // el centro, donde ha quedado de verdad: así no se acumula lo que se arrastra más allá del borde
    const p = colocar(w, h, ASPECTO, 1, e);
    e[0] = entre((ASPECTO / 2 - p.x) / p.w, 0, 1); e[1] = entre((0.5 - p.y) / p.h, 0, 1);
    situar(img, e);
    $('#aju-zoom').value = Math.round(Math.log(e[2] / aj2.zmin) / Math.log(ZMAX / aj2.zmin) * 1000);
    if (!aj2.cuadro) aj2.cuadro = requestAnimationFrame(() => {
      if (!aj2) return;
      aj2.cuadro = 0;
      const cv = $('#aju-mini'), c = cv.getContext('2d'), m = colocar(w, h, cv.width, cv.height, aj2.tocado ? [e[0], e[1], Math.max(1, e[2])] : null);
      c.clearRect(0, 0, cv.width, cv.height); c.drawImage(img, m.x, m.y, m.w, m.h);
    });
  }
  // Amplía dejando quieto el punto (fx, fy) del marco, de 0 a 1
  function ampliar(z, fx = 0.5, fy = 0.5) {
    const img = $('#aju-img'), w = img.naturalWidth, h = img.naturalHeight, e = aj2.enc;
    const a = colocar(w, h, ASPECTO, 1, e), X = fx * ASPECTO;
    const u = (X - a.x) / a.w, v = (fy - a.y) / a.h;
    e[2] = entre(z, aj2.zmin, ZMAX);
    const f = Math.max(ASPECTO / w, 1 / h) * e[2], aw = w * f, ah = h * f;
    e[0] = u + (ASPECTO / 2 - X) / aw; e[1] = v + (0.5 - fy) / ah;
    aj2.tocado = true;
    refrescar();
  }
  function gestos() {
    const marco = $('#aju-marco'), dedos = new Map();
    const pos = (e) => { const r = marco.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
    const px = (a, b) => Math.hypot((a.x - b.x) * ASPECTO, a.y - b.y);
    marco.addEventListener('pointerdown', (e) => { if (dedos.size < 2) { dedos.set(e.pointerId, pos(e)); try { marco.setPointerCapture(e.pointerId); } catch (err) { } } });
    marco.addEventListener('pointermove', (e) => {
      const antes = dedos.get(e.pointerId);
      if (!antes || !aj2 || !aj2.enc) return;
      const ahora = pos(e), otro = [...dedos].filter(([k]) => k !== e.pointerId).map(([, v]) => v)[0];
      dedos.set(e.pointerId, ahora);
      const img = $('#aju-img');
      if (otro) {
        const d0 = px(antes, otro), d1 = px(ahora, otro);
        if (d0 > 0.02) ampliar(aj2.enc[2] * d1 / d0, (ahora.x + otro.x) / 2, (ahora.y + otro.y) / 2);
      }
      const p = colocar(img.naturalWidth, img.naturalHeight, ASPECTO, 1, aj2.enc), k = otro ? 0.5 : 1;
      aj2.enc[0] -= (ahora.x - antes.x) * k * ASPECTO / p.w; aj2.enc[1] -= (ahora.y - antes.y) * k / p.h;
      aj2.tocado = true;
      refrescar();
    });
    const soltar = (e) => dedos.delete(e.pointerId);
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) marco.addEventListener(t, soltar);
    $('#aju-zoom').addEventListener('input', (e) => { if (aj2 && aj2.enc) ampliar(aj2.zmin * Math.pow(ZMAX / aj2.zmin, e.target.value / 1000)); });
    $('#aju-auto').addEventListener('click', () => { if (aj2 && aj2.enc) { aj2.enc = aj2.auto.slice(); aj2.tocado = false; refrescar(); } });
    const dlg = $('#dlg-ajustar');
    dlg.addEventListener('close', () => { dedos.clear(); aj2 = null; pintar($('#aju-img'), null); });
    $('#aju-no').addEventListener('click', () => cerrarDialogo(dlg));
    $('#aju-si').addEventListener('click', async () => {
      const v = aj2, img = $('#aju-img');
      if (!v || !v.enc) return cerrarDialogo(dlg);
      const enc = v.tocado ? limpiarEnc(v.enc.map(n => Math.round(n * 1e4) / 1e4)) : null;
      const capMini = hacerMiniatura(img, img.naturalWidth, img.naturalHeight, enc);
      const m = await DB.ruta(v.id);
      if (m && tiene(m)) {
        Object.assign(m, { capMini, capEnc: enc });
        await DB.guardarRuta(m);
        v.alCambiar({ captura: m.captura, capMini, capEnc: enc });
      }
      await cerrarDialogo(dlg);
    });
  }

  // ---------- Ver en grande, cambiar y quitar ----------
  let vista = null;         // { id, alCambiar(datos) }
  function ver(r, alCambiar) {
    vista = { id: r.id, alCambiar };
    pintar($('#img-grande'), r.captura);
    abrirDialogo($('#dlg-imagen'));
  }
  let destino = null;
  function elegir(id, alCambiar) { destino = { id, alCambiar }; $('#archivo-imagen').click(); }

  function iniciar() {
    gestos();
    const dlg = $('#dlg-imagen');
    dlg.addEventListener('close', () => pintar($('#img-grande'), null));
    $('#img-cerrar').addEventListener('click', () => cerrarDialogo(dlg));
    $('#img-cambiar').addEventListener('click', () => { const v = vista; elegir(v.id, v.alCambiar); });
    $('#img-ajustar').addEventListener('click', async () => { const v = vista; await cerrarDialogo(dlg); ajustar(v.id, v.alCambiar); });
    $('#img-quitar').addEventListener('click', async () => {
      const v = vista;
      await cerrarDialogo(dlg);
      if (!await preguntar({ titulo: 'Quitar la imagen', texto: 'Se borrará de Rutas. La captura original de tu galería no cambia.', si: 'Quitar', peligro: true })) return;
      const m = await DB.ruta(v.id);
      if (m) { delete m.captura; delete m.capMini; delete m.capEnc; await DB.guardarRuta(m); }
      v.alCambiar({});
      toast('Imagen quitada');
    });
    $('#archivo-imagen').addEventListener('change', async (e) => {
      const f = (e.target.files || [])[0], d = destino;
      e.target.value = '';
      if (!f || !d) return;
      await poner(d.id, f, d.alCambiar);
    });
  }
  return { iniciar, preparar, tiene, mini, pintar, aBase64, deBase64, guardar, ver, elegir, poner, pegar, ajustar, limpiarEnc, pintarEncuadrada };
})();
