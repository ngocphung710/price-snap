'use strict';

/* PriceSnap → GitHub backup.
   Every saved, edited or deleted entry (and day note) is queued and pushed to the user's own
   PRIVATE repository as one commit per batch, using GitHub's Git Data API:
     2026/12/2026-12-03_120721-123.json        price, item, location, time
     2026/12/2026-12-03_120721-123.jpg         photo with the stamp
     2026/12/2026-12-03_120721-123-clean.jpg   clean copy (keeps the location editable)
     notes/2026-12-03.txt                      day note
   The token lives only in this phone's IndexedDB and is sent only to api.github.com.
   Depends on globals from app.js: store, req, Entries, DayNotes, Settings, vn, $, toast,
   blobToDataUrl, render, showBusy, hideBusy, showBusyError. */

const Sync = (() => {
  const API = 'https://api.github.com';
  const BATCH = 12;               // entries per commit
  let syncing = false;
  let timer = null;
  let lastError = '';

  /* ---------- queue (one item per entry / note; the newest change wins) ---------- */

  const Queue = {
    put: async op => req((await store('syncQueue', 'readwrite')).put({ ...op, seq: `${Date.now()}-${Math.random()}` })),
    all: async () => req((await store('syncQueue')).getAll()),
    count: async () => req((await store('syncQueue')).count()),
    clear: async () => req((await store('syncQueue', 'readwrite')).clear()),
    // Remove only if it wasn't changed again while we were uploading.
    done: async op => {
      const cur = await req((await store('syncQueue')).get(op.key));
      if (cur && cur.seq === op.seq) await req((await store('syncQueue', 'readwrite')).delete(op.key));
    },
  };

  /* ---------- file naming ---------- */

  function entryBase(ts) {
    const t = vn(new Date(ts));
    const [y, m] = t.day.split('-');
    return `${y}/${m}/${t.day}_${t.time.replace(/:/g, '')}-${String(ts % 1000).padStart(3, '0')}`;
  }
  const entryJson = e => ({
    ts: e.ts, day: e.day, time: vn(new Date(e.ts)).time, weekday: vn(new Date(e.ts)).thu,
    price: e.price, note: e.note || '', location: e.location || null, imgRev: e.imgRev || 0,
  });

  /* ---------- GitHub API ---------- */

  async function gh(cfg, method, path, body) {
    let r;
    try {
      r = await fetch(`${API}/repos/${cfg.owner}/${cfg.repo}${path}`, {
        method,
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw Object.assign(new Error('No connection to GitHub'), { offline: true });
    }
    if (!r.ok) {
      let detail = '';
      try { detail = (await r.json()).message || ''; } catch { /* not JSON */ }
      const msg = {
        401: 'The token is invalid or has expired – create a new one',
        403: 'The token is not allowed to do this (needs Contents: Read and write)',
        404: 'Repository not found – check the name, and that the token has access to it',
      }[r.status] || `GitHub error ${r.status}${detail ? `: ${detail}` : ''}`;
      throw Object.assign(new Error(msg), { status: r.status, detail });
    }
    return r.status === 204 ? null : r.json();
  }

  const toBase64 = async blob => (await blobToDataUrl(blob)).split(',')[1];
  function fromBase64(b64, type) {
    const bin = atob(b64.replace(/\s/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type });
  }
  const readBlob = async (cfg, sha, type) => {
    const b = await gh(cfg, 'GET', `/git/blobs/${sha}`);
    return fromBase64(b.content, type);
  };

  /* ---------- connect / disconnect ---------- */

  async function connect(owner, repo, token) {
    lastError = '';
    const cfg = { owner: owner.trim(), repo: repo.trim(), token: token.trim() };
    if (!cfg.owner || !cfg.repo || !cfg.token) throw new Error('Fill in username, repository and token');
    const info = await gh(cfg, 'GET', '');
    if (!info.private) {
      throw new Error('This repository is PUBLIC – anyone could see your photos. Use a private repository.');
    }
    if (info.permissions && !info.permissions.push) throw new Error('The token can read but not write this repository');
    cfg.branch = info.default_branch || 'main';
    cfg.repoId = info.id;
    // An empty repository has no branch yet: create one with a README.
    try {
      await gh(cfg, 'GET', `/git/ref/heads/${cfg.branch}`);
    } catch (e) {
      if (e.status !== 409 && e.status !== 404) throw e;
      await gh(cfg, 'PUT', '/contents/README.md', {
        message: 'PriceSnap backup',
        content: btoa('# PriceSnap backup\n\nPhotos, prices and notes saved by the PriceSnap app.\n'),
      });
    }
    const previous = await Settings.get('github');
    await Settings.set('github', cfg);
    lastError = '';
    if (!previous || previous.repoId !== cfg.repoId) await queueEverything();   // first sync uploads all
    schedule(300);
    return cfg;
  }

  async function disconnect() {
    await Settings.del('github');
    await Queue.clear();
    lastError = '';
    renderStatus();
  }

  async function queueEverything() {
    for (const e of await Entries.all()) await Queue.put({ key: `e:${e.ts}`, type: 'entry', id: e.id, full: true });
    for (const n of await DayNotes.all()) if (n.text) await Queue.put({ key: `n:${n.day}`, type: 'note', day: n.day });
  }

  /* ---------- hooks called by app.js ---------- */

  async function entryChanged(id) {
    const e = await Entries.get(id);
    if (!e || !(await Settings.get('github'))) return;
    await Queue.put({ key: `e:${e.ts}`, type: 'entry', id });
    schedule();
  }
  async function entryDeleted(e) {
    if (!(await Settings.get('github'))) return;
    await Queue.put({ key: `e:${e.ts}`, type: 'delete', ts: e.ts, wasSynced: !!e.syncedAt, hadClean: !!e.cleanSynced });
    schedule();
  }
  async function noteChanged(day) {
    if (!(await Settings.get('github'))) return;
    await Queue.put({ key: `n:${day}`, type: 'note', day });
    schedule();
  }

  /* ---------- upload ---------- */

  function schedule(delay = 2000) {
    clearTimeout(timer);
    timer = setTimeout(run, delay);
    renderStatus();
  }

  async function run() {
    if (syncing) { schedule(3000); return; }
    const cfg = await Settings.get('github');
    if (!cfg) return renderStatus();
    if (!navigator.onLine) return renderStatus();
    syncing = true;
    renderStatus();
    try {
      for (;;) {
        const ops = await Queue.all();
        if (!ops.length) break;
        await commitBatch(cfg, ops.slice(0, BATCH));
      }
      lastError = '';
      await Settings.set('lastSync', Date.now());
    } catch (e) {
      lastError = e.offline ? '' : e.message;
    } finally {
      syncing = false;
      renderStatus();
    }
  }

  async function commitBatch(cfg, ops) {
    const files = [];     // { path, blob }
    const deletes = [];
    const uploadedEntries = [];   // { id, imgRev, clean }
    for (const op of ops) {
      if (op.type === 'entry') {
        const e = await Entries.get(op.id);
        if (!e) continue;                       // deleted meanwhile; its delete op follows
        const base = entryBase(e.ts);
        files.push({ path: `${base}.json`, blob: new Blob([JSON.stringify(entryJson(e), null, 2)]) });
        const imgRev = e.imgRev || 0;
        if (op.full || e.syncedImgRev !== imgRev) files.push({ path: `${base}.jpg`, blob: e.image });
        if (e.base && (op.full || !e.cleanSynced)) files.push({ path: `${base}-clean.jpg`, blob: e.base });
        uploadedEntries.push({ id: e.id, imgRev, clean: !!e.base });
      } else if (op.type === 'note') {
        files.push({ path: `notes/${op.day}.txt`, blob: new Blob([await DayNotes.get(op.day)]) });
      } else if (op.type === 'delete' && op.wasSynced) {
        const base = entryBase(op.ts);
        deletes.push(`${base}.json`, `${base}.jpg`);
        if (op.hadClean) deletes.push(`${base}-clean.jpg`);
      }
    }

    if (files.length || deletes.length) {
      // 1. upload file contents
      const tree = [];
      for (const f of files) {
        const blob = await gh(cfg, 'POST', '/git/blobs', { content: await toBase64(f.blob), encoding: 'base64' });
        tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
      }
      const delTree = deletes.map(path => ({ path, mode: '100644', type: 'blob', sha: null }));
      const n = ops.length;
      const message = `PriceSnap: ${n} change${n === 1 ? '' : 's'}`;
      // 2. one commit on top of the current branch (retry if another device pushed meanwhile)
      for (let attempt = 0; ; attempt++) {
        const ref = await gh(cfg, 'GET', `/git/ref/heads/${cfg.branch}`);
        const head = await gh(cfg, 'GET', `/git/commits/${ref.object.sha}`);
        let newTree;
        try {
          newTree = await gh(cfg, 'POST', '/git/trees', { base_tree: head.tree.sha, tree: [...tree, ...delTree] });
        } catch (e) {
          if (e.status !== 422 || !delTree.length) throw e;
          // a file to delete was already gone – commit without the deletions
          newTree = await gh(cfg, 'POST', '/git/trees', { base_tree: head.tree.sha, tree });
        }
        const commit = await gh(cfg, 'POST', '/git/commits', { message, tree: newTree.sha, parents: [ref.object.sha] });
        try {
          await gh(cfg, 'PATCH', `/git/refs/heads/${cfg.branch}`, { sha: commit.sha });
          break;
        } catch (e) {
          if (e.status !== 422 || attempt >= 2) throw e;   // branch moved: rebuild on the new head
        }
      }
    }

    // 3. remember what is now on GitHub (without re-queuing)
    const now = Date.now();
    for (const u of uploadedEntries) {
      const e = await Entries.get(u.id);
      if (!e) continue;
      await Entries.put({ ...e, syncedAt: now, syncedImgRev: u.imgRev, cleanSynced: u.clean || !!e.cleanSynced }, { sync: false });
    }
    for (const op of ops) await Queue.done(op);
  }

  /* ---------- restore ---------- */

  async function restore() {
    const cfg = await Settings.get('github');
    if (!cfg) throw new Error('Connect GitHub first');
    showBusy('Reading your GitHub backup…');
    const listing = await gh(cfg, 'GET', `/git/trees/${cfg.branch}?recursive=1`);
    const files = new Map(listing.tree.filter(t => t.type === 'blob').map(t => [t.path, t.sha]));
    const have = new Set((await Entries.all()).map(e => e.ts));
    const jsons = [...files.keys()].filter(p => /^\d{4}\/\d{2}\/[^/]+\.json$/.test(p));
    let added = 0, i = 0;
    for (const p of jsons) {
      i++;
      showBusy(`Restoring ${i} of ${jsons.length}…`);
      const meta = JSON.parse(await (await readBlob(cfg, files.get(p), 'application/json')).text());
      if (have.has(meta.ts)) continue;
      const base = p.slice(0, -5);
      if (!files.has(`${base}.jpg`)) continue;
      const image = await readBlob(cfg, files.get(`${base}.jpg`), 'image/jpeg');
      const clean = files.has(`${base}-clean.jpg`) ? await readBlob(cfg, files.get(`${base}-clean.jpg`), 'image/jpeg') : null;
      const thumb = await makeThumb(image);
      await Entries.add({
        ts: meta.ts, day: meta.day, price: meta.price, note: meta.note || '', location: meta.location || null,
        imgRev: meta.imgRev || 0, image, thumb, base: clean,
        syncedAt: Date.now(), syncedImgRev: meta.imgRev || 0, cleanSynced: !!clean,
      }, { sync: false });
      added++;
    }
    for (const p of [...files.keys()].filter(p => /^notes\/\d{4}-\d{2}-\d{2}\.txt$/.test(p))) {
      const day = p.slice(6, 16);
      if (await DayNotes.get(day)) continue;
      const text = await (await readBlob(cfg, files.get(p), 'text/plain')).text();
      if (text) await DayNotes.put(day, text, { sync: false });
    }
    hideBusy();
    return added;
  }

  async function makeThumb(blob) {
    const img = await loadImage(blob);
    const s = THUMB_SIDE / Math.max(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return toBlob(c, 'image/jpeg', 0.7);
  }

  /* ---------- status + settings card ---------- */

  async function renderStatus() {
    const el = $('sync-status');
    if (!el) return;
    const cfg = await Settings.get('github');
    $('sync-setup').hidden = !!cfg;
    $('sync-actions').hidden = !cfg;
    if (!cfg) {
      el.textContent = lastError ? `Could not connect: ${lastError}` : 'Not connected – your data is only on this iPhone.';
      el.className = lastError ? 'small sync-error' : 'muted small';
      return;
    }
    const waiting = await Queue.count();
    const last = await Settings.get('lastSync');
    let s = `Connected to ${cfg.owner}/${cfg.repo} · `;
    let cls = 'muted small';
    if (syncing) s += 'Syncing…';
    else if (lastError) { s += `Sync failed: ${lastError}`; cls = 'small sync-error'; }
    else if (waiting && !navigator.onLine) s += `${waiting} change${waiting === 1 ? '' : 's'} waiting for internet`;
    else if (waiting) s += `${waiting} change${waiting === 1 ? '' : 's'} waiting`;
    else s += `All synced ✓${last ? ` (${vn(new Date(last)).date} ${vn(new Date(last)).hm})` : ''}`;
    el.textContent = s;
    el.className = cls;
  }

  $('gh-connect').addEventListener('click', async () => {
    const btn = $('gh-connect');
    btn.disabled = true;
    btn.textContent = 'Connecting…';
    try {
      await connect($('gh-owner').value, $('gh-repo').value, $('gh-token').value);
      $('gh-token').value = '';
      toast('Connected – uploading your data');
    } catch (e) {
      lastError = e.offline ? 'no internet connection' : e.message;
      toast(e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Connect';
      renderStatus();
    }
  });
  $('gh-sync').addEventListener('click', () => { lastError = ''; schedule(0); });
  $('gh-restore').addEventListener('click', async () => {
    try {
      const n = await restore();
      toast(`Restored ${n} item${n === 1 ? '' : 's'} from GitHub`);
      render();
    } catch (e) {
      showBusyError(e.message);
    }
  });
  $('gh-disconnect').addEventListener('click', async () => {
    if (!confirm('Stop backing up to GitHub? Your data stays on this iPhone and on GitHub.')) return;
    await disconnect();
    toast('Disconnected');
  });

  // Sync whenever the app opens, comes back to the front, or gets internet back.
  window.addEventListener('online', () => schedule(500));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(1500); });
  schedule(1500);

  return { entryChanged, entryDeleted, noteChanged, renderStatus, run };
})();
window.Sync = Sync;
