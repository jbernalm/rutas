'use strict';
/* Cifrado con frase (Web Crypto, sin dependencias). El mismo módulo que Suscripciones y Experiencia. */
const Cripto = (() => {
  const te = new TextEncoder(), td = new TextDecoder();
  const ITER = 600000;
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const deb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const azar = (n) => crypto.getRandomValues(new Uint8Array(n));

  async function kek(secreto, sal, iter) {
    const base = await crypto.subtle.importKey('raw', te.encode(String(secreto).normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: iter },
      base, { name: 'AES-KW', length: 256 }, false, ['wrapKey', 'unwrapKey']);
  }
  async function sobre(dekExtraible, secreto) {
    const sal = azar(16);
    const k = await kek(secreto, sal, ITER);
    const env = new Uint8Array(await crypto.subtle.wrapKey('raw', dekExtraible, k, 'AES-KW'));
    return { v: 1, iter: ITER, sal: b64(sal), dek: b64(env) };
  }
  // Devuelve la DEK; extraible solo para crear sobres nuevos (cambiar PIN o frase)
  async function abrir(s, secreto, extraible) {
    const k = await kek(secreto, deb64(s.sal), s.iter);
    return crypto.subtle.unwrapKey('raw', deb64(s.dek), k, 'AES-KW', { name: 'AES-GCM' }, !!extraible, ['encrypt', 'decrypt']);
  }
  const nuevaDek = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);

  async function cifrarBytes(dek, bytes, aad) {
    const iv = azar(12);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad || '') }, dek, bytes));
    const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
    return out;
  }
  async function descifrarBytes(dek, u8, aad) {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8.subarray(0, 12), additionalData: te.encode(aad || '') }, dek, u8.subarray(12)));
  }
  async function cifrar(dek, obj, aad) { return 'c1:' + b64(await cifrarBytes(dek, te.encode(JSON.stringify(obj)), aad)); }
  async function descifrar(dek, txt, aad) {
    if (typeof txt !== 'string' || !txt.startsWith('c1:')) throw new Error('Dato sin cifrar o dañado');
    return JSON.parse(td.decode(await descifrarBytes(dek, deb64(txt.slice(3)), aad)));
  }
  return { sobre, abrir, nuevaDek, cifrar, descifrar, cifrarBytes, descifrarBytes, b64, deb64 };
})();
