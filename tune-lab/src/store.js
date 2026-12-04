// Saving in the browser. Studio songs are small JSON and live in
// localStorage; uploaded files and links live in IndexedDB, which can hold
// audio files. If IndexedDB is unavailable (some private windows), uploads
// are kept in memory until the page closes.
(function (exports) {
  'use strict';

  const SONGS_KEY = 'tune-lab.songs';
  const DRAFT_KEY = 'tune-lab.draft';
  const PREFS_KEY = 'tune-lab.prefs';
  const DB_NAME = 'tune-lab';
  const STORE = 'tracks';

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      return false;
    }
  }

  // ---- Studio songs -------------------------------------------------------

  function loadSongs() {
    const M = window.TuneLab.music;
    const list = readJson(SONGS_KEY, []);
    return Array.isArray(list) ? list.filter((s) => s && typeof s.id === 'string').map(M.normalizeSong) : [];
  }

  function getSong(id) {
    return loadSongs().find((s) => s.id === id) || null;
  }

  // Adds or replaces a song by id. Returns the stored copy.
  function saveSong(song) {
    const songs = loadSongs();
    const copy = JSON.parse(JSON.stringify(song));
    copy.id = copy.id || uid();
    copy.savedAt = Date.now();
    const i = songs.findIndex((s) => s.id === copy.id);
    if (i >= 0) songs[i] = copy;
    else songs.unshift(copy);
    if (!writeJson(SONGS_KEY, songs)) throw new Error('Your browser storage is full.');
    return copy;
  }

  function deleteSong(id) {
    writeJson(SONGS_KEY, loadSongs().filter((s) => s.id !== id));
  }

  function loadDraft() {
    return readJson(DRAFT_KEY, null);
  }

  function saveDraft(draft) {
    writeJson(DRAFT_KEY, draft);
  }

  function loadPrefs() {
    const p = readJson(PREFS_KEY, {});
    return p && typeof p === 'object' ? p : {};
  }

  function savePrefs(patch) {
    writeJson(PREFS_KEY, Object.assign(loadPrefs(), patch));
  }

  // ---- Uploaded files and links (IndexedDB) -------------------------------

  let dbPromise = null;
  const memory = new Map();
  let persistent = true;

  function openDb() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve) => {
        if (!window.indexedDB) return resolve(null);
        let req;
        try {
          req = indexedDB.open(DB_NAME, 1);
        } catch (err) {
          return resolve(null);
        }
        req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      }).then((db) => {
        persistent = !!db;
        return db;
      });
    }
    return dbPromise;
  }

  function run(mode, fn) {
    return openDb().then((db) => {
      if (!db) return fn(null);
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req && req.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Saving was cancelled.'));
      });
    });
  }

  function allTracks() {
    return run('readonly', (s) => (s ? s.getAll() : null)).then((r) => r || [...memory.values()]);
  }

  function putTrack(track) {
    return run('readwrite', (s) => {
      if (!s) return memory.set(track.id, track) && null;
      return s.put(track);
    }).then(() => track);
  }

  function deleteTrack(id) {
    return run('readwrite', (s) => {
      if (!s) return memory.delete(id) && null;
      return s.delete(id);
    });
  }

  function isPersistent() {
    return openDb().then(() => persistent);
  }

  // Asks the browser not to clear saved uploads when space runs low.
  function requestPersistence() {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }

  Object.assign(exports, {
    uid,
    loadSongs,
    getSong,
    saveSong,
    deleteSong,
    loadDraft,
    saveDraft,
    loadPrefs,
    savePrefs,
    allTracks,
    putTrack,
    deleteTrack,
    isPersistent,
    requestPersistence,
  });
})((window.TuneLab = window.TuneLab || {}).store = {});
