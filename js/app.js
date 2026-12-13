/**
 * app.js
 * ──────────────────────────────────────────────
 * Main application controller.
 * Wires together UI, Notes, Storage, and Crypto modules.
 * Handles all events and application state.
 *
 * BUG FIXES in this version:
 *   - saveNoteBtn text/icon no longer gets corrupted after a failed encrypt
 *   - Pin/Archive state on new (unsaved) notes is now carried into Notes.create()
 *   - state.sessionPassword and state.pendingLockNoteId cleared in closeModal()
 *   - noteContent.disabled always reset in closeModal()
 *   - Password shake now uses CSS class (not inline style animation)
 *   - Duplicate feather.replace() call removed from init()
 *   - deleteNoteBtn starts hidden and is only shown for existing notes
 */

/* ══════════════════════════════════════════════
   STATE
══════════════════════════════════════════════ */
const state = {
  currentFilter:   'all',
  currentQuery:    '',
  currentSort:     'newest',
  isGridView:      true,

  // Editor state — reset on every modal open/close
  editingNoteId:   null,     // null = new note, string = existing note id
  selectedColor:   'default',
  pendingDeleteId: null,     // used by confirm-delete dialog

  // Encryption state — reset on every modal open/close
  wantsEncryption:    false, // user has toggled Lock ON
  sessionPassword:    null,  // password in memory ONLY while editor is open
  pendingLockNoteId:  null,  // id used during unlock flow

  // New-note transient pin/archive — carried into create() on save
  newNotePinned:   false,
  newNoteArchived: false,
};

/* ══════════════════════════════════════════════
   ELEMENT REFERENCES
══════════════════════════════════════════════ */

// Sidebar & mobile
const sidebar        = document.getElementById('sidebar');
const sidebarOverlay = document.getElementById('sidebarOverlay');
const hamburgerBtn   = document.getElementById('hamburgerBtn');
const navItems       = document.querySelectorAll('.nav-item');

// Topbar
const searchInput  = document.getElementById('searchInput');
const searchClear  = document.getElementById('searchClear');
const gridViewBtn  = document.getElementById('gridViewBtn');
const listViewBtn  = document.getElementById('listViewBtn');
const sortSelect   = document.getElementById('sortSelect');

// New note triggers
const newNoteBtn      = document.getElementById('newNoteBtn');
const newNoteBtnTop   = document.getElementById('newNoteBtnTop');
const emptyNewNoteBtn = document.getElementById('emptyNewNoteBtn');

// Note editor modal
const modalBackdrop    = document.getElementById('modalBackdrop');
const modalClose       = document.getElementById('modalClose');
const noteTitle        = document.getElementById('noteTitle');
const noteContent      = document.getElementById('noteContent');
const modalTimestamp   = document.getElementById('modalTimestamp');
const saveNoteBtn      = document.getElementById('saveNoteBtn');
const deleteNoteBtn    = document.getElementById('deleteNoteBtn');
const togglePinBtn     = document.getElementById('togglePinBtn');
const toggleArchiveBtn = document.getElementById('toggleArchiveBtn');
const toggleEncryptBtn = document.getElementById('toggleEncryptBtn');
const colorDots        = document.querySelectorAll('.color-dot');
const encryptBanner    = document.getElementById('encryptBanner');
const encryptBannerText= document.getElementById('encryptBannerText');
const encryptRemoveBtn = document.getElementById('encryptRemoveBtn');

// Confirm-delete dialog
const confirmBackdrop = document.getElementById('confirmBackdrop');
const confirmCancel   = document.getElementById('confirmCancel');
const confirmDelete   = document.getElementById('confirmDelete');

// Set-password modal
const setPasswordBackdrop = document.getElementById('setPasswordBackdrop');
const setPasswordClose    = document.getElementById('setPasswordClose');
const setPasswordCancel   = document.getElementById('setPasswordCancel');
const setPasswordConfirm  = document.getElementById('setPasswordConfirm');
const newPasswordInput    = document.getElementById('newPassword');
const confirmPasswordInput= document.getElementById('confirmPassword');
const setPasswordError    = document.getElementById('setPasswordError');
const toggleNewPwd        = document.getElementById('toggleNewPwd');
const toggleConfirmPwd    = document.getElementById('toggleConfirmPwd');

// Unlock modal
const unlockBackdrop   = document.getElementById('unlockBackdrop');
const unlockClose      = document.getElementById('unlockClose');
const unlockCancel     = document.getElementById('unlockCancel');
const unlockConfirm    = document.getElementById('unlockConfirm');
const unlockPasswordEl = document.getElementById('unlockPassword');
const unlockError      = document.getElementById('unlockError');
const unlockNoteTitle  = document.getElementById('unlockNoteTitle');
const decryptSpinner   = document.getElementById('decryptSpinner');
const toggleUnlockPwd  = document.getElementById('toggleUnlockPwd');
const unlockPasswordWrap = document.getElementById('unlockPasswordWrap');

/* ══════════════════════════════════════════════
   RENDER
══════════════════════════════════════════════ */

function refresh() {
  const notes = Notes.getFiltered(state.currentFilter, state.currentQuery, state.currentSort);
  UI.renderNotes({
    notes,
    query:     state.currentQuery,
    filter:    state.currentFilter,
    onOpen:    openNote,
    onPin:     togglePin,
    onArchive: toggleArchive,
    onDelete:  confirmDeleteNote,
  });
  UI.updateBadges();
  UI.updateStorageInfo();
}

/* ══════════════════════════════════════════════
   NOTE EDITOR MODAL — OPEN / CLOSE
══════════════════════════════════════════════ */

function _resetEditorState() {
  state.editingNoteId     = null;
  state.selectedColor     = 'default';
  state.wantsEncryption   = false;
  state.sessionPassword   = null;   // ← password never survives modal close
  state.pendingLockNoteId = null;
  state.newNotePinned     = false;
  state.newNoteArchived   = false;
}

function openModal() {
  modalBackdrop.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  setTimeout(() => noteTitle.focus(), 60);
  feather.replace();
}

function closeModal() {
  modalBackdrop.classList.add('hidden');
  document.body.style.overflow = '';

  // Always reset the textarea so it's usable next time
  noteContent.disabled  = false;
  noteContent.value     = '';
  noteTitle.value       = '';

  // Reset encryption banner UI
  encryptBanner.classList.add('hidden');
  encryptBanner.classList.remove('is-locked');
  _syncLockButton(false);

  // Clear all state
  _resetEditorState();
}

/* ── Create new blank note ── */
function createNewNote() {
  _resetEditorState();

  noteTitle.value            = '';
  noteContent.value          = '';
  noteContent.disabled       = false;
  modalTimestamp.textContent = 'New note';

  deleteNoteBtn.classList.add('hidden');
  _syncPinButton(false);
  _syncArchiveButton(false);
  _syncLockButton(false);
  updateColorDots('default');
  encryptBanner.classList.add('hidden');
  encryptBanner.classList.remove('is-locked');

  openModal();
}

/* ── Open existing note (plain or encrypted) ── */
async function openNote(id) {
  const note = Notes.getById(id);
  if (!note) return;

  if (note.encrypted) {
    // Show unlock dialog first; _loadNoteIntoEditor called on success
    showUnlockModal(id);
    return;
  }

  _loadNoteIntoEditor(note, note.content || '');
}

/** Load a note's data into the editor modal. */
function _loadNoteIntoEditor(note, decryptedContent) {
  state.editingNoteId     = note.id;
  state.selectedColor     = note.color || 'default';
  state.wantsEncryption   = note.encrypted || false;
  state.pendingLockNoteId = null;

  noteTitle.value            = note.title || '';
  noteContent.value          = decryptedContent;
  noteContent.disabled       = false;
  modalTimestamp.textContent = `Last edited ${Notes.formatDateFull(note.updatedAt)}`;

  deleteNoteBtn.classList.remove('hidden');
  _syncPinButton(note.pinned);
  _syncArchiveButton(note.archived);
  _syncLockButton(note.encrypted);
  updateColorDots(note.color || 'default');
  _updateEncryptBanner(note.encrypted, true);

  openModal();
}

/* ══════════════════════════════════════════════
   SAVE NOTE
══════════════════════════════════════════════ */

/**
 * Handle Save Note button. Async because encryption runs asynchronously.
 *
 * FIX: Save button is restored correctly even on encryption failure.
 * FIX: New note pin/archive state is now carried into Notes.create().
 */
async function saveNote() {
  const title   = noteTitle.value.trim();
  const content = noteContent.value.trim();

  if (!title && !content) {
    UI.showToast('⚠️  Add a title or some content first.');
    noteTitle.focus();
    return;
  }

  // ── Case: Note should be encrypted ──
  if (state.wantsEncryption) {
    if (!state.sessionPassword) {
      UI.showToast('⚠️  Please set a password first (click the Lock button).');
      return;
    }

    setSaveBtnLoading(true);

    try {
      const encResult = await Crypto.encrypt(content, state.sessionPassword);

      const data = {
        title,
        content:    '',              // plaintext NOT stored
        color:      state.selectedColor,
        encrypted:  true,
        iv:         encResult.iv,
        salt:       encResult.salt,
        ciphertext: encResult.ciphertext,
      };

      if (state.editingNoteId) {
        Notes.save(state.editingNoteId, data);
        UI.showToast('🔒  Note encrypted & saved.');
      } else {
        // Carry transient pin/archive state into the new note
        data.pinned   = state.newNotePinned;
        data.archived = state.newNoteArchived;
        Notes.create(data);
        UI.showToast('🔒  Encrypted note created.');
      }
    } catch (err) {
      setSaveBtnLoading(false);
      console.error('[Save] Encryption failed:', err);
      UI.showToast('❌  Encryption failed. Please try again.');
      return;
    }

    setSaveBtnLoading(false);

  } else {
    // ── Case: Plain text note ──
    const data = {
      title,
      content,
      color:      state.selectedColor,
      encrypted:  false,
      iv:         null,
      salt:       null,
      ciphertext: null,
    };

    if (state.editingNoteId) {
      Notes.save(state.editingNoteId, data);
      UI.showToast('✓  Note saved.');
    } else {
      data.pinned   = state.newNotePinned;
      data.archived = state.newNoteArchived;
      Notes.create(data);
      UI.showToast('✓  Note created.');
    }
  }

  closeModal();
  refresh();
}

/** Toggle the Save button between its normal state and a loading state. */
function setSaveBtnLoading(isLoading) {
  if (isLoading) {
    saveNoteBtn.disabled = true;
    saveNoteBtn.dataset.originalHtml = saveNoteBtn.innerHTML;
    saveNoteBtn.textContent = 'Encrypting…';
  } else {
    saveNoteBtn.disabled = false;
    if (saveNoteBtn.dataset.originalHtml) {
      saveNoteBtn.innerHTML = saveNoteBtn.dataset.originalHtml;
      delete saveNoteBtn.dataset.originalHtml;
    }
    feather.replace();
  }
}

/* ══════════════════════════════════════════════
   DELETE NOTE
══════════════════════════════════════════════ */

function confirmDeleteNote(id) {
  state.pendingDeleteId = id;
  confirmBackdrop.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  feather.replace();
}

function closeConfirm() {
  confirmBackdrop.classList.add('hidden');
  document.body.style.overflow = '';
  state.pendingDeleteId = null;
}

function executeDelete() {
  const id = state.pendingDeleteId;
  if (!id) return;
  Notes.del(id);
  closeConfirm();
  if (state.editingNoteId === id) closeModal();
  refresh();
  UI.showToast('🗑  Note deleted.');
}

/* ══════════════════════════════════════════════
   PIN / ARCHIVE TOGGLES
══════════════════════════════════════════════ */

function togglePin(id) {
  const note = Notes.getById(id);
  if (!note) return;
  const nowPinned = !note.pinned;
  Notes.save(id, { pinned: nowPinned });
  UI.showToast(nowPinned ? '📌  Note pinned.' : 'Note unpinned.');
  refresh();
  if (state.editingNoteId === id) _syncPinButton(nowPinned);
}

function toggleArchive(id) {
  const note = Notes.getById(id);
  if (!note) return;
  const nowArchived = !note.archived;
  Notes.save(id, { archived: nowArchived });
  UI.showToast(nowArchived ? '📦  Note archived.' : 'Note restored.');
  refresh();
  if (state.editingNoteId === id) _syncArchiveButton(nowArchived);
}

/* ── Modal button sync helpers ── */

function _syncPinButton(isPinned) {
  togglePinBtn.classList.toggle('active', isPinned);
  togglePinBtn.setAttribute('aria-pressed', isPinned);
  togglePinBtn.querySelector('.btn-label').textContent = isPinned ? 'Pinned' : 'Pin';
  togglePinBtn.title = isPinned ? 'Unpin note' : 'Pin note';
}

function _syncArchiveButton(isArchived) {
  toggleArchiveBtn.classList.toggle('active-archive', isArchived);
  toggleArchiveBtn.setAttribute('aria-pressed', isArchived);
  toggleArchiveBtn.querySelector('.btn-label').textContent = isArchived ? 'Archived' : 'Archive';
  toggleArchiveBtn.title = isArchived ? 'Unarchive note' : 'Archive note';
}

function _syncLockButton(isLocked) {
  toggleEncryptBtn.classList.toggle('active-lock', isLocked);
  toggleEncryptBtn.setAttribute('aria-pressed', isLocked);
  toggleEncryptBtn.querySelector('.btn-label').textContent = isLocked ? 'Locked' : 'Lock';
  toggleEncryptBtn.title = isLocked ? 'Remove encryption' : 'Lock note with a password';
}

/* ══════════════════════════════════════════════
   ENCRYPT BANNER
══════════════════════════════════════════════ */

/**
 * Show or update the green "encrypted" banner inside the note editor.
 * @param {boolean} isEncrypted  — whether encryption is active
 * @param {boolean} alreadySaved — true when the note was previously saved encrypted
 */
function _updateEncryptBanner(isEncrypted, alreadySaved = false) {
  if (isEncrypted) {
    encryptBanner.classList.remove('hidden');
    if (alreadySaved) {
      encryptBanner.classList.add('is-locked');
      encryptBannerText.textContent = 'This note is encrypted (AES-256-GCM). Re-saves will re-encrypt.';
    } else {
      encryptBanner.classList.remove('is-locked');
      encryptBannerText.textContent = 'This note will be encrypted with AES-256-GCM on save.';
    }
  } else {
    encryptBanner.classList.add('hidden');
    encryptBanner.classList.remove('is-locked');
  }
  _syncLockButton(isEncrypted);
  feather.replace();
}

/* ── Lock button ── */
toggleEncryptBtn.addEventListener('click', () => {
  if (!Crypto.isAvailable()) {
    UI.showToast('⚠️  Web Crypto API unavailable in this context. Try opening via a local server.');
    return;
  }
  if (state.wantsEncryption) {
    // Remove encryption
    state.wantsEncryption = false;
    state.sessionPassword = null;
    _updateEncryptBanner(false);
    UI.showToast('🔓  Encryption removed. Save to apply.');
  } else {
    openSetPasswordModal();
  }
});

/* ── Remove-lock button inside the banner ── */
encryptRemoveBtn.addEventListener('click', () => {
  state.wantsEncryption = false;
  state.sessionPassword = null;
  _updateEncryptBanner(false);
  UI.showToast('🔓  Encryption removed. Save to apply.');
});

/* ══════════════════════════════════════════════
   SET PASSWORD MODAL
══════════════════════════════════════════════ */

function openSetPasswordModal() {
  newPasswordInput.value      = '';
  confirmPasswordInput.value  = '';
  _hideError(setPasswordError);
  setPasswordBackdrop.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  setTimeout(() => newPasswordInput.focus(), 60);
  feather.replace();
}

function closeSetPasswordModal() {
  setPasswordBackdrop.classList.add('hidden');
  document.body.style.overflow = '';
  newPasswordInput.value      = '';
  confirmPasswordInput.value  = '';
  _hideError(setPasswordError);
}

function _showSetPwdError(msg) {
  setPasswordError.textContent = '⚠️  ' + msg;
  setPasswordError.classList.remove('hidden');
  newPasswordInput.classList.add('input-shake');
  setTimeout(() => newPasswordInput.classList.remove('input-shake'), 400);
}

setPasswordClose.addEventListener('click',  closeSetPasswordModal);
setPasswordCancel.addEventListener('click', closeSetPasswordModal);
setPasswordBackdrop.addEventListener('click', e => {
  if (e.target === setPasswordBackdrop) closeSetPasswordModal();
});

[newPasswordInput, confirmPasswordInput].forEach(inp => {
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') handleSetPasswordConfirm();
  });
});

setPasswordConfirm.addEventListener('click', handleSetPasswordConfirm);

function handleSetPasswordConfirm() {
  const pwd1 = newPasswordInput.value;
  const pwd2 = confirmPasswordInput.value;

  if (!pwd1) {
    _showSetPwdError('Please enter a password.');
    newPasswordInput.focus();
    return;
  }
  if (pwd1.length < 4) {
    _showSetPwdError('Password must be at least 4 characters.');
    newPasswordInput.focus();
    return;
  }
  if (pwd1 !== pwd2) {
    _showSetPwdError('Passwords do not match. Please try again.');
    confirmPasswordInput.value = '';
    confirmPasswordInput.focus();
    return;
  }

  state.sessionPassword = pwd1;   // in memory ONLY — never written to storage
  state.wantsEncryption = true;

  closeSetPasswordModal();
  _updateEncryptBanner(true, false);
  UI.showToast('🔒  Password set. Click "Save Note" to encrypt.');
}

toggleNewPwd.addEventListener('click', () =>
  _togglePwdVisibility(newPasswordInput, toggleNewPwd)
);
toggleConfirmPwd.addEventListener('click', () =>
  _togglePwdVisibility(confirmPasswordInput, toggleConfirmPwd)
);

/* ══════════════════════════════════════════════
   UNLOCK MODAL
══════════════════════════════════════════════ */

function showUnlockModal(noteId) {
  const note = Notes.getById(noteId);
  if (!note) return;

  state.pendingLockNoteId       = noteId;
  unlockNoteTitle.textContent   = note.title || 'Untitled Note';
  unlockPasswordEl.value        = '';
  unlockPasswordEl.type         = 'password';
  _hideError(unlockError);
  decryptSpinner.classList.add('hidden');
  unlockConfirm.disabled        = false;

  // Reset eye icon
  if (toggleUnlockPwd) toggleUnlockPwd.innerHTML = '<i data-feather="eye"></i>';

  unlockBackdrop.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  setTimeout(() => unlockPasswordEl.focus(), 60);
  feather.replace();
}

function closeUnlockModal() {
  unlockBackdrop.classList.add('hidden');
  document.body.style.overflow = '';
  unlockPasswordEl.value       = '';
  _hideError(unlockError);
  decryptSpinner.classList.add('hidden');
  unlockConfirm.disabled       = false;
  state.pendingLockNoteId      = null;
}

function _showUnlockError(msg) {
  unlockError.textContent = '❌  ' + msg;
  unlockError.classList.remove('hidden');
  if (unlockPasswordWrap) {
    unlockPasswordWrap.classList.add('input-shake');
    setTimeout(() => unlockPasswordWrap.classList.remove('input-shake'), 400);
  }
}

unlockClose.addEventListener('click',  closeUnlockModal);
unlockCancel.addEventListener('click', closeUnlockModal);
unlockBackdrop.addEventListener('click', e => {
  if (e.target === unlockBackdrop) closeUnlockModal();
});

unlockPasswordEl.addEventListener('keydown', e => {
  if (e.key === 'Enter') handleUnlockConfirm();
});

unlockConfirm.addEventListener('click', handleUnlockConfirm);

async function handleUnlockConfirm() {
  const password = unlockPasswordEl.value;
  const noteId   = state.pendingLockNoteId;

  if (!password) {
    _showUnlockError('Please enter the password.');
    return;
  }

  const note = Notes.getById(noteId);
  if (!note || !note.encrypted) {
    closeUnlockModal();
    return;
  }

  // Show spinner, disable button while PBKDF2 + AES-GCM runs (~0.5s)
  _hideError(unlockError);
  decryptSpinner.classList.remove('hidden');
  unlockConfirm.disabled = true;

  try {
    const decryptedContent = await Crypto.decrypt(
      { iv: note.iv, salt: note.salt, ciphertext: note.ciphertext },
      password
    );

    // Store password in memory for re-encryption on save
    state.sessionPassword = password;

    closeUnlockModal();
    _loadNoteIntoEditor(note, decryptedContent);

  } catch (err) {
    decryptSpinner.classList.add('hidden');
    unlockConfirm.disabled = false;

    if (err.message === 'WRONG_PASSWORD') {
      _showUnlockError('Incorrect password. Please try again.');
      unlockPasswordEl.select();
    } else {
      _showUnlockError('Decryption failed. The data may be corrupted.');
      console.error('[Unlock] Unexpected error:', err);
    }
  }
}

toggleUnlockPwd.addEventListener('click', () =>
  _togglePwdVisibility(unlockPasswordEl, toggleUnlockPwd)
);

/* ══════════════════════════════════════════════
   SHARED HELPERS
══════════════════════════════════════════════ */

/** Toggle a password input between hidden/visible and swap the icon. */
function _togglePwdVisibility(inputEl, btnEl) {
  const isHidden = inputEl.type === 'password';
  inputEl.type   = isHidden ? 'text' : 'password';
  btnEl.innerHTML = isHidden
    ? '<i data-feather="eye-off"></i>'
    : '<i data-feather="eye"></i>';
  feather.replace();
}

function _hideError(el) {
  el.textContent = '';
  el.classList.add('hidden');
}

/* ══════════════════════════════════════════════
   COLOR PICKER
══════════════════════════════════════════════ */

function updateColorDots(color) {
  colorDots.forEach(dot => {
    const isActive = dot.dataset.color === color;
    dot.classList.toggle('active', isActive);
    dot.setAttribute('aria-checked', isActive);
  });
}

/* Color dot click */
colorDots.forEach(dot => {
  dot.addEventListener('click', () => {
    state.selectedColor = dot.dataset.color;
    updateColorDots(state.selectedColor);
  });
  // Keyboard support for colour dots
  dot.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      state.selectedColor = dot.dataset.color;
      updateColorDots(state.selectedColor);
    }
  });
});

/* ══════════════════════════════════════════════
   NOTE EDITOR — EVENT LISTENERS
══════════════════════════════════════════════ */

[newNoteBtn, newNoteBtnTop, emptyNewNoteBtn].forEach(btn => {
  if (btn) btn.addEventListener('click', createNewNote);
});

modalClose.addEventListener('click', closeModal);
modalBackdrop.addEventListener('click', e => {
  if (e.target === modalBackdrop) closeModal();
});

saveNoteBtn.addEventListener('click', saveNote);

deleteNoteBtn.addEventListener('click', () => {
  if (state.editingNoteId) confirmDeleteNote(state.editingNoteId);
});

/* Pin / Archive in modal — also track state for new (unsaved) notes */
togglePinBtn.addEventListener('click', () => {
  if (state.editingNoteId) {
    togglePin(state.editingNoteId);
  } else {
    state.newNotePinned = !togglePinBtn.classList.contains('active');
    _syncPinButton(state.newNotePinned);
  }
});

toggleArchiveBtn.addEventListener('click', () => {
  if (state.editingNoteId) {
    toggleArchive(state.editingNoteId);
  } else {
    state.newNoteArchived = !toggleArchiveBtn.classList.contains('active-archive');
    _syncArchiveButton(state.newNoteArchived);
  }
});

/* ── Confirm delete dialog ── */
confirmCancel.addEventListener('click', closeConfirm);
confirmBackdrop.addEventListener('click', e => {
  if (e.target === confirmBackdrop) closeConfirm();
});
confirmDelete.addEventListener('click', executeDelete);

/* ═══════════════════════════════════════════════
   KEYBOARD SHORTCUTS
═══════════════════════════════════════════════ */
document.addEventListener('keydown', e => {
  const setPwdOpen  = !setPasswordBackdrop.classList.contains('hidden');
  const unlockOpen  = !unlockBackdrop.classList.contains('hidden');
  const confirmOpen = !confirmBackdrop.classList.contains('hidden');
  const editorOpen  = !modalBackdrop.classList.contains('hidden');

  if (e.key === 'Escape') {
    if (setPwdOpen)  { closeSetPasswordModal(); return; }
    if (unlockOpen)  { closeUnlockModal();       return; }
    if (confirmOpen) { closeConfirm();            return; }
    if (editorOpen)  { closeModal();              return; }
  }

  if ((e.ctrlKey || e.metaKey) && e.key === 's' && editorOpen) {
    e.preventDefault();
    saveNote();
  }

  if ((e.ctrlKey || e.metaKey) && e.key === 'n' && !editorOpen && !setPwdOpen && !unlockOpen) {
    e.preventDefault();
    createNewNote();
  }
});

/* ══════════════════════════════════════════════
   SIDEBAR NAV
══════════════════════════════════════════════ */
navItems.forEach(item => {
  item.addEventListener('click', e => {
    e.preventDefault();
    state.currentFilter = item.dataset.filter;
    state.currentQuery  = '';
    searchInput.value   = '';
    searchClear.classList.add('hidden');
    UI.setActiveNav(state.currentFilter);
    UI.setHeading(state.currentFilter);
    refresh();
    closeSidebar();
  });
});

/* ══════════════════════════════════════════════
   SEARCH
══════════════════════════════════════════════ */
let searchTimer = null;

searchInput.addEventListener('input', () => {
  const q = searchInput.value;
  searchClear.classList.toggle('hidden', !q);
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.currentQuery = q;
    refresh();
  }, 200);
});

searchClear.addEventListener('click', () => {
  searchInput.value  = '';
  state.currentQuery = '';
  searchClear.classList.add('hidden');
  refresh();
  searchInput.focus();
});

/* ══════════════════════════════════════════════
   SORT
══════════════════════════════════════════════ */
sortSelect.addEventListener('change', () => {
  state.currentSort = sortSelect.value;
  refresh();
});

/* ══════════════════════════════════════════════
   VIEW TOGGLE (GRID / LIST)
══════════════════════════════════════════════ */
gridViewBtn.addEventListener('click', () => {
  state.isGridView = true;
  gridViewBtn.classList.add('active');
  gridViewBtn.setAttribute('aria-pressed', 'true');
  listViewBtn.classList.remove('active');
  listViewBtn.setAttribute('aria-pressed', 'false');
  UI.setGridView(true);
});

listViewBtn.addEventListener('click', () => {
  state.isGridView = false;
  listViewBtn.classList.add('active');
  listViewBtn.setAttribute('aria-pressed', 'true');
  gridViewBtn.classList.remove('active');
  gridViewBtn.setAttribute('aria-pressed', 'false');
  UI.setGridView(false);
});

/* ══════════════════════════════════════════════
   MOBILE SIDEBAR
══════════════════════════════════════════════ */
function openSidebar() {
  sidebar.classList.add('open');
  sidebarOverlay.classList.add('open');
  sidebarOverlay.removeAttribute('aria-hidden');
  hamburgerBtn.setAttribute('aria-expanded', 'true');
  document.body.style.overflow = 'hidden';
}

function closeSidebar() {
  sidebar.classList.remove('open');
  sidebarOverlay.classList.remove('open');
  sidebarOverlay.setAttribute('aria-hidden', 'true');
  hamburgerBtn.setAttribute('aria-expanded', 'false');
  document.body.style.overflow = '';
}

hamburgerBtn.addEventListener('click', () => {
  sidebar.classList.contains('open') ? closeSidebar() : openSidebar();
});

sidebarOverlay.addEventListener('click', closeSidebar);

/* ══════════════════════════════════════════════
   SEED DATA  — only on first visit
══════════════════════════════════════════════ */
function seedIfEmpty() {
  if (Storage.getAll().length > 0) return;

  const seeds = [
    {
      title:   'Welcome to NoteVault 🎉',
      content: 'This is your private, secure note-taking space. Everything you write is stored only on your device — never sent to any server.\n\nTry creating a new note with the button above, or pin this one so it stays at the top!',
      color:   'blue',
      pinned:  true,
    },
    {
      title:   'Privacy First 🔒',
      content: 'NoteVault uses your browser\'s LocalStorage. No account, no cloud, no tracking. Your notes are yours alone.\n\n• 100% offline\n• Zero data collection\n• AES-256-GCM encryption for sensitive notes\n• Passwords are never stored',
      color:   'green',
    },
    {
      title:   'Tips & Shortcuts',
      content: 'Ctrl + N — New note\nCtrl + S — Save note\nEsc      — Close modal\n\nClick the 🔒 Lock button in the note editor footer to encrypt a note with a password.\n\nSearch only matches note titles for encrypted notes — content stays private!',
      color:   'yellow',
    },
  ];

  seeds.forEach(s => Notes.create(s));
}

/* ══════════════════════════════════════════════
   BOOT
══════════════════════════════════════════════ */
(function init() {
  if (!Crypto.isAvailable()) {
    console.warn(
      '[NoteVault] Web Crypto API is not available. ' +
      'Encryption features disabled. ' +
      'Open via https:// or file:// in a modern browser.'
    );
  }

  seedIfEmpty();
  UI.setActiveNav('all');
  UI.setHeading('all');
  refresh();  // refresh() calls feather.replace() internally
})();
