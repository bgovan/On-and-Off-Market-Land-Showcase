// Password protection for the published list: PBKDF2-SHA256 then AES-256-GCM.
const ITER = 600000;
const b64 = (buf) => { let s = ''; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function key(password, salt, iterations, usage) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

export async function encrypt(data, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(password, salt, ITER, 'encrypt'), new TextEncoder().encode(JSON.stringify(data)));
  return { v: 1, iterations: ITER, salt: b64(salt), iv: b64(iv), body: b64(body) };
}

export async function decrypt(file, password) {
  const k = await key(password, unb64(file.salt), file.iterations, 'decrypt');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv) }, k, unb64(file.body));
  return JSON.parse(new TextDecoder().decode(plain));
}

export function makePassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';           // no look-alike characters
  const out = [];
  while (out.length < 16) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 248 && out.length < 16) out.push(abc[b % 31]);
  return out.join('').replace(/(.{4})(?=.)/g, '$1-');
}
