'use strict';

/* PriceSnap — capture a photo, stamp it with Vietnam time, record its price.
   All data lives in this device's IndexedDB. Nothing is sent anywhere. */

const APP_VERSION = 'v10';   // keep in sync with VERSION in sw.js
const TZ = 'Asia/Ho_Chi_Minh';
const MAX_SIDE = 1600;   // longest side of the stored photo (px)
const THUMB_SIDE = 240;

/* ---------------- time (Vietnam, GMT+7) ---------------- */

const dtf = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  weekday: 'short',
});
const VI_WEEKDAY = {
  Mon: 'Thứ Hai', Tue: 'Thứ Ba', Wed: 'Thứ Tư', Thu: 'Thứ Năm',
  Fri: 'Thứ Sáu', Sat: 'Thứ Bảy', Sun: 'Chủ Nhật',
};
function vn(date) {
  const p = Object.fromEntries(dtf.formatToParts(date).map(x => [x.type, x.value]));
  return {
    day: `${p.year}-${p.month}-${p.day}`,          // key, e.g. 2026-12-03
    month: `${p.year}-${p.month}`,
    date: `${p.day}/${p.month}/${p.year}`,
    time: `${p.hour}:${p.minute}:${p.second}`,
    hm: `${p.hour}:${p.minute}`,
    thu: VI_WEEKDAY[p.weekday],                     // e.g. "Thứ Năm"
  };
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

/* ---------------- money ---------------- */

const nf = new Intl.NumberFormat('vi-VN');
const money = n => `${nf.format(n)} ₫`;
const parsePrice = s => {
  const digits = String(s).replace(/\D/g, '');
  return digits ? Number(digits) : NaN;
};
function bindPriceInput(input) {
  input.addEventListener('input', () => {
    const n = parsePrice(input.value);
    input.value = Number.isFinite(n) ? nf.format(n) : '';
  });
}

/* ---------------- IndexedDB ---------------- */

let dbPromise;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const r = indexedDB.open('pricesnap', 2);
      r.onupgradeneeded = ev => {
        const d = r.result;
        if (ev.oldVersion < 1) {
          const s = d.createObjectStore('entries', { keyPath: 'id', autoIncrement: true });
          s.createIndex('day', 'day');
          d.createObjectStore('dayNotes', { keyPath: 'day' });
        }
        if (ev.oldVersion < 2) {            // v2: GitHub backup
          d.createObjectStore('settings', { keyPath: 'k' });
          d.createObjectStore('syncQueue', { keyPath: 'key' });
        }
      };
      r.onsuccess = () => {
        const d = r.result;
        // A newer app version (e.g. in another tab) needs to upgrade: step aside and reload.
        d.onversionchange = () => { d.close(); location.reload(); };
        resolve(d);
      };
      r.onerror = () => reject(r.error);
      r.onblocked = () => toast('Updating storage – close other PriceSnap windows');
    });
  }
  return dbPromise;
}
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const store = async (name, mode = 'readonly') => (await db()).transaction(name, mode).objectStore(name);

// Every change is also queued for GitHub backup (sync.js) unless { sync: false }.
const Entries = {
  add: async (e, { sync = true } = {}) => {
    const id = await req((await store('entries', 'readwrite')).add(e));
    if (sync) window.Sync?.entryChanged(id);
    return id;
  },
  put: async (e, { sync = true } = {}) => {
    await req((await store('entries', 'readwrite')).put(e));
    if (sync) window.Sync?.entryChanged(e.id);
  },
  del: async id => {
    const e = await Entries.get(id);
    await req((await store('entries', 'readwrite')).delete(id));
    if (e) window.Sync?.entryDeleted(e);
  },
  get: async id => req((await store('entries')).get(id)),
  all: async () => req((await store('entries')).getAll()),
  byDay: async day => req((await store('entries')).index('day').getAll(day)),
  byMonth: async month =>
    req((await store('entries')).index('day').getAll(IDBKeyRange.bound(`${month}-01`, `${month}-31`))),
};
const DayNotes = {
  get: async day => (await req((await store('dayNotes')).get(day)))?.text || '',
  put: async (day, text, { sync = true } = {}) => {
    const before = await DayNotes.get(day);
    await req((await store('dayNotes', 'readwrite')).put({ day, text }));
    if (sync && before !== text) window.Sync?.noteChanged(day);
  },
  all: async () => req((await store('dayNotes')).getAll()),
};
const Settings = {
  get: async k => (await req((await store('settings')).get(k)))?.v,
  set: async (k, v) => req((await store('settings', 'readwrite')).put({ k, v })),
  del: async k => req((await store('settings', 'readwrite')).delete(k)),
};

/* ---------------- helpers ---------------- */

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}
// Object URLs for thumbnails; revoked on every re-render.
let liveUrls = [];
function url(blob) { const u = URL.createObjectURL(blob); liveUrls.push(u); return u; }
function revokeAll() { liveUrls.forEach(URL.revokeObjectURL); liveUrls = []; }

const toBlob = (canvas, type, q) => new Promise(res => canvas.toBlob(res, type, q));

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const u = URL.createObjectURL(file);
    img.onload = () => { URL.revokeObjectURL(u); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(u); reject(new Error('Cannot read image')); };
    img.src = u;   // Safari applies EXIF orientation when drawing
  });
}

/* Photo pipeline:
   1. cropToCanvas – cut the centred 16:9 landscape frame out of the photo (or live camera frame)
      and resize. This clean "base" is kept so the text can be redrawn.
   2. drawStamp    – copy the base and draw the white text (date/time + location) in the centre.
                     Synchronous, so it can rerun on every keystroke.
   3. encodeStamped – JPEG + thumbnail for storage. */
const ASPECT = 16 / 9;
const STAMP_FONT = '"Josefin Sans"';
const STAMP_WEIGHT = 600;
const STAMP_SPACING = 0.3;   // extra space between letters, as a fraction of the font size
// Load every subset (latin, latin-ext, Vietnamese) up front so live redraws never fall back.
const fontsReady = document.fonts.load(`${STAMP_WEIGHT} 40px ${STAMP_FONT}`, 'Aa0ĐđăạữỹŨ').catch(() => {});

// Largest centred 16:9 rectangle inside a W×H source.
function cropRect(W, H) {
  let sx = 0, sy = 0, sw = W, sh = H;
  if (W / H > ASPECT) { sw = Math.round(H * ASPECT); sx = Math.round((W - sw) / 2); }   // too wide → trim sides
  else { sh = Math.round(W / ASPECT); sy = Math.round((H - sh) / 2); }                   // too tall → trim top/bottom
  return { sx, sy, sw, sh };
}

// src: <img> or <video>; W/H: its pixel size.
function cropToCanvas(src, W, H) {
  const { sx, sy, sw, sh } = cropRect(W, H);
  const scale = Math.min(1, MAX_SIDE / sw);
  const c = document.createElement('canvas');
  c.width = Math.round(sw * scale);
  c.height = Math.round(sh * scale);
  c.getContext('2d').drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}

// Saved clean photo → canvas, unchanged (older photos are 4:3 and must not be re-cropped).
function imageToCanvas(img) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0);
  return c;
}

function drawStamp(target, base, when, place) {
  const w = base.width, h = base.height;
  if (target.width !== w || target.height !== h) { target.width = w; target.height = h; }
  const g = target.getContext('2d');
  g.drawImage(base, 0, 0);

  // White text in the centre: weekday + date + time, and the location underneath when given.
  const t = vn(when);
  const lines = [{ text: `${t.thu} ${t.date}  ${t.time}`, size: 0.058 }];
  if (place && place.trim()) lines.push({ text: place.trim(), size: 0.036 });

  const setFont = fs => { g.font = `${STAMP_WEIGHT} ${fs}px ${STAMP_FONT}, sans-serif`; };
  const spacedWidth = (text, fs) =>
    [...text].reduce((s, ch) => s + g.measureText(ch).width, 0) + STAMP_SPACING * fs * ([...text].length - 1);
  for (const l of lines) {        // shrink a line until it fits 88% of the photo width
    l.fs = Math.round(h * l.size);
    setFont(l.fs);
    const sw = spacedWidth(l.text, l.fs);
    if (sw > w * 0.88) l.fs = Math.max(12, Math.floor(l.fs * (w * 0.88) / sw));
  }

  const gap = lines.length > 1 ? Math.round(lines[0].fs * 0.7) : 0;
  const blockH = lines.reduce((s, l) => s + l.fs, 0) + gap;
  let top = (h - blockH) / 2;
  g.fillStyle = '#ffffff';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  for (const l of lines) {
    // Draw letter by letter: canvas letterSpacing is not available on every iOS version.
    setFont(l.fs);
    let cx = (w - spacedWidth(l.text, l.fs)) / 2;
    const cy = top + l.fs / 2 + l.fs * 0.08;   // Josefin sits slightly high; nudge to optical centre
    for (const ch of l.text) {
      g.fillText(ch, cx, cy);
      cx += g.measureText(ch).width + STAMP_SPACING * l.fs;
    }
    top += l.fs + gap;
  }
}

async function encodeStamped(c) {
  const image = await toBlob(c, 'image/jpeg', 0.85);
  const ts = THUMB_SIDE / Math.max(c.width, c.height);
  const tc = document.createElement('canvas');
  tc.width = Math.round(c.width * ts); tc.height = Math.round(c.height * ts);
  tc.getContext('2d').drawImage(c, 0, 0, tc.width, tc.height);
  const thumb = await toBlob(tc, 'image/jpeg', 0.7);
  return { image, thumb };
}

// Redraw a stamp at most once per animation frame while the user types.
function liveRedraw(fn) {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fn(); });
  };
}

function entryRow(e, onClick) {
  const li = el('li', 'entry');
  const img = el('img');
  img.alt = '';
  img.src = url(e.thumb || e.image);
  const meta = el('div', 'meta');
  const when = vn(new Date(e.ts)).time;
  meta.append(el('div', 'note', e.note || 'Item'),
    el('div', 'time', e.location ? `${when} · ${e.location.label}` : when));
  li.append(img, meta, el('div', 'price', money(e.price)));
  li.addEventListener('click', () => onClick(e.id));
  return li;
}

/* ---------------- tabs ---------------- */

let currentView = 'capture';
document.querySelectorAll('.tab').forEach(tab => tab.addEventListener('click', () => showView(tab.dataset.view)));
function showView(name) {
  currentView = name;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === name));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === `view-${name}`));
  $('title').textContent = name === 'capture' ? 'Capture' : 'Notes';
  render();
}
function render() {
  revokeAll();
  return currentView === 'capture' ? renderToday() : renderNotes();
}

/* ---------------- capture view ---------------- */

function tickClock() {
  const t = vn(new Date());
  $('clock').textContent = `${t.hm} VN`;
}

async function renderToday() {
  const t = vn(new Date());
  const items = (await Entries.byDay(t.day)).sort((a, b) => b.ts - a.ts);
  const total = items.reduce((s, e) => s + e.price, 0);
  $('today-label').textContent = `Today · ${t.thu} ${t.date}`;
  $('today-total').textContent = money(total);
  $('today-count').textContent = `${items.length} item${items.length === 1 ? '' : 's'}`;
  const list = $('today-list');
  list.replaceChildren(...items.map(e => entryRow(e, openViewer)));
  $('today-empty').hidden = items.length > 0;
}

/* ---------------- location (phone GPS + place name) ---------------- */

// GPS position from the phone. Resolves null if denied / unavailable.
function getPosition() {
  return new Promise(resolve => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy) }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
    );
  });
}
const coordLabel = ({ lat, lon }) =>
  `${Math.abs(lat).toFixed(5)}°${lat >= 0 ? 'N' : 'S'}  ${Math.abs(lon).toFixed(5)}°${lon >= 0 ? 'E' : 'W'}`;

// Place name from OpenStreetMap. Only the coordinates are sent; returns null when offline.
let lastPlace = null;   // reuse the previous lookup when still within ~60 m
async function placeName({ lat, lon }) {
  if (lastPlace && Math.hypot(lat - lastPlace.lat, (lon - lastPlace.lon) * Math.cos(lat * Math.PI / 180)) < 0.00055) {
    return lastPlace.label;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7000);
  try {
    const r = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=vi&lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}`,
      { signal: ctrl.signal },
    );
    if (!r.ok) return null;
    const a = (await r.json()).address || {};
    const street = [a.house_number, a.road].filter(Boolean).join(' ');
    const parts = [
      street,
      a.quarter || a.suburb || a.village || a.hamlet,
      a.city_district || a.town || a.county,
      a.city || a.state,
    ].filter(Boolean);
    const label = [...new Set(parts)].join(', ') || null;
    if (label) lastPlace = { lat, lon, label };
    return label;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Full lookup: { lat, lon, acc, label } or null. Reports its current step for the loading screen.
let locStep = '';
async function locate() {
  locStep = 'Finding your location…';
  setBusyText();
  const pos = await getPosition();
  if (!pos) { locStep = ''; return null; }
  locStep = 'Looking up the place name…';
  setBusyText();
  const name = navigator.onLine ? await placeName(pos) : null;
  locStep = '';
  return { ...pos, label: name || coordLabel(pos) };
}
const LOCATION_MAX_WAIT = 15000;   // after this, continue without a location

/* ---------------- loading screen ---------------- */

let busyBase = '';
let skipLocation = null;   // resolves the location wait early when "Skip location" is tapped
function setBusyText() {
  if ($('busy').hidden) return;
  $('busy-text').textContent = busyBase === 'location' ? (locStep || 'Finding your location…') : busyBase;
}
function showBusy(text) {
  busyBase = text;
  $('busy').hidden = false;
  $('busy-error').hidden = true;
  $('busy-close').hidden = true;
  $('busy-spinner').hidden = false;
  setBusyText();
}
function hideBusy() {
  $('busy').hidden = true;
  $('busy-skip').hidden = true;
}
function showBusyError(msg) {
  $('busy').hidden = false;
  $('busy-spinner').hidden = true;
  $('busy-skip').hidden = true;
  $('busy-text').textContent = 'Could not process the photo';
  $('busy-error').textContent = msg;
  $('busy-error').hidden = false;
  $('busy-close').hidden = false;
}
$('busy-skip').addEventListener('click', () => skipLocation?.());
$('busy-close').addEventListener('click', () => { $('busy-close').hidden = true; hideBusy(); });

/* ---------------- capture flow ---------------- */

let locating = null;
$('btn-camera').addEventListener('click', () => {
  locating = locate();               // start GPS while the camera is open
  if (navigator.mediaDevices?.getUserMedia) openCamera();
  else $('file-input').click();      // no live camera support → iPhone camera
});

/* ---------------- in-app camera (live view with the 16:9 frame) ---------------- */

let camStream = null;
async function openCamera() {
  $('cam').hidden = false;
  $('cam-frame').hidden = true;
  $('cam-msg').hidden = true;
  $('cam-shutter').disabled = true;
  try {
    camStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
      audio: false,
    });
    const v = $('cam-video');
    v.srcObject = camStream;
    await v.play();
    if (!v.videoWidth) await new Promise(r => v.addEventListener('loadedmetadata', r, { once: true }));
    layoutFrame();
    $('cam-frame').hidden = false;
    $('cam-shutter').disabled = false;
  } catch (err) {
    stopStream();
    $('cam-msg').textContent = err?.name === 'NotAllowedError'
      ? 'Camera access was blocked. Allow it in Settings → Safari → Camera, or use the iPhone camera.'
      : 'The live camera is not available here. Use the iPhone camera instead.';
    $('cam-msg').hidden = false;
  }
}

// Place the frame exactly over the part of the live picture that will be saved.
function layoutFrame() {
  const v = $('cam-video');
  if ($('cam').hidden || !v.videoWidth) return;
  const box = v.getBoundingClientRect();
  const scale = Math.min(box.width / v.videoWidth, box.height / v.videoHeight);   // object-fit: contain
  const offX = (box.width - v.videoWidth * scale) / 2;
  const offY = (box.height - v.videoHeight * scale) / 2;
  const r = cropRect(v.videoWidth, v.videoHeight);
  Object.assign($('cam-frame').style, {
    left: `${box.left + offX + r.sx * scale}px`,
    top: `${box.top + offY + r.sy * scale}px`,
    width: `${r.sw * scale}px`,
    height: `${r.sh * scale}px`,
  });
}
window.addEventListener('resize', layoutFrame);
window.addEventListener('orientationchange', () => setTimeout(layoutFrame, 300));

function stopStream() {
  camStream?.getTracks().forEach(t => t.stop());
  camStream = null;
  $('cam-video').srcObject = null;
}
function closeCamera() {
  stopStream();
  $('cam').hidden = true;
}

$('cam-shutter').addEventListener('click', () => {
  const v = $('cam-video');
  if (!v.videoWidth) return;
  const when = new Date();
  const base = cropToCanvas(v, v.videoWidth, v.videoHeight);   // exactly what was inside the frame
  $('cam').classList.add('flash');      // brief white flash, then close
  setTimeout(() => { $('cam').classList.remove('flash'); closeCamera(); }, 120);
  processCapture(when, async () => base);
});
$('cam-cancel').addEventListener('click', () => { closeCamera(); locating = null; });
$('cam-native').addEventListener('click', () => { closeCamera(); $('file-input').click(); });

// Wait for the location, but let the user skip it, and never wait longer than LOCATION_MAX_WAIT.
function waitForLocation(p) {
  let timer, skipTimer;
  return Promise.race([
    p,
    new Promise(res => { timer = setTimeout(() => res(null), LOCATION_MAX_WAIT); }),
    new Promise(res => {
      skipLocation = () => res(null);
      skipTimer = setTimeout(() => { $('busy-skip').hidden = false; }, 2500);   // offer Skip after 2.5 s
    }),
  ]).finally(() => { clearTimeout(timer); clearTimeout(skipTimer); skipLocation = null; $('busy-skip').hidden = true; });
}

// Location object to save: GPS coordinates (if any) + the label as typed. null when neither.
function locationFrom(gps, typed) {
  const label = typed.trim();
  if (!gps?.lat && !label) return null;
  return gps?.lat != null ? { lat: gps.lat, lon: gps.lon, acc: gps.acc, label } : { label };
}

let pending = null;   // { base (canvas), when, location }

// iPhone camera (fallback): crop its photo to the same centred 16:9 frame.
$('file-input').addEventListener('change', ev => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  processCapture(new Date(), async () => {
    const img = await loadImage(file);
    return cropToCanvas(img, img.naturalWidth, img.naturalHeight);
  });
});

// Shared by both cameras: wait for location, then open the price screen.
async function processCapture(when, makeBase) {
  const locP = locating || locate();
  locating = null;
  try {
    showBusy('Preparing photo…');
    const [base] = await Promise.all([makeBase(), fontsReady]);
    showBusy('location');               // shows the location step text
    const location = await waitForLocation(locP);
    pending = { base, when, location };
    showBusy('Adding date and location…');
    await new Promise(r => requestAnimationFrame(() => r()));   // let the spinner paint
    openPriceDialog();
    hideBusy();
    if (!location) toast('No location – you can type it in');
  } catch (err) {
    showBusyError(err?.message || String(err));
  }
}

const redrawPending = liveRedraw(() => {
  if (pending) drawStamp($('price-preview'), pending.base, pending.when, $('place-input').value);
});
$('place-input').addEventListener('input', redrawPending);

function openPriceDialog() {
  const t = vn(pending.when);
  $('place-input').value = pending.location?.label || '';
  drawStamp($('price-preview'), pending.base, pending.when, $('place-input').value);
  $('price-stamp').textContent = `Captured ${t.thu} ${t.date} ${t.time} (Vietnam time)`;
  $('price-input').value = '';
  $('note-input').value = '';
  $('price-dialog').showModal();
  setTimeout(() => $('price-input').focus(), 150);
}
function closePriceDialog() {
  pending = null;
  $('price-dialog').close();
}

bindPriceInput($('price-input'));
$('btn-000').addEventListener('click', () => {
  const n = parsePrice($('price-input').value);
  $('price-input').value = nf.format((Number.isFinite(n) ? n : 0) * 1000 || 0);
  $('price-input').focus();
});
$('price-cancel').addEventListener('click', () => {
  if (confirm('Discard this photo?')) closePriceDialog();
});
$('price-dialog').addEventListener('cancel', ev => ev.preventDefault()); // block Esc / swipe-close

$('price-form').addEventListener('submit', async ev => {
  ev.preventDefault();
  const price = parsePrice($('price-input').value);
  if (!Number.isFinite(price)) { toast('Please enter a price'); return; }
  const t = vn(pending.when);
  const place = $('place-input').value;
  drawStamp($('price-preview'), pending.base, pending.when, place);   // final text, full resolution
  const { image, thumb } = await encodeStamped($('price-preview'));
  await Entries.add({
    ts: pending.when.getTime(),
    day: t.day,
    price,
    note: $('note-input').value.trim(),
    location: locationFrom(pending.location, place),
    image,
    thumb,
    base: await toBlob(pending.base, 'image/jpeg', 0.9),   // clean photo, so the text can be edited later
  });
  closePriceDialog();
  toast(`Saved ${money(price)}`);
  render();
});

/* ---------------- viewer / edit ---------------- */

let viewing = null;
let viewerBase = null;   // clean photo canvas when the entry has one (photos taken after this feature)
async function openViewer(id) {
  viewing = await Entries.get(id);
  if (!viewing) return;
  const t = vn(new Date(viewing.ts));
  const canvas = $('viewer-img');
  viewerBase = null;
  if (viewing.base) {
    viewerBase = imageToCanvas(await loadImage(viewing.base));
    await fontsReady;
    drawStamp(canvas, viewerBase, new Date(viewing.ts), viewing.location?.label || '');
  } else {
    // Older photo: no clean copy, so show it as saved (its text can't be redrawn).
    const img = await loadImage(viewing.image);
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
  }
  $('viewer-stamp').textContent = `${t.thu} ${t.date} ${t.time} (Vietnam time)`;
  const loc = viewing.location;
  $('viewer-place-input').value = loc?.label || '';
  $('viewer-place-hint').hidden = !!viewerBase;
  $('viewer-place').hidden = loc?.lat == null;
  if (loc?.lat != null) {
    $('viewer-map').href = `https://maps.apple.com/?ll=${loc.lat},${loc.lon}&q=${encodeURIComponent(viewing.note || 'PriceSnap')}`;
  }
  $('viewer-price').value = nf.format(viewing.price);
  $('viewer-note').value = viewing.note || '';
  $('viewer-dialog').showModal();
}
function closeViewer() {
  $('viewer-dialog').close();
  viewerBase = null;
  viewing = null;
}
const redrawViewer = liveRedraw(() => {
  if (viewing && viewerBase) drawStamp($('viewer-img'), viewerBase, new Date(viewing.ts), $('viewer-place-input').value);
});
$('viewer-place-input').addEventListener('input', redrawViewer);
bindPriceInput($('viewer-price'));
$('viewer-close').addEventListener('click', closeViewer);
$('viewer-dialog').addEventListener('close', () => { if (viewing) closeViewer(); });

$('viewer-form').addEventListener('submit', async ev => {
  ev.preventDefault();
  const price = parsePrice($('viewer-price').value);
  if (!Number.isFinite(price)) { toast('Please enter a price'); return; }
  const place = $('viewer-place-input').value;
  const updated = { ...viewing, price, note: $('viewer-note').value.trim(), location: locationFrom(viewing.location, place) };
  if (viewerBase && place.trim() !== (viewing.location?.label || '')) {
    drawStamp($('viewer-img'), viewerBase, new Date(viewing.ts), place);
    Object.assign(updated, await encodeStamped($('viewer-img')));   // new image + thumbnail
    updated.imgRev = (viewing.imgRev || 0) + 1;                      // tells GitHub backup to re-upload it
  }
  await Entries.put(updated);
  closeViewer();
  toast('Updated');
  render();
});

$('viewer-delete').addEventListener('click', async () => {
  if (!confirm('Delete this photo and its price?')) return;
  await Entries.del(viewing.id);
  closeViewer();
  toast('Deleted');
  render();
});

$('viewer-share').addEventListener('click', async () => {
  const t = vn(new Date(viewing.ts));
  const file = new File([viewing.image], `pricesnap-${t.day}-${t.time.replace(/:/g, '')}.jpg`, { type: 'image/jpeg' });
  await shareOrDownload(file);
});

async function shareOrDownload(file) {
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch { /* user cancelled */ }
    return;
  }
  const a = el('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ---------------- notes view ---------------- */

let shownMonth = vn(new Date()).month;
$('prev-month').addEventListener('click', () => { shownMonth = shiftMonth(shownMonth, -1); render(); });
$('next-month').addEventListener('click', () => { shownMonth = shiftMonth(shownMonth, 1); render(); });
function shiftMonth(m, d) {
  let [y, mo] = m.split('-').map(Number);
  mo += d;
  if (mo < 1) { mo = 12; y--; }
  if (mo > 12) { mo = 1; y++; }
  return `${y}-${String(mo).padStart(2, '0')}`;
}
const daysIn = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).getUTCDate(); };

async function renderNotes() {
  const [y, mo] = shownMonth.split('-').map(Number);
  $('month-label').textContent = `${MONTHS[mo - 1]} ${y}`;
  $('next-month').disabled = shownMonth >= vn(new Date()).month;

  const entries = await Entries.byMonth(shownMonth);
  const byDay = new Map();
  for (const e of entries) {
    if (!byDay.has(e.day)) byDay.set(e.day, []);
    byDay.get(e.day).push(e);
  }
  const dayTotals = [...byDay].map(([day, list]) => ({ day, total: list.reduce((s, e) => s + e.price, 0) }));
  const total = dayTotals.reduce((s, d) => s + d.total, 0);
  const top = dayTotals.reduce((m, d) => (d.total > (m?.total ?? -1) ? d : m), null);

  // stats
  const stat = (label, value) => {
    const s = el('div', 'stat');
    s.append(el('div', 'muted small', label), el('div', 'v', value));
    return s;
  };
  $('month-stats').replaceChildren(
    stat('Month total', money(total)),
    stat('Items', String(entries.length)),
    stat('Avg / active day', dayTotals.length ? money(Math.round(total / dayTotals.length)) : '—'),
    stat('Highest day', top ? `${top.day.slice(8)}/${top.day.slice(5, 7)} · ${money(top.total)}` : '—'),
  );

  // chart: one bar per day of month
  const n = daysIn(shownMonth);
  const max = Math.max(1, ...dayTotals.map(d => d.total));
  const totalsMap = new Map(dayTotals.map(d => [d.day, d.total]));
  const bars = [];
  for (let d = 1; d <= n; d++) {
    const key = `${shownMonth}-${String(d).padStart(2, '0')}`;
    const v = totalsMap.get(key) || 0;
    const b = el('div', v ? 'bar' : 'bar zero');
    if (v) b.style.height = `${Math.max(4, (v / max) * 100)}%`;
    b.title = `${d}: ${money(v)}`;
    bars.push(b);
  }
  $('month-chart').replaceChildren(...bars);

  // day cards, newest first
  const days = [...byDay.keys()].sort().reverse();
  const cards = [];
  for (const day of days) {
    const list = byDay.get(day).sort((a, b) => a.ts - b.ts);
    const t = vn(new Date(list[0].ts));
    const card = el('div', 'card day-card');
    const head = el('div', 'day-head');
    head.append(
      el('strong', '', `${t.thu} ${t.date}`),
      el('span', 'total', `${money(list.reduce((s, e) => s + e.price, 0))} · ${list.length}`),
    );
    const ul = el('ul', 'entry-list');
    ul.append(...list.map(e => entryRow(e, openViewer)));
    const note = el('textarea', 'day-note');
    note.placeholder = 'Note for this day…';
    note.value = await DayNotes.get(day);
    let timer;
    note.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => DayNotes.put(day, note.value), 400);
    });
    note.addEventListener('blur', () => DayNotes.put(day, note.value));
    card.append(head, ul, note);
    cards.push(card);
  }
  $('days').replaceChildren(...cards);
  $('month-empty').hidden = days.length > 0;

  updateStorageInfo();
  window.Sync?.renderStatus();
}

async function updateStorageInfo() {
  if (!navigator.storage?.estimate) { $('storage-info').textContent = `App ${APP_VERSION}`; return; }
  const { usage = 0 } = await navigator.storage.estimate();
  const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
  $('storage-info').textContent =
    `Using ${(usage / 1048576).toFixed(1)} MB on this device` + (persisted ? ' · protected from auto-cleanup' : '') +
    ` · App ${APP_VERSION}`;
}

/* ---------------- export / backup / restore ---------------- */

const csvCell = v => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

$('btn-export-csv').addEventListener('click', async () => {
  const entries = (await Entries.all()).sort((a, b) => a.ts - b.ts);
  const notes = new Map((await DayNotes.all()).map(n => [n.day, n.text]));
  const rows = [['date', 'time_vn', 'weekday', 'price_vnd', 'item', 'location', 'latitude', 'longitude', 'day_note']];
  for (const e of entries) {
    const t = vn(new Date(e.ts));
    const l = e.location;
    rows.push([t.day, t.time, t.thu, e.price, e.note,
      l?.label ?? '', l?.lat?.toFixed(6) ?? '', l?.lon?.toFixed(6) ?? '', notes.get(e.day) || '']);
  }
  const csv = '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\n');
  await shareOrDownload(new File([csv], `pricesnap-${vn(new Date()).day}.csv`, { type: 'text/csv' }));
});

const blobToDataUrl = blob => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result);
  r.onerror = () => rej(r.error);
  r.readAsDataURL(blob);
});
const dataUrlToBlob = async d => (await fetch(d)).blob();

$('btn-backup').addEventListener('click', async () => {
  toast('Preparing backup…');
  const entries = await Entries.all();
  const out = [];
  for (const e of entries) {
    out.push({ ts: e.ts, day: e.day, price: e.price, note: e.note, location: e.location || null,
      image: await blobToDataUrl(e.image), thumb: e.thumb ? await blobToDataUrl(e.thumb) : null,
      base: e.base ? await blobToDataUrl(e.base) : null });
  }
  const json = JSON.stringify({ app: 'pricesnap', version: 1, entries: out, dayNotes: await DayNotes.all() });
  await shareOrDownload(new File([json], `pricesnap-backup-${vn(new Date()).day}.json`, { type: 'application/json' }));
});

$('btn-restore').addEventListener('click', () => $('restore-input').click());
$('restore-input').addEventListener('change', async ev => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'pricesnap') throw new Error('Not a PriceSnap backup');
    const existing = new Set((await Entries.all()).map(e => `${e.ts}|${e.price}`));
    let added = 0;
    for (const e of data.entries) {
      if (existing.has(`${e.ts}|${e.price}`)) continue;
      await Entries.add({ ts: e.ts, day: e.day, price: e.price, note: e.note || '', location: e.location || null,
        image: await dataUrlToBlob(e.image), thumb: e.thumb ? await dataUrlToBlob(e.thumb) : null,
        base: e.base ? await dataUrlToBlob(e.base) : null });
      added++;
    }
    for (const n of data.dayNotes || []) {
      if (n.text && !(await DayNotes.get(n.day))) await DayNotes.put(n.day, n.text);
    }
    toast(`Restored ${added} item${added === 1 ? '' : 's'}`);
    render();
  } catch (err) {
    toast(`Restore failed: ${err.message}`);
  }
});

/* ---------------- start ---------------- */

tickClock();
setInterval(tickClock, 15000);
navigator.storage?.persist?.();   // ask iOS not to evict our data

// Updates: check for a new sw.js every time the app comes to the front (iOS keeps
// Home Screen apps alive for a long time), and reload once a new version takes over.
let swReg = null;
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then(reg => { swReg = reg; reg.update().catch(() => {}); })
    .catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // Skip the very first install; reload only when replacing an older version,
    // and never while a photo is waiting to be saved.
    if (!hadController || reloaded || pending || viewing) return;
    reloaded = true;
    location.reload();
  });
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  tickClock();
  render();
  swReg?.update().catch(() => {});
});
render();
