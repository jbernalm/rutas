// db.js — IndexedDB: rutas, tracks y teselas descargadas
'use strict';

const DB = (() => {
  let dbp = null;
  function abrir() {
    if (dbp) return dbp;
    dbp = new Promise((ok, mal) => {
      const r = indexedDB.open('rutas-db', 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        db.createObjectStore('rutas', { keyPath: 'id' });   // datos ligeros para la lista
        db.createObjectStore('tracks', { keyPath: 'id' });  // puntos y waypoints
        db.createObjectStore('teselas', { keyPath: 'k' });  // { k, blob, rutas: [id] }
      };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => mal(r.error);
    });
    return dbp;
  }
  function req(r) { return new Promise((ok, mal) => { r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error); }); }
  async function tx(stores, modo, fn) {
    const db = await abrir();
    return new Promise((ok, mal) => {
      const t = db.transaction(stores, modo);
      let res;
      Promise.resolve(fn(t)).then(v => { res = v; }, mal);
      t.oncomplete = () => ok(res);
      t.onerror = () => mal(t.error);
      t.onabort = () => mal(t.error || new Error('Transacción cancelada'));
    });
  }

  const api = {
    async rutas() { return tx('rutas', 'readonly', t => req(t.objectStore('rutas').getAll())); },
    async ruta(id) { return tx('rutas', 'readonly', t => req(t.objectStore('rutas').get(id))); },
    async track(id) { return tx('tracks', 'readonly', t => req(t.objectStore('tracks').get(id))); },
    async guardarRuta(meta, track) {
      return tx(['rutas', 'tracks'], 'readwrite', t => {
        t.objectStore('rutas').put(meta);
        if (track) t.objectStore('tracks').put(track);
      });
    },
    async borrarRuta(id) {
      await api.borrarTeselasDeRuta(id);
      return tx(['rutas', 'tracks'], 'readwrite', t => {
        t.objectStore('rutas').delete(id);
        t.objectStore('tracks').delete(id);
      });
    },

    // ---- Teselas ----
    async tesela(k) {
      const db = await abrir();
      return req(db.transaction('teselas', 'readonly').objectStore('teselas').get(k));
    },
    async existenTeselas(claves) {
      const db = await abrir();
      const st = db.transaction('teselas', 'readonly').objectStore('teselas');
      const res = new Set();
      await Promise.all(claves.map(k => req(st.getKey(k)).then(v => { if (v !== undefined) res.add(k); })));
      return res;
    },
    // Marca teselas ya guardadas como usadas por esta ruta
    async marcarTeselas(claves, id) {
      return tx('teselas', 'readwrite', async t => {
        const st = t.objectStore('teselas');
        for (const k of claves) {
          const v = await req(st.get(k));
          if (v && !v.rutas.includes(id)) { v.rutas.push(id); st.put(v); }
        }
      });
    },
    async guardarTesela(k, blob, id) {
      return tx('teselas', 'readwrite', async t => {
        const st = t.objectStore('teselas');
        const v = await req(st.get(k));
        if (v) { if (!v.rutas.includes(id)) v.rutas.push(id); v.blob = blob; st.put(v); }
        else st.put({ k, blob, rutas: [id] });
      });
    },
    async borrarTeselasDeRuta(id) {
      return tx('teselas', 'readwrite', t => new Promise((ok, mal) => {
        const c = t.objectStore('teselas').openCursor();
        c.onsuccess = () => {
          const cur = c.result;
          if (!cur) return ok();
          const v = cur.value;
          const i = v.rutas.indexOf(id);
          if (i >= 0) {
            v.rutas.splice(i, 1);
            if (v.rutas.length) cur.update(v); else cur.delete();
          }
          cur.continue();
        };
        c.onerror = () => mal(c.error);
      }));
    },
    async infoTeselas() {
      return tx('teselas', 'readonly', t => new Promise((ok, mal) => {
        let n = 0, bytes = 0;
        const c = t.objectStore('teselas').openCursor();
        c.onsuccess = () => {
          const cur = c.result;
          if (!cur) return ok({ n, bytes });
          n++; bytes += cur.value.blob ? cur.value.blob.size : 0;
          cur.continue();
        };
        c.onerror = () => mal(c.error);
      }));
    },
    async borrarTodasTeselas() {
      await tx('teselas', 'readwrite', t => t.objectStore('teselas').clear());
      const rs = await api.rutas();
      for (const r of rs) if (r.offline) { r.offline = null; await api.guardarRuta(r); }
    },
    async borrarTodo() {
      return tx(['rutas', 'tracks', 'teselas'], 'readwrite', t => {
        t.objectStore('rutas').clear(); t.objectStore('tracks').clear(); t.objectStore('teselas').clear();
      });
    }
  };
  return api;
})();
