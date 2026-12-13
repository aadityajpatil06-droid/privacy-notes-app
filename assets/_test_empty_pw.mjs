import { webcrypto } from 'node:crypto';
globalThis.window = { crypto: webcrypto };

const subtle = () => window.crypto.subtle;
async function deriveKey(password, salt) {
  const enc = new TextEncoder();
  const km = await subtle().importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' },
    km,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}
async function encrypt(plaintext, password) {
  const enc  = new TextEncoder();
  const iv   = window.crypto.getRandomValues(new Uint8Array(12));
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const key  = await deriveKey(password, salt);
  await subtle().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plaintext));
  return { iv: 'dummy', salt: 'dummy', ciphertext: 'dummy' };
}

console.log('Testing empty password...');
try {
  await encrypt('content', '');
  console.log('RESULT: NO THROW — empty string password accepted by Web Crypto');
} catch(e) {
  console.log('RESULT: THREW —', e.message);
}

console.log('Testing null password...');
try {
  await encrypt('content', null);
  console.log('RESULT: NO THROW — null password accepted');
} catch(e) {
  console.log('RESULT: THREW —', e.message);
}
