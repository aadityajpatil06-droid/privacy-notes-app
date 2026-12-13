/**
 * crypto.js
 * ──────────────────────────────────────────────
 * Encryption / decryption module for NoteVault.
 * Uses the browser's built-in Web Crypto API — no
 * external libraries needed.
 *
 * ALGORITHM CHOICES (explained simply):
 *
 *  • PBKDF2 — "Password-Based Key Derivation Function 2"
 *    Takes a user's password (which might be short or simple)
 *    and turns it into a strong 256-bit cryptographic key.
 *    It does this by running SHA-256 hashing 310,000 times,
 *    making brute-force guessing extremely slow.
 *    A unique random "salt" is mixed in so two notes with the
 *    same password still produce different keys.
 *
 *  • AES-256-GCM — "Advanced Encryption Standard, 256-bit key,
 *    Galois/Counter Mode"
 *    Industry-standard symmetric encryption used by banks,
 *    governments, and secure apps worldwide.
 *    GCM mode also provides built-in authentication — if even
 *    one byte of the ciphertext is tampered with, decryption
 *    fails and throws an error. This catches wrong passwords too.
 *    A unique random IV (Initialization Vector) ensures the same
 *    plaintext encrypted twice produces different ciphertext.
 *
 *  • Nothing is stored in plaintext. LocalStorage holds only:
 *      – The salt (random, not secret)
 *      – The IV   (random, not secret)
 *      – The ciphertext (encrypted bytes)
 *    The password is NEVER stored anywhere.
 *
 * EXPORTED FUNCTIONS:
 *   Crypto.encrypt(plaintext, password)  → Promise<{ iv, salt, ciphertext }>
 *   Crypto.decrypt(encData, password)    → Promise<string>  (throws on wrong password)
 *   Crypto.isAvailable()                 → boolean
 */

const Crypto = (() => {

  /* ── Feature detection ── */

  /**
   * Returns true if the Web Crypto API is available.
   * It requires a "secure context" — either https:// or localhost.
   * Opening index.html via file:// also works in modern browsers
   * because they treat local files as secure.
   */
  function isAvailable() {
    return !!(
      typeof window !== 'undefined' &&
      window.crypto &&
      window.crypto.subtle
    );
  }

  /* ── Binary ↔ Base64 helpers ── */

  /**
   * Convert a Uint8Array of bytes into a Base64 string.
   * We use Base64 so we can safely store binary data as text in
   * JSON / LocalStorage (which only holds strings).
   */
  function toBase64(uint8Array) {
    return btoa(String.fromCharCode(...uint8Array));
  }

  /**
   * Convert a Base64 string back into a Uint8Array of bytes.
   */
  function fromBase64(base64String) {
    return Uint8Array.from(atob(base64String), c => c.charCodeAt(0));
  }

  /* ── Key Derivation (PBKDF2) ── */

  /**
   * Derive a 256-bit AES key from a password + salt using PBKDF2.
   *
   * @param {string}     password  — The user's password (plain text)
   * @param {Uint8Array} salt      — 16 random bytes (unique per note)
   * @returns {Promise<CryptoKey>} — A derived AES-256-GCM key
   *
   * HOW IT WORKS (beginner-friendly):
   *   1. We import the password as a raw key so the crypto engine
   *      can use it in mathematical operations.
   *   2. We run PBKDF2 — essentially hashing the password + salt
   *      310,000 times with SHA-256. This "stretches" a potentially
   *      weak password into a full 256-bit (32-byte) key.
   *   3. The 310,000 iterations make it take ~0.5–1 second on modern
   *      hardware, which is barely noticeable for a legitimate user
   *      but makes automated guessing of millions of passwords
   *      practically infeasible.
   */
  async function deriveKey(password, salt) {
    // Step 1: Import the raw password string as a "base key"
    const enc         = new TextEncoder();
    const rawKeyMaterial = await window.crypto.subtle.importKey(
      'raw',
      enc.encode(password),   // password → bytes
      { name: 'PBKDF2' },
      false,                  // not extractable (can't read back the bytes)
      ['deriveKey']
    );

    // Step 2: Derive the actual AES-256-GCM key via PBKDF2
    return window.crypto.subtle.deriveKey(
      {
        name:       'PBKDF2',
        salt:       salt,
        iterations: 310_000,  // OWASP 2023 recommended minimum for PBKDF2-SHA-256
        hash:       'SHA-256',
      },
      rawKeyMaterial,
      { name: 'AES-GCM', length: 256 },  // the key we want: AES-256-GCM
      false,                              // not extractable
      ['encrypt', 'decrypt']
    );
  }

  /* ── Encryption ── */

  /**
   * Encrypt a plaintext string with a password.
   *
   * @param {string} plaintext  — The note content to encrypt
   * @param {string} password   — The user's chosen password
   * @returns {Promise<{ iv: string, salt: string, ciphertext: string }>}
   *   All three values are Base64-encoded strings, safe for LocalStorage.
   *
   * HOW IT WORKS:
   *   1. Generate a fresh random 16-byte salt and 12-byte IV.
   *      These are NOT secret — they're stored alongside the ciphertext.
   *      Their job is to ensure uniqueness, not secrecy.
   *   2. Derive the AES key from the password + salt (expensive step).
   *   3. Encrypt the plaintext using AES-256-GCM. The IV ensures that
   *      encrypting the same text twice produces different output.
   *   4. Return all three pieces as Base64 strings.
   */
  async function encrypt(plaintext, password) {
    if (!isAvailable()) throw new Error('Web Crypto API not available.');
    if (!password)      throw new Error('Password is required for encryption.');

    const enc  = new TextEncoder();

    // 1. Generate fresh random salt (16 bytes) and IV (12 bytes)
    //    crypto.getRandomValues() uses the OS's cryptographically
    //    secure random number generator — far better than Math.random()
    const salt = window.crypto.getRandomValues(new Uint8Array(16));
    const iv   = window.crypto.getRandomValues(new Uint8Array(12));

    // 2. Derive encryption key from password + salt
    const key  = await deriveKey(password, salt);

    // 3. Encrypt
    const encoded    = enc.encode(plaintext);
    const cipherBuf  = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      encoded
    );

    // 4. Return Base64-encoded pieces
    return {
      iv:         toBase64(iv),
      salt:       toBase64(salt),
      ciphertext: toBase64(new Uint8Array(cipherBuf)),
    };
  }

  /* ── Decryption ── */

  /**
   * Decrypt an encrypted note back to plaintext.
   *
   * @param {{ iv: string, salt: string, ciphertext: string }} encData
   * @param {string} password — The user's password
   * @returns {Promise<string>} — The original plaintext
   * @throws {Error} if the password is wrong or data is corrupted
   *
   * HOW IT WORKS:
   *   1. Re-derive the same key using the stored salt + supplied password.
   *      If the password matches what was used to encrypt, PBKDF2 produces
   *      the exact same key.
   *   2. Attempt AES-GCM decryption using the stored IV.
   *   3. AES-GCM automatically verifies integrity. If the password is wrong
   *      (key doesn't match) or data is tampered with, it throws an error.
   *      We catch that and show a "Wrong password" message.
   */
  async function decrypt(encData, password) {
    if (!isAvailable()) throw new Error('Web Crypto API not available.');
    if (!password)      throw new Error('Password is required for decryption.');

    // 1. Restore binary arrays from Base64
    const iv         = fromBase64(encData.iv);
    const salt       = fromBase64(encData.salt);
    const ciphertext = fromBase64(encData.ciphertext);

    // 2. Re-derive the same key (same password + same salt = same key)
    const key = await deriveKey(password, salt);

    // 3. Decrypt — will throw if password is wrong
    let plainBuf;
    try {
      plainBuf = await window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv },
        key,
        ciphertext
      );
    } catch {
      // AES-GCM throws a generic DOMException on auth failure.
      // We replace it with a clear, user-friendly message.
      throw new Error('WRONG_PASSWORD');
    }

    // 4. Convert decrypted bytes back to a string
    return new TextDecoder().decode(plainBuf);
  }

  /* ── Public API ── */
  return { encrypt, decrypt, isAvailable };

})();
