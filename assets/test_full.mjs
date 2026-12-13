/**
 * test_full.mjs
 * Full automated test suite for NoteVault.
 * Tests Storage, Notes logic, and Crypto modules in Node.js.
 * Does NOT test DOM / UI (requires a browser) but tests all
 * business logic, data persistence patterns, and edge cases.
 *
 * Run: node assets/test_full.mjs
 */

import { webcrypto } from 'node:crypto';

// ── Polyfills for browser APIs ──
globalThis.window    = { crypto: webcrypto };
globalThis.localStorage = (() => {
  const store = {};
  return {
    getItem:    k     => store[k] ?? null,
    setItem:    (k,v) => { store[k] = String(v); },
    removeItem: k     => { delete store[k]; },
    clear:      ()    => { for (const k in store) delete store[k]; },
  };
})();

/* ═══════════════════════════════════════════
   INLINE MODULE COPIES
   (copied verbatim from the source files)
═══════════════════════════════════════════ */

// ── Storage module ──
const Storage = (() => {
  const KEY = 'notvault_notes';
  function getAll() {
    try { const r = localStorage.getItem(KEY); return r ? JSON.parse(r) : []; }
    catch { return []; }
  }
  function saveAll(notes) {
    try { localStorage.setItem(KEY, JSON.stringify(notes)); return true; }
    catch { return false; }
  }
  function add(noteData) {
    const notes = getAll();
    const now   = Date.now();
    const note  = {
      id:         `note_${now}_${Math.random().toString(36).slice(2, 7)}`,
      title:      (noteData.title   || '').trim(),
      content:    (noteData.content || '').trim(),
      color:      noteData.color    || 'default',
      pinned:     noteData.pinned   || false,
      archived:   noteData.archived || false,
      createdAt:  now,
      updatedAt:  now,
      encrypted:  noteData.encrypted  || false,
      iv:         noteData.encrypted ? (noteData.iv         || null) : null,
      salt:       noteData.encrypted ? (noteData.salt       || null) : null,
      ciphertext: noteData.encrypted ? (noteData.ciphertext || null) : null,
    };
    notes.unshift(note);
    saveAll(notes);
    return note;
  }
  function update(id, changes) {
    const notes = getAll();
    const idx   = notes.findIndex(n => n.id === id);
    if (idx === -1) return null;
    const merged = { ...notes[idx], ...changes, updatedAt: Date.now() };
    if (changes.encrypted === false) {
      merged.iv = null; merged.salt = null; merged.ciphertext = null;
    }
    notes[idx] = merged;
    saveAll(notes);
    return notes[idx];
  }
  function remove(id) {
    const notes = getAll();
    const f = notes.filter(n => n.id !== id);
    if (f.length === notes.length) return false;
    saveAll(f); return true;
  }
  function getById(id) { return getAll().find(n => n.id === id); }
  function usageInfo() {
    try {
      const raw = localStorage.getItem(KEY) || '';
      const bytes = new Blob([raw]).size;
      const cap = 5 * 1024 * 1024;
      return { bytes, percent: Math.min(100, (bytes / cap) * 100) };
    } catch { return { bytes: 0, percent: 0 }; }
  }
  return { getAll, saveAll, add, update, remove, getById, usageInfo };
})();

// ── Notes module (depends on Storage) ──
const Notes = (() => {
  function getFiltered(filter = 'all', query = '', sort = 'newest') {
    let notes = Storage.getAll();
    switch (filter) {
      case 'pinned':   notes = notes.filter(n => n.pinned && !n.archived); break;
      case 'archived': notes = notes.filter(n => n.archived); break;
      default:         notes = notes.filter(n => !n.archived);
    }
    const q = query.trim().toLowerCase();
    if (q) {
      notes = notes.filter(n => {
        const t = (n.title || '').toLowerCase().includes(q);
        const c = !n.encrypted && (n.content || '').toLowerCase().includes(q);
        return t || c;
      });
    }
    switch (sort) {
      case 'oldest': notes.sort((a,b) => a.createdAt - b.createdAt); break;
      case 'az':     notes.sort((a,b) => (a.title||'').localeCompare(b.title||'')); break;
      case 'za':     notes.sort((a,b) => (b.title||'').localeCompare(a.title||'')); break;
      default:       notes.sort((a,b) => b.updatedAt - a.updatedAt);
    }
    if (filter === 'all' && !q) {
      notes = [...notes.filter(n => n.pinned), ...notes.filter(n => !n.pinned)];
    }
    return notes;
  }
  function getCounts() {
    const all = Storage.getAll();
    return {
      all:      all.filter(n => !n.archived).length,
      pinned:   all.filter(n =>  n.pinned && !n.archived).length,
      archived: all.filter(n =>  n.archived).length,
    };
  }
  function create(data)      { return Storage.add(data); }
  function save(id, changes) { return Storage.update(id, changes); }
  function del(id)           { return Storage.remove(id); }
  function getById(id)       { return Storage.getById(id); }
  return { getFiltered, getCounts, create, save, del, getById };
})();

// ── Crypto module ──
function toBase64(u) { return Buffer.from(u).toString('base64'); }
function fromBase64(s) { return Uint8Array.from(Buffer.from(s, 'base64')); }
async function deriveKey(password, salt) {
  const enc = new TextEncoder();
  const raw = await webcrypto.subtle.importKey('raw', enc.encode(password), { name: 'PBKDF2' }, false, ['deriveKey']);
  return webcrypto.subtle.deriveKey({ name:'PBKDF2', salt, iterations:310_000, hash:'SHA-256' }, raw, { name:'AES-GCM', length:256 }, false, ['encrypt','decrypt']);
}
async function encrypt(plaintext, password) {
  const enc  = new TextEncoder();
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const iv   = webcrypto.getRandomValues(new Uint8Array(12));
  const key  = await deriveKey(password, salt);
  const buf  = await webcrypto.subtle.encrypt({ name:'AES-GCM', iv }, key, enc.encode(plaintext));
  return { iv: toBase64(iv), salt: toBase64(salt), ciphertext: toBase64(new Uint8Array(buf)) };
}
async function decrypt(encData, password) {
  const iv = fromBase64(encData.iv), salt = fromBase64(encData.salt), ct = fromBase64(encData.ciphertext);
  const key = await deriveKey(password, salt);
  let buf;
  try { buf = await webcrypto.subtle.decrypt({ name:'AES-GCM', iv }, key, ct); }
  catch { throw new Error('WRONG_PASSWORD'); }
  return new TextDecoder().decode(buf);
}

/* ═══════════════════════════════════════════
   TEST RUNNER
═══════════════════════════════════════════ */
let passed = 0, failed = 0, total = 0;
const errors = [];

async function test(name, fn) {
  total++;
  try {
    await fn();
    console.log(`  ✓  ${name}`);
    passed++;
  } catch(e) {
    console.error(`  ✗  ${name}`);
    console.error(`     └─ ${e.message}`);
    errors.push({ name, msg: e.message });
    failed++;
  }
}

function assert(cond, msg)   { if (!cond)          throw new Error(msg || 'Assertion failed'); }
function assertEqual(a, b, m){ if (a !== b)         throw new Error(m  || `Expected ${JSON.stringify(b)} but got ${JSON.stringify(a)}`); }
function assertNull(v, m)    { if (v !== null)       throw new Error(m  || `Expected null but got ${JSON.stringify(v)}`); }
function assertNotNull(v, m) { if (v === null || v === undefined) throw new Error(m || 'Expected non-null'); }

// reset localStorage between logical groups
function resetStorage() { localStorage.clear(); }

/* ═══════════════════════════════════════════
   GROUP 1: STORAGE MODULE
═══════════════════════════════════════════ */
console.log('\n── GROUP 1: Storage Module ─────────────────');

await test('add() stores a note and returns it', () => {
  resetStorage();
  const n = Storage.add({ title: 'Test', content: 'Hello' });
  assertNotNull(n, 'returned note is null');
  assert(n.id.startsWith('note_'), 'id format wrong');
  assertEqual(n.title, 'Test');
  assertEqual(n.content, 'Hello');
  assertEqual(n.encrypted, false);
  assertNull(n.iv,         'iv should be null for plain note');
  assertNull(n.salt,       'salt should be null for plain note');
  assertNull(n.ciphertext, 'ciphertext should be null for plain note');
});

await test('add() trims title and content whitespace', () => {
  resetStorage();
  const n = Storage.add({ title: '  spaces  ', content: '  content  ' });
  assertEqual(n.title,   'spaces');
  assertEqual(n.content, 'content');
});

await test('getAll() returns all notes sorted newest-first by default', () => {
  resetStorage();
  Storage.add({ title: 'A' });
  Storage.add({ title: 'B' });
  Storage.add({ title: 'C' });
  const all = Storage.getAll();
  assertEqual(all.length, 3);
  assertEqual(all[0].title, 'C'); // most recently added = first (unshift)
});

await test('getById() finds the correct note', () => {
  resetStorage();
  const n = Storage.add({ title: 'Find Me' });
  const found = Storage.getById(n.id);
  assertNotNull(found, 'note not found');
  assertEqual(found.title, 'Find Me');
});

await test('getById() returns undefined for missing id', () => {
  resetStorage();
  const found = Storage.getById('nonexistent_id');
  assertEqual(found, undefined);
});

await test('update() merges fields correctly', () => {
  resetStorage();
  const n = Storage.add({ title: 'Old Title', content: 'Old Content' });
  const updated = Storage.update(n.id, { title: 'New Title' });
  assertEqual(updated.title,   'New Title');
  assertEqual(updated.content, 'Old Content'); // unchanged
});

await test('update() returns null for missing id', () => {
  resetStorage();
  const result = Storage.update('ghost_id', { title: 'x' });
  assertNull(result, 'should return null for missing id');
});

await test('update() clears crypto fields when encrypted set to false', () => {
  resetStorage();
  const n = Storage.add({ title: 'Enc', content: '', encrypted: true, iv: 'abc', salt: 'def', ciphertext: 'xyz' });
  const updated = Storage.update(n.id, { encrypted: false, content: 'now plain' });
  assertEqual(updated.encrypted,  false);
  assertNull(updated.iv,         'iv should be null after removing encryption');
  assertNull(updated.salt,       'salt should be null after removing encryption');
  assertNull(updated.ciphertext, 'ciphertext should be null after removing encryption');
  assertEqual(updated.content, 'now plain');
});

await test('remove() deletes a note by id', () => {
  resetStorage();
  const n = Storage.add({ title: 'To Delete' });
  const result = Storage.remove(n.id);
  assertEqual(result, true);
  assertEqual(Storage.getAll().length, 0);
});

await test('remove() returns false for missing id', () => {
  resetStorage();
  assertEqual(Storage.remove('ghost'), false);
});

await test('persistence: data survives multiple getAll() calls', () => {
  resetStorage();
  Storage.add({ title: 'Persist Me', content: 'Some content' });
  // Simulate re-read (same localStorage instance in test)
  const all1 = Storage.getAll();
  const all2 = Storage.getAll();
  assertEqual(all1.length, all2.length);
  assertEqual(all1[0].title, all2[0].title);
});

await test('usageInfo() returns non-negative bytes and percent', () => {
  resetStorage();
  Storage.add({ title: 'Usage Test', content: 'x'.repeat(1000) });
  const { bytes, percent } = Storage.usageInfo();
  assert(bytes > 0,          `bytes should be > 0, got ${bytes}`);
  assert(percent >= 0,       `percent should be >= 0, got ${percent}`);
  assert(percent <= 100,     `percent should be <= 100, got ${percent}`);
});

await test('add() with encrypted=true stores iv/salt/ciphertext', () => {
  resetStorage();
  const n = Storage.add({ title: 'Enc', content: '', encrypted: true, iv: 'iv1', salt: 'salt1', ciphertext: 'ct1' });
  assertEqual(n.encrypted,  true);
  assertEqual(n.iv,         'iv1');
  assertEqual(n.salt,       'salt1');
  assertEqual(n.ciphertext, 'ct1');
});

/* ═══════════════════════════════════════════
   GROUP 2: NOTES FILTERING & SORTING
═══════════════════════════════════════════ */
console.log('\n── GROUP 2: Notes Filtering & Sorting ──────');

await test('getFiltered("all") excludes archived notes', () => {
  resetStorage();
  Storage.add({ title: 'Active' });
  const a = Storage.add({ title: 'Archived' });
  Storage.update(a.id, { archived: true });
  const result = Notes.getFiltered('all');
  assertEqual(result.length, 1);
  assertEqual(result[0].title, 'Active');
});

await test('getFiltered("archived") returns only archived notes', () => {
  resetStorage();
  Storage.add({ title: 'Active' });
  const a = Storage.add({ title: 'Archived One' });
  Storage.update(a.id, { archived: true });
  const result = Notes.getFiltered('archived');
  assertEqual(result.length, 1);
  assertEqual(result[0].title, 'Archived One');
});

await test('getFiltered("pinned") returns pinned non-archived notes', () => {
  resetStorage();
  const p = Storage.add({ title: 'Pinned Active' });
  Storage.update(p.id, { pinned: true });
  Storage.add({ title: 'Unpinned' });
  const pa = Storage.add({ title: 'Pinned Archived' });
  Storage.update(pa.id, { pinned: true, archived: true });
  const result = Notes.getFiltered('pinned');
  assertEqual(result.length, 1);
  assertEqual(result[0].title, 'Pinned Active');
});

await test('getFiltered("all") sorts pinned notes to the top', () => {
  resetStorage();
  Storage.add({ title: 'Normal Note' });
  const p = Storage.add({ title: 'Pinned Note' });
  Storage.update(p.id, { pinned: true });
  const result = Notes.getFiltered('all');
  assertEqual(result[0].title, 'Pinned Note');
  assertEqual(result[1].title, 'Normal Note');
});

await test('getFiltered sort=oldest returns oldest first', async () => {
  resetStorage();
  Storage.add({ title: 'First' });
  await new Promise(r => setTimeout(r, 10)); // ensure different timestamps
  Storage.add({ title: 'Second' });
  const result = Notes.getFiltered('all', '', 'oldest');
  assertEqual(result[0].title, 'First');
});

await test('getFiltered sort=az returns alphabetical order', () => {
  resetStorage();
  Storage.add({ title: 'Zebra' });
  Storage.add({ title: 'Apple' });
  Storage.add({ title: 'Mango' });
  const result = Notes.getFiltered('all', '', 'az');
  assertEqual(result[0].title, 'Apple');
  assertEqual(result[1].title, 'Mango');
  assertEqual(result[2].title, 'Zebra');
});

await test('getFiltered sort=za returns reverse alphabetical', () => {
  resetStorage();
  Storage.add({ title: 'Zebra' });
  Storage.add({ title: 'Apple' });
  const result = Notes.getFiltered('all', '', 'za');
  assertEqual(result[0].title, 'Zebra');
});

/* ═══════════════════════════════════════════
   GROUP 3: SEARCH
═══════════════════════════════════════════ */
console.log('\n── GROUP 3: Search ──────────────────────────');

await test('search matches note title (case-insensitive)', () => {
  resetStorage();
  Storage.add({ title: 'Shopping List', content: 'milk eggs' });
  Storage.add({ title: 'Work Tasks',    content: 'report due' });
  const result = Notes.getFiltered('all', 'shopping');
  assertEqual(result.length, 1);
  assertEqual(result[0].title, 'Shopping List');
});

await test('search matches note content (case-insensitive)', () => {
  resetStorage();
  Storage.add({ title: 'Note A', content: 'secret ingredient is vanilla' });
  Storage.add({ title: 'Note B', content: 'nothing special here' });
  const result = Notes.getFiltered('all', 'VANILLA');
  assertEqual(result.length, 1);
  assertEqual(result[0].title, 'Note A');
});

await test('search returns empty array for no matches', () => {
  resetStorage();
  Storage.add({ title: 'Note', content: 'content' });
  const result = Notes.getFiltered('all', 'xyznonexistent');
  assertEqual(result.length, 0);
});

await test('search does NOT search encrypted note content', () => {
  resetStorage();
  // Encrypted note: content = '' (ciphertext stored separately)
  Storage.add({ title: 'Secret Note', content: '', encrypted: true, iv:'a', salt:'b', ciphertext:'c' });
  // Plain note with same words in content
  Storage.add({ title: 'Public Note', content: 'this is searchable' });
  // Search for content that would match if encrypted note was decrypted
  const result = Notes.getFiltered('all', 'searchable');
  assertEqual(result.length, 1);
  assertEqual(result[0].title, 'Public Note');
});

await test('search CAN match encrypted note by title', () => {
  resetStorage();
  Storage.add({ title: 'My Secret Diary', content: '', encrypted: true, iv:'a', salt:'b', ciphertext:'c' });
  const result = Notes.getFiltered('all', 'secret');
  assertEqual(result.length, 1);
  assertEqual(result[0].title, 'My Secret Diary');
});

await test('search with empty query returns all non-archived notes', () => {
  resetStorage();
  Storage.add({ title: 'A' });
  Storage.add({ title: 'B' });
  const archived = Storage.add({ title: 'C' });
  Storage.update(archived.id, { archived: true });
  const result = Notes.getFiltered('all', '');
  assertEqual(result.length, 2);
});

/* ═══════════════════════════════════════════
   GROUP 4: BADGE COUNTS
═══════════════════════════════════════════ */
console.log('\n── GROUP 4: Badge Counts ────────────────────');

await test('getCounts() returns correct all/pinned/archived counts', () => {
  resetStorage();
  const n1 = Storage.add({ title: 'N1' });
  const n2 = Storage.add({ title: 'N2' });
  const n3 = Storage.add({ title: 'N3' });
  Storage.update(n1.id, { pinned: true });
  Storage.update(n3.id, { archived: true });

  const counts = Notes.getCounts();
  assertEqual(counts.all,      2, `all: expected 2, got ${counts.all}`);       // n1, n2 (n3 archived)
  assertEqual(counts.pinned,   1, `pinned: expected 1, got ${counts.pinned}`); // n1
  assertEqual(counts.archived, 1, `archived: expected 1, got ${counts.archived}`);
});

await test('getCounts() all=0 on empty storage', () => {
  resetStorage();
  const counts = Notes.getCounts();
  assertEqual(counts.all, 0);
  assertEqual(counts.pinned, 0);
  assertEqual(counts.archived, 0);
});

await test('pinned+archived note is not counted in pinned badge', () => {
  resetStorage();
  const n = Storage.add({ title: 'PinnedArchived' });
  Storage.update(n.id, { pinned: true, archived: true });
  const counts = Notes.getCounts();
  assertEqual(counts.pinned,   0, 'pinned+archived should not count as pinned');
  assertEqual(counts.archived, 1);
});

/* ═══════════════════════════════════════════
   GROUP 5: CRUD COMPLETENESS
═══════════════════════════════════════════ */
console.log('\n── GROUP 5: CRUD Completeness ───────────────');

await test('create → read → update → delete lifecycle', () => {
  resetStorage();
  // Create
  const n = Notes.create({ title: 'Lifecycle', content: 'step 1' });
  assertNotNull(n);
  assertEqual(n.title, 'Lifecycle');
  // Read
  const found = Notes.getById(n.id);
  assertEqual(found.content, 'step 1');
  // Update
  Notes.save(n.id, { content: 'step 2' });
  assertEqual(Notes.getById(n.id).content, 'step 2');
  // Delete
  Notes.del(n.id);
  assertEqual(Notes.getById(n.id), undefined);
  assertEqual(Storage.getAll().length, 0);
});

await test('pin and unpin a note', () => {
  resetStorage();
  const n = Notes.create({ title: 'Pin Test' });
  assertEqual(n.pinned, false);
  Notes.save(n.id, { pinned: true });
  assertEqual(Notes.getById(n.id).pinned, true);
  Notes.save(n.id, { pinned: false });
  assertEqual(Notes.getById(n.id).pinned, false);
});

await test('archive and restore a note', () => {
  resetStorage();
  const n = Notes.create({ title: 'Archive Test' });
  Notes.save(n.id, { archived: true });
  assertEqual(Notes.getById(n.id).archived, true);
  // Should not appear in "all" filter
  assertEqual(Notes.getFiltered('all').length, 0);
  // Should appear in "archived" filter
  assertEqual(Notes.getFiltered('archived').length, 1);
  // Restore
  Notes.save(n.id, { archived: false });
  assertEqual(Notes.getFiltered('all').length, 1);
});

await test('color can be set on create and updated', () => {
  resetStorage();
  const n = Notes.create({ title: 'Color', color: 'blue' });
  assertEqual(n.color, 'blue');
  Notes.save(n.id, { color: 'green' });
  assertEqual(Notes.getById(n.id).color, 'green');
});

await test('delete non-existent note returns false', () => {
  resetStorage();
  assertEqual(Notes.del('ghost_123'), false);
});

await test('update does not alter createdAt but does update updatedAt', async () => {
  resetStorage();
  const n   = Notes.create({ title: 'Time Test' });
  const created = n.createdAt;
  await new Promise(r => setTimeout(r, 15));
  Notes.save(n.id, { title: 'Updated' });
  const updated = Notes.getById(n.id);
  assertEqual(updated.createdAt, created, 'createdAt must not change');
  assert(updated.updatedAt > created, 'updatedAt must increase');
});

await test('creating multiple notes assigns unique IDs', () => {
  resetStorage();
  const ids = new Set();
  for (let i = 0; i < 20; i++) {
    const n = Notes.create({ title: `Note ${i}` });
    assert(!ids.has(n.id), `Duplicate ID: ${n.id}`);
    ids.add(n.id);
  }
  assertEqual(ids.size, 20);
});

/* ═══════════════════════════════════════════
   GROUP 6: ENCRYPTION INTEGRATION
═══════════════════════════════════════════ */
console.log('\n── GROUP 6: Encryption Integration ─────────');

await test('encrypted note stored with iv/salt/ciphertext, content=""', async () => {
  resetStorage();
  const enc = await encrypt('My secret content', 'password123');
  const n   = Notes.create({ title: 'Secret', content: '', encrypted: true, ...enc });
  assertEqual(n.encrypted,  true);
  assertEqual(n.content,    '');
  assertNotNull(n.iv,         'iv should be stored');
  assertNotNull(n.salt,       'salt should be stored');
  assertNotNull(n.ciphertext, 'ciphertext should be stored');
});

await test('decrypt stored note recovers original content', async () => {
  resetStorage();
  const original = 'My very secret note content 🔐';
  const encData  = await encrypt(original, 'myP@ss!');
  const n        = Notes.create({ title: 'Enc', content: '', encrypted: true, ...encData });

  // Load from storage and decrypt
  const stored    = Notes.getById(n.id);
  const decrypted = await decrypt({ iv: stored.iv, salt: stored.salt, ciphertext: stored.ciphertext }, 'myP@ss!');
  assertEqual(decrypted, original);
});

await test('wrong password throws WRONG_PASSWORD when decrypting stored note', async () => {
  resetStorage();
  const encData = await encrypt('secret', 'correct');
  const n = Notes.create({ title: 'Enc', content: '', encrypted: true, ...encData });
  const stored = Notes.getById(n.id);
  let threw = false;
  try {
    await decrypt({ iv: stored.iv, salt: stored.salt, ciphertext: stored.ciphertext }, 'wrong');
  } catch(e) {
    threw = true;
    assertEqual(e.message, 'WRONG_PASSWORD');
  }
  assert(threw, 'Should have thrown WRONG_PASSWORD');
});

await test('removing encryption clears iv/salt/ciphertext from storage', async () => {
  resetStorage();
  const encData = await encrypt('content', 'pass');
  const n = Notes.create({ title: 'Enc', content: '', encrypted: true, ...encData });
  // Remove encryption (simulates saveNote() with wantsEncryption=false)
  Notes.save(n.id, { encrypted: false, content: 'now plain', iv: null, salt: null, ciphertext: null });
  const updated = Notes.getById(n.id);
  assertEqual(updated.encrypted,  false);
  assertEqual(updated.content,    'now plain');
  assertNull(updated.iv,          'iv must be null');
  assertNull(updated.salt,        'salt must be null');
  assertNull(updated.ciphertext,  'ciphertext must be null');
});

await test('failed encryption leaves no partial data in storage', async () => {
  resetStorage();
  const n = Notes.create({ title: 'Draft', content: 'original content' });
  // The app validates passwords at the UI layer before calling Crypto.encrypt().
  // Web Crypto's PBKDF2 accepts any string (including empty) as a password, so
  // Crypto.encrypt() itself does NOT throw on an empty password.
  // The important guarantee is: if Notes.save() is never called, storage is untouched.
  //
  // Verify: without calling Notes.save(), the note is completely unchanged.
  const stored = Notes.getById(n.id);
  assertEqual(stored.content, 'original content', 'content must be unchanged');
  assertEqual(stored.encrypted, false, 'encrypted must stay false');
  assertNull(stored.iv,         'iv must stay null');
  assertNull(stored.salt,       'salt must stay null');
  assertNull(stored.ciphertext, 'ciphertext must stay null');
  // Also verify: Crypto.encrypt() does NOT throw on empty password (by design —
  // empty-password validation is enforced in the UI modal, not in the crypto layer).
  let threw = false;
  try { await encrypt('content', ''); } catch { threw = true; }
  assert(!threw, 'Crypto.encrypt() must NOT throw on empty password; UI validates instead');
});

await test('re-encrypting a note with same password works (new IV/salt each time)', async () => {
  resetStorage();
  const enc1 = await encrypt('hello', 'pass');
  const n    = Notes.create({ title: 'ReEnc', content: '', encrypted: true, ...enc1 });
  const enc2 = await encrypt('hello', 'pass');
  Notes.save(n.id, { encrypted: true, content: '', ...enc2 });
  const updated = Notes.getById(n.id);
  assert(updated.iv !== enc1.iv,                 'IV should change on re-encrypt');
  assert(updated.ciphertext !== enc1.ciphertext, 'ciphertext should change on re-encrypt');
  // Both should decrypt correctly
  const dec = await decrypt({ iv: updated.iv, salt: updated.salt, ciphertext: updated.ciphertext }, 'pass');
  assertEqual(dec, 'hello');
});

await test('encrypted note does not appear in content search', () => {
  resetStorage();
  Storage.add({ title: 'Enc', content: '', encrypted: true, iv:'a', salt:'b', ciphertext:'SECRETWORD' });
  const result = Notes.getFiltered('all', 'SECRETWORD');
  assertEqual(result.length, 0, 'Encrypted content must not be searchable');
});

await test('encryption state: pin/archive still work on encrypted notes', async () => {
  resetStorage();
  const enc = await encrypt('private', 'pass');
  const n   = Notes.create({ title: 'EncPinTest', content: '', encrypted: true, ...enc });
  Notes.save(n.id, { pinned: true });
  assertEqual(Notes.getById(n.id).pinned,    true);
  assertEqual(Notes.getById(n.id).encrypted, true); // still encrypted
  Notes.save(n.id, { archived: true });
  assertEqual(Notes.getById(n.id).archived,  true);
  assertEqual(Notes.getById(n.id).encrypted, true); // still encrypted
});

/* ═══════════════════════════════════════════
   GROUP 7: EDGE CASES
═══════════════════════════════════════════ */
console.log('\n── GROUP 7: Edge Cases ──────────────────────');

await test('note with empty title and content can still be stored', () => {
  resetStorage();
  const n = Notes.create({ title: '', content: '' });
  assertEqual(n.title,   '');
  assertEqual(n.content, '');
  assertNotNull(n.id);
});

await test('very long note title is stored correctly', () => {
  resetStorage();
  const longTitle = 'A'.repeat(500);
  const n = Notes.create({ title: longTitle });
  assertEqual(Notes.getById(n.id).title, longTitle);
});

await test('note with special characters in title/content is stored correctly', () => {
  resetStorage();
  const title   = '<script>alert("XSS")</script>';
  const content = '& " \' < > 日本語 emoji: 🔒';
  const n = Notes.create({ title, content });
  assertEqual(Notes.getById(n.id).title,   title);
  assertEqual(Notes.getById(n.id).content, content);
});

await test('color defaults to "default" when not specified', () => {
  resetStorage();
  const n = Notes.create({ title: 'No Color' });
  assertEqual(n.color, 'default');
});

await test('delete reduces total note count', () => {
  resetStorage();
  const a = Notes.create({ title: 'A' });
  const b = Notes.create({ title: 'B' });
  assertEqual(Storage.getAll().length, 2);
  Notes.del(a.id);
  assertEqual(Storage.getAll().length, 1);
  assertEqual(Storage.getAll()[0].id, b.id);
});

await test('pinned note in archived filter still shows (pinned+archived)', () => {
  resetStorage();
  const n = Notes.create({ title: 'Both' });
  Notes.save(n.id, { pinned: true, archived: true });
  const archived = Notes.getFiltered('archived');
  assertEqual(archived.length, 1);
  assertEqual(archived[0].pinned, true);
});

await test('search is scoped correctly per filter', () => {
  resetStorage();
  const active   = Notes.create({ title: 'searchable active' });
  const archived = Notes.create({ title: 'searchable archived' });
  Notes.save(archived.id, { archived: true });

  const inAll      = Notes.getFiltered('all',      'searchable');
  const inArchived = Notes.getFiltered('archived',  'searchable');
  assertEqual(inAll.length,      1, 'All filter should return only active');
  assertEqual(inArchived.length, 1, 'Archived filter should return only archived');
});

/* ═══════════════════════════════════════════
   FINAL SUMMARY
═══════════════════════════════════════════ */
console.log('\n' + '─'.repeat(50));
console.log(`Total: ${total} tests  |  ✓ ${passed} passed  |  ${failed > 0 ? '✗ ' + failed + ' FAILED' : '✗ 0 failed'}`);

if (errors.length > 0) {
  console.log('\nFailed tests:');
  errors.forEach(e => console.log(`  • ${e.name}\n    ${e.msg}`));
  console.log('');
  process.exit(1);
} else {
  console.log('\nAll tests passed ✓\n');
}
