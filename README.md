<p align="center">
  <img src="frontend/assets/simppod-logo.png?v=2" width="120" alt="SimpPod Liquid Glass Logo" />
</p>

<h1 align="center">SimpPod</h1>

<p align="center">
  Free, multi-platform music streaming &amp; live Listen Together player for <strong>Windows PC</strong>, <strong>Android</strong>, and <strong>Web</strong> — powered by <strong>FastAPI + SQLite + scikit-learn</strong>, a zero-build <strong>React 18 + HTM + GSAP 3 + Web Audio DSP</strong> frontend, Broadcast Live Chat ad placements, and automated OTA updates.
</p>

<p align="center">
  <a href="#1-quick-start-windows-pc--web">Quick Start</a> ·
  <a href="#2-windows-pc-software-standalone-exe">Windows Software</a> ·
  <a href="#3-android-app-android-studio--apk">Android App</a> ·
  <a href="#4-broadcast--chat-monetization-ads">Broadcast Chat Ads</a> ·
  <a href="#5-ota-updates--github-releases">OTA Updates</a> ·
  <a href="#6-deploy-on-vercel-cloud-hosting">Vercel Deploy</a> ·
  <a href="LICENSE">MIT License</a>
</p>

---

## Live Preview & Screenshots

<p align="center">
  <img src="frontend/assets/screenshots/simppod-demo.webp" alt="SimpPod Live Walkthrough Screen Recording" width="100%" />
</p>

| Home (`Quick Picks` & `Top Hits`) | Studio Audio (`10-Band EQ` & `8D DSP`) |
| :---: | :---: |
| <img src="frontend/assets/screenshots/simppod-home.png" alt="SimpPod Home View" /> | <img src="frontend/assets/screenshots/simppod-dsp.png" alt="SimpPod Equalizer & DSP" /> |

| Broadcast Live Chat + Ad Slot | Multi-Source Search & Browse | Synced Lyrics Fullscreen |
| :---: | :---: | :---: |
| <img src="frontend/assets/screenshots/simppod-broadcast.png" alt="SimpPod Broadcast & Live Chat Ads" /> | <img src="frontend/assets/screenshots/simppod-search.png" alt="SimpPod Search" /> | <img src="frontend/assets/screenshots/simppod-lyrics.png" alt="SimpPod Synced Lyrics" /> |

- **Official Download & Live Preview Page**: Open **`/`** or **`/download`** (e.g. `https://simppodmusicplayer.vercel.app/` or `http://127.0.0.1:8000/`) to test the interactive Desktop/Phone live player preview right in the browser before downloading Windows x64 `.exe` or Android `.apk`.

---

## Table of Contents
1. [Quick Start (Windows PC & Web)](#1-quick-start-windows-pc--web)
2. [Windows PC Software (Standalone `.exe`)](#2-windows-pc-software-standalone-exe)
3. [Android App (Android Studio & APK)](#3-android-app-android-studio--apk)
4. [Broadcast & Chat Monetization (Ads)](#4-broadcast--chat-monetization-ads)
5. [OTA Updates & GitHub Releases](#5-ota-updates--github-releases)
6. [Deploy on Vercel (Cloud Hosting)](#6-deploy-on-vercel-cloud-hosting)
7. [Core Features & ML Engine](#7-core-features--ml-engine)
8. [Repository Structure & Troubleshooting](#8-repository-structure--troubleshooting)

---

## 1. Quick Start (Windows PC & Web)

Running SimpPod on your own PC streams directly over your home/ISP internet — **full 3–5+ minute songs with zero login, zero cookies, and zero 30-second limits**.

### 1-Click Launch (Recommended for PC)
1. Install **Python 3.10+** (check **"Add Python to PATH"**).
2. Double-click **[`SimpPod.bat`](SimpPod.bat)** — first launch automatically creates `.venv`, installs dependencies from `requirements.txt`, starts FastAPI locally, and opens SimpPod in a standalone desktop window.
3. **Desktop Icon Shortcut**: Double-click **[`Create-Desktop-Shortcut.bat`](Create-Desktop-Shortcut.bat)** to add a **SimpPod** shortcut with the app logo onto your Windows Desktop.
4. **Silent Background Host (Full Songs Everywhere, Zero Cookies)**:
   - Double-click **[`SimpPod-Background-Host.vbs`](SimpPod-Background-Host.vbs)** to run SimpPod + Cloudflare Quick Tunnel silently in the background with **no terminal window** (`data/public_url.txt` stores the active URL and copies it to clipboard).
   - Or double-click **[`SimpPod-Public-Host.bat`](SimpPod-Public-Host.bat)** if you prefer to see the tunnel URL printed in a console window.

### Web / Wi-Fi LAN Server (`PC + Phone on Same Wi-Fi`)
Run the development server in PowerShell:
```powershell
.\start.ps1
```
- **On your PC**: Open **`http://127.0.0.1:8000/player`**
- **On your Phone / Tablet (same Wi-Fi)**: Open the printed `http://<your-PC-IP>:8000/player` URL for full-length playback without any cloud restrictions.

---

## 2. Windows PC Software (Standalone `.exe`)

Distribute SimpPod to anyone on Windows without requiring Python or terminal setup.

### End-User Install
1. Download **`SimpPod-Portable.exe`** (single-file zero-install app) or **`SimpPod-Windows.zip`** from **[GitHub Releases](https://github.com/findrishu/simppod/releases)**.
2. Double-click **`SimpPod-Portable.exe`** (or extract the ZIP and run **`SimpPod.exe`**).
3. User listening history, ML weights, Broadcast rooms, and offline downloads are saved automatically in `%USERPROFILE%\.simppod\data\simppod.db`.

### Build the Windows `.exe` Yourself
```powershell
.\build_exe.ps1
```
Outputs created in `dist\`:
- `dist\SimpPod-Portable.exe` — standalone single-file executable
- `dist\SimpPod\SimpPod.exe` & `dist\SimpPod-Windows.zip` — fast-start folder bundle

---

## 3. Android App (Android Studio & APK)

The native Kotlin Android project lives in **[`android/`](android/)** (`applicationId: com.simppod.player`, automatically synced to [`VERSION`](VERSION)).

### What the Android App Includes
- Edge-to-edge dark UI (`#09090D`) with Web Audio DSP playback, lock-screen controls, and Android `<audio>` autoplay support.
- Deep links for shared playlists (`/share/*`) and live rooms (`/listen/*`).
- Built-in **Server URL** switcher (**Appearance menu → Server URL** inside the Android app) so users can point the app either to your cloud server (`https://simppodmusicplayer.vercel.app/player`) or to a PC/LAN/VPS server URL (`http://<ip>:8000/player`) for full-length songs.
- **Broadcast-Only AdMob Banner**: `MainActivity.kt` displays a native Google AdMob banner **only** while the user is inside the **Broadcast & Live Chat** tab (`window.SimpPodAndroid.setBroadcastActive(true)`), keeping Home, Search, and Player clutter-free.
- In-app APK download support when a newer GitHub Release is published.

### Build APK in Android Studio
1. Open the **`android/`** folder in **Android Studio** and allow Gradle sync to complete (`compileSdk = 35`, `minSdk = 24`, `targetSdk = 35`).
2. *(Optional)* Set your AdMob & default server before building (otherwise test AdMob IDs & Vercel URL are used cleanly):
   - `SIMPPOD_ADMOB_APP_ID`: Google AdMob App ID
   - `SIMPPOD_ADMOB_BANNER_ID`: Google AdMob Banner Ad Unit ID (shown in Broadcast Chat)
   - `SIMPPOD_SERVER_URL`: default player URL loaded on app start
3. Click **Build → Build Bundle(s) / APK(s) → Build APK(s)** (or run `gradle -p android assembleRelease`).

---

## 4. Broadcast & Chat Monetization (Ads)

Music listening screens (**Home**, **Search**, **Library**, **Player Bar**) stay 100% ad-free. Revenue ad placements live strictly inside **Broadcast Lobby** and **Broadcast Live Chat** (`frontend/app.js` + `backend/main.py` + SQLite table `ad_metrics`).

### Option A — Google AdSense (Web & PC Wrapper)
Set these environment variables on your server / Vercel / PC:
```env
SIMPPOD_AD_CLIENT=ca-pub-xxxxxxxxxxxxxxxx
SIMPPOD_AD_SLOT_BROADCAST=1234567890
SIMPPOD_AD_SLOT_CHAT=0987654321
```

### Option B — Google AdMob (Android App)
Set these environment variables / GitHub Actions Secrets when building the Android APK:
```env
SIMPPOD_ADMOB_APP_ID=ca-app-pub-xxxxxxxxxxxxxxxx~yyyyyyyyyy
SIMPPOD_ADMOB_BANNER_ID=ca-app-pub-xxxxxxxxxxxxxxxx/zzzzzzzzzz
```

### Option C — Direct Sponsor / Affiliate Banner (Works Immediately)
Promote headphones, creator merch, concerts, or affiliate links without waiting for ad-network approval:
```env
SIMPPOD_SPONSOR_TITLE=Studio Headphones Deal
SIMPPOD_SPONSOR_TEXT=Get 20% off wired studio monitors for Broadcast listeners.
SIMPPOD_SPONSOR_CTA=Shop Now
SIMPPOD_SPONSOR_URL=https://example.com/offer
SIMPPOD_SPONSOR_IMAGE=https://example.com/banner.jpg
```

### Analytics & Toggle
- Check current ad configuration: `GET /api/ads/config`
- View tracked impressions & clicks stored in SQLite: `GET /api/ads/stats`
- Disable all Broadcast ad slots anytime: set `SIMPPOD_ADS_ENABLED=0`

---

## 5. OTA Updates & GitHub Releases

SimpPod checks **`findrishu/simppod`** via `/api/app/update-check` (configurable via `SIMPPOD_GITHUB_REPO`). Whenever a newer version tag is released on GitHub, both **Windows** and **Android** users see an **`Update vX.Y.Z`** button with a direct download link for their platform (`SimpPod-Portable.exe` or `SimpPod-Android.apk`), and manual checks work via **Appearance menu → Check Updates**.

### How to Publish a New Update
1. Update [`VERSION`](VERSION) (for example, `1.1.0` -> `1.2.0`).
2. Commit, push `main`, and push a matching `v*` Git tag:
   ```powershell
   git add VERSION
   git commit -m "Release v1.2.0"
   git push origin main
   git tag v1.2.0
   git push origin v1.2.0
   ```
3. **[`.github/workflows/release.yml`](.github/workflows/release.yml)** automatically runs the full unit test suite, compiles **`SimpPod-Portable.exe`**, **`SimpPod-Windows.zip`**, and **`SimpPod-Android.apk`**, and publishes all three under **GitHub Releases**.
4. Source users running from Git on Windows can also double-click **[`Update-SimpPod.bat`](Update-SimpPod.bat)** to pull updates cleanly.

---

## 6. Deploy on Vercel (Cloud Hosting)

[`index.py`](index.py) + [`vercel.json`](vercel.json) deploy SimpPod directly to Vercel (live deployment example: `https://simppodmusicplayer.vercel.app/`).

1. Import **`findrishu/simppod`** in [vercel.com/new](https://vercel.com/new) with root set to `.`.
2. **Full-Length YouTube Playback on Cloud IPs**:
   - YouTube blocks unauthenticated stream extraction from shared AWS/Vercel datacenter IPs (`Sign in to confirm you're not a bot`).
   - Add **`YTDLP_COOKIES_TXT`** (or base64 **`YTDLP_COOKIES_B64`**) from a logged-in YouTube browser export under **Vercel → Settings → Environment Variables**, then **Redeploy**.
   - Without cookies on Vercel, non-remix Audius matches play full length while other commercial songs safely fall back to `0:30` Apple/Deezer previews so playback never breaks.
3. **Broadcast Ads on Vercel**: Add your `SIMPPOD_AD_*` / `SIMPPOD_SPONSOR_*` env vars in Vercel Project Settings.
4. **Storage Note**: Vercel serverless functions use ephemeral `/tmp` for SQLite. For permanent Broadcast rooms, shared playlists, and `ad_metrics` stats, host the backend on a VPS or PC (`SimpPod.bat` / `start.ps1` + Cloudflare Tunnel).

---

## 7. Core Features & ML Engine

- **Hybrid Taste & Mood Recommender ([`backend/ml_recommender.py`](backend/ml_recommender.py))**:
  - Combines `scikit-learn` `SGDClassifier(loss="log_loss")` + `HashingVectorizer(n_features=256, ngram_range=(1, 2))` with an online 64-dim contextual mood/taste bandit (`chill`, `focus`, `energy`, `late-night`, `feel-good`).
  - `_background_ml_and_sync_worker()` runs every **30 seconds** on PC/VPS to replay feedback history, plus refreshes linked Spotify & YouTube playlists every **5 minutes**.
- **Studio Audio DSP Engine ([`frontend/dsp.js`](frontend/dsp.js))**:
  - 10-band Parametric EQ (`31 Hz`–`16 kHz`), Preamp, Bass/Treble tone, Stereo Expander, Stereo Delay, Convolution Reverb (`Studio`, `Plate`, `Hall`, `Cathedral`), 8D Spatial Auto-Pan, Soft Clipper / Limiter, and Playback Speed (`Slowed + Reverb`, `Nightcore`, `8D Concert`, `Wide Stage`).
- **Broadcast & Open Playlist Sharing**:
  - Persistent SQLite rooms (`/listen/{roomId}`), real-time WebSocket + HTTP sync/chat fallback, and collaborative shared playlists (`/share/{shareId}`).

---

## 8. Repository Structure & Troubleshooting

| Path | Role |
| :--- | :--- |
| `backend/main.py` | FastAPI routes (`/api/stream/*`, `/api/ads/*`, `/api/app/update-check`, `/api/broadcast/*`, `/ws/broadcast/*`) |
| `backend/ytmusic_service.py` | Public YouTube Music catalog, `yt-dlp` multi-client stream extraction, `YTDLP_COOKIES_TXT` support |
| `backend/sonora_service.py` | iTunes, Deezer, JioSaavn, NetEase lyrics, and verified non-remix Audius fallback |
| `backend/db.py` | SQLite persistence (`shared_playlists`, `play_history`, `ml_state`, `synced_playlists`, `offline_tracks`, `broadcast_rooms`, `ad_metrics`) |
| `frontend/` | Zero-build React 18 + HTM + GSAP 3 UI, Web Audio DSP, WebGL shaders (`Aurora`, `GradientASCII`, `LightRays`), PWA (`sw.js`) |
| `android/` | Native Kotlin Android Studio project (`MainActivity.kt`, Broadcast AdMob banner, OTA `.apk` download support) |
| `desktop_app.py`, `SimpPod.bat`, `build_exe.ps1` | Windows standalone app launcher and PyInstaller `.exe` / `.zip` builder |
| `.github/workflows/release.yml` | Automated unit tests + Windows EXE + Android APK GitHub Releases workflow |

### Run Tests Locally
```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

### Troubleshooting
- **Vercel plays `0:30` previews**: Set `YTDLP_COOKIES_TXT` / `YTDLP_COOKIES_B64` in Vercel Env Vars and redeploy — OR run `SimpPod.bat` / `SimpPod.exe` on Windows PC (100% full length without cookies).
- **Android users want full tracks without server cookies**: Open **Appearance menu → Server URL** inside the Android app and enter your PC/VPS server URL (`http://<LAN-IP>:8000/player` or tunnel URL).
- **Clean local build artifacts**: Run `.\build_exe.ps1` after pulling updates to refresh `dist\SimpPod-Portable.exe`.

---

## License & Copyright

- **Project License**: Licensed under the **MIT License** — see [`LICENSE`](LICENSE).
- **Third-Party Libraries & Notices**: See [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md).
