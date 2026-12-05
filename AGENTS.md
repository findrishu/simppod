# AGENTS.md — SimpPod Project Context, Brand Guidelines & Engineering Handoff

This file gives any AI coding agent or model complete context on **what SimpPod is, what it does, its strict branding/UI rules, architecture, verified behavior, and technical gotchas** so work can continue seamlessly across model switches.

---

## 1. What SimpPod Is & What It Does

**SimpPod** is a local-first, full-stack hybrid music streaming web app built with **Python 3.11 + FastAPI + SQLite + scikit-learn** on the backend and a zero-build **React 18 + HTM + GSAP 3 + Web Audio API** single-page player on the frontend (`http://127.0.0.1:8000/player`).

### Core Capabilities
1. **Multi-Source Music Catalog & Zero-Auth Streaming**
   - **YouTube Music (`backend/ytmusic_service.py`)**: Home shelves, Moods & Genres, Albums, Artists, Playlists, Radio Builder, Replay Mix, parallel search (`songs`, `videos`, `albums`, `artists`, `playlists` + `yt-dlp ytsearch8` fallback), and HD thumbnail upgrading (`_upgrade_thumb_url` upgrades `googleusercontent.com` to `=w600-h600-l95-rj` and `i.ytimg.com` to `sddefault.jpg`/`hq720.jpg`).
   - **Regional Charts & Extra Catalogs (`backend/sonora_service.py`)**: Apple/iTunes catalog (`US` + `IN`) and regional Apple RSS Top Songs (`us`, `jp`, `in`, `kr`, `gb`, `fr`), Deezer catalog/albums, JioSaavn catalog, Subsonic proxy support, and NetEase lyrics/romanization. Note: `api.deezer.com/chart/0/tracks` returns empty in this region, so regional Apple RSS charts are used automatically.
   - **Audio Stream Proxy (`backend/main.py`)**: Byte-range `/api/stream/{video_id}` powered by `yt-dlp`.
   - **CORS Artwork Proxy (`backend/main.py`)**: `/api/artwork-proxy` proxies allowlisted music CDNs (`yt3.googleusercontent.com`, `lh3.googleusercontent.com`, `i.ytimg.com`, `is1-ssl.mzstatic.com`, `i.scdn.co`, etc.) so canvas dominant-color extraction (`adaptive` theme) works without CORS errors.
2. **YouTube Music + Spotify Public Playlist Sync (`backend/playlist_sync.py`)**
   - Paste any public **Spotify** playlist URL/ID (zero-auth via `open.spotify.com/embed/playlist/<id>` SSR `__NEXT_DATA__`) or **YouTube / YouTube Music** playlist URL/ID to import and store tracks in SQLite (`synced_playlists`).
   - Background worker refreshes synced playlists periodically and supports manual `Sync Now`.
3. **Open Playlist Sharing (`backend/main.py` & `backend/db.py`)**
   - Share any queue, local playlist, or synced playlist at `/share/{shareId}` (`shared_playlists`), browse/filter community playlists, like, copy links, pin to sidebar, and append tracks collaboratively.
4. **Autonomous Background Self-Training ML (`backend/ml_recommender.py`)**
   - Uses `scikit-learn` (`SGDClassifier(loss="log_loss")` + `HashingVectorizer`) combined with an online contextual mood/taste bandit persisted in SQLite (`ml_state`, `ml_events`, `play_history`).
   - `background_train_epoch()` runs in a background `asyncio` task (`_background_ml_and_sync_worker` in `backend/main.py` every 30s) to update weights from listening history, feedback events (`play`, `complete`, `skip`, `favorite`), genres, and favorite artists.
   - Drives dynamic **Home** Quick Picks filtering by **Mood**, **Music Type (Genre)**, and **Favorite Artist** (plus filtered Album recommendations), and feeds `GET /api/ml/smart-mix`.
5. **Studio Audio DSP Engine (`frontend/dsp.js`)**
   - Live Web Audio API graph: `Preamp -> 10-Band Parametric EQ (31 Hz–16 kHz) -> Bass & Treble Tone -> Mid-Side Stereo Expander -> Stereo Delay (Echo) -> Convolution Reverb (Studio / Plate / Hall / Cathedral) -> 8D Spatial 360° Stereo Auto-Pan -> Soft Clipper / Limiter -> AnalyserNode -> Out`.
   - Supports draggable interactive EQ canvas, playback speed/tempo (`0.65×–1.50×`), 1-click DSP scenes (`Slowed + Reverb`, `Nightcore`, `8D Concert`, `Wide Stage`, `Reset`), and `detectBeat()` feeding GSAP ambient visual pulsing.
6. **Lyrics & Playback Extras (`backend/extras_service.py`, `frontend/app.js`)**
   - Synced LRC lyrics via LRCLIB (`parse_lrc`) + NetEase romanization + YTM fallback, clickable verse seeking, live `-0.5s / Sync / +0.5s` timing adjustment, SponsorBlock segment markers & auto-skip, and Return YouTube Dislike lookup.
7. **2-Step Taste Onboarding & Multi-Language UI**
   - **Step 1 of 2**: Interactive music-type selector + theme atmosphere & beat-sync toggle.
   - **Step 2 of 2**: Circular artist picker that persists preferences to `/api/ml/preferences`.
   - UI languages: `EN`, `日本語`, `हिन्दी`, `ES`; Region selector: `us`, `jp`, `in`, `kr`, `gb`, `fr`.

---

## 2. Brand & Product Guidelines (STRICT — Always Follow)

### Naming & Zero Third-Party Promotion Rule
- **Brand Name**: Always brand UI copy, titles, audio sections, and presets under **SimpPod** / original generic studio names (e.g., **Studio Audio DSP**, **10-Band Parametric EQ**, **Tone & Stereo**, **Reverb & Delay**, **Stereo Delay (Echo)**, **Soft Clipper (Limiter)**, **Wide Stage**).
- **STRICT PROHIBITION**: **Never** display or promote third-party equalizer, DAW, or external player names in user-facing UI, comments, or product text — specifically **do not mention `Poweramp`, `FL Studio`, `Fruity`, `Reeverb`, `SimpMusic`, `Sonora`, or `BlazePod` in UI labels or user-visible copy.** Do not reveal or advertise which external apps inspired DSP features or UI patterns.
- **No Debug / Scraper Badges in Player UI**: Keep user-facing headers minimal and native (e.g., show `Synced Lyrics` / `Lyrics` / `Now Playing`, never raw provider/internal labels like `LRCLIB SYNCED LYRICS`).

### Visual & Layout Guidelines
- **Minimal Apple Music × Clean Desktop Shell** (`frontend/styles.css`, `frontend/app.js`):
  - **Left Sidebar (`206px`)**: Subtle top history/toggle/refresh buttons, `Home`, `Search`, `Recents`, `Library` (`Songs`, `Albums`, `Artists`, `Playlists`), expandable `Pinned` section, plus `Equalizer & ML` and `Welcome Guide` at the bottom. Keep Home free of unnecessary clutter.
  - **Uniform Compact Card Sizing (`122px × 122px`)**: Every card across horizontal shelves (`.am-hscroll`) and grids (`.am-grid`) MUST stay locked to the **exact same square dimensions** (`width: 122px; min-width: 122px; max-width: 122px; height: 122px` for `.am-cover-box` and `img`, `border-radius: 8px`, `object-fit: cover`, ~7–8 cards visible per row on desktop). Never let wide `16:9` thumbnails or low-count grids stretch cards larger than `122px`.
  - **Curated Themes (6 themes in a symmetric `3×2` grid)**:
    1. `apple-dark` (**Dark**)
    2. `apple-light` (**Light**)
    3. `goldfish` (**Goldfish** — warm looping ambient background video `/videos/theme-goldfish.mp4`)
    4. `adaptive` (**Ambient** — React Bits `Aurora` WebGL2 shader + live two-tone artwork gradient + 3 GSAP beat-reactive orbs)
    5. `ascii` (**ASCII** — React Bits `GradientASCII` WebGL2 shader rendering the playing Album Cover as interactive glowing ASCII + ambient ripples & beat reactivity)
    6. `rays` (**Rays** — React Bits `LightRays` volumetric WebGL2 shader tinted by artwork color + beat shockwaves)
    - Beat pulse animations (`.ambient-lighting`, orbs, WebGL shader uniforms via `beatSignalRef`, theme video scale) run at 60fps driven by `DspEngine.detectBeat()`.
  - **Bottom Player Bar (`.am-player-dock`, `82px` height)**:
    - Must stay tall enough and high-contrast enough for instant readability.
    - All player bar icons (`shuffle`, `prev`, `play`/`pause`, `next`, `repeat`, `favorite`, `lyrics`, `eq`, `queue`, `volume`, `expand`) MUST use crisp **18px–21px inline SVGs** in high-contrast foreground color (`var(--text)`), never tiny text emojis or default OS blue `<input type="range">` bars.
    - Left dock shows `52px × 52px` artwork + track title with inline heart icon + artist/active lyric subtitle.
    - Center dock shows crisp transport controls + thin white/themed scrubber with circular thumb dot (`.am-pill-fill::after`).

---

## 3. Current Library & Song Inventory (`data/simppod.db`)

Verified snapshot of stored library items across SQLite (`data/simppod.db`):
- **Total DB Song Entries**: **109** entries (**71** unique songs)
  - **Spotify (`synced_playlists`)**: **50 tracks** across **1 synced playlist** (*Today’s Top Hits*, `spotify_37i9dQZF1DXcBWIGoYBM5M`)
  - **YouTube (`synced_playlists`)**: **0 playlists / 0 tracks** (users can import any public YT/YTM playlist via **Playlists → Sync Spotify / YouTube**)
  - **YouTube (`play_history`)**: **59 play rows** (**21 unique** YouTube `video_id` tracks)
  - **Open Shared Playlists (`shared_playlists`)**: **0 playlists / 0 tracks**
  - **Offline Downloads (`offline_tracks`)**: **0 tracks**
  - **ML Events (`ml_events`)**: **76 feedback signals** (`steps = 77` in `ml_state`)
- **Personal Account Auth**: None (`YTMusic()` runs unauthenticated against public YouTube Music; Spotify sync parses public embed pages). Browser-side Favorites/Local Playlists/Saved Albums live in `localStorage`.

---

## 4. Repository Map

| Path | Responsibility |
| :--- | :--- |
| `start.ps1` / `SimpPod.bat` | `start.ps1` runs Uvicorn dev server; `SimpPod.bat` auto-bootstraps `.venv` and launches `desktop_app.py` standalone window |
| `LICENSE` / `THIRD_PARTY_LICENSES.md` | MIT License for SimpPod + full third-party attribution & notices for Python/JS dependencies |
| `desktop_app.py` / `build_exe.ps1` | Standalone desktop window launcher (`0.0.0.0`, Edge/Chrome `--app` mode) + PyInstaller `SimpPod.exe` / `SimpPod-Portable.exe` builder |
| `Update-SimpPod.bat` / `.github/workflows/release.yml` | Git pull updater + GitHub Actions CI & Windows release builder (`SimpPod-Windows.zip` + `SimpPod-Portable.exe`) |
| `backend/main.py` | FastAPI app, background ML (`30s`) & sync (`5m`) worker, `/api/*`, `WS /ws/broadcast/{room_id}`, `/listen/{room_id}`, `/robots.txt`, `/sitemap.xml`, `/favicon.ico` |
| `backend/broadcast_service.py` | Listen-Together Broadcast room manager, interpolated playback sync, listener roster, and live chat |
| `backend/db.py` | SQLite persistence (`data/simppod.db`): `shared_playlists`, `play_history`, `ml_state`, `ml_events`, `synced_playlists`, `offline_tracks` |
| `backend/download_service.py` | Offline M4A/WebM + JPEG cover downloader (`yt-dlp` + `httpx`) to `data/downloads/` |
| `backend/ytmusic_service.py` | Public `YTMusic()` queries, `yt-dlp` stream resolution/fallback, `_upgrade_thumb_url` HD artwork rewriting |
| `backend/sonora_service.py` | Apple/iTunes search (`US`+`IN`), regional Apple RSS charts (`country`), Deezer albums/search, JioSaavn search, NetEase lyrics |
| `backend/playlist_sync.py` | Public Spotify embed SSR + YouTube/YTM playlist parser & sync helpers |
| `backend/ml_recommender.py` | `scikit-learn` `SGDClassifier` + `HashingVectorizer` + online bandit (`background_train_epoch`, `score_tracks`, `train_step`, `update_preferences`) |
| `backend/extras_service.py` | LRCLIB synced lyrics, `parse_lrc`, `translate_lines`, SponsorBlock segments, Return YouTube Dislike |
| `frontend/index.html` / `manifest.webmanifest` / `sw.js` | PWA + SEO entrypoint, service worker background support, metallic favicons (`frontend/assets/`), versioned `?v=...` cache-bust |
| `frontend/styles.css` | Theme tokens (`Dark`, `Light`, `Goldfish`, `Ambient`, `ASCII`, `Rays` + custom themes), `.tp-splash`, `.bc-*`, responsive mobile/tablet CSS, `122px` cards, `82px` dock |
| `frontend/dsp.js` | Web Audio `DspEngine` + `EQ_LABELS` + `EQ_PRESETS` + `applyScene()` + `detectBeat()` |
| `frontend/reactbits.js` / `micro_ui.js` / `gradient_ascii.js` / `light_rays.js` | Zero-build React 18 ESM adaptations of `Aurora`, `GradientASCII`, `LightRays`, `ClickSpark`, `ShinyText`, `Dock`, `JellyRadio`, `PeekRating`, `PulseHeart`, `StarBorder`, `TextPressure` |
| `frontend/app.js` | Full React 18 + HTM + GSAP UI (`Home`, `Search`, `Recents`, `Broadcast`, `Songs` + Offline Downloads, `Albums`, `Artists`, `Playlists`, `Equalizer & ML`, `CustomThemeModal`, Fullscreen Lyrics + Translation) |
| `frontend/assets/` | Metallic app logo (`simppod-logo.png`), favicons (`favicon-64.png`, `favicon-192.png`, `simppod.ico`) |
| `frontend/vendor/` | Local UMD bundles (`react.production.min.js`, `react-dom.production.min.js`, `htm.umd.js`, `gsap.min.js`) |
| `Videos/` | `theme-goldfish.mp4`, `theme-verdant.mp4` looping ambient theme videos |
| `tests/test_api.py` | 11 `unittest` API & unit tests (`TestClient` against isolated temp SQLite DB) |

---

## 5. Technical Gotchas for Future Agents / Models

1. **No Node/npm build pipeline**: Use vanilla ES modules + local UMD bundles in `frontend/vendor/`.
2. **HTM + React 18 rules in `frontend/app.js`**:
   - Always pass JS objects to `style=${{ ... }}` — NEVER string styles (`style="..."` triggers **Minified React error #62**).
   - Write `&` plainly inside `html\`...\`` templates; HTM outputs `&amp;` literally if escaped.
3. **Static Asset Cache Busting**:
   - Whenever modifying `frontend/styles.css`, `frontend/app.js`, or `frontend/dsp.js`, ALWAYS bump the `?v=...` query string in both `frontend/index.html` AND line 1 of `frontend/app.js` (`/static/dsp.js?v=...`) so browsers never load stale JS/CSS.
4. **Fullscreen Lyrics Scrolling**:
   - Scroll directly on `lyricsBoxRef.current.scrollTo(...)` — do NOT use `scrollIntoView()`, which can shift fixed parent containers and clip the `.am-full-top` header bar.
5. **Authentication Scope**:
   - `YTMusic()` runs unauthenticated against public YouTube Music; there is no private Google/Spotify OAuth session. Personal collections live in browser `localStorage` + `data/simppod.db` (`synced_playlists`, `play_history`, `shared_playlists`).
6. **Windows PowerShell Shell**:
   - Environment uses Windows PowerShell 5.1 (no `&&`/`||`; use `;`). Virtual environment Python is `.\.venv\Scripts\python.exe`.

---

## 6. Run & Verification Commands

- **Run unit & API test suite**:
  ```powershell
  .\.venv\Scripts\python.exe -m unittest discover -s tests -v
  ```
- **Start local server**:
  ```powershell
  .\start.ps1
  ```
- **Quick live check**: Open `http://127.0.0.1:8000/player` or run headless Edge DOM verification:
  ```powershell
  & "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --headless=new --disable-gpu --virtual-time-budget=4000 --dump-dom http://127.0.0.1:8000/player
  ```
