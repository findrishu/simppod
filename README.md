<p align="center">
  <img src="frontend/assets/simppod-logo.png?v=2" width="120" alt="SimpPod Liquid Glass Logo" />
</p>

<h1 align="center">SimpPod</h1>

<p align="center">
  A fast, local-first hybrid music streaming desktop player & web app built with <strong>FastAPI + SQLite + scikit-learn</strong> and a zero-build <strong>React 18 + HTM + GSAP 3 + Web Audio API</strong> frontend.
</p>

<p align="center">
  <a href="LICENSE">MIT License</a> · <a href="THIRD_PARTY_LICENSES.md">Third-Party Notices</a> · <a href="#run-like-desktop-software-any-windows-pc">Download / Build Windows EXE</a>
</p>

---

## Current Library Inventory & ML Details (`data/simppod.db`)

Verified snapshot of what is currently running and stored in the local SimpPod database (`data/simppod.db`):

| Source | Category | Count | Unique Songs | Details |
| :--- | :--- | ---: | ---: | :--- |
| **Spotify** | Synced Playlists (`synced_playlists`) | **50 tracks** | **50** | 1 playlist: *Today’s Top Hits* (`spotify_37i9dQZF1DXcBWIGoYBM5M`) |
| **YouTube** | Synced Playlists (`synced_playlists`) | **0 tracks** | **0** | Paste any public YouTube / YT Music playlist URL in **Playlists → Sync Spotify / YouTube** to import |
| **YouTube** | Listening History (`play_history`) | **59 plays** | **21** | Direct YouTube `video_id` tracks played in-app |
| **Community** | Open Shared Playlists (`shared_playlists`) | **0 playlists** | **0** | Share any playlist openly at `/share/{shareId}` |
| **Offline** | Downloaded Tracks (`offline_tracks`) | **0 tracks** | **0** | Saved audio + covers stored under `data/downloads/` |
| **Totals (DB)** | **Stored Library Entries** | **109 entries** | **71** | Plus **76** ML feedback events (`ml_events`) and **77** recorded model steps (`ml_state`) |

### Which ML Model Runs in the Background (`backend/ml_recommender.py`)
- **Hybrid Model**:
  1. **`scikit-learn` Online Classifier (`SGDClassifier` + `HashingVectorizer`)**: `SGDClassifier(loss="log_loss", penalty="l2", alpha=0.0005, learning_rate="optimal")` paired with `HashingVectorizer(n_features=256, alternate_sign=False, ngram_range=(1, 2))` trained via `partial_fit()` on track metadata (`artist`, `title`, `album`, `mood`, inferred genres, vibe tags) + implicit positive samples from `play_history` + explicit `favArtists` / `favGenres`.
  2. **Online Contextual Mood & Taste Bandit (64-dim L2-regularized SGD)**: Tracks global taste weights (`weights[64]`) and 5 time/mood-specific weight vectors (`chill`, `focus`, `energy`, `late-night`, `feel-good`), updated immediately via `train_step()` on `favorite` (`1.0`), `complete` (`0.92`), `play` (`0.72`), `skip` (`0.08`), or `dislike` (`0.0`).
  3. **Final Recommendation Score**: Blends `55%` contextual bandit score + `45%` `SGDClassifier.predict_proba()` (once fitted) to rank **Quick picks** and **Smart Mix**.

### Update & Sync Schedule (`backend/main.py`)
- **Background ML Training**: Runs automatically every **30 seconds** inside `_background_ml_and_sync_worker()` (`background_train_epoch()`, replaying up to 200 `ml_events` + 100 `play_history` rows), plus **real-time online updates** whenever you play, finish, skip, favorite a song, or save **Welcome Guide** preferences.
- **Spotify & YouTube Playlist Auto-Sync**: Refreshes all linked playlists in `synced_playlists` automatically every **5 minutes** (`tick % 10 == 0` in the 30-second worker loop), or immediately whenever you click **Sync Now**.
- **Public YouTube Music Catalog**: Live Home shelves, charts, and Search stream directly from public unauthenticated `YTMusic()` / Apple RSS / Deezer / JioSaavn endpoints on demand (not bulk-stored in SQLite until played, synced, or downloaded).
- **Browser-Local Library (`localStorage`)**: Your starred Favorites (`Songs`), `Albums`, `Local Playlists`, custom themes, and imported local audio files are saved in your browser's `localStorage`.

---

## Features

- **Multi-Source Music Discovery & Streaming**:
  - Public YouTube catalog: Home shelves, Moods & Genres, Radio Builder, Replay Mix, parallel search (`songs`, `videos`, `albums`, `artists`, `playlists`), HD thumbnail upscaling (`=w600-h600-l95-rj` / `sddefault.jpg`), and byte-range `/api/stream/{video_id}` audio proxy (`yt-dlp`).
  - Regional Top Charts (`US`, `JP`, `IN`, `KR`, `GB`, `FR`) plus Apple/iTunes, Deezer, and JioSaavn search catalogs.
- **Broadcast (Listen Together + Live Chat on All Devices)**:
  - Host a live listening room (`POST /api/broadcast/rooms`), share a `/listen/{roomId}` link or LAN IP across phones, tablets, and desktops (`WS /ws/broadcast/{roomId}` + HTTP fallback), sync playback automatically, and chat or send reactions in real time.
- **Spotify & YouTube Playlist Sync**:
  - Zero-auth public playlist import (`POST /api/playlists/sync`) and 5-minute background auto-refresh (`backend/playlist_sync.py`).
- **Open Playlist Sharing**:
  - Publish, filter, like, pin, copy link (`/share/{shareId}`), and collaboratively append tracks.
- **Studio Audio DSP Engine (`frontend/dsp.js`)**:
  - Preamp, 10-band interactive Parametric EQ (`31 Hz`–`16 kHz`), Bass & Treble tone, Mid-Side Stereo Expander, Stereo Delay, Convolution Reverb (`Studio`, `Plate`, `Hall`, `Cathedral`), 8D 360° Spatial Auto-Pan, Soft Clipper / Limiter, Playback Speed, and 1-click presets (`Slowed + Reverb`, `Nightcore`, `8D Concert`, `Wide Stage`).
- **Autonomous Background ML (`backend/ml_recommender.py`)**:
  - `scikit-learn` (`SGDClassifier` + `HashingVectorizer`) and online contextual mood/taste bandit that trains in a 30s background loop and drives **Quick Picks** and **Smart Mix** filtering.
- **Offline Downloads (Play Without Internet)**:
  - Download any track (audio + cached album artwork) directly from Track rows or Playlists (`↓` / **Download All Offline**) into `data/downloads/`. Manage saved tracks inside **Library → Songs → Offline Downloads**, with automatic offline-first playback even without Wi-Fi.
- **Background Playback, PWA & Responsive Multi-Device UI**:
  - `navigator.mediaSession` lock-screen controls, Service Worker (`/sw.js`), Web App Manifest (`/manifest.webmanifest`), SEO meta + `/robots.txt` + `/sitemap.xml`, and responsive tablet/mobile layouts.
- **Synced Lyrics & Translation**:
  - LRC synced lyrics (`LRCLIB`), interactive verse seeking, `−0.5s / Sync / +0.5s` timing adjuster, optional on-demand multi-language lyrics translation (`Translate: EN/HI/JA/ES/KO/FR`), SponsorBlock segment auto-skip, and local audio file playback.
- **Themes, Shaders & Custom Themes**:
  - 6 built-in themes (`Dark`, `Light`, `Goldfish`, `Ambient`, `ASCII`, `Rays`) with beat-reactive lighting + **+ Custom** theme creator (custom colors, wallpaper image/video, shader overlay) and interactive `TextPressure` welcome splash.

---

## Deploy on Vercel

SimpPod already uses FastAPI. The root `index.py` exports that app for Vercel, while `vercel.json` includes the frontend and theme video assets in the Python function bundle. The project pins Python 3.12, which Vercel supports.

1. Import `findrishu/simppod` from GitHub at [vercel.com/new](https://vercel.com/new).
2. Keep the project root set to the repository root. Vercel detects FastAPI from `requirements.txt`; no separate frontend build command is needed.
3. Deploy. The player and API are served from the same FastAPI app.

Vercel Functions only have writable temporary storage. SimpPod puts its SQLite database and offline downloads under `/tmp` there, so they can be cleared on a cold start and are not shared durably between instances. The periodic ML and playlist-sync worker is disabled on Vercel. Use a managed database/object store and a scheduled job for persistent community playlists, history, or offline files.

---

## Run Like Desktop Software (Any Windows PC)

### Option A — 1-Click Source Launcher (`SimpPod.bat`)
1. Install Python 3.10+ (check **"Add Python to PATH"**).
2. Double-click **`SimpPod.bat`** — first run automatically creates `.venv`, installs `requirements.txt`, and opens **SimpPod** in a clean standalone desktop app window (no browser tabs or URL bar).

### Option B — Standalone Windows PC Software (`SimpPod-Portable.exe` & `SimpPod.exe`)
Download **`SimpPod-Portable.exe`** (single-file PC installer/runner — zero installation or Python required) or extract **`SimpPod-Windows.zip`** from GitHub Releases and double-click **`SimpPod.exe`**.
- To build both binaries locally on Windows:
```powershell
.\build_exe.ps1
```
- Outputs:
  - **`dist\SimpPod-Portable.exe`** — single standalone `.exe` ready to share directly or upload to GitHub Releases.
  - **`dist\SimpPod\SimpPod.exe`** & **`dist\SimpPod-Windows.zip`** — fast-launch desktop folder bundle.
- Pushing a Git tag `v1.0.1` triggers `.github/workflows/release.yml`, which automatically runs all tests and attaches both `SimpPod-Portable.exe` and `SimpPod-Windows.zip` to GitHub Releases. User databases & offline downloads save automatically to `%USERPROFILE%\.simppod\data\`.

---

## License & Copyright

- **Project License**: Licensed under the **MIT License** — see [`LICENSE`](LICENSE).
- **Third-Party Libraries & Notices**: See [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md) for full copyright attributions (`FastAPI`, `Uvicorn`, `scikit-learn`, `yt-dlp`, `ytmusicapi`, `React`, `HTM`, `GSAP`, React Bits UI/shader primitives, and `Roboto Flex`).

---

## Upload to GitHub & Ship Future Updates

1. Create an empty repository on GitHub (e.g. `https://github.com/<your-username>/simppod`).
2. Push this folder (`.gitignore` excludes `.venv/`, `data/*.db`, `data/downloads/`, `build/`, `*.spec`, and `dist/`):
   ```powershell
   git init
   git add .
   git commit -m "Initial SimpPod release v1.0.0"
   git branch -M main
   git remote add origin https://github.com/<your-username>/simppod.git
   git push -u origin main
   ```
3. **Upload PC Software Binary to GitHub Releases**:
   ```powershell
   git tag v1.0.0
   git push origin v1.0.0
   ```
   GitHub Actions automatically publishes **`SimpPod-Portable.exe`** and **`SimpPod-Windows.zip`** under Releases so anyone can download and run it on Windows.
4. **Update Anytime**:
   - Bump `VERSION`, commit, and push a new tag (`git tag v1.0.1 && git push origin v1.0.1`).
   - Source users can double-click **`Update-SimpPod.bat`**, or check updates inside the app (**Theme → Check Updates**) when `SIMPPOD_GITHUB_REPO=<your-username>/simppod` is set.

---

## Developer Run & Test

Start web server only:
```powershell
.\start.ps1
```
Open **http://127.0.0.1:8000/player**.

Run unit & API tests:
```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```
