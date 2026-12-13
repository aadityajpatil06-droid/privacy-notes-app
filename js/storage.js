/**
 * storage.js
 * ──────────────────────────────────────────────
 * Low-level LocalStorage adapter.
 * All notes are stored under a single key as a
 * JSON-serialised array of note objects.
 *
 * Note schema:
 *   {
 *     id:         string   — unique identifier (timestamp-random)
 *     title:      string   — note title (always stored as plaintext)
 *     content:    string   — note body (plaintext if not encrypted, '' if encrypted)
 *     color:      string   — 'default'|'yellow'|'blue'|'green'|'pink'|'purple'
 *     pinned:     boolean
 *     archived:   boolean
 *     createdAt:  number   — Date.now()
 *     updatedAt:  number   — Date.now()
 *
 *     — Encryption fields (only meaningful when encrypted === true) —
 *     encrypted:  boolean  — true when this note's content is AES-256-GCM encrypted
 *     iv:         string|null  — Base64-encoded 12-byte AES-GCM initialisation vector
 *     salt:       string|null  — Base64-encoded 16-byte PBKDF2 salt
 *     ciphertext: string|null  — Base64-encoded encrypted content bytes
 *   }
 *
 * IMPORTANT: Passwords are NEVER stored. Only iv, salt, and ciphertext are
 * persisted. The title is intentionally kept in plaintext so notes remain
 * searchable and identifiable without a password.
 */

const Storage = (() => {
  const KEY = 'notvault_notes';

  /** Read all notes from LocalStorage. Returns [] on error. */
  function getAll() {
    try {
      const raw = localStorage.getItem(KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      console.error('[Storage] Failed to parse notes:', e);
      return [];
    }
  }

  /** Persist an array of notes to LocalStorage. */
  function saveAll(notes) {
    try {
      localStorage.setItem(KEY, JSON.stringify(notes));
      return true;
    } catch (e) {
      console.error('[Storage] Failed to save notes:', e);
      return false;
    }
  }

  /** Add a new note. Returns the saved note object. */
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
      // Encryption fields — always include so schema is consistent
      encrypted:  noteData.encrypted  || false,
      iv:         noteData.encrypted ? (noteData.iv         || null) : null,
      salt:       noteData.encrypted ? (noteData.salt       || null) : null,
      ciphertext: noteData.encrypted ? (noteData.ciphertext || null) : null,
    };
    notes.unshift(note);
    saveAll(notes);
    return note;
  }

  /**
   * Update an existing note by id.
   * BUG FIX: When encrypted flips from true → false, explicitly null out
   * the crypto fields so stale ciphertext is not left in storage.
   * Returns the updated note or null if not found.
   */
  function update(id, changes) {
    const notes = getAll();
    const idx   = notes.findIndex(n => n.id === id);
    if (idx === -1) return null;

    const merged = { ...notes[idx], ...changes, updatedAt: Date.now() };

    // If the caller is removing encryption, always clear crypto fields
    if (changes.encrypted === false) {
      merged.iv         = null;
      merged.salt       = null;
      merged.ciphertext = null;
    }

    notes[idx] = merged;
    saveAll(notes);
    return notes[idx];
  }

  /** Delete a note by id. Returns true on success. */
  function remove(id) {
    const notes    = getAll();
    const filtered = notes.filter(n => n.id !== id);
    if (filtered.length === notes.length) return false;
    saveAll(filtered);
    return true;
  }

  /** Find a single note by id. Returns note or undefined. */
  function getById(id) {
    return getAll().find(n => n.id === id);
  }

  /**
   * Rough estimation of storage usage for the notes key.
   * Returns { bytes: number, percent: number (0-100) }.
   * Browsers typically give ~5MB; we cap our estimate at that.
   */
  function usageInfo() {
    try {
      const raw   = localStorage.getItem(KEY) || '';
      const bytes = new Blob([raw]).size;
      const cap   = 5 * 1024 * 1024; // 5 MB
      return { bytes, percent: Math.min(100, (bytes / cap) * 100) };
    } catch {
      return { bytes: 0, percent: 0 };
    }
  }

  return { getAll, saveAll, add, update, remove, getById, usageInfo };
})();
