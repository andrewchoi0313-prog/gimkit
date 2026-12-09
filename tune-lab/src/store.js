// Saving. Studio songs are small JSON: they live in memory, in
// localStorage, and inside a Claude artifact also in the person's private
// collection of the artifact's database, so they follow them between
// devices. Uploaded files and links live in IndexedDB, which can hold
// audio files. If IndexedDB is unavailable (some private windows), uploads
// are kept in memory until the page closes.
(function (exports) {
  'use strict';

  const SONGS_KEY = 'tune-lab.songs';
  const DRAFT_KEY = 'tune-lab.draft';
  const PREFS_KEY = 'tune-lab.prefs';
  const DB_NAME = 'tune-lab';
  const STORE = 'tracks';
  const DRAFT_DELAY = 3000; // ms of quiet before the draft goes to the cloud
  const SAFE_ID = /^[A-Za-z0-9_-]{1,100}$/;

  const music = () => window.TuneLab.music;
  const emit = (name, data) => window.TuneLab.core && window.TuneLab.core.emit(name, data);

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

  let songs = null; // stored copies, newest first

  function songList() {
    if (!songs) {
      const list = readJson(SONGS_KEY, []);
      songs = Array.isArray(list) ? list.filter((s) => s && typeof s.id === 'string') : [];
    }
    return songs;
  }

  function loadSongs() {
    return songList().map(music().normalizeSong);
  }

  function getSong(id) {
    const s = songList().find((x) => x.id === id);
    return s ? music().normalizeSong(s) : null;
  }

  // Adds or replaces a song by id. Returns the stored copy.
  function saveSong(song) {
    const copy = JSON.parse(JSON.stringify(song));
    copy.id = copy.id || uid();
    copy.savedAt = Date.now();
    const list = songList().filter((s) => s.id !== copy.id);
    list.unshift(copy);
    if (!writeJson(SONGS_KEY, list) && cloudState === 'off') {
      throw new Error('Couldn\'t save: this browser\'s storage is full or turned off.');
    }
    songs = list;
    pushSong(copy);
    return copy;
  }

  function deleteSong(id) {
    songs = songList().filter((s) => s.id !== id);
    writeJson(SONGS_KEY, songs);
    if (cloudState === 'on') queueWrite('song-' + id, null);
    else pendingDeletes.add(id);
  }

  // ---- The Studio's unsaved work ----------------------------------------------

  let draft; // undefined until read
  let draftKey = null; // what the last stored draft holds, to skip repeats

  function keyOf(d) {
    return JSON.stringify([music().encodeSong(music().normalizeSong(d.song)), d.savedId || null, !!d.dirty]);
  }

  function loadDraft() {
    if (draft === undefined) {
      const d = readJson(DRAFT_KEY, null);
      draft = d && typeof d === 'object' && d.song ? d : null;
      draftKey = draft ? keyOf(draft) : null;
    }
    return draft;
  }

  // Stores the Studio's current song. Only real changes count, so a draft
  // stamped newer is a draft that was edited later.
  function saveDraft(d) {
    loadDraft();
    const next = { song: music().cloneSong(d.song), savedId: d.savedId || null, dirty: !!d.dirty };
    const key = keyOf(next);
    if (key === draftKey) return;
    draftKey = key;
    next.updatedAt = Date.now();
    draft = next;
    writeJson(DRAFT_KEY, next);
    queueCloudDraft(document.hidden ? 0 : DRAFT_DELAY);
  }

  function loadPrefs() {
    const p = readJson(PREFS_KEY, {});
    return p && typeof p === 'object' ? p : {};
  }

  function savePrefs(patch) {
    writeJson(PREFS_KEY, Object.assign(loadPrefs(), patch));
  }

  // ---- The artifact's database ------------------------------------------------

  let cloud = null; // the person's private collection, once connected
  let cloudState = 'off'; // 'off' | 'connecting' | 'on'
  let cloudNote = ''; // '' | 'slow' | 'offline' | 'full' | 'readonly' | 'unavailable'
  const writers = new Map(); // doc id -> { busy, next } (next: body, null = delete)
  const pendingDeletes = new Set();
  let draftTimer = 0;
  let cloudDraftAt = 0; // updatedAt of the draft last sent

  function cloudStatus() {
    return { state: cloudState, note: cloudNote };
  }

  function setCloud(state, note) {
    cloudState = state;
    cloudNote = note || '';
    emit('cloud-status', cloudStatus());
  }

  function songBody(s) {
    return { name: s.name, code: music().encodeSong(music().normalizeSong(s)), id: s.id, savedAt: s.savedAt || 0 };
  }

  function songFromBody(body) {
    if (!body || typeof body.code !== 'string' || typeof body.id !== 'string') return null;
    const s = music().decodeSong(body.code);
    if (!s) return null;
    s.id = body.id;
    s.savedAt = Number.isFinite(body.savedAt) ? body.savedAt : 0;
    return s;
  }

  function draftFromBody(body) {
    if (!body || typeof body.code !== 'string') return null;
    const song = music().decodeSong(body.code);
    if (!song) return null;
    return {
      song,
      savedId: typeof body.savedId === 'string' ? body.savedId : null,
      dirty: !!body.dirty,
      updatedAt: Number.isFinite(body.updatedAt) ? body.updatedAt : 0,
    };
  }

  function pushSong(s) {
    if (cloudState === 'on' && SAFE_ID.test(s.id)) queueWrite('song-' + s.id, songBody(s));
  }

  // One write at a time per document; a newer body replaces a queued one.
  function queueWrite(docId, body) {
    if (!cloud) return;
    let w = writers.get(docId);
    if (!w) {
      w = { busy: false, next: undefined };
      writers.set(docId, w);
    }
    w.next = body;
    if (!w.busy) pump(docId, w);
  }

  async function pump(docId, w) {
    w.busy = true;
    let retried = false;
    while (w.next !== undefined && cloud) {
      const body = w.next;
      w.next = undefined;
      try {
        const ref = cloud.doc(docId);
        if (body === null) await ref.delete();
        else await ref.set(body);
        retried = false;
        if (cloudNote === 'offline') setCloud('on');
      } catch (err) {
        const code = err && err.code;
        const passing = code === 'unavailable' || code === 'resource_exhausted';
        if (passing && !retried) {
          retried = true;
          if (w.next === undefined) w.next = body;
          await new Promise((resolve) => setTimeout(resolve, 600 + Math.random() * 900));
          continue;
        }
        retried = false;
        if (passing) setCloud('on', 'offline');
        else if (code === 'quota_exceeded') setCloud('on', 'full');
        else stopCloud(code === 'invalid_argument' ? 'readonly' : 'unavailable');
      }
    }
    w.busy = false;
  }

  function stopCloud(note) {
    cloud = null;
    clearTimeout(draftTimer);
    setCloud('off', note);
  }

  function queueCloudDraft(delay) {
    clearTimeout(draftTimer);
    if (cloudState === 'on') draftTimer = setTimeout(flushDraft, delay);
  }

  function flushDraft() {
    clearTimeout(draftTimer);
    if (!cloud || !draft || !(draft.updatedAt > cloudDraftAt)) return;
    cloudDraftAt = draft.updatedAt;
    queueWrite('draft', {
      code: music().encodeSong(music().normalizeSong(draft.song)),
      savedId: draft.savedId || null,
      dirty: !!draft.dirty,
      updatedAt: draft.updatedAt,
    });
  }

  // Joins what this browser holds with what the database holds: the newer
  // copy of each song wins, and songs only one side has go to the other.
  function merge(docs) {
    const remote = new Map();
    let remoteDraft = null;
    for (const d of docs) {
      if (d.id === 'draft') remoteDraft = draftFromBody(d.data());
      else if (d.id.startsWith('song-')) {
        const s = songFromBody(d.data());
        if (s) remote.set(s.id, s);
      }
    }
    for (const id of pendingDeletes) {
      remote.delete(id);
      queueWrite('song-' + id, null);
    }
    pendingDeletes.clear();

    const before = JSON.stringify(songList().map((s) => [s.id, s.savedAt]));
    const merged = new Map(remote);
    for (const s of songList()) {
      const r = remote.get(s.id);
      if (!r || (s.savedAt || 0) > (r.savedAt || 0)) {
        merged.set(s.id, s);
        pushSong(s);
      }
    }
    songs = [...merged.values()].sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    writeJson(SONGS_KEY, songs);
    if (JSON.stringify(songs.map((s) => [s.id, s.savedAt])) !== before) emit('songs-changed');

    const local = loadDraft();
    if (remoteDraft && (!local || remoteDraft.updatedAt > (local.updatedAt || 0))) {
      draft = remoteDraft;
      draftKey = keyOf(remoteDraft);
      cloudDraftAt = remoteDraft.updatedAt;
      writeJson(DRAFT_KEY, remoteDraft);
      emit('cloud-draft', remoteDraft);
    } else {
      if (remoteDraft) cloudDraftAt = remoteDraft.updatedAt;
      flushDraft();
    }
  }

  // Connects to the person's private collection inside a Claude artifact.
  // Resolves true once connected; false where there is none (outside an
  // artifact, signed out, or not allowed to save).
  async function connectCloud() {
    if (!(window.claude && typeof window.claude.use === 'function') || cloudState !== 'off') return false;
    setCloud('connecting');
    let slow = 0;
    try {
      const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
      const id = db && user ? await user.id() : null;
      if (!id) {
        setCloud('off', 'unavailable');
        return false;
      }
      const col = db.collection('data/users/' + id);
      slow = setTimeout(() => setCloud('connecting', 'slow'), 10000);
      const snap = await col.get();
      clearTimeout(slow);
      cloud = col;
      setCloud('on');
      merge(snap.docs);
      return true;
    } catch (err) {
      clearTimeout(slow);
      cloud = null;
      setCloud('off', 'unavailable');
      return false;
    }
  }

  // Sends the newest draft now, when the page is being hidden or closed.
  function flushCloud() {
    if (cloudState === 'on') flushDraft();
  }

  window.addEventListener('pagehide', flushCloud);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushCloud();
  });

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
    connectCloud,
    cloudStatus,
    flushCloud,
    allTracks,
    putTrack,
    deleteTrack,
    isPersistent,
    requestPersistence,
  });
})((window.TuneLab = window.TuneLab || {}).store = {});
