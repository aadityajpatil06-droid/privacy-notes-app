/**
 * test_crypto.mjs
 * Node.js test for the AES-256-GCM encryption/decryption logic.
 * Uses the same Web Crypto API (available natively in Node 19+).
 *
 * Tests:
 *  1. encrypt() returns iv, salt, ciphertext (all non-empty Base64 strings)
 *  2. decrypt() correctly restores the original plaintext
 *  3. Wrong password throws WRONG_PASSWORD error
 *  4. Each encrypt call produces a DIFFERENT ciphertext (fresh IV/salt)
 *  5. Unicode / emoji content round-trips correctly
 *  6. Empty content round-trips correctly
 */

import { webcrypto } from 'node:crypto';

// Polyfill window.crypto for the module (browser has this natively)
globalThis.window = { crypto: webcrypto };

/* ── Inline the Crypto module (stripped of the IIFE wrapper for testing) ── */

function toBase64(uint8Array) {
  return Buffer.from(uint8Array).toString('base64');
}
function fromBase64(base64String) {
  return Uint8Array.from(Buffer.from(base64String, 'base64'));
}

async function deriveKey(password, salt) {
  const enc = new TextEncoder();
  const rawKey = await webcrypto.subtle.importKey(
    'raw', enc.encode(password), { name: 'PBKDF2' }, false, ['deriveKey']
  );
  return webcrypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 310_000, hash: 'SHA-256' },
    rawKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encrypt(plaintext, password) {
  const enc  = new TextEncoder();
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const iv   = webcrypto.getRandomValues(new Uint8Array(12));
  const key  = await deriveKey(password, salt);
  const buf  = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plaintext));
  return {
    iv:         toBase64(iv),
    salt:       toBase64(salt),
    ciphertext: toBase64(new Uint8Array(buf)),
  };
}

async function decrypt(encData, password) {
  const iv         = fromBase64(encData.iv);
  const salt       = fromBase64(encData.salt);
  const ciphertext = fromBase64(encData.ciphertext);
  const key = await deriveKey(password, salt);
  let plainBuf;
  try {
    plainBuf = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  } catch {
    throw new Error('WRONG_PASSWORD');
  }
  return new TextDecoder().decode(plainBuf);
}

/* ── Test runner ── */
let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    └─ ${err.message}`);
    failed++;
  }
}

function assert(condition, msg) {
  if (!condition) throw new Error(msg || 'Assertion failed');
}

function assertThrows(fn, expectedMsg) {
  return fn().then(
    () => { throw new Error(`Expected error "${expectedMsg}" but got no error`); },
    err => {
      if (expectedMsg && err.message !== expectedMsg)
        throw new Error(`Expected "${expectedMsg}" but got "${err.message}"`);
    }
  );
}

/* ── Tests ── */
console.log('\nNoteVault Crypto Tests\n──────────────────────');

await test('encrypt() returns iv, salt, ciphertext fields', async () => {
  const result = await encrypt('Hello, World!', 'mypassword');
  assert(typeof result.iv         === 'string' && result.iv.length > 0,         'iv missing');
  assert(typeof result.salt       === 'string' && result.salt.length > 0,       'salt missing');
  assert(typeof result.ciphertext === 'string' && result.ciphertext.length > 0, 'ciphertext missing');
});

await test('decrypt() restores original plaintext', async () => {
  const plaintext = 'This is a secret note.';
  const enc = await encrypt(plaintext, 'correct-password');
  const dec = await decrypt(enc, 'correct-password');
  assert(dec === plaintext, `Got "${dec}" instead of "${plaintext}"`);
});

await test('wrong password throws WRONG_PASSWORD', async () => {
  const enc = await encrypt('secret content', 'right-password');
  await assertThrows(() => decrypt(enc, 'wrong-password'), 'WRONG_PASSWORD');
});

await test('each encrypt call produces unique iv and salt', async () => {
  const [a, b] = await Promise.all([
    encrypt('same text', 'same-password'),
    encrypt('same text', 'same-password'),
  ]);
  assert(a.iv         !== b.iv,         'IVs should differ');
  assert(a.salt       !== b.salt,       'Salts should differ');
  assert(a.ciphertext !== b.ciphertext, 'Ciphertexts should differ');
});

await test('each encrypt call produces unique ciphertext', async () => {
  const a = await encrypt('hello', 'pass');
  const b = await encrypt('hello', 'pass');
  assert(a.ciphertext !== b.ciphertext, 'Same plaintext + same password should produce different ciphertext due to random IV');
});

await test('Unicode and emoji round-trip correctly', async () => {
  const text = '日本語テスト 🔒 مرحبا 🎉 café';
  const enc  = await encrypt(text, 'unicode-test');
  const dec  = await decrypt(enc, 'unicode-test');
  assert(dec === text, `Unicode mismatch: got "${dec}"`);
});

await test('empty string round-trips correctly', async () => {
  const enc = await encrypt('', 'emptytest');
  const dec = await decrypt(enc, 'emptytest');
  assert(dec === '', `Expected empty string, got "${dec}"`);
});

await test('tampered ciphertext fails authentication', async () => {
  const enc = await encrypt('tamper test', 'password');
  // Flip the last byte of the base64 ciphertext
  const corrupt = { ...enc, ciphertext: enc.ciphertext.slice(0, -2) + 'XX' };
  await assertThrows(() => decrypt(corrupt, 'password'), 'WRONG_PASSWORD');
});

await test('tampered IV fails authentication', async () => {
  const enc     = await encrypt('iv tamper', 'password');
  const ivBytes = fromBase64(enc.iv);
  ivBytes[0]   ^= 0xFF;  // flip first byte
  const corrupt = { ...enc, iv: toBase64(ivBytes) };
  await assertThrows(() => decrypt(corrupt, 'password'), 'WRONG_PASSWORD');
});

await test('long note content round-trips correctly', async () => {
  const longText = 'A'.repeat(50_000);
  const enc = await encrypt(longText, 'longtest');
  const dec = await decrypt(enc, 'longtest');
  assert(dec === longText, 'Long text mismatch');
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
