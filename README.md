# PriceSnap

An iPhone app (installable web app / PWA) for logging what things cost:

1. **Capture** – tap *Take photo* and PriceSnap's own camera opens: the **16:9** area that will be
   saved stays clear and everything outside it is dimmed, so you see exactly what's in the frame.
   (*iPhone camera* opens the normal camera instead; its photo is cropped to the same centred 16:9.)
   The saved photo is always **16:9 horizontal** and gets the capture time in **white, in the
   centre**: the weekday, date and time in **Vietnam time**, e.g. `Thứ Năm 03/12/2026  11:34:47`, and under it the
   **location** from the phone's GPS, e.g. `Đường Phan Bội Châu, Phường Bến Thành, Thành phố Hồ Chí Minh`.
   The location is editable (when saving, or later by tapping the photo) and the photo updates as you type.
   A clean copy of each photo is kept for this, so each photo uses roughly twice the space.
   Text is semi-bold **Josefin Sans** (free, SIL Open Font License, bundled in `fonts/`) with wide letter spacing.
   - The place name comes from OpenStreetMap: only the GPS coordinates are sent for the lookup, never the
     photo or price. Offline, the photo shows coordinates instead (`10.77245°N  106.69806°E`).
   - iPhone asks once for location permission. If you deny it, photos are saved without a location.
2. **Price** – right after the shot it asks for the price (VND, with a `.000` shortcut) and an optional label.
3. **Notes** – every day's prices are listed and totalled, with a month view (month total, item count,
   average per day, highest day, daily bar chart) and a free-text note per day for later analysis.
4. **Local only** – photos, prices, locations and notes are stored in the iPhone's own storage (IndexedDB).
   There is no server, account, or cloud sync. The hosting only delivers the app code once. The one
   outside call is the place-name lookup described above.

Data tools on the Notes tab:
- **Export CSV** – `date, time_vn, weekday, price_vnd, item, location, latitude, longitude, day_note` for Excel / Numbers.
- **Backup (with photos)** – one JSON file; save it to *Files → On My iPhone*.
- **Restore backup** – merges a backup back in (skips duplicates).
- In a photo: **Save to Photos…** opens the share sheet → *Save Image*.

## Install on iPhone

Building a native App Store app needs a Mac with Xcode and an Apple Developer account. This is a
PWA instead: same full-screen app experience, no App Store needed. It must be served over **HTTPS** once.

### Option A – Netlify Drop (2 minutes, free)
1. Go to https://app.netlify.com/drop and drag the whole `price-snap` folder in.
2. You get a URL like `https://something.netlify.app`.

### Option B – GitHub Pages
Push this folder to a repo → *Settings → Pages* → deploy from the branch root.

### Then, on the iPhone
1. Open the URL in **Safari** (it must be Safari).
2. Tap **Share** → **Add to Home Screen** → *Add*.
3. Open **PriceSnap** from the Home Screen and allow camera access when asked.

After the first launch it works offline.

## Good to know
- Always open it **from the Home Screen icon**. Safari and the Home Screen app keep separate storage,
  and iOS can clear data for sites only used in a Safari tab.
- Deleting the Home Screen app deletes its data. Make a **Backup** now and then.
- *Save to Photos* puts a copy in the Photos library; if iCloud Photos is on, iOS syncs that copy.
  Data kept inside PriceSnap itself never leaves the phone.
- Photos are resized to 1600 px on the long side (about 200–400 KB each).

## Files
| File | Purpose |
|---|---|
| `index.html` | Screens: Capture, Notes, price dialog, photo viewer |
| `app.js` | Camera, timestamp stamping, IndexedDB storage, summaries, export / backup |
| `styles.css` | iOS-style layout, light and dark mode |
| `sw.js` | Offline cache of the app files (not your data) |
| `manifest.webmanifest`, `icons/` | Home Screen name and icon |
| `tools/make-icons.mjs` | Regenerates the icons: `node tools/make-icons.mjs` |

## Try it on a computer
```
npx serve .
```
Open the printed URL. On a computer the *Take photo* button opens a file picker instead of the camera.
