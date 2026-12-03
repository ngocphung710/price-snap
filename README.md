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
4. **Storage** – photos, prices, locations and notes are stored in the iPhone's own storage (IndexedDB).
   Optionally, **GitHub backup** copies everything automatically to *your own private* GitHub
   repository (see below). Other than that, the only outside call is the place-name lookup.

## GitHub backup (automatic)

Once connected, every photo you save, edit or delete — and every day note — is copied to a
**private** GitHub repository a few seconds later (changes made offline wait and upload when you are
back online). On a new phone, **Restore from GitHub** brings everything back.

The repository looks like this, one commit per batch of changes:
```
2026/12/2026-12-03_120721-091.json        price, item, location, time
2026/12/2026-12-03_120721-091.jpg         photo with the date stamp
2026/12/2026-12-03_120721-091-clean.jpg   clean copy (keeps the location editable)
notes/2026-12-03.txt                      day note
```

### One-time setup (about 5 minutes, on github.com)
1. **Create a private repository for the data** — *not* the app's public repository.
   github.com → **+** → **New repository** → name `price-snap-data` → choose **Private** → **Create repository**.
   PriceSnap refuses to connect to a public repository.
2. **Create an access token that can only touch that repository:**
   your profile picture → **Settings** → **Developer settings** (bottom of the left menu) →
   **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
   - *Token name*: `PriceSnap`
   - *Expiration*: up to 1 year (put a reminder in your calendar to renew it)
   - *Repository access*: **Only select repositories** → pick `price-snap-data`
   - *Permissions* → *Repository permissions* → **Contents: Read and write** (leave everything else as is)
   - **Generate token** and copy it (it starts with `github_pat_`). GitHub shows it only once.
3. **In PriceSnap:** Notes → scroll to **GitHub backup** → enter your username, `price-snap-data`
   and paste the token → **Connect**. Your existing entries are uploaded right away.

The status line shows *All synced ✓*, *N changes waiting* or the reason a sync failed
(for example an expired token: create a new one and connect again — nothing is lost meanwhile).

### Good to know
- The token is stored only on your iPhone and only sent to GitHub. It can't access any other repository.
  If you lose the phone, delete the token on github.com (same page as step 2).
- Deleting an entry removes its files from the repository, but GitHub keeps old versions in the history.
- About 0.6 MB per photo including its clean copy (≈1,500 photos per GB). GitHub is comfortable with
  repositories of a few GB.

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
- Deleting the Home Screen app deletes its data on the phone. With GitHub backup connected you can
  restore it; otherwise make a manual **Backup** now and then.
- *Save to Photos* puts a copy in the Photos library; if iCloud Photos is on, iOS syncs that copy.
- Photos are resized to 1600 px on the long side.

## Files
| File | Purpose |
|---|---|
| `index.html` | Screens: Capture, Notes, price dialog, photo viewer |
| `app.js` | Camera, timestamp stamping, IndexedDB storage, summaries, export / backup |
| `sync.js` | Automatic backup to a private GitHub repository, and restore |
| `styles.css` | iOS-style layout, light and dark mode |
| `sw.js` | Offline cache of the app files (not your data) |
| `manifest.webmanifest`, `icons/` | Home Screen name and icon |
| `tools/make-icons.mjs` | Regenerates the icons: `node tools/make-icons.mjs` |

## Try it on a computer
```
npx serve .
```
Open the printed URL. On a computer the *Take photo* button opens a file picker instead of the camera.
