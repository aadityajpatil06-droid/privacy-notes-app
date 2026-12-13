/**
 * ui.js
 * ──────────────────────────────────────────────
 * DOM rendering helpers.
 * Builds note cards, manages empty states,
 * updates badges and storage info.
 *
 * This module never reads from or writes to LocalStorage directly.
 * It only renders data passed to it.
 */

const UI = (() => {

  /* ── DOM References ── */
  const grid             = document.getElementById('notesGrid');
  const emptyState       = document.getElementById('emptyState');
  const searchEmptyState = document.getElementById('searchEmptyState');
  const searchEmptyDesc  = document.getElementById('searchEmptyDesc');
  const pageTitle        = document.getElementById('pageTitle');
  const pageSubtitle     = document.getElementById('pageSubtitle');
  const badgeAll         = document.getElementById('badge-all');
  const badgePinned      = document.getElementById('badge-pinned');
  const badgeArchived    = document.getElementById('badge-archived');
  const storageFill      = document.getElementById('storageFill');
  const storageBar       = document.getElementById('storageBar');
  const storageInfo      = document.getElementById('storageInfo');

  /* ── Page heading map ── */
  const headings = {
    all:      { title: 'All Notes',      subtitle: 'All your thoughts, in one place.' },
    pinned:   { title: 'Pinned Notes',   subtitle: 'Your bookmarked notes.' },
    archived: { title: 'Archived Notes', subtitle: 'Notes you have set aside.' },
  };

  /* ══════════════════════════════════════════════
     RENDER NOTES GRID
  ══════════════════════════════════════════════ */

  /**
   * Re-render the full notes grid.
   * @param {object} opts
   * @param {Array}    opts.notes     — filtered & sorted notes array
   * @param {string}   opts.query     — current search query
   * @param {string}   opts.filter    — 'all'|'pinned'|'archived'
   * @param {Function} opts.onOpen    — called with noteId when card body clicked
   * @param {Function} opts.onPin     — called with noteId
   * @param {Function} opts.onArchive — called with noteId
   * @param {Function} opts.onDelete  — called with noteId
   */
  function renderNotes({ notes, query, filter, onOpen, onPin, onArchive, onDelete }) {
    grid.innerHTML = '';

    const hasQuery = !!(query && query.trim().length > 0);

    if (notes.length === 0) {
      if (hasQuery) {
        searchEmptyState.classList.remove('hidden');
        emptyState.classList.add('hidden');
        // Update the description to include the search term
        if (searchEmptyDesc) {
          searchEmptyDesc.textContent = `No notes matched "${query.trim()}". Try different keywords or clear the search.`;
        }
      } else {
        emptyState.classList.remove('hidden');
        searchEmptyState.classList.add('hidden');
      }
      return;
    }

    emptyState.classList.add('hidden');
    searchEmptyState.classList.add('hidden');

    const fragment = document.createDocumentFragment();
    notes.forEach(note => {
      const card = buildCard(note, { onOpen, onPin, onArchive, onDelete });
      fragment.appendChild(card);
    });
    grid.appendChild(fragment);

    // Replace feather icon placeholders in the newly injected cards
    feather.replace();
  }

  /* ══════════════════════════════════════════════
     BUILD A SINGLE CARD
  ══════════════════════════════════════════════ */

  function buildCard(note, { onOpen, onPin, onArchive, onDelete }) {
    const el = document.createElement('article');
    el.className  = 'note-card';
    el.dataset.id = note.id;
    el.setAttribute('role', 'listitem');
    el.setAttribute('tabindex', '0');
    el.setAttribute('aria-label', `Note: ${note.title || 'Untitled'}${note.encrypted ? ' (encrypted)' : ''}`);

    if (note.color && note.color !== 'default') el.dataset.color = note.color;

    const titleText = note.title || 'Untitled Note';
    const isTitled  = !!note.title;

    // Body preview
    let bodyHtml;
    if (note.encrypted) {
      bodyHtml = `<p class="encrypted-placeholder"><i data-feather="lock"></i><span>Content is encrypted — click to unlock</span></p>`;
    } else if (note.content && note.content.trim()) {
      bodyHtml = `<p class="note-card__body">${escHtml(note.content)}</p>`;
    } else {
      bodyHtml = `<p class="note-card__body note-card__body--empty">No content yet…</p>`;
    }

    // Badges (pin / archive / encrypted)
    const pinBadge     = note.pinned    ? `<span class="card-badge card-badge--pin"    title="Pinned"><i data-feather="bookmark"></i></span>` : '';
    const archiveBadge = note.archived  ? `<span class="card-badge card-badge--archive" title="Archived"><i data-feather="archive"></i></span>` : '';
    const lockBadge    = note.encrypted ? `<span class="card-badge card-badge--lock"   title="Encrypted"><i data-feather="lock"></i></span>` : '';

    el.innerHTML = `
      <div class="note-card__header">
        <span class="note-card__title ${isTitled ? '' : 'untitled'}">${escHtml(titleText)}</span>
        <div class="card-badges">${pinBadge}${archiveBadge}${lockBadge}</div>
      </div>
      ${bodyHtml}
      <div class="note-card__footer">
        <span class="note-card__date">${Notes.formatDate(note.updatedAt)}</span>
        <div class="card-actions" role="group" aria-label="Note actions">
          <button class="card-action-btn js-pin ${note.pinned ? 'active' : ''}"
            title="${note.pinned ? 'Unpin note' : 'Pin note'}"
            aria-label="${note.pinned ? 'Unpin note' : 'Pin note'}"
            aria-pressed="${note.pinned}"
            data-id="${note.id}">
            <i data-feather="bookmark"></i>
          </button>
          <button class="card-action-btn js-archive"
            title="${note.archived ? 'Unarchive note' : 'Archive note'}"
            aria-label="${note.archived ? 'Unarchive note' : 'Archive note'}"
            data-id="${note.id}">
            <i data-feather="archive"></i>
          </button>
          <button class="card-action-btn danger js-delete"
            title="Delete note"
            aria-label="Delete note"
            data-id="${note.id}">
            <i data-feather="trash-2"></i>
          </button>
        </div>
      </div>
    `;

    // Click card body → open editor
    el.addEventListener('click', e => {
      if (e.target.closest('.card-actions')) return;
      onOpen(note.id);
    });

    // Keyboard: Enter/Space opens the card
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (e.target.closest('.card-actions')) return;
        e.preventDefault();
        onOpen(note.id);
      }
    });

    el.querySelector('.js-pin').addEventListener('click', e => {
      e.stopPropagation();
      onPin(note.id);
    });
    el.querySelector('.js-archive').addEventListener('click', e => {
      e.stopPropagation();
      onArchive(note.id);
    });
    el.querySelector('.js-delete').addEventListener('click', e => {
      e.stopPropagation();
      onDelete(note.id);
    });

    return el;
  }

  /* ══════════════════════════════════════════════
     PAGE HEADING
  ══════════════════════════════════════════════ */

  function setHeading(filter) {
    const h = headings[filter] || headings.all;
    pageTitle.textContent    = h.title;
    pageSubtitle.textContent = h.subtitle;
  }

  /* ══════════════════════════════════════════════
     NAV BADGES
  ══════════════════════════════════════════════ */

  function updateBadges() {
    const counts = Notes.getCounts();
    badgeAll.textContent      = counts.all;
    badgePinned.textContent   = counts.pinned;
    badgeArchived.textContent = counts.archived;
    // Update aria-label for screen readers
    badgeAll.setAttribute('aria-label',      `${counts.all} notes`);
    badgePinned.setAttribute('aria-label',   `${counts.pinned} pinned notes`);
    badgeArchived.setAttribute('aria-label', `${counts.archived} archived notes`);
  }

  /* ══════════════════════════════════════════════
     STORAGE BAR
  ══════════════════════════════════════════════ */

  function updateStorageInfo() {
    const { bytes, percent } = Storage.usageInfo();
    const totalNotes         = Storage.getAll().length;
    const pct                = Math.max(1, Math.round(percent));
    storageFill.style.width  = `${pct}%`;
    if (storageBar) storageBar.setAttribute('aria-valuenow', pct);
    storageInfo.textContent  = `${totalNotes} note${totalNotes !== 1 ? 's' : ''} stored locally`;
  }

  /* ══════════════════════════════════════════════
     ACTIVE NAV
  ══════════════════════════════════════════════ */

  function setActiveNav(filter) {
    document.querySelectorAll('.nav-item').forEach(el => {
      const isActive = el.dataset.filter === filter;
      el.classList.toggle('active', isActive);
      el.setAttribute('aria-current', isActive ? 'page' : 'false');
    });
  }

  /* ══════════════════════════════════════════════
     GRID / LIST VIEW
  ══════════════════════════════════════════════ */

  function setGridView(isGrid) {
    grid.classList.toggle('list-view', !isGrid);
  }

  /* ══════════════════════════════════════════════
     TOAST NOTIFICATION
  ══════════════════════════════════════════════ */

  let toastTimer = null;
  const toast    = document.getElementById('toast');
  const toastMsg = document.getElementById('toastMsg');

  function showToast(msg, duration = 2800) {
    toastMsg.textContent = msg;
    toast.classList.remove('hidden');
    // Re-run feather in case the icon was replaced previously
    feather.replace();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add('hidden'), duration);
  }

  /* ══════════════════════════════════════════════
     ESCAPE HTML
  ══════════════════════════════════════════════ */

  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* ── Public API ── */
  return {
    renderNotes,
    setHeading,
    updateBadges,
    updateStorageInfo,
    setActiveNav,
    setGridView,
    showToast,
  };
})();
