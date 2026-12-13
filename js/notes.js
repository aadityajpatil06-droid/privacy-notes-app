/**
 * notes.js
 * ──────────────────────────────────────────────
 * Business-logic layer for notes.
 * Handles filtering, sorting, searching,
 * and delegates persistence to Storage.
 */

const Notes = (() => {

  /* ── Helpers ── */

  function formatDate(ts) {
    const d    = new Date(ts);
    const now  = new Date();
    const diff = now - d;   // ms

    if (diff < 60_000)    return 'Just now';
    if (diff < 3600_000)  return `${Math.floor(diff / 60_000)}m ago`;
    if (diff < 86400_000) return `${Math.floor(diff / 3600_000)}h ago`;

    const isThisYear = d.getFullYear() === now.getFullYear();
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day:   'numeric',
      ...(isThisYear ? {} : { year: 'numeric' }),
    });
  }

  function formatDateFull(ts) {
    return new Date(ts).toLocaleString('en-US', {
      weekday: 'short',
      month:   'long',
      day:     'numeric',
      year:    'numeric',
      hour:    '2-digit',
      minute:  '2-digit',
    });
  }

  /* ── Filtering ── */

  /**
   * Returns notes according to the active filter and search query.
   *
   * NOTE: Encrypted note content is NOT searchable (content is stored
   * as ciphertext). Search matches on title only for encrypted notes.
   * This is intentional — decrypting on every search keystroke would
   * require the password and is not feasible client-side.
   *
   * @param {'all'|'pinned'|'archived'} filter
   * @param {string} query
   * @param {'newest'|'oldest'|'az'|'za'} sort
   */
  function getFiltered(filter = 'all', query = '', sort = 'newest') {
    let notes = Storage.getAll();

    // Filter by view
    switch (filter) {
      case 'pinned':
        notes = notes.filter(n => n.pinned && !n.archived);
        break;
      case 'archived':
        notes = notes.filter(n => n.archived);
        break;
      default:
        notes = notes.filter(n => !n.archived);
    }

    // Search — guard against missing/null content (encrypted notes have content = '')
    const q = query.trim().toLowerCase();
    if (q) {
      notes = notes.filter(n => {
        const titleMatch   = (n.title   || '').toLowerCase().includes(q);
        // Only search plaintext content — encrypted notes return '' so this is safe
        const contentMatch = !n.encrypted && (n.content || '').toLowerCase().includes(q);
        return titleMatch || contentMatch;
      });
    }

    // Sort
    switch (sort) {
      case 'oldest': notes.sort((a, b) => a.createdAt - b.createdAt);     break;
      case 'az':     notes.sort((a, b) => (a.title || '').localeCompare(b.title || '')); break;
      case 'za':     notes.sort((a, b) => (b.title || '').localeCompare(a.title || '')); break;
      default:       notes.sort((a, b) => b.updatedAt - a.updatedAt);     break; // newest
    }

    // Within "all" (no search): pinned notes always come first
    if (filter === 'all' && !q) {
      const pinned   = notes.filter(n => n.pinned);
      const unpinned = notes.filter(n => !n.pinned);
      notes = [...pinned, ...unpinned];
    }

    return notes;
  }

  /* ── Badge Counts ── */

  function getCounts() {
    const all = Storage.getAll();
    return {
      all:      all.filter(n => !n.archived).length,
      pinned:   all.filter(n =>  n.pinned && !n.archived).length,
      archived: all.filter(n =>  n.archived).length,
    };
  }

  /* ── CRUD wrappers ── */

  function create(data)      { return Storage.add(data);          }
  function save(id, changes) { return Storage.update(id, changes); }
  function del(id)           { return Storage.remove(id);          }
  function getById(id)       { return Storage.getById(id);         }

  /* ── Public API ── */
  return {
    getFiltered,
    getCounts,
    formatDate,
    formatDateFull,
    create,
    save,
    del,
    getById,
  };
})();
