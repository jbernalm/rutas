// imagenes.js — Captura de una ruta (compartida desde otra app o elegida del móvil).
// Se guarda en el registro de la ruta: «captura» (JPEG reducido) y «capMini» (miniatura en data:).
'use strict';

const Imagenes = (() => {
  const LADO = 1200, MAX_BYTES = 200 * 1024, MINI = 160;
  const MINI_OK = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]{20,60000}$/;

  const aJPEG = (cv, q) => new Promise((ok, mal) => cv.toBlob(b => b ? ok(b) : mal(new Error('No se ha podido guardar la imagen')), 'image/jpeg', q));
  // Lee la imagen y la vuelve a dibujar: así se reduce y se quitan los metadatos (también la ubicación)
  async function preparar(archivo, yaReducida = false) {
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
      // Miniatura cuadrada. En una captura vertical, algo por encima del centro, donde suele estar el mapa
      const lado = Math.min(w, h), mc = document.createElement('canvas');
      mc.width = mc.height = MINI;
      mc.getContext('2d').drawImage(bmp, (w - lado) / 2, (h - lado) * 0.3, lado, lado, 0, 0, MINI, MINI);
      return { captura, capMini: mc.toDataURL('image/jpeg', 0.75) };
    } finally { bmp.close(); }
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
  async function deBase64(s) {
    if (typeof s !== 'string' || s.length > 6 * 1048576) return null;
    try { return await preparar(new Blob([Cripto.deb64(s)], { type: 'image/jpeg' }), true); } catch (e) { return null; }
  }

  async function guardar(id, archivo) {
    const p = await preparar(archivo);
    const m = await DB.ruta(id);
    if (!m) throw new Error('la ruta ya no existe');
    await DB.guardarRuta(Object.assign(m, p));
    return p;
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
    const dlg = $('#dlg-imagen');
    dlg.addEventListener('close', () => pintar($('#img-grande'), null));
    $('#img-cerrar').addEventListener('click', () => cerrarDialogo(dlg));
    $('#img-cambiar').addEventListener('click', () => { const v = vista; elegir(v.id, v.alCambiar); });
    $('#img-quitar').addEventListener('click', async () => {
      const v = vista;
      await cerrarDialogo(dlg);
      if (!await preguntar({ titulo: 'Quitar la imagen', texto: 'Se borrará de Rutas. La captura original de tu galería no cambia.', si: 'Quitar', peligro: true })) return;
      const m = await DB.ruta(v.id);
      if (m) { delete m.captura; delete m.capMini; await DB.guardarRuta(m); }
      v.alCambiar({});
      toast('Imagen quitada');
    });
    $('#archivo-imagen').addEventListener('change', async (e) => {
      const f = (e.target.files || [])[0], d = destino;
      e.target.value = '';
      if (!f || !d) return;
      try {
        const p = await guardar(d.id, f);
        if (dlg.open) await cerrarDialogo(dlg);
        d.alCambiar(p);
        toast('Imagen guardada');
      } catch (err) { toast('No se ha guardado: ' + err.message, 4000); }
    });
  }
  return { iniciar, preparar, tiene, mini, pintar, aBase64, deBase64, guardar, ver, elegir };
})();
