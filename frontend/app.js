import { DspEngine, EQ_LABELS } from "/static/dsp.js?v=20261205aq";
import {
  Aurora,
  ClickSpark,
  Dock,
  GradientASCII,
  JellyRadio,
  LightRays,
  PeekRating,
  PulseHeart,
  ShinyText,
  StarBorder,
} from "/static/reactbits.js?v=20261205aq";

const encodeRoomShare = (room) => {
  if (!room?.roomId) return "";
  try {
    const minimal = {
      roomId: room.roomId,
      title: room.title || "Listening Room",
      hostName: room.hostName || "Host",
      currentTrack: room.currentTrack || null,
      isPlaying: Boolean(room.isPlaying),
      positionSec: Number(room.positionSec || 0),
      queue: Array.isArray(room.queue) ? room.queue.slice(0, 12) : [],
    };
    const bytes = new TextEncoder().encode(JSON.stringify(minimal));
    let bin = "";
    for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  } catch {
    return "";
  }
};

const parseRoomInvite = (rawInput) => {
  const s = String(rawInput || "").trim();
  if (!s) return { roomId: "", bootstrap: null };
  let roomId = "";
  let bootstrap = null;
  try {
    const url = new URL(s.startsWith("http") ? s : `https://simppod.local/${s.replace(/^\/+/, "")}`);
    const m = url.pathname.match(/\/listen\/([^/?#]+)/i);
    const qRoom = url.searchParams.get("room");
    if (m?.[1]) roomId = m[1];
    else if (qRoom) roomId = qRoom;
    else {
      const segs = url.pathname.split("/").filter(Boolean);
      roomId = segs[segs.length - 1] || "";
    }
    const rTok = url.searchParams.get("r");
    if (rTok) {
      const pad = "=".repeat((4 - (rTok.length % 4)) % 4);
      const bin = atob(rTok.replace(/-/g, "+").replace(/_/g, "/") + pad);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      bootstrap = JSON.parse(new TextDecoder().decode(bytes));
    }
  } catch {
    roomId = s.replace(/\/+$/, "").split("/").pop().split("?")[0];
  }
  return { roomId: String(roomId || "").trim().toLowerCase(), bootstrap };
};

const copyTextSafe = async (text) => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
};

const isMobileViewport = typeof window !== "undefined" && window.innerWidth <= 768;
const isLowPowerDevice = Boolean(
  isMobileViewport && (
    (typeof navigator !== "undefined" && navigator.deviceMemory && navigator.deviceMemory <= 4) ||
    (typeof navigator !== "undefined" && navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) ||
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
  )
);

const { useState, useEffect, useRef, useCallback } = React;
const html = htm.bind(React.createElement);

const THEMES = [
  { id: "apple-dark", label: "Dark", dot: "#1c1c1e" },
  { id: "apple-light", label: "Light", dot: "#ffffff" },
  { id: "goldfish", label: "Goldfish", dot: "linear-gradient(135deg,#ff944d,#140a0d)" },
  { id: "adaptive", label: "Ambient", dot: "conic-gradient(#fa243c,#5e5ce6,#30d158,#fa243c)" },
  { id: "ascii", label: "ASCII", dot: "linear-gradient(135deg,#1e3fd8,#38bdf8)" },
  { id: "rays", label: "Rays", dot: "linear-gradient(135deg,#f6f8ff,#38bdf8)" },
];

const REGIONS = [
  { code: "us", label: "Global / US" },
  { code: "jp", label: "Japan (日本)" },
  { code: "in", label: "India (भारत)" },
  { code: "kr", label: "Korea (한국)" },
  { code: "gb", label: "UK" },
  { code: "fr", label: "France" },
];

const I18N = {
  en: {
    home: "Home", search: "Search", recents: "Recents", library: "Library",
    songs: "Songs", albums: "Albums", artists: "Artists", playlists: "Playlists",
    pinned: "Pinned", quickPicks: "Quick picks", topHits: "Top Hits",
    searchPlaceholder: "What do you want to listen to?", browse: "Browse",
    smartMix: "Play Smart Mix",
  },
  ja: {
    home: "ホーム", search: "検索", recents: "履歴", library: "ライブラリ",
    songs: "曲", albums: "アルバム", artists: "アーティスト", playlists: "プレイリスト",
    pinned: "ピン留め", quickPicks: "クイックピック", topHits: "トップヒット",
    searchPlaceholder: "何を聴きたいですか？", browse: "ブラウズ",
    smartMix: "スマートミックス",
  },
  hi: {
    home: "होम", search: "खोजें", recents: "हाल ही में", library: "लाइब्रेरी",
    songs: "गाने", albums: "एल्बम", artists: "कलाकार", playlists: "प्लेलिस्ट",
    pinned: "पिन किए गए", quickPicks: "क्विक पिक्स", topHits: "टॉप हिट्स",
    searchPlaceholder: "आप क्या सुनना चाहते हैं?", browse: "ब्राउज़ करें",
    smartMix: "स्मार्ट मिक्स",
  },
  es: {
    home: "Inicio", search: "Buscar", recents: "Recientes", library: "Biblioteca",
    songs: "Canciones", albums: "Álbumes", artists: "Artistas", playlists: "Playlists",
    pinned: "Fijados", quickPicks: "Selección rápida", topHits: "Éxitos",
    searchPlaceholder: "¿Qué quieres escuchar?", browse: "Explorar",
    smartMix: "Smart Mix",
  },
};

const fmtTime = (sec) => {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

const FALLBACK_ART =
  "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='240'%3E%3Crect width='240' height='240' fill='%23202024'/%3E%3Ctext x='50%25' y='52%25' dominant-baseline='middle' text-anchor='middle' fill='%23666' font-size='52'%3E%E2%99%AB%3C/text%3E%3C/svg%3E";

// Minimal SF-style SVG icons
const Icon = {
  sidebar: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>`,
  back: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6"/></svg>`,
  fwd: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 18l6-6-6-6"/></svg>`,
  home: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>`,
  search: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>`,
  recents: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
  songs: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>`,
  albums: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></svg>`,
  artists: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>`,
  playlists: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><path d="M4 6h16M4 12h16M4 18h10"/></svg>`,
  pin: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M12 17v5M9 4h6l-1 5 3 3v2H7v-2l3-3-1-5z"/></svg>`,
  refresh: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>`,
  eq: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></svg>`,
  shuffle: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>`,
  prev: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h2.4v14H6V5zm3.6 7 10.4 7V5L9.6 12z"/></svg>`,
  next: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M15.6 5H18v14h-2.4V5zM4 19l10.4-7L4 5v14z"/></svg>`,
  play: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5L7 4.5z"/></svg>`,
  pause: html`<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4.2" height="15" rx="1.2"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2"/></svg>`,
  repeat: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`,
  lyrics: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a4 4 0 0 1-4 4H7l-4 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z"/><path d="M8 9h8M8 13h5"/></svg>`,
  queue: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h10"/><circle cx="19" cy="18" r="2" fill="currentColor" stroke="none"/></svg>`,
  volume: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>`,
  expand: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`,
  heartOutline: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.3l7.8-7.8 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg>`,
  heartFilled: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.3l7.8-7.8 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg>`,
  download: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m0 0l-4-4m4 4l4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>`,
  check: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  broadcast: html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.2 19.1 19.1"/></svg>`,
};

function ShelfRow({ title, items, onItemClick }) {
  const rowRef = useRef(null);
  const scrollBy = (dir) => {
    if (rowRef.current) rowRef.current.scrollBy({ left: dir * 540, behavior: "smooth" });
  };
  return html`
    <section>
      <div class="am-shelf-head">
        <h2 class="am-shelf-title">${title}</h2>
        <div class="am-shelf-arrows">
          <button class="am-circle-arrow" onClick=${() => scrollBy(-1)} aria-label="Scroll left">‹</button>
          <button class="am-circle-arrow" onClick=${() => scrollBy(1)} aria-label="Scroll right">›</button>
        </div>
      </div>
      <div ref=${rowRef} class="am-hscroll">
        ${items.map((item, i) => html`
          <button key=${item.videoId || item.browseId || item.playlistId || item.itunesId || i} class="am-card" onClick=${() => onItemClick(item, i)}>
            <div class="am-cover-box">
              <img src=${item.thumbnail || FALLBACK_ART} alt="" loading="lazy" decoding="async" />
              <span class="am-card-play">▶</span>
            </div>
            <div class="am-card-title">${item.title}</div>
            <div class="am-card-sub">${item.artist || item.subtitle || ""}</div>
          </button>
        `)}
      </div>
    </section>
  `;
}

function App() {
  const audioRef = useRef(null);
  const dspRef = useRef(null);
  const mainRef = useRef(null);
  const orb1Ref = useRef(null);
  const orb2Ref = useRef(null);
  const orb3Ref = useRef(null);
  const ambientRef = useRef(null);
  const adaptiveBgRef = useRef(null);
  const goldfishVidRef = useRef(null);
  const verdantVidRef = useRef(null);
  const fullArtRef = useRef(null);
  const fullBgRef = useRef(null);
  const eqCanvasRef = useRef(null);
  const lyricsBoxRef = useRef(null);
  const activeLyricElRef = useRef(null);

  const [viewHistory, setViewHistory] = useState(["home"]);
  const [histIdx, setHistIdx] = useState(0);
  const view = viewHistory[histIdx] || "home";
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [pinnedOpen, setPinnedOpen] = useState(true);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [customThemes, setCustomThemes] = useState(() => {
    try { return JSON.parse(localStorage.getItem("simppod_custom_themes") || "[]"); } catch { return []; }
  });
  const [customThemeModal, setCustomThemeModal] = useState(false);

  const [theme, setTheme] = useState(() => {
    const saved = localStorage.getItem("simppod_theme_v4");
    if (THEMES.some((t) => t.id === saved)) return saved;
    try {
      const ct = JSON.parse(localStorage.getItem("simppod_custom_themes") || "[]");
      if (ct.some((t) => t.id === saved)) return saved;
    } catch {}
    return "rays";
  });
  const [lang, setLang] = useState(() => localStorage.getItem("simppod_lang") || "en");
  const [region, setRegion] = useState(() => localStorage.getItem("simppod_region") || "us");
  const [toastMsg, setToastMsg] = useState("");
  const [beatPulseOn, setBeatPulseOn] = useState(() => JSON.parse(localStorage.getItem("simppod_beat_pulse") ?? "true"));

  const t = I18N[lang] || I18N.en;
  const showToast = useCallback((msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((cur) => (cur === msg ? "" : cur)), 2600);
  }, []);

  const [homeData, setHomeData] = useState(() => {
    try { return JSON.parse(localStorage.getItem("simppod_home_cache_v1") || "null") || { shelves: [], charts: [], moods: [] }; } catch { return { shelves: [], charts: [], moods: [] }; }
  });
  const [sonoraCharts, setSonoraCharts] = useState(() => {
    try { return JSON.parse(localStorage.getItem("simppod_charts_cache_v1") || "[]"); } catch { return []; }
  });
  const [rankedCharts, setRankedCharts] = useState(() => {
    try { return (JSON.parse(localStorage.getItem("simppod_home_cache_v1") || "null") || {}).charts || []; } catch { return []; }
  });
  const [homeLoading, setHomeLoading] = useState(() => !localStorage.getItem("simppod_home_cache_v1"));
  const [filteredAlbums, setFilteredAlbums] = useState([]);
  const [filterLoading, setFilterLoading] = useState(false);
  const [moodPlaylists, setMoodPlaylists] = useState(null);
  const [moodLoading, setMoodLoading] = useState("");
  const moodResultsRef = useRef(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchProvider, setSearchProvider] = useState("all");
  const [searchData, setSearchData] = useState(null);
  const [drilldown, setDrilldown] = useState(null);

  const [queue, setQueue] = useState([]);
  const [queueIdx, setQueueIdx] = useState(-1);
  const [currentTrack, setCurrentTrack] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [curTime, setCurTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState("off");
  const [sponsorSegs, setSponsorSegs] = useState([]);
  const [sbEnabled, setSbEnabled] = useState(() => JSON.parse(localStorage.getItem("simppod_sb") ?? "true"));
  const [autoRadio, setAutoRadio] = useState(() => JSON.parse(localStorage.getItem("simppod_autoradio") ?? "true"));
  const [, setDspTick] = useState(0);
  const syncDspUi = () => { dspRef.current?.applyAll(); setDspTick((n) => n + 1); };

  const [lyrics, setLyrics] = useState({ synced: false, lines: [], plain: "", source: "none" });
  const [lyricOffset, setLyricOffset] = useState(0);
  const [transLang, setTransLang] = useState(() => localStorage.getItem("simppod_trans_lang") || "off");
  const [translatedLines, setTranslatedLines] = useState([]);
  const [showFull, setShowFull] = useState(false);
  const [showQueue, setShowQueue] = useState(false);
  const [showGuide, setShowGuide] = useState(() => !localStorage.getItem("simppod_welcomed_v2"));
  const [shareModal, setShareModal] = useState(null);
  const [addPlTrack, setAddPlTrack] = useState(null);

  const [favorites, setFavorites] = useState(() => JSON.parse(localStorage.getItem("simppod_favs") || "[]"));
  const [localPlaylists, setLocalPlaylists] = useState(() => JSON.parse(localStorage.getItem("simppod_playlists") || "[]"));
  const [pinnedItems, setPinnedItems] = useState(() => JSON.parse(localStorage.getItem("simppod_pinned") || "[]"));
  const [savedAlbums, setSavedAlbums] = useState(() => JSON.parse(localStorage.getItem("simppod_albums") || "[]"));
  const [localTracks, setLocalTracks] = useState([]);
  const [offlineTracks, setOfflineTracks] = useState(() => {
    try { return JSON.parse(localStorage.getItem("simppod_device_offline_v1") || "[]"); } catch { return []; }
  });
  const [offlineBytes, setOfflineBytes] = useState(0);
  const offlineBlobUrlRef = useRef(null);
  const offlineThumbUrlRef = useRef(null);
  const [downloadingKeys, setDownloadingKeys] = useState({});
  const [appVersion, setAppVersion] = useState("1.2.7");
  const [lanUrls, setLanUrls] = useState([]);
  const [adsConfig, setAdsConfig] = useState(null);
  const [siteConfig, setSiteConfig] = useState(null);
  const [noticeDismissed, setNoticeDismissed] = useState(false);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [updateAlertOpen, setUpdateAlertOpen] = useState(false);
  const [userRating, setUserRating] = useState(() => Number(localStorage.getItem("simppod_user_rating") || "0"));
  const [ratingSummary, setRatingSummary] = useState({ totalRatings: 0, averageRating: 0 });
  const [activeScene, setActiveScene] = useState("studio-reset");
  const [activeEqPreset, setActiveEqPreset] = useState(() => dspRef.current?.activePreset || "flat");
  const [replayMix, setReplayMix] = useState([]);

  // Broadcast Listen-Together + Live Chat state
  const [broadcastRooms, setBroadcastRooms] = useState([]);
  const [activeRoom, setActiveRoom] = useState(null);
  const [isRoomHost, setIsRoomHost] = useState(false);
  const [listenerName, setListenerName] = useState(() => localStorage.getItem("simppod_name") || "Listener");
  const [roomTitleInput, setRoomTitleInput] = useState("Chill Listening Room");
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [chatInput, setChatInput] = useState("");
  const wsRef = useRef(null);
  const chatBoxRef = useRef(null);
  const syncingRemoteRef = useRef(false);
  const [sharedPlaylists, setSharedPlaylists] = useState([]);
  const [syncedPlaylists, setSyncedPlaylists] = useState([]);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [aboutModalOpen, setAboutModalOpen] = useState(false);
  const [adminToken, setAdminToken] = useState(() => sessionStorage.getItem("simppod_admin_token") || "");
  const [activePlaylist, setActivePlaylist] = useState(null);
  const [sharedFilter, setSharedFilter] = useState("");
  const [followedArtists, setFollowedArtists] = useState([]);
  const [activeArtist, setActiveArtist] = useState(null);
  const [artistTab, setArtistTab] = useState("all");
  const [artistLoading, setArtistLoading] = useState(false);

  const [mlProfile, setMlProfile] = useState({
    steps: 0,
    confidence: 25,
    detectedMood: "chill",
    favArtists: [],
    favGenres: [],
    topGenres: [],
    availableGenres: ["Pop", "Hip-Hop", "Lo-Fi", "Indie", "Electronic", "Rock", "R&B", "Desi / Hindi", "Jazz", "Classical"],
    availableMoods: ["auto", "chill", "focus", "energy", "late-night", "feel-good"],
  });
  const [filterMood, setFilterMood] = useState("auto");
  const [filterGenre, setFilterGenre] = useState("");
  const [filterArtist, setFilterArtist] = useState("");

  const beatCountRef = useRef(0);
  const beatSignalRef = useRef({ isBeat: false, pulse: 0, bass: 0, energy: 0 });
  const [adaptivePalette, setAdaptivePalette] = useState(["#fa243c", "#5e5ce6", "#38bdf8"]);
  const completedLoggedRef = useRef(false);
  const lastSkippedUuidRef = useRef(null);
  const draggingBandRef = useRef(-1);

  const navigateTo = useCallback((nextView) => {
    setViewHistory((prev) => {
      const sliced = prev.slice(0, histIdx + 1);
      if (sliced[sliced.length - 1] === nextView) return sliced;
      setHistIdx(sliced.length);
      return [...sliced, nextView];
    });
  }, [histIdx]);

  const goBack = () => { if (histIdx > 0) setHistIdx((i) => i - 1); };
  const goFwd = () => { if (histIdx < viewHistory.length - 1) setHistIdx((i) => i + 1); };

  const activeCustomTheme = customThemes.find((ct) => ct.id === theme) || null;
  const allThemes = [...THEMES, ...customThemes];

  // Sync theme + custom theme vars + video backgrounds + GSAP crossfade
  useEffect(() => {
    localStorage.setItem("simppod_theme_v4", theme);
    localStorage.setItem("simppod_custom_themes", JSON.stringify(customThemes));
    const rootStyle = document.documentElement.style;
    if (activeCustomTheme) {
      const isDark = activeCustomTheme.lightText !== false;
      document.documentElement.setAttribute("data-theme", isDark ? "apple-dark" : "apple-light");
      rootStyle.setProperty("--bg", activeCustomTheme.bgColor || (isDark ? "#09090d" : "#f5f5f7"));
      rootStyle.setProperty("--accent", activeCustomTheme.accent || "#fa243c");
      rootStyle.setProperty("--accent-soft", `${activeCustomTheme.accent || "#fa243c"}38`);
      rootStyle.setProperty("--sidebar-bg", isDark ? "rgba(18, 18, 24, 0.72)" : "rgba(246, 246, 248, 0.78)");
      rootStyle.setProperty("--player-bg", isDark ? "rgba(18, 18, 24, 0.80)" : "rgba(250, 250, 252, 0.84)");
      rootStyle.setProperty("--surface", isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(255, 255, 255, 0.74)");
    } else {
      ["--bg", "--accent", "--sidebar-bg", "--player-bg", "--surface"].forEach((k) => rootStyle.removeProperty(k));
      if (!["adaptive", "ascii", "rays"].includes(theme)) {
        rootStyle.removeProperty("--accent-soft");
        rootStyle.removeProperty("--adaptive-accent");
        rootStyle.removeProperty("--adaptive-accent-2");
      }
      document.documentElement.setAttribute("data-theme", theme);
    }
    if (goldfishVidRef.current) {
      if (theme === "goldfish") goldfishVidRef.current.play().catch(() => {});
      else goldfishVidRef.current.pause();
    }
    if (verdantVidRef.current) {
      if (theme === "verdant") verdantVidRef.current.play().catch(() => {});
      else verdantVidRef.current.pause();
    }
    if (window.gsap && mainRef.current) {
      gsap.fromTo(mainRef.current, { opacity: 0.94 }, { opacity: 1, duration: 0.3, ease: "power2.out" });
    }
  }, [theme, customThemes, activeCustomTheme]);

  // Close theme menu cleanly on Escape
  useEffect(() => {
    if (!themeMenuOpen) return;
    const onKey = (e) => { if (e.key === "Escape") setThemeMenuOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [themeMenuOpen]);

  useEffect(() => {
    try {
      window.SimpPodAndroid?.setBroadcastActive?.(view === "broadcast");
    } catch {}
  }, [view]);

  // GSAP subtle entrance (skip on mobile/WebView & avoid opacity flashes on cover art updates)
  useEffect(() => {
    if (!window.gsap || isMobileViewport || isLowPowerDevice) return;
    const targets = document.querySelectorAll(".am-track-row, .browse-tile");
    if (targets.length) {
      gsap.fromTo(
        Array.from(targets).slice(0, 14),
        { y: 6 },
        { y: 0, duration: 0.22, stagger: 0.012, ease: "power2.out", clearProps: "transform" }
      );
    }
  }, [view]);

  useEffect(() => {
    if (audioRef.current && !dspRef.current) {
      dspRef.current = new DspEngine(audioRef.current);
      audioRef.current.volume = volume;
    }
  }, []);

  // Adaptive two-tone color sampler from artwork
  useEffect(() => {
    const thumb = currentTrack?.thumbnail;
    if (!thumb) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = 12; c.height = 12;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0, 12, 12);
        const d = ctx.getImageData(0, 0, 12, 12).data;
        let r1 = 0, g1 = 0, b1 = 0, n1 = 0;
        let r2 = 0, g2 = 0, b2 = 0, n2 = 0;
        for (let idx = 0; idx < 144; idx++) {
          const i = idx * 4;
          if (d[i] + d[i + 1] + d[i + 2] > 54) {
            if (idx < 72) { r1 += d[i]; g1 += d[i + 1]; b1 += d[i + 2]; n1++; }
            else { r2 += d[i]; g2 += d[i + 1]; b2 += d[i + 2]; n2++; }
          }
        }
        if (n1) {
          const ar = Math.min(255, Math.round((r1 / n1) * 1.28));
          const ag = Math.min(255, Math.round((g1 / n1) * 1.28));
          const ab = Math.min(255, Math.round((b1 / n1) * 1.28));
          const hex1 = `#${ar.toString(16).padStart(2, "0")}${ag.toString(16).padStart(2, "0")}${ab.toString(16).padStart(2, "0")}`;
          document.documentElement.style.setProperty("--adaptive-accent", `rgb(${ar}, ${ag}, ${ab})`);
          if (!activeCustomTheme && ["adaptive", "ascii", "rays"].includes(theme)) {
            document.documentElement.style.setProperty("--accent-soft", `rgba(${ar}, ${ag}, ${ab}, 0.24)`);
          }
          setAdaptivePalette((p) => [hex1, p[1], "#38bdf8"]);
        }
        if (n2) {
          const br = Math.min(255, Math.round((r2 / n2) * 1.25));
          const bg = Math.min(255, Math.round((g2 / n2) * 1.25));
          const bb = Math.min(255, Math.round((b2 / n2) * 1.25));
          const hex2 = `#${br.toString(16).padStart(2, "0")}${bg.toString(16).padStart(2, "0")}${bb.toString(16).padStart(2, "0")}`;
          document.documentElement.style.setProperty("--adaptive-accent-2", `rgb(${br}, ${bg}, ${bb})`);
          setAdaptivePalette((p) => [p[0], hex2, "#a5d8ff"]);
        }
      } catch {}
    };
    img.src = thumb.startsWith("https://") ? `/api/artwork-proxy?url=${encodeURIComponent(thumb)}` : thumb;
  }, [currentTrack?.thumbnail, theme, activeCustomTheme]);

  // 60FPS GSAP Beat-Sync Loop
  useEffect(() => {
    let rafId = 0;
    const scaleOrb1 = orb1Ref.current && window.gsap ? gsap.quickTo(orb1Ref.current, "scale", { duration: 0.14, ease: "power2.out" }) : null;
    const scaleOrb2 = orb2Ref.current && window.gsap ? gsap.quickTo(orb2Ref.current, "scale", { duration: 0.18, ease: "power2.out" }) : null;
    const scaleOrb3 = orb3Ref.current && window.gsap ? gsap.quickTo(orb3Ref.current, "scale", { duration: 0.2, ease: "power2.out" }) : null;
    const fadeAmbient = ambientRef.current && window.gsap ? gsap.quickTo(ambientRef.current, "opacity", { duration: 0.12, ease: "power2.out" }) : null;
    const scaleAmbient = ambientRef.current && window.gsap ? gsap.quickTo(ambientRef.current, "scale", { duration: 0.18, ease: "power2.out" }) : null;
    const scaleAdaptive = adaptiveBgRef.current && window.gsap ? gsap.quickTo(adaptiveBgRef.current, "scale", { duration: 0.22, ease: "power2.out" }) : null;
    const scaleGold = goldfishVidRef.current && window.gsap ? gsap.quickTo(goldfishVidRef.current, "scale", { duration: 0.18, ease: "power2.out" }) : null;
    const scaleVerd = verdantVidRef.current && window.gsap ? gsap.quickTo(verdantVidRef.current, "scale", { duration: 0.18, ease: "power2.out" }) : null;
    const scaleArt = fullArtRef.current && window.gsap ? gsap.quickTo(fullArtRef.current, "scale", { duration: 0.14, ease: "power2.out" }) : null;

    let lastBeatTick = 0;
    const tick = (now = 0) => {
      rafId = requestAnimationFrame(tick);
      if (document.hidden || !isPlaying || !dspRef.current) {
        beatSignalRef.current = { isBeat: false, pulse: 0, bass: 0, energy: 0 };
        return;
      }
      // Throttle visual beat updates on mobile & avoid heavy DOM layer scaling while lyrics/mobile active
      if (isMobileViewport && (now - lastBeatTick) < 60) {
        return;
      }
      lastBeatTick = now;
      const { isBeat, pulse, bass, energy } = dspRef.current.detectBeat();
      beatSignalRef.current = (beatPulseOn && !showFull) ? { isBeat, pulse, bass, energy: energy || 0 } : { isBeat: false, pulse: 0, bass: 0, energy: 0 };
      if (beatPulseOn && !showFull && !isMobileViewport) {
        if (scaleOrb1) scaleOrb1(1 + pulse * 0.34);
        if (scaleOrb2) scaleOrb2(1 + (bass || pulse * 0.7) * 0.3);
        if (scaleOrb3) scaleOrb3(1 + ((energy || pulse) * 0.28));
        if (fadeAmbient) fadeAmbient(Math.min(1, 0.56 + pulse * 0.44));
        if (scaleAmbient) scaleAmbient(1 + pulse * 0.06);
        if (scaleAdaptive && theme === "adaptive") scaleAdaptive(1.02 + pulse * 0.08);
        if (scaleGold && theme === "goldfish") scaleGold(1 + pulse * 0.04);
        if (scaleVerd && theme === "verdant") scaleVerd(1 + pulse * 0.04);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, beatPulseOn, showFull, theme]);

  useEffect(() => { localStorage.setItem("simppod_favs", JSON.stringify(favorites)); }, [favorites]);
  useEffect(() => { localStorage.setItem("simppod_playlists", JSON.stringify(localPlaylists)); }, [localPlaylists]);
  useEffect(() => { localStorage.setItem("simppod_pinned", JSON.stringify(pinnedItems)); }, [pinnedItems]);
  useEffect(() => { localStorage.setItem("simppod_albums", JSON.stringify(savedAlbums)); }, [savedAlbums]);

  const sendMlFeedback = useCallback(async (track, eventType, moodOverride = filterMood) => {
    if (!track || track.source === "local") return;
    try {
      const res = await fetch("/api/ml/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ track, eventType, mood: moodOverride }),
      });
      if (res.ok) setMlProfile(await res.json());
    } catch {}
  }, [filterMood]);

  const loadHomeAndMl = useCallback(async (cc = region) => {
    const [mlRes, homeRes, sonRes, folRes] = await Promise.allSettled([
      fetch("/api/ml/profile"),
      fetch("/api/home"),
      fetch(`/api/sonora/charts?limit=12&country=${encodeURIComponent(cc)}`),
      fetch("/api/artists/followed"),
    ]);
    if (mlRes.status === "fulfilled" && mlRes.value.ok) setMlProfile(await mlRes.value.json());
    if (folRes.status === "fulfilled" && folRes.value.ok) setFollowedArtists((await folRes.value.json()).artists || []);
    if (sonRes.status === "fulfilled" && sonRes.value.ok) {
      const sc = (await sonRes.value.json()).tracks || [];
      setSonoraCharts(sc);
      try { localStorage.setItem("simppod_charts_cache_v1", JSON.stringify(sc)); } catch {}
    }
    if (homeRes.status === "fulfilled" && homeRes.value.ok) {
      const d = await homeRes.value.json();
      setHomeData(d);
      setRankedCharts(d.charts || []);
      try { localStorage.setItem("simppod_home_cache_v1", JSON.stringify(d)); } catch {}
    }
    setHomeLoading(false);
  }, [region]);

  const loadSharedPlaylists = useCallback(async (q = sharedFilter) => {
    const [shRes, syRes] = await Promise.allSettled([
      fetch(`/api/playlists/shared?q=${encodeURIComponent(q)}`),
      fetch("/api/playlists/synced"),
    ]);
    if (shRes.status === "fulfilled" && shRes.value.ok) {
      setSharedPlaylists((await shRes.value.json()).playlists || []);
    }
    if (syRes.status === "fulfilled" && syRes.value.ok) {
      setSyncedPlaylists((await syRes.value.json()).playlists || []);
    }
  }, [sharedFilter]);

  const openSharedDetail = useCallback(async (shareId, countPlay = false) => {
    navigateTo("playlists");
    const res = await fetch(`/api/playlists/shared/${encodeURIComponent(shareId)}?play=${countPlay}`);
    if (res.ok) setActivePlaylist({ kind: "shared", data: (await res.json()).playlist });
  }, [navigateTo]);

  const loadOfflineTracks = useCallback(async () => {
    let deviceList = [];
    try { deviceList = JSON.parse(localStorage.getItem("simppod_device_offline_v1") || "[]"); } catch {}
    try {
      const r = await fetch("/api/offline/tracks");
      if (r.ok) {
        const d = await r.json();
        const serverList = d.tracks || [];
        const byKey = new Map();
        for (const t of deviceList) byKey.set(t.videoId || t.title, t);
        for (const t of serverList) byKey.set(t.videoId || t.title, { ...(byKey.get(t.videoId || t.title) || {}), ...t });
        const merged = Array.from(byKey.values());
        if ("caches" in window) {
          try {
            const tCache = await caches.open("simppod-offline-thumbs-v1");
            for (const item of merged) {
              if (!item.videoId) continue;
              const resp = await tCache.match(`/offline-thumb/${encodeURIComponent(item.videoId)}`);
              if (resp) {
                item.thumbnail = URL.createObjectURL(await resp.blob());
              }
            }
          } catch {}
        }
        const bytes = merged.reduce((acc, t) => acc + Number(t.fileSize || 0), 0);
        setOfflineTracks(merged);
        setOfflineBytes(bytes || d.totalBytes || 0);
        return;
      }
    } catch {}
    if ("caches" in window) {
      try {
        const tCache = await caches.open("simppod-offline-thumbs-v1");
        for (const item of deviceList) {
          if (!item.videoId) continue;
          const resp = await tCache.match(`/offline-thumb/${encodeURIComponent(item.videoId)}`);
          if (resp) item.thumbnail = URL.createObjectURL(await resp.blob());
        }
      } catch {}
    }
    setOfflineTracks(deviceList);
    setOfflineBytes(deviceList.reduce((acc, t) => acc + Number(t.fileSize || 0), 0));
  }, []);

  const offlineKey = (tr) => tr?.videoId || `${tr?.title || ""}|${tr?.artist || ""}`;
  const isDownloaded = (tr) => Boolean(tr && offlineTracks.some((x) => (tr.videoId && x.videoId === tr.videoId) || (x.title === tr.title && x.artist === tr.artist)));

  const downloadTrackOffline = useCallback(async (tr) => {
    if (!tr || tr.source === "local") return;
    const key = offlineKey(tr);
    if (downloadingKeys[key]) return;
    setDownloadingKeys((p) => ({ ...p, [key]: true }));
    showToast(`Downloading offline: ${tr.title}`);
    let savedRecord = null;
    try {
      const r = await fetch("/api/offline/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoId: tr.videoId || "",
          title: tr.title || "Unknown Track",
          artist: tr.artist || "Unknown Artist",
          album: tr.album || "",
          duration: tr.duration || "0:00",
          durationSec: tr.durationSec || 0,
          thumbnail: tr.thumbnail || "",
        }),
      });
      if (r.ok) savedRecord = (await r.json()).track;
    } catch {}

    // Store audio in audio cache & cover thumbnail in separate thumbnail cache so offline playback always renders artwork
    const targetVid = savedRecord?.videoId || tr.videoId || "fallback";
    let deviceSize = savedRecord?.fileSize || 0;
    try {
      if ("caches" in window && targetVid !== "fallback") {
        const streamRes = await fetch(`/api/stream/${encodeURIComponent(targetVid)}?title=${encodeURIComponent(tr.title || "")}&artist=${encodeURIComponent(tr.artist || "")}`);
        if (streamRes.ok) {
          const blob = await streamRes.clone().blob();
          if (blob.size > 50000) {
            deviceSize = Math.max(deviceSize, blob.size);
            const cache = await caches.open("simppod-offline-audio-v1");
            await cache.put(`/offline-audio/${encodeURIComponent(targetVid)}`, new Response(blob, {
              headers: { "Content-Type": blob.type || "audio/mp4" },
            }));
          }
        }
        const thumbCandidates = [
          savedRecord?.coverPath ? `/api/offline/cover/${encodeURIComponent(targetVid)}` : "",
          tr.thumbnail?.startsWith("http") ? `/api/artwork-proxy?url=${encodeURIComponent(tr.thumbnail)}` : "",
        ].filter(Boolean);
        for (const tu of thumbCandidates) {
          try {
            const trResp = await fetch(tu);
            if (trResp.ok) {
              const tBlob = await trResp.blob();
              if (tBlob.size > 200) {
                const tCache = await caches.open("simppod-offline-thumbs-v1");
                await tCache.put(`/offline-thumb/${encodeURIComponent(targetVid)}`, new Response(tBlob, {
                  headers: { "Content-Type": tBlob.type || "image/jpeg" },
                }));
                break;
              }
            }
          } catch {}
        }
      }
      if (savedRecord || deviceSize > 50000) {
        const entry = {
          ...(savedRecord || tr),
          videoId: targetVid,
          fileSize: deviceSize,
          deviceCached: deviceSize > 50000,
        };
        const prev = JSON.parse(localStorage.getItem("simppod_device_offline_v1") || "[]").filter((x) => x.videoId !== targetVid);
        localStorage.setItem("simppod_device_offline_v1", JSON.stringify([entry, ...prev]));
        await loadOfflineTracks();
        showToast(`Saved offline: ${tr.title}`);
      } else {
        showToast("Download failed");
      }
    } catch {
      if (savedRecord) {
        await loadOfflineTracks();
        showToast(`Saved offline: ${tr.title}`);
      } else {
        showToast("Download failed");
      }
    } finally {
      setDownloadingKeys((p) => { const n = { ...p }; delete n[key]; return n; });
    }
  }, [downloadingKeys, loadOfflineTracks, showToast]);

  const removeOfflineTrack = useCallback(async (videoId) => {
    if (!videoId) return;
    try { await fetch(`/api/offline/${encodeURIComponent(videoId)}`, { method: "DELETE" }); } catch {}
    try {
      if ("caches" in window) {
        const cache = await caches.open("simppod-offline-audio-v1");
        await cache.delete(`/offline-audio/${encodeURIComponent(videoId)}`);
        const tCache = await caches.open("simppod-offline-thumbs-v1");
        await tCache.delete(`/offline-thumb/${encodeURIComponent(videoId)}`);
      }
      const prev = JSON.parse(localStorage.getItem("simppod_device_offline_v1") || "[]").filter((x) => x.videoId !== videoId);
      localStorage.setItem("simppod_device_offline_v1", JSON.stringify(prev));
    } catch {}
    await loadOfflineTracks();
    showToast("Removed offline song");
  }, [loadOfflineTracks, showToast]);

  const fetchBroadcastRooms = useCallback(async () => {
    try {
      const r = await fetch("/api/broadcast/rooms");
      if (r.ok) setBroadcastRooms((await r.json()).rooms || []);
    } catch {}
  }, []);

  const connectBroadcastRoom = useCallback(async (rawRoomOrUrl, asHost = false) => {
    const { roomId: cleaned, bootstrap } = parseRoomInvite(rawRoomOrUrl);
    if (!cleaned) { showToast("Enter a room code or invite link"); return; }
    if (wsRef.current) { try { wsRef.current.close(); } catch {} wsRef.current = null; }
    localStorage.setItem("simppod_name", listenerName || "Listener");
    setIsRoomHost(asHost);

    let initialSnap = null;
    try {
      const res = await fetch(`/api/broadcast/rooms/${encodeURIComponent(cleaned)}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listenerName: listenerName || "Listener", bootstrap }),
      });
      if (res.ok) initialSnap = (await res.json()).room;
    } catch {}
    if (!initialSnap) {
      showToast("Room not found — check the code or link");
      return;
    }
    setActiveRoom(initialSnap);
    setJoinCodeInput("");
    navigateTo("broadcast");

    try {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const ws = new WebSocket(`${proto}://${location.host}/ws/broadcast/${encodeURIComponent(initialSnap.roomId)}?name=${encodeURIComponent(listenerName || "Listener")}`);
      wsRef.current = ws;
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "room_state" || msg.type === "state_update" || msg.type === "listeners_update") {
            setActiveRoom((prev) => ({
              ...msg.room,
              chat: msg.room?.chat || prev?.chat || [],
            }));
          } else if (msg.type === "chat_message" && msg.message) {
            setActiveRoom((prev) => prev ? { ...prev, chat: [...(prev.chat || []), msg.message] } : prev);
          } else if (msg.type === "room_closed") {
            setActiveRoom(null);
            setIsRoomHost(false);
            fetchBroadcastRooms();
            showToast("Broadcast room closed");
          } else if (msg.type === "reaction") {
            showToast(`${msg.sender} reacted ${msg.emoji}`);
          }
        } catch {}
      };
      ws.onclose = () => { if (wsRef.current === ws) wsRef.current = null; };
    } catch {}
  }, [listenerName, navigateTo, fetchBroadcastRooms, showToast]);

  const leaveBroadcastRoom = useCallback(() => {
    if (wsRef.current) { try { wsRef.current.close(); } catch {} wsRef.current = null; }
    setActiveRoom(null);
    setIsRoomHost(false);
    fetchBroadcastRooms();
  }, [fetchBroadcastRooms]);

  // Keep chat scrolled to latest message
  useEffect(() => {
    if (chatBoxRef.current) chatBoxRef.current.scrollTop = chatBoxRef.current.scrollHeight;
  }, [activeRoom?.chat?.length]);

  // Register Service Worker + AudioContext & Background Playback Keepalive
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    const ensureAudioAwake = () => {
      try {
        if (dspRef.current?.ctx?.state === "suspended") {
          dspRef.current.ctx.resume().catch(() => {});
        }
        if (isPlaying && audioRef.current?.paused && currentTrack) {
          audioRef.current.play().catch(() => {});
        }
      } catch {}
    };
    document.addEventListener("visibilitychange", ensureAudioAwake);
    window.addEventListener("focus", ensureAudioAwake);
    window.addEventListener("pageshow", ensureAudioAwake);
    return () => {
      document.removeEventListener("visibilitychange", ensureAudioAwake);
      window.removeEventListener("focus", ensureAudioAwake);
      window.removeEventListener("pageshow", ensureAudioAwake);
    };
  }, [isPlaying, currentTrack]);

  // Give tactile feedback where supported and a visual pulse on every device.
  useEffect(() => {
    const canVibrate = typeof navigator.vibrate === "function";
    let touching = false;
    let releaseTimer = 0;
    let feedbackTimer = 0;
    let lastPulseAt = 0;
    const positions = new WeakMap();
    const positionOf = (node) => ({ left: node.scrollLeft || 0, top: node.scrollTop || 0 });
    const remember = (node) => { if (node) positions.set(node, positionOf(node)); };
    const onTouchStart = (event) => {
      touching = true;
      window.clearTimeout(releaseTimer);
      const target = event.target?.nodeType === 1 ? event.target : null;
      remember(target?.closest(".am-hscroll, .am-lyrics-scroll, .am-main, .am-sidebar"));
      remember(document.scrollingElement);
    };
    const onTouchEnd = () => {
      window.clearTimeout(releaseTimer);
      releaseTimer = window.setTimeout(() => { touching = false; }, 550);
    };
    const onScroll = (event) => {
      if (!touching || !event.isTrusted) return;
      const node = event.target?.nodeType === 9 ? event.target.scrollingElement : event.target;
      if (!node || typeof node.scrollTop !== "number") return;
      const next = positionOf(node);
      const previous = positions.get(node);
      positions.set(node, next);
      if (!previous || Math.hypot(next.left - previous.left, next.top - previous.top) < 64) return;
      const now = performance.now();
      if (now - lastPulseAt < 150) return;
      lastPulseAt = now;
      const root = document.getElementById("root");
      if (root) {
        root.classList.remove("sp-scroll-feedback");
        void root.offsetWidth;
        root.classList.add("sp-scroll-feedback");
        window.clearTimeout(feedbackTimer);
        feedbackTimer = window.setTimeout(() => root.classList.remove("sp-scroll-feedback"), 190);
      }
      if (canVibrate) {
        try { navigator.vibrate(7); } catch {}
      }
    };
    document.addEventListener("touchstart", onTouchStart, { capture: true, passive: true });
    document.addEventListener("touchend", onTouchEnd, { capture: true, passive: true });
    document.addEventListener("touchcancel", onTouchEnd, { capture: true, passive: true });
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      window.clearTimeout(releaseTimer);
      window.clearTimeout(feedbackTimer);
      document.getElementById("root")?.classList.remove("sp-scroll-feedback");
      document.removeEventListener("touchstart", onTouchStart, true);
      document.removeEventListener("touchend", onTouchEnd, true);
      document.removeEventListener("touchcancel", onTouchEnd, true);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, []);

  useEffect(() => {
    loadHomeAndMl();
    loadOfflineTracks();
    fetchBroadcastRooms();
    fetch("/api/app/info").then((r) => r.ok ? r.json() : null).then((d) => {
      if (d?.version) setAppVersion(d.version);
      if (d?.lanUrls) setLanUrls(d.lanUrls);
    }).catch(() => {});
    fetch("/api/ads/config").then((r) => r.ok ? r.json() : null).then((d) => {
      if (d) setAdsConfig(d);
    }).catch(() => {});
    fetch("/api/app/site-config").then((r) => r.ok ? r.json() : null).then((d) => {
      if (d) setSiteConfig(d);
    }).catch(() => {});
    const checkForUpdates = (manual = false) => {
      fetch("/api/app/update-check").then((r) => r.ok ? r.json() : null).then((d) => {
        if (!d) return;
        setUpdateInfo(d);
        if (d.updateAvailable) {
          const dismissed = localStorage.getItem("simppod_dismissed_update_v1") || "";
          if (manual || dismissed !== d.latestVersion) {
            setUpdateAlertOpen(true);
            showToast(`SimpPod v${d.latestVersion} update available!`);
            if (typeof Notification !== "undefined" && Notification.permission === "granted") {
              try {
                new Notification(`SimpPod v${d.latestVersion} Available`, {
                  body: `You are on v${d.currentVersion}. Tap to download the latest update.`,
                  icon: "/static/assets/favicon-192.png",
                });
              } catch {}
            }
          }
        } else if (manual) {
          showToast(`Up to date (v${d.currentVersion})`);
        }
      }).catch(() => {});
    };
    checkForUpdates(false);
    const updateTimer = setInterval(() => checkForUpdates(false), 1800000);
    fetch("/api/ratings/summary").then((r) => r.ok ? r.json() : null).then((d) => {
      if (d) setRatingSummary(d);
    }).catch(() => {});
    const m = location.pathname.match(/^\/share\/([^/]+)/);
    const sid = m?.[1] || new URLSearchParams(location.search).get("share");
    if (sid) { loadSharedPlaylists(""); openSharedDetail(sid, true); }
    const lm = location.pathname.match(/^\/listen\/([^/]+)/);
    const rid = lm?.[1] || new URLSearchParams(location.search).get("room");
    if (rid) connectBroadcastRoom(location.href, false);
    if (location.pathname.startsWith("/admin") || new URLSearchParams(location.search).get("admin") === "1") {
      navigateTo("admin");
    }
    return () => clearInterval(updateTimer);
  }, [loadHomeAndMl, loadOfflineTracks, fetchBroadcastRooms, loadSharedPlaylists, openSharedDetail, connectBroadcastRoom, navigateTo, showToast]);

  useEffect(() => {
    const hasFilter = filterMood !== "auto" || filterGenre !== "" || filterArtist !== "";
    if (!hasFilter) {
      setFilteredAlbums([]);
      if (!homeData.charts?.length) return;
      fetch("/api/ml/recommend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tracks: homeData.charts, mood: "auto", artistFilter: "", genreFilter: "" }),
      })
        .then((r) => r.json())
        .then((d) => setRankedCharts(d.tracks || homeData.charts))
        .catch(() => {});
      return;
    }

    let cancelled = false;
    setFilterLoading(true);
    const qs = new URLSearchParams({ mood: filterMood, artist: filterArtist, genre: filterGenre });
    fetch(`/api/ml/smart-mix?${qs}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        setRankedCharts(d.tracks || []);
        setFilteredAlbums(d.albums || []);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setFilterLoading(false); });
    return () => { cancelled = true; };
  }, [homeData.charts, filterMood, filterGenre, filterArtist]);

  const playTrack = useCallback(async (track, queueList = null, idx = null) => {
    if (!track || !audioRef.current) return;
    dspRef.current?.ensureGraph();
    setLyricOffset(0);

    if (currentTrack && audioRef.current.duration > 30 && audioRef.current.currentTime > 2 && audioRef.current.currentTime < 25 && !completedLoggedRef.current) {
      sendMlFeedback(currentTrack, "skip");
    }

    const keyOf = (t) => t.videoId || t.deezerId || t.itunesId || t.title;
    if (queueList) {
      setQueue(queueList);
      setQueueIdx(idx ?? queueList.findIndex((t) => keyOf(t) === keyOf(track)));
    } else {
      setQueue((prev) => {
        const found = prev.findIndex((t) => keyOf(t) === keyOf(track));
        if (found >= 0) { setQueueIdx(found); return prev; }
        setQueueIdx(prev.length);
        return [...prev, track];
      });
    }

    const playable = { ...track };
    setCurrentTrack(playable);
    setSponsorSegs([]);
    lastSkippedUuidRef.current = null;
    completedLoggedRef.current = false;

    if (offlineBlobUrlRef.current) {
      try { URL.revokeObjectURL(offlineBlobUrlRef.current); } catch {}
      offlineBlobUrlRef.current = null;
    }
    if (offlineThumbUrlRef.current) {
      try { URL.revokeObjectURL(offlineThumbUrlRef.current); } catch {}
      offlineThumbUrlRef.current = null;
    }

    let src = playable.source === "local" ? playable.objectUrl : "";
    if (playable.videoId && "caches" in window) {
      try {
        const tCache = await caches.open("simppod-offline-thumbs-v1");
        const cachedThumb = await tCache.match(`/offline-thumb/${encodeURIComponent(playable.videoId)}`);
        if (cachedThumb) {
          const tBlobUrl = URL.createObjectURL(await cachedThumb.blob());
          offlineThumbUrlRef.current = tBlobUrl;
          playable.thumbnail = tBlobUrl;
          setCurrentTrack({ ...playable });
        }
      } catch {}
    }
    if (!src && playable.videoId && "caches" in window) {
      try {
        const cache = await caches.open("simppod-offline-audio-v1");
        const cachedResp = await cache.match(`/offline-audio/${encodeURIComponent(playable.videoId)}`);
        if (cachedResp) {
          const blobUrl = URL.createObjectURL(await cachedResp.blob());
          offlineBlobUrlRef.current = blobUrl;
          src = blobUrl;
        }
      } catch {}
    }
    if (!src) {
      const qs = new URLSearchParams({
        title: playable.title || "",
        artist: playable.artist || "",
      });
      if (playable.previewUrl) qs.set("previewUrl", playable.previewUrl);
      if (playable.saavnId) qs.set("saavnId", playable.saavnId);
      const streamId = playable.videoId || "fallback";
      src = `/api/stream/${encodeURIComponent(streamId)}?${qs.toString()}`;
    }
    if (!src) {
      setIsPlaying(false);
      showToast("No playable audio was found for this track.");
      return;
    }

    audioRef.current.src = src;
    audioRef.current.playbackRate = dspRef.current?.state.speed || 1.0;
    try {
      await audioRef.current.play();
      setIsPlaying(true);
      sendMlFeedback(playable, "play");
    } catch (err) {
      if (err?.name === "AbortError") return;
      setIsPlaying(false);
      showToast(err?.name === "NotAllowedError"
        ? "Tap Play again to allow audio playback on this device."
        : "Audio could not start. Check your connection and try another track.");
    }

    if (isRoomHost && activeRoom?.roomId && !syncingRemoteRef.current) {
      const syncPayload = { currentTrack: playable, isPlaying: true, positionSec: 0, queue: queueList || queue };
      if (wsRef.current?.readyState === 1) {
        wsRef.current.send(JSON.stringify({ type: "sync_state", ...syncPayload }));
      } else {
        fetch(`/api/broadcast/rooms/${encodeURIComponent(activeRoom.roomId)}/sync`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(syncPayload),
        }).catch(() => {});
      }
    }

    if (playable.videoId && !playable.videoId.startsWith("local_")) {
      fetch("/api/history", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(playable) }).catch(() => {});
      fetch(`/api/sponsorblock/${encodeURIComponent(playable.videoId)}`).then((r) => r.json()).then((d) => setSponsorSegs(d.segments || [])).catch(() => {});
      if (autoRadio) {
        fetch("/api/radio", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ videoIds: [playable.videoId], limit: 12 }),
        }).then((r) => r.json()).then((d) => {
          setQueue((prev) => {
            const seen = new Set(prev.map((x) => x.videoId).filter(Boolean));
            return [...prev, ...(d.tracks || []).filter((x) => x.videoId && !seen.has(x.videoId))];
          });
        }).catch(() => {});
      }
    }

    const lp = new URLSearchParams({
      title: playable.title || "", artist: playable.artist || "",
      album: playable.album || "", duration: String(playable.durationSec || 0), videoId: playable.videoId || "",
    });
    fetch(`/api/lyrics?${lp}`).then((r) => r.json()).then(setLyrics).catch(() => setLyrics({ synced: false, lines: [], plain: "", source: "none" }));
  }, [currentTrack, autoRadio, sendMlFeedback, isRoomHost, activeRoom?.roomId, queue, showToast]);

  const togglePlay = () => {
    if (!currentTrack || !audioRef.current) return;
    dspRef.current?.ensureGraph();
    const willPlay = audioRef.current.paused;
    if (willPlay) audioRef.current.play().catch(() => {});
    else audioRef.current.pause();
    if (isRoomHost && activeRoom?.roomId) {
      const payload = { currentTrack, isPlaying: willPlay, positionSec: audioRef.current.currentTime || 0 };
      if (wsRef.current?.readyState === 1) {
        wsRef.current.send(JSON.stringify({ type: "sync_state", ...payload }));
      } else {
        fetch(`/api/broadcast/rooms/${encodeURIComponent(activeRoom.roomId)}/sync`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
        }).catch(() => {});
      }
    }
  };

  const playNext = useCallback(async (auto = false) => {
    if (!queue.length) return;
    if (auto && repeat === "one" && audioRef.current) { audioRef.current.currentTime = 0; audioRef.current.play().catch(() => {}); return; }
    let next = queueIdx + 1;
    if (shuffle && queue.length > 1) next = Math.floor(Math.random() * queue.length);
    else if (next >= queue.length) {
      if (repeat === "all") {
        next = 0;
      } else if (auto && (mlProfile.favArtists?.length || followedArtists.length)) {
        try {
          const r = await fetch(`/api/ml/smart-mix?mode=artists&mood=${encodeURIComponent(filterMood)}`);
          if (r.ok) {
            const d = await r.json();
            const seenIds = new Set(queue.map((x) => x.videoId).filter(Boolean));
            const fresh = (d.tracks || []).filter((x) => x.videoId && !seenIds.has(x.videoId));
            if (fresh.length) {
              const mergedQueue = [...queue, ...fresh];
              playTrack(fresh[0], mergedQueue, queue.length);
              return;
            }
          }
        } catch {}
        return;
      } else {
        return;
      }
    }
    playTrack(queue[next], queue, next);
  }, [queue, queueIdx, repeat, shuffle, playTrack, mlProfile.favArtists, followedArtists.length, filterMood]);

  const playPrev = () => {
    if (audioRef.current && audioRef.current.currentTime > 4) { audioRef.current.currentTime = 0; return; }
    if (!queue.length) return;
    const prev = queueIdx > 0 ? queueIdx - 1 : queue.length - 1;
    playTrack(queue[prev], queue, prev);
  };

  const toggleFav = (tr) => {
    const key = tr.videoId || `${tr.source}_${tr.title}_${tr.artist}`;
    setFavorites((prev) => {
      const exists = prev.some((x) => (x.videoId || `${x.source}_${x.title}_${x.artist}`) === key);
      if (exists) return prev.filter((x) => (x.videoId || `${x.source}_${x.title}_${x.artist}`) !== key);
      sendMlFeedback(tr, "favorite");
      return [tr, ...prev];
    });
  };
  const isFav = (tr) => favorites.some((x) => (x.videoId || `${x.source}_${x.title}_${x.artist}`) === (tr?.videoId || `${tr?.source}_${tr?.title}_${tr?.artist}`));

  const togglePin = (item) => {
    setPinnedItems((prev) => prev.some((p) => p.id === item.id) ? prev.filter((p) => p.id !== item.id) : [item, ...prev.slice(0, 7)]);
  };

  const onTimeUpdate = () => {
    if (!audioRef.current) return;
    const cur = audioRef.current.currentTime || 0;
    const dur = audioRef.current.duration || currentTrack?.durationSec || 0;
    setCurTime(cur);
    setDuration(dur);
    if ("mediaSession" in navigator && Number.isFinite(dur) && dur > 0) {
      try {
        navigator.mediaSession.setPositionState({ duration: dur, playbackRate: audioRef.current.playbackRate || 1, position: Math.min(cur, dur) });
      } catch {}
    }
    if (dur > 20 && cur / dur >= 0.7 && !completedLoggedRef.current && currentTrack) {
      completedLoggedRef.current = true;
      sendMlFeedback(currentTrack, "complete");
    }
    if (sbEnabled && sponsorSegs.length) {
      for (const seg of sponsorSegs) {
        if (cur >= seg.start && cur < seg.end - 0.5 && lastSkippedUuidRef.current !== seg.uuid) {
          lastSkippedUuidRef.current = seg.uuid;
          audioRef.current.currentTime = seg.end;
          break;
        }
      }
    }
  };

  const runSearch = async (q, prov = searchProvider) => {
    if (!q.trim()) return;
    navigateTo("search");
    setDrilldown(null);
    const needYtm = prov === "all" || prov === "ytm";
    const needSon = prov === "all" || prov === "apple" || prov === "deezer" || prov === "saavn";
    const [ytm, son] = await Promise.all([
      needYtm ? fetch(`/api/search?q=${encodeURIComponent(q)}`).then((r) => r.json()).catch(() => ({})) : {},
      needSon ? fetch(`/api/sonora/search?q=${encodeURIComponent(q)}`).then((r) => r.json()).catch(() => ({})) : {},
    ]);
    setSearchData({ ytm, son, query: q });
  };

  const playSmartMix = async () => {
    const qs = new URLSearchParams({ mood: filterMood, artist: filterArtist, genre: filterGenre });
    const res = await fetch(`/api/ml/smart-mix?${qs}`);
    if (res.ok) {
      const d = await res.json();
      if (d.tracks?.length) playTrack(d.tracks[0], d.tracks, 0);
    }
  };

  const playFavArtistsMlMix = async (specificArtist = "") => {
    const qs = new URLSearchParams({ mood: filterMood, mode: "artists" });
    if (specificArtist) qs.set("artist", specificArtist);
    try {
      const res = await fetch(`/api/ml/smart-mix?${qs}`);
      if (!res.ok) throw new Error("Failed");
      const d = await res.json();
      if (d.tracks?.length) {
        playTrack(d.tracks[0], d.tracks, 0);
        const label = specificArtist || (d.artistsUsed?.length ? d.artistsUsed.slice(0, 2).join(", ") : "Favorite Artists");
        showToast(`Playing ML Mix: ${label}`);
      } else {
        showToast("Follow or pick favorite artists first");
      }
    } catch {
      showToast("Could not build favorite artist mix");
    }
  };

  const openAlbum = async (browseId) => {
    const d = await (await fetch(`/api/album/${encodeURIComponent(browseId)}`)).json();
    setSavedAlbums((prev) => prev.some((a) => a.browseId === browseId) ? prev : [{ browseId, title: d.title, artist: d.artist, thumbnail: d.thumbnail }, ...prev.slice(0, 19)]);
    setDrilldown({ title: d.title, sub: d.artist, thumb: d.thumbnail, tracks: d.tracks || [] });
    navigateTo("search");
  };

  const playAlbum = async (browseId) => {
    if (!browseId) return;
    try {
      const d = await (await fetch(`/api/album/${encodeURIComponent(browseId)}`)).json();
      if (d.tracks?.length) playTrack(d.tracks[0], d.tracks, 0);
      else showToast("No playable tracks found");
    } catch {
      showToast("Could not load album tracks");
    }
  };

  const isArtistFollowed = useCallback((nameOrCid) => {
    const key = String(nameOrCid || "").trim().toLowerCase();
    if (!key) return false;
    return followedArtists.some((a) => a.name?.toLowerCase() === key || a.channelId?.toLowerCase() === key)
      || (mlProfile.favArtists || []).some((a) => a.toLowerCase() === key);
  }, [followedArtists, mlProfile.favArtists]);

  const toggleFollowArtist = async (artistObj) => {
    const name = (artistObj?.name || artistObj || "").toString().trim();
    const channelId = (artistObj?.channelId || artistObj?.browseId || "").toString().trim();
    if (!name && !channelId) return;
    const currentlyFollowed = isArtistFollowed(name) || (channelId && isArtistFollowed(channelId));
    const url = currentlyFollowed ? "/api/artists/unfollow" : "/api/artists/follow";
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name || channelId,
          channelId,
          thumbnail: artistObj?.thumbnail || "",
          subscribers: artistObj?.subscribers || "",
        }),
      });
      if (r.ok) {
        const d = await r.json();
        setFollowedArtists(d.followedArtists || []);
        if (d.profile) setMlProfile(d.profile);
        setActiveArtist((prev) => prev && (prev.name?.toLowerCase() === name.toLowerCase() || (channelId && prev.channelId === channelId))
          ? { ...prev, followed: !currentlyFollowed }
          : prev);
        showToast(currentlyFollowed ? `Unfollowed ${name}` : `Following ${name} · ML taste updated!`);
      }
    } catch {
      showToast("Could not update artist follow state");
    }
  };

  const openArtist = async (artistInput) => {
    const name = typeof artistInput === "string"
      ? artistInput.split(",")[0].trim()
      : (artistInput?.name || artistInput?.artist || "").split(",")[0].trim();
    const channelId = typeof artistInput === "object"
      ? (artistInput?.channelId || artistInput?.browseId || artistInput?.artistId || "")
      : "";
    if (!name && !channelId) return;
    navigateTo("artists");
    setArtistLoading(true);
    setArtistTab("all");
    try {
      const qs = new URLSearchParams();
      if (name) qs.set("name", name);
      if (channelId) qs.set("channelId", channelId);
      const r = await fetch(`/api/artist-resolve?${qs}`);
      if (r.ok) {
        setActiveArtist(await r.json());
      } else {
        showToast(`Could not load artist ${name}`);
      }
    } catch {
      showToast(`Could not load artist ${name}`);
    } finally {
      setArtistLoading(false);
    }
  };

  const drawEq = useCallback(() => {
    const c = eqCanvasRef.current;
    if (!c || !dspRef.current) return;
    const ctx = c.getContext("2d");
    const w = c.width, h = c.height;
    ctx.clearRect(0, 0, w, h);
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#fa243c";
    const border = getComputedStyle(document.documentElement).getPropertyValue("--border-strong").trim() || "#666";
    ctx.strokeStyle = border; ctx.lineWidth = 1;
    [0.2, 0.5, 0.8].forEach((f) => { ctx.beginPath(); ctx.moveTo(0, h * f); ctx.lineTo(w, h * f); ctx.stroke(); });
    const padX = 34, stepX = (w - padX * 2) / 9;
    const pts = dspRef.current.state.gains.map((db, idx) => ({ x: padX + idx * stepX, y: h / 2 - (db / 15) * (h * 0.4) }));
    ctx.strokeStyle = accent; ctx.lineWidth = 3; ctx.beginPath();
    pts.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.x, p.y);
      else { const prev = pts[i - 1]; ctx.bezierCurveTo((prev.x + p.x) / 2, prev.y, (prev.x + p.x) / 2, p.y, p.x, p.y); }
    });
    ctx.stroke();
    pts.forEach((p) => { ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, Math.PI * 2); ctx.fill(); });
  }, []);

  useEffect(() => { if (view === "dsp") drawEq(); }, [view, theme, drawEq]);

  const plainLines = !lyrics.synced && lyrics.plain
    ? lyrics.plain.split("\n").map((t) => t.trim()).filter(Boolean)
    : [];

  useEffect(() => {
    localStorage.setItem("simppod_trans_lang", transLang);
    const srcLines = lyrics.synced && lyrics.lines?.length
      ? lyrics.lines.map((ln) => ln.text)
      : plainLines;
    if (transLang === "off" || !srcLines.length) {
      setTranslatedLines([]);
      return;
    }
    let cancelled = false;
    fetch("/api/lyrics/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lines: srcLines, targetLang: transLang }),
    })
      .then((r) => r.json())
      .then((d) => { if (!cancelled) setTranslatedLines(d.translations || []); })
      .catch(() => { if (!cancelled) setTranslatedLines([]); });
    return () => { cancelled = true; };
  }, [transLang, lyrics, currentTrack?.videoId]);

  const adjustedTime = curTime + lyricOffset;
  const activeLyricIdx = lyrics.synced && lyrics.lines?.length
    ? lyrics.lines.reduce((acc, ln, i) => (adjustedTime >= ln.time ? i : acc), -1)
    : plainLines.length && duration > 0
    ? Math.min(plainLines.length - 1, Math.floor((Math.max(0, adjustedTime) / duration) * plainLines.length))
    : -1;

  // Media Session API for Lock-Screen, Notification Shade & Background Playback on All Devices
  useEffect(() => {
    if (!("mediaSession" in navigator) || !currentTrack) return;
    const art = currentTrack.thumbnail || "";
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title || "SimpPod",
        artist: currentTrack.artist || "Unknown Artist",
        album: currentTrack.album || "SimpPod",
        artwork: art ? [{ src: art, sizes: "512x512", type: "image/jpeg" }] : [],
      });
      navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
      navigator.mediaSession.setActionHandler("play", () => { dspRef.current?.ensureGraph(); audioRef.current?.play().catch(() => {}); });
      navigator.mediaSession.setActionHandler("pause", () => audioRef.current?.pause());
      navigator.mediaSession.setActionHandler("previoustrack", () => playPrev());
      navigator.mediaSession.setActionHandler("nexttrack", () => playNext(false));
      navigator.mediaSession.setActionHandler("seekto", (d) => { if (audioRef.current && d.seekTime != null) audioRef.current.currentTime = d.seekTime; });
      navigator.mediaSession.setActionHandler("seekbackward", () => { if (audioRef.current) audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - 10); });
      navigator.mediaSession.setActionHandler("seekforward", () => { if (audioRef.current) audioRef.current.currentTime += 10; });
      try {
        window.SimpPodAndroid?.setPlaybackActive?.(
          Boolean(isPlaying && currentTrack),
          String(currentTrack.title || "SimpPod"),
          String(currentTrack.artist || "SimpPod")
        );
      } catch {}
    } catch {}
  }, [currentTrack, isPlaying, playNext]);

  // Listener sync: follow Broadcast room track, play/pause, and timestamp
  useEffect(() => {
    if (!activeRoom || isRoomHost || !activeRoom.currentTrack) return;
    const rTrack = activeRoom.currentTrack;
    const sameTrack = currentTrack?.videoId && rTrack.videoId && currentTrack.videoId === rTrack.videoId;
    if (!sameTrack) {
      syncingRemoteRef.current = true;
      playTrack(rTrack, activeRoom.queue?.length ? activeRoom.queue : [rTrack], 0).finally(() => {
        setTimeout(() => {
          if (audioRef.current && activeRoom.positionSec > 1) audioRef.current.currentTime = activeRoom.positionSec;
          if (!activeRoom.isPlaying) audioRef.current?.pause();
          syncingRemoteRef.current = false;
        }, 450);
      });
    } else if (audioRef.current) {
      if (activeRoom.isPlaying && audioRef.current.paused) audioRef.current.play().catch(() => {});
      else if (!activeRoom.isPlaying && !audioRef.current.paused) audioRef.current.pause();
      if (Math.abs((audioRef.current.currentTime || 0) - (activeRoom.positionSec || 0)) > 2.2) {
        audioRef.current.currentTime = activeRoom.positionSec || 0;
      }
    }
  }, [activeRoom?.currentTrack?.videoId, activeRoom?.isPlaying, activeRoom?.positionSec, isRoomHost]);

  // Periodic HTTP fallback polling when WebSocket is disconnected on mobile/serverless
  useEffect(() => {
    if (!activeRoom?.roomId) return;
    let missCount = 0;
    const timer = setInterval(async () => {
      if (wsRef.current?.readyState === 1) return;
      try {
        const r = await fetch(`/api/broadcast/rooms/${encodeURIComponent(activeRoom.roomId)}`);
        if (r.status === 404) {
          missCount += 1;
          if (isRoomHost && activeRoom) {
            const re = await fetch(`/api/broadcast/rooms/${encodeURIComponent(activeRoom.roomId)}/join`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ listenerName: listenerName || "Host", bootstrap: activeRoom }),
            });
            if (re.ok) { missCount = 0; setActiveRoom((await re.json()).room); return; }
          }
          if (missCount < 3) return;
          setActiveRoom(null);
          setIsRoomHost(false);
          fetchBroadcastRooms();
          showToast("Room closed by host");
          return;
        }
        missCount = 0;
        if (r.ok) setActiveRoom((await r.json()).room);
      } catch {}
    }, 2000);
    return () => clearInterval(timer);
  }, [activeRoom?.roomId, isRoomHost, listenerName, fetchBroadcastRooms, showToast]);

  const activeVerseText = lyrics.synced && activeLyricIdx >= 0
    ? lyrics.lines[activeLyricIdx]?.text
    : plainLines.length && activeLyricIdx >= 0
    ? plainLines[activeLyricIdx]
    : "";

  // Auto-scroll active verse smoothly inside the lyrics container only
  useEffect(() => {
    if (showFull && lyricsBoxRef.current && activeLyricElRef.current) {
      const box = lyricsBoxRef.current;
      const el = activeLyricElRef.current;
      const targetTop = Math.max(0, el.offsetTop - box.clientHeight * 0.42 + el.clientHeight / 2);
      box.scrollTo({ top: targetTop, behavior: "smooth" });
    }
  }, [activeLyricIdx, showFull]);

  const TrackRow = (tr, list, idx) => html`
    <div key=${tr.videoId || tr.itunesId || tr.deezerId || idx} class=${`am-track-row ${currentTrack?.videoId && currentTrack.videoId === tr.videoId ? "playing" : ""}`}>
      <img class="am-track-art" src=${tr.thumbnail || FALLBACK_ART} alt="" onClick=${() => playTrack(tr, list, idx)} />
      <div class="am-track-info">
        <div class="am-track-name" onClick=${() => playTrack(tr, list, idx)}><span>${tr.title}</span></div>
        <div class="am-track-sub">
          <span
            class="am-link-inline"
            title="Open artist albums & solo songs"
            onClick=${(e) => {
              e.stopPropagation();
              if (tr.artist && tr.artist !== "Unknown Artist" && tr.artist !== "Local Audio") {
                openArtist({ name: tr.artist, channelId: tr.artistId || "" });
              }
            }}
          >${tr.artist}</span>${tr.album ? ` · ${tr.album}` : ""}
        </div>
      </div>
      <div class="am-track-acts">
        <span class="mono" style=${{ fontSize: "11px", color: "var(--text-secondary)" }}>${tr.duration || fmtTime(tr.durationSec || 0)}</span>
        ${tr.source !== "local" && html`
          <button
            class="am-icon-btn"
            style=${{ color: isDownloaded(tr) ? "var(--accent)" : undefined }}
            onClick=${() => isDownloaded(tr) ? removeOfflineTrack(tr.videoId) : downloadTrackOffline(tr)}
            title=${isDownloaded(tr) ? "Saved offline (click to remove)" : "Download for offline"}
          >
            <span style=${{ width: "15px", height: "15px", display: "grid", placeItems: "center" }}>
              ${downloadingKeys[offlineKey(tr)] ? "…" : isDownloaded(tr) ? Icon.check : Icon.download}
            </span>
          </button>
        `}
        <button class="am-icon-btn" onClick=${() => setQueue((q) => [...q, tr])} title="Add to Queue">+</button>
        <button class="am-icon-btn" onClick=${() => setAddPlTrack(tr)} title="Save to Playlist">≡</button>
        <${PulseHeart}
          liked=${isFav(tr)}
          showCount=${false}
          size=${15}
          pillColor="transparent"
          idleColor="var(--text-secondary)"
          likedColor="var(--accent)"
          onChange=${() => toggleFav(tr)}
          label="Favorite"
        />
      </div>
    </div>
  `;

  return html`
    <${ClickSpark} sparkColor=${adaptivePalette[0]} sparkCount=${7} sparkRadius=${18} sparkSize=${10}>
      <audio
        ref=${audioRef}
        crossOrigin="anonymous"
        preload="auto"
        onPlay=${() => setIsPlaying(true)}
        onPause=${() => setIsPlaying(false)}
        onError=${() => {
          const mediaError = audioRef.current?.error;
          if (!mediaError || !currentTrack) return;
          setIsPlaying(false);
          showToast(`Audio stream failed (error ${mediaError.code}). Try another track.`);
        }}
        onEnded=${() => playNext(true)}
        onTimeUpdate=${onTimeUpdate}
      />

      <!-- Live Animated Mesh, React Bits Shaders & Video Backdrop -->
      <div class="mesh-backdrop" aria-hidden="true">
        ${activeCustomTheme?.mediaUrl && (
          activeCustomTheme.mediaType === "video"
            ? html`<video class=${`custom-theme-bg ${activeCustomTheme.lightText === false ? "is-light" : ""}`} src=${activeCustomTheme.mediaUrl} autoplay muted loop playsInline />`
            : html`<img class=${`custom-theme-bg ${activeCustomTheme.lightText === false ? "is-light" : ""}`} src=${activeCustomTheme.mediaUrl} alt="" />`
        )}
        <video ref=${goldfishVidRef} class="theme-video-bg theme-video-goldfish" src=${theme === "goldfish" ? "/videos/theme-goldfish.mp4" : undefined} muted loop playsInline preload="none" />
        <video ref=${verdantVidRef} class="theme-video-bg theme-video-verdant" src=${theme === "verdant" ? "/videos/theme-verdant.mp4" : undefined} muted loop playsInline preload="none" />
        <div class="theme-video-scrim"></div>
        <div ref=${adaptiveBgRef} class="adaptive-art-bg" style=${{ backgroundImage: currentTrack?.thumbnail ? `url('${currentTrack.thumbnail}')` : "none" }}></div>
        ${!showFull && (theme === "adaptive" || activeCustomTheme?.shader === "aurora") && html`
          <${Aurora}
            colorStops=${[activeCustomTheme?.accent || adaptivePalette[0], adaptivePalette[1], adaptivePalette[2] || "#38bdf8"]}
            amplitude=${0.95}
            blend=${0.62}
            height=${0.55}
            glow=${0.7}
            layers=${2}
            speed=${0.85}
            opacity=${0.82}
            beatSignalRef=${beatSignalRef}
          />
        `}
        ${!showFull && (theme === "ascii" || activeCustomTheme?.shader === "ascii") && html`
          <${GradientASCII}
            colors=${[activeCustomTheme?.accent || adaptivePalette[0], "#f6f8ff", adaptivePalette[1], "#38bdf8"]}
            shape="horizon"
            characters=" .:-=+*#%@"
            cellSize=${16}
            density=${0.84}
            glyphOpacity=${0.86}
            glow=${0.28}
            flicker=${0.22}
            flow=${0.55}
            speed=${0.9}
            gradientOpacity=${0.78}
            coverUrl=${currentTrack?.thumbnail || ""}
            beatSignalRef=${beatSignalRef}
          />
        `}
        ${!showFull && (theme === "rays" || activeCustomTheme?.shader === "rays") && html`
          <${LightRays}
            raysOrigin="top-center"
            raysColor=${activeCustomTheme?.accent || adaptivePalette[0]}
            raysSpeed=${isMobileViewport ? 0.65 : 1.0}
            lightSpread=${0.62}
            rayLength=${2.8}
            rayDensity=${isMobileViewport ? 0.7 : 1.15}
            glow=${isLowPowerDevice ? 0.4 : 0.7}
            haze=${isLowPowerDevice ? 0.18 : 0.32}
            pulsating=${!isLowPowerDevice}
            followMouse=${!isMobileViewport}
            mouseInfluence=${isMobileViewport ? 0 : 0.14}
            maxDevicePixelRatio=${isMobileViewport ? 0.8 : 2}
            beatSignalRef=${beatSignalRef}
          />
        `}
        <div ref=${ambientRef} class="ambient-lighting"></div>
        <div ref=${orb1Ref} class="mesh-orb mesh-orb-1"></div>
        <div ref=${orb2Ref} class="mesh-orb mesh-orb-2"></div>
        <div ref=${orb3Ref} class="mesh-orb mesh-orb-3"></div>
      </div>

      <div class="am-shell" style=${{ gridTemplateColumns: sidebarOpen ? "var(--sidebar-w) 1fr" : "1fr" }}>
        <!-- Minimal Left Sidebar (matches Sonora screenshot) -->
        ${sidebarOpen && html`
          <aside class="am-sidebar">
            <div class="am-sidebar-top">
              <div class="am-history-btns">
                <button class="am-subtle-icon" onClick=${() => setSidebarOpen(false)} title="Toggle Sidebar">${Icon.sidebar}</button>
                <button class="am-subtle-icon" onClick=${goBack} disabled=${histIdx === 0} title="Back">${Icon.back}</button>
                <button class="am-subtle-icon" onClick=${goFwd} disabled=${histIdx >= viewHistory.length - 1} title="Forward">${Icon.fwd}</button>
                <button class="am-subtle-icon" onClick=${loadHomeAndMl} title="Refresh">${Icon.refresh}</button>
              </div>
            </div>

            <div class="am-nav-list">
              <button class=${`am-nav-item ${view === "home" ? "active" : ""}`} onClick=${() => navigateTo("home")}>${Icon.home}<span>${t.home}</span></button>
              <button class=${`am-nav-item ${view === "search" ? "active" : ""}`} onClick=${() => navigateTo("search")}>${Icon.search}<span>${t.search}</span></button>
              <button class=${`am-nav-item ${view === "recents" ? "active" : ""}`} onClick=${() => { navigateTo("recents"); fetch("/api/replay-mix").then((r) => r.json()).then((d) => setReplayMix(d.tracks || [])); }}>${Icon.recents}<span>${t.recents}</span></button>
              <button class=${`am-nav-item ${view === "broadcast" ? "active" : ""}`} onClick=${() => { navigateTo("broadcast"); fetchBroadcastRooms(); }}>${Icon.broadcast}<span>Broadcast</span></button>
            </div>

            <div>
              <div class="am-nav-label">${t.library}</div>
              <div class="am-nav-list">
                <button class=${`am-nav-item ${view === "songs" ? "active" : ""}`} onClick=${() => navigateTo("songs")}>${Icon.songs}<span>${t.songs}</span></button>
                <button class=${`am-nav-item ${view === "albums" ? "active" : ""}`} onClick=${() => navigateTo("albums")}>${Icon.albums}<span>${t.albums}</span></button>
                <button class=${`am-nav-item ${view === "artists" ? "active" : ""}`} onClick=${() => navigateTo("artists")}>${Icon.artists}<span>${t.artists}</span></button>
                <button class=${`am-nav-item ${view === "playlists" ? "active" : ""}`} onClick=${() => { navigateTo("playlists"); loadSharedPlaylists(); }}>${Icon.playlists}<span>${t.playlists}</span></button>
              </div>
            </div>

            <div class="am-pinned-box">
              <button class="am-nav-item" style=${{ padding: "4px 8px", fontSize: "11.5px", color: "var(--text-tertiary)" }} onClick=${() => setPinnedOpen((p) => !p)}>
                <span>${pinnedOpen ? "⌄" : "›"} ${t.pinned}</span>
              </button>
              ${pinnedOpen && (pinnedItems.length
                ? html`<div class="am-nav-list">${pinnedItems.map((p) => html`
                    <button key=${p.id} class="am-nav-item" onClick=${() => p.shareId ? openSharedDetail(p.shareId, true) : playTrack(p)}>${p.title}</button>
                  `)}</div>`
                : html`<div class="am-pinned-empty">${Icon.pin}<span>Nothing here</span></div>`)}
            </div>

            <div class="am-nav-list" style=${{ borderTop: "1px solid var(--border)", paddingTop: "8px" }}>
              <button class=${`am-nav-item ${view === "dsp" ? "active" : ""}`} onClick=${() => navigateTo("dsp")}>${Icon.eq}<span>Equalizer & ML</span></button>
              <button class="am-nav-item" onClick=${() => setShowGuide(true)}><span>Welcome Guide</span></button>
              <button class="am-nav-item" onClick=${() => setAboutModalOpen(true)}><span>About App</span></button>
            </div>
          </aside>
        `}

        <!-- Main Workspace -->
        <main ref=${mainRef} class="am-main">
          <!-- Minimal Top-Right Controls (+ Native Mobile Brand Header) -->
          <div class="am-top-corner" style=${{ position: "relative" }}>
            <div class="sp-mob-brand" onClick=${() => navigateTo("home")}>
              <img src="/static/assets/favicon-64.png" alt="SimpPod" />
              <span>SimpPod</span>
            </div>
            ${!sidebarOpen && html`<button class="am-subtle-icon" style=${{ marginRight: "auto" }} onClick=${() => setSidebarOpen(true)} title="Show Sidebar">${Icon.sidebar}</button>`}
            ${Boolean(window.SimpPodAndroid?.openServerConfig) && html`
              <button class="am-btn am-btn-sm" onClick=${() => window.SimpPodAndroid.openServerConfig()} title="Connect PC / Server URL">Server</button>
            `}
            ${updateInfo?.updateAvailable && html`
              <button
                class="am-btn am-btn-sm am-btn-accent"
                title="View & download latest update"
                onClick=${() => setUpdateAlertOpen(true)}
              >
                Update v${updateInfo.latestVersion}
              </button>
            `}
            <button class="am-btn am-btn-sm" onClick=${() => setThemeMenuOpen((o) => !o)} title="Appearance & Region">
              ${allThemes.find((t) => t.id === theme)?.label || "Rays"}
            </button>
            <${StarBorder}
              onClick=${playSmartMix}
              radius=${999}
              thickness=${1.5}
              color=${adaptivePalette[0]}
              backgroundColor="var(--accent)"
              textColor="#ffffff"
              borderColor="rgba(255,255,255,0.22)"
              speed={0.5}
              hover="lap"
            >
              <${ShinyText} text=${t.smartMix} color="#ffffff" shineColor="#ffd6dc" speed=${2.4} />
            </${StarBorder}>

            ${themeMenuOpen && html`
              <div class="am-modal" style=${{ position: "absolute", top: "38px", right: "0", width: "264px", padding: "14px", zIndex: "60" }}>
                <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                  <div class="am-nav-label" style=${{ paddingLeft: "2px", marginBottom: "0" }}>Live Themes</div>
                  <button class="am-btn am-btn-sm" onClick=${() => {
                    setCustomThemeModal({ name: "", accent: "#fa243c", bgColor: "#09090d", lightText: true, shader: "none", mediaUrl: "", mediaType: "image" });
                    setThemeMenuOpen(false);
                  }}>+ Custom</button>
                </div>
                <div class="am-theme-grid" style=${{ marginBottom: "10px" }}>
                  ${allThemes.map((th) => html`
                    <button key=${th.id} class=${`am-theme-btn ${theme === th.id ? "active" : ""}`} onClick=${() => { setTheme(th.id); setThemeMenuOpen(false); }}>
                      <span class="am-theme-dot" style=${{ background: th.dot || th.accent || "#fa243c" }}></span>
                      <span style=${{ flex: "1", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "left" }}>${th.label}</span>
                      ${th.isCustom && html`
                        <span
                          title="Delete custom theme"
                          style=${{ opacity: "0.7", padding: "0 3px" }}
                          onClick=${(e) => {
                            e.stopPropagation();
                            setCustomThemes((prev) => prev.filter((c) => c.id !== th.id));
                            if (theme === th.id) setTheme("adaptive");
                          }}
                        >×</span>
                      `}
                    </button>
                  `)}
                </div>
                <div style=${{ display: "flex", flexDirection: "column", gap: "7px", fontSize: "12px", marginBottom: "10px" }}>
                  <label style=${{ display: "flex", gap: "8px", alignItems: "center" }}>
                    <input type="checkbox" checked=${beatPulseOn} onChange=${(e) => { setBeatPulseOn(e.target.checked); localStorage.setItem("simppod_beat_pulse", JSON.stringify(e.target.checked)); }} />
                    <span>React to music beats</span>
                  </label>
                </div>
                <div style=${{ display: "grid", gridTemplateColumns: "1fr auto", gap: "6px", borderTop: "1px solid var(--border)", paddingTop: "10px" }}>
                  <select class="am-btn am-btn-sm" value=${region} onChange=${(e) => { const cc = e.target.value; setRegion(cc); localStorage.setItem("simppod_region", cc); loadHomeAndMl(cc); }} title="Region">
                    ${REGIONS.map((r) => html`<option key=${r.code} value=${r.code}>${r.label}</option>`)}
                  </select>
                  <select class="am-btn am-btn-sm" value=${lang} onChange=${(e) => { const l = e.target.value; setLang(l); localStorage.setItem("simppod_lang", l); }} title="Language">
                    <option value="en">EN</option>
                    <option value="ja">日本語</option>
                    <option value="hi">हिन्दी</option>
                    <option value="es">ES</option>
                  </select>
                </div>
                <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "1px solid var(--border)", paddingTop: "8px", marginTop: "8px", fontSize: "11px", color: "var(--text-secondary)", gap: "6px", flexWrap: "wrap" }}>
                  <span>v${appVersion}</span>
                  <button class="am-btn am-btn-sm" onClick=${() => { setAboutModalOpen(true); setThemeMenuOpen(false); }}>About</button>
                  <a class="am-btn am-btn-sm" href="/download" target="_blank" rel="noopener">Get Apps</a>
                  ${Boolean(window.SimpPodAndroid?.openServerConfig) && html`
                    <button class="am-btn am-btn-sm" onClick=${() => window.SimpPodAndroid.openServerConfig()}>Server URL</button>
                  `}
                  <button class="am-btn am-btn-sm" onClick=${async () => {
                    const r = await fetch("/api/app/update-check");
                    const d = await r.json();
                    setUpdateInfo(d);
                    if (d.updateAvailable) {
                      setUpdateAlertOpen(true);
                      setThemeMenuOpen(false);
                      showToast(`Update v${d.latestVersion} ready`);
                    } else {
                      showToast(`Up to date (v${d.currentVersion})`);
                    }
                  }}>Check Updates</button>
                </div>
              </div>
            `}
          </div>

          ${siteConfig?.announcementEnabled && siteConfig?.announcementText && !noticeDismissed && html`
            <div class="am-banner" style=${{ padding: "10px 14px", marginBottom: "14px", borderColor: "var(--accent)" }}>
              <div style=${{ fontSize: "13px", fontWeight: "600" }}>${siteConfig.announcementText}</div>
              <button class="am-btn am-btn-sm" onClick=${() => setNoticeDismissed(true)}>Dismiss</button>
            </div>
          `}

          ${["songs", "albums", "artists", "playlists", "recents", "dsp"].includes(view) && html`
            <div class="sp-mob-subtabs">
              ${[
                ["songs", t.songs],
                ["albums", t.albums],
                ["artists", t.artists],
                ["playlists", t.playlists],
                ["recents", t.recents],
                ["dsp", "Equalizer"],
              ].map(([id, label]) => html`
                <button
                  key=${id}
                  class=${`am-chip ${view === id ? "active" : ""}`}
                  onClick=${() => {
                    navigateTo(id);
                    if (id === "playlists") loadSharedPlaylists();
                    if (id === "recents") fetch("/api/replay-mix").then((r) => r.json()).then((d) => setReplayMix(d.tracks || [])).catch(() => {});
                  }}
                >${label}</button>
              `)}
            </div>
          `}

          <!-- HOME (Minimal layout: Quick picks + Horizontal Shelves) -->
          ${view === "home" && html`
            <div>
              <div class="am-shelf-head" style=${{ marginTop: "4px" }}>
                <h2 class="am-shelf-title">${t.quickPicks}</h2>
                <div class="chips-row">
                  ${(filterMood !== "auto" || filterGenre || filterArtist) && html`
                    <button class="am-chip active" onClick=${() => { setFilterMood("auto"); setFilterGenre(""); setFilterArtist(""); }}>
                      ${[filterMood !== "auto" ? filterMood : "", filterGenre, filterArtist].filter(Boolean).join(" · ")} ✕
                    </button>
                  `}
                  <button class=${`am-chip ${filtersOpen ? "active" : ""}`} onClick=${() => setFiltersOpen((f) => !f)}>
                    Filter ${filtersOpen ? "▴" : "▾"}
                  </button>
                </div>
              </div>

              ${filtersOpen && html`
                <div style=${{ marginBottom: "14px", display: "flex", flexDirection: "column", gap: "8px", padding: "10px 12px", borderRadius: "12px", background: "var(--surface)", border: "1px solid var(--border)" }}>
                  <div style=${{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
                    <${JellyRadio}
                      size="sm"
                      items=${(mlProfile.availableMoods || ["auto", "chill", "focus", "energy"]).map((m) => ({ value: m, label: m === "auto" ? "Auto" : m }))}
                      value=${filterMood}
                      onChange=${(val) => setFilterMood(val)}
                      ariaLabel="Mood Filter"
                    />
                    <button class="am-chip" onClick=${() => setShowGuide(true)}>Edit Taste</button>
                  </div>
                  ${mlProfile.favGenres?.length ? html`
                    <${JellyRadio}
                      size="sm"
                      items=${[{ value: "", label: "All Genres" }, ...mlProfile.favGenres.map((g) => ({ value: g, label: g }))]}
                      value=${filterGenre}
                      onChange=${(val) => setFilterGenre(val)}
                      ariaLabel="Genre Filter"
                    />
                  ` : null}
                  ${mlProfile.favArtists?.length ? html`
                    <${JellyRadio}
                      size="sm"
                      items=${[{ value: "", label: "All Artists" }, ...mlProfile.favArtists.map((a) => ({ value: a, label: a }))]}
                      value=${filterArtist}
                      onChange=${(val) => setFilterArtist(val)}
                      ariaLabel="Artist Filter"
                    />
                  ` : null}
                </div>
              `}

              ${filterLoading ? html`
                <div class="am-hscroll" style=${{ marginBottom: "8px" }}>${[0, 1, 2, 3, 4, 5].map((n) => html`<div key=${n} class="sp-skel-card"></div>`)}</div>
              ` : rankedCharts.length ? html`
                <div class="am-hscroll" style=${{ marginBottom: "8px" }}>
                  ${rankedCharts.slice(0, 14).map((tr, i) => html`
                    <button key=${tr.videoId || i} class="am-card" onClick=${() => playTrack(tr, rankedCharts, i)}>
                      <div class="am-cover-box"><img src=${tr.thumbnail || FALLBACK_ART} alt=${tr.title || "Track cover"} loading="lazy" decoding="async" /><span class="am-card-play">▶</span></div>
                      <div class="am-card-title">${tr.title}</div>
                      <div class="am-card-sub">${tr.artist}</div>
                    </button>
                  `)}
                </div>
              ` : homeLoading ? html`
                <div class="am-hscroll" style=${{ marginBottom: "8px" }}>${[0, 1, 2, 3, 4, 5, 6].map((n) => html`<div key=${n} class="sp-skel-card"></div>`)}</div>
              ` : html`<div class="am-empty-picks">No matches yet — try another filter or Play Smart Mix.</div>`}

              ${filteredAlbums.length > 0 && html`
                <${ShelfRow}
                  title=${`Albums for ${[filterArtist, filterGenre, filterMood !== "auto" ? filterMood : ""].filter(Boolean).join(" · ")}`}
                  items=${filteredAlbums.map((a) => ({ ...a, kind: "album" }))}
                  onItemClick=${(al) => openAlbum(al.browseId)}
                />
              `}

              ${(filterMood === "auto" && !filterGenre && !filterArtist) && html`
                <div>
                  ${sonoraCharts.length > 0 && html`
                    <${ShelfRow}
                      title=${t.topHits}
                      items=${sonoraCharts}
                      onItemClick=${(tr, i) => playTrack(tr, sonoraCharts, i)}
                    />
                  `}

                  ${(homeData.shelves || []).map((shelf) => html`
                    <${ShelfRow}
                      key=${shelf.title}
                      title=${shelf.title}
                      items=${shelf.items}
                      onItemClick=${async (item) => {
                        if (item.kind === "track") playTrack(item);
                        else if (item.kind === "album") openAlbum(item.browseId);
                        else {
                          const pl = await (await fetch(`/api/yt-playlist/${encodeURIComponent(item.playlistId || item.browseId)}`)).json();
                          setDrilldown({ title: pl.title, sub: pl.author, thumb: pl.thumbnail, tracks: pl.tracks || [] });
                          navigateTo("search");
                        }
                      }}
                    />
                  `)}
                </div>
              `}
            </div>
          `}

          <!-- SEARCH / BROWSE (exact match to screenshot 1: top search bar + Search btn + 4-col Browse tiles) -->
          ${view === "search" && html`
            <div>
              <div class="am-top-search" style=${{ maxWidth: "100%", marginBottom: "20px" }}>
                <form class="am-search-input-wrap" onSubmit=${(e) => { e.preventDefault(); runSearch(searchQuery); }}>
                  <span style=${{ color: "var(--text-tertiary)", display: "grid", width: "14px" }}>${Icon.search}</span>
                  <input
                    type="search"
                    placeholder=${t.searchPlaceholder}
                    value=${searchQuery}
                    onInput=${(e) => setSearchQuery(e.target.value)}
                  />
                </form>
                <button class="am-btn am-btn-sm" onClick=${() => runSearch(searchQuery)}>Search</button>
              </div>
              ${drilldown && html`
                <div class="am-banner" style=${{ flexDirection: "column", alignItems: "stretch" }}>
                  <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                    <div style=${{ display: "flex", gap: "12px", alignItems: "center" }}>
                      <img src=${drilldown.thumb || FALLBACK_ART} style=${{ width: "60px", height: "60px", borderRadius: "8px", objectFit: "cover" }} />
                      <div><strong style=${{ fontSize: "17px" }}>${drilldown.title}</strong><div class="am-section-sub">${drilldown.sub}</div></div>
                    </div>
                    <div style=${{ display: "flex", gap: "8px" }}>
                      <button class="am-btn am-btn-accent am-btn-sm" onClick=${() => drilldown.tracks?.length && playTrack(drilldown.tracks[0], drilldown.tracks, 0)}>Play All</button>
                      ${drilldown.sub && html`<button class="am-btn am-btn-sm" onClick=${() => openArtist({ name: drilldown.sub })}>Artist</button>`}
                      <button class="am-btn am-btn-sm" onClick=${() => setShareModal({ title: drilldown.title || "Shared Mix", tracks: drilldown.tracks || [] })}>Share</button>
                      <button class="am-btn am-btn-sm" onClick=${() => setDrilldown(null)}>Close</button>
                    </div>
                  </div>
                  <div class="am-tracks">${(drilldown.tracks || []).map((tr, i) => TrackRow(tr, drilldown.tracks, i))}</div>
                </div>
              `}

              ${searchData ? html`
                <div>
                  <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", flexWrap: "wrap", gap: "8px" }}>
                    <${JellyRadio}
                      size="sm"
                      items=${[
                        { value: "all", label: "All" },
                        { value: "ytm", label: "YouTube Music" },
                        { value: "saavn", label: "JioSaavn" },
                        { value: "apple", label: "Apple Catalog" },
                        { value: "deezer", label: "Deezer" },
                      ]}
                      value=${searchProvider}
                      onChange=${(id) => { setSearchProvider(id); runSearch(searchQuery, id); }}
                      ariaLabel="Search Provider"
                    />
                    <button class="am-btn am-btn-sm" onClick=${() => setSearchData(null)}>Back to Browse</button>
                  </div>
                  ${searchData.ytm?.tracks?.length ? html`<div class="am-section-head"><h2 class="am-section-title">Songs & Videos</h2></div><div class="am-tracks">${searchData.ytm.tracks.slice(0, 14).map((tr, i) => TrackRow(tr, searchData.ytm.tracks, i))}</div>` : null}
                  ${(searchProvider === "all" || searchProvider === "saavn") && searchData.son?.saavn?.length ? html`<div class="am-section-head"><h2 class="am-section-title">JioSaavn Catalog</h2></div><div class="am-tracks">${searchData.son.saavn.slice(0, 10).map((tr, i) => TrackRow(tr, searchData.son.saavn, i))}</div>` : null}
                  ${(searchProvider === "all" || searchProvider === "apple") && searchData.son?.apple?.length ? html`<div class="am-section-head"><h2 class="am-section-title">Apple Catalog</h2></div><div class="am-tracks">${searchData.son.apple.slice(0, 10).map((tr, i) => TrackRow(tr, searchData.son.apple, i))}</div>` : null}
                  ${(searchProvider === "all" || searchProvider === "deezer") && searchData.son?.deezer?.tracks?.length ? html`<div class="am-section-head"><h2 class="am-section-title">Deezer</h2></div><div class="am-tracks">${searchData.son.deezer.tracks.slice(0, 10).map((tr, i) => TrackRow(tr, searchData.son.deezer.tracks, i))}</div>` : null}
                  ${searchData.ytm?.artists?.length ? html`
                    <div class="am-section-head"><h2 class="am-section-title">Artists</h2></div>
                    <div class="am-hscroll" style=${{ marginBottom: "10px" }}>
                      ${searchData.ytm.artists.slice(0, 10).map((ar) => {
                        const followed = isArtistFollowed(ar.name) || isArtistFollowed(ar.browseId);
                        return html`
                          <div key=${ar.browseId || ar.name} class="am-card" style=${{ cursor: "pointer" }} onClick=${() => openArtist(ar)}>
                            <div class="am-cover-box is-round">
                              <img src=${ar.thumbnail || FALLBACK_ART} alt=${ar.name} />
                              <span class="am-card-play" onClick=${(e) => { e.stopPropagation(); playFavArtistsMlMix(ar.name); }}>▶</span>
                            </div>
                            <div class="am-card-title">${ar.name}</div>
                            <div class="am-card-sub">${ar.subscribers || "Artist"}</div>
                            <button
                              class=${`am-chip ${followed ? "active" : ""}`}
                              style=${{ width: "fit-content", fontSize: "10.5px" }}
                              onClick=${(e) => { e.stopPropagation(); toggleFollowArtist(ar); }}
                            >${followed ? "Following ✓" : "+ Follow"}</button>
                          </div>
                        `;
                      })}
                    </div>
                  ` : null}
                  ${searchData.ytm?.albums?.length ? html`
                    <div class="am-section-head"><h2 class="am-section-title">Albums</h2></div>
                    <div class="am-grid">${searchData.ytm.albums.slice(0, 10).map((al) => html`
                      <button key=${al.browseId} class="am-card" onClick=${() => openAlbum(al.browseId)}>
                        <div class="am-cover-box"><img src=${al.thumbnail || FALLBACK_ART} alt="" /></div>
                        <div class="am-card-title">${al.title}</div>
                        <div class="am-card-sub">${al.artist}</div>
                      </button>
                    `)}</div>
                  ` : null}
                </div>
              ` : html`
                <div>
                  <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
                    <div style=${{ fontSize: "13px", fontWeight: "600", color: "var(--text-secondary)" }}>Browse</div>
                    ${moodLoading && html`<span class="mono" style=${{ fontSize: "11px", color: "var(--accent)" }}>Loading ${moodLoading}...</span>`}
                  </div>
                  <div class="browse-tile-grid">
                    ${(homeData.moods || []).map((m) => html`
                      <button
                        key=${m.title}
                        class=${`browse-tile ${moodPlaylists?.title === m.title ? "active" : ""}`}
                        onClick=${async () => {
                          setMoodLoading(m.title);
                          try {
                            const r = await fetch(`/api/moods?params=${encodeURIComponent(m.params || "")}&title=${encodeURIComponent(m.title || "")}`);
                            if (!r.ok) throw new Error("Failed to load category");
                            const d = await r.json();
                            setMoodPlaylists({ title: m.title, items: d.items || [], tracks: d.tracks || [] });
                            setTimeout(() => moodResultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
                          } catch {
                            showToast(`Could not load ${m.title}`);
                          } finally {
                            setMoodLoading("");
                          }
                        }}
                      >
                        <span class="browse-tile-thumb">${Icon.songs}</span>
                        <span>${m.title}</span>
                      </button>
                    `)}
                  </div>
                  ${moodPlaylists && html`
                    <div ref=${moodResultsRef} style=${{ marginTop: "22px" }}>
                      <div class="am-section-head">
                        <h2 class="am-section-title">${moodPlaylists.title}</h2>
                        <div style=${{ display: "flex", gap: "8px" }}>
                          ${moodPlaylists.tracks?.length > 0 && html`
                            <button class="am-btn am-btn-accent am-btn-sm" onClick=${() => playTrack(moodPlaylists.tracks[0], moodPlaylists.tracks, 0)}>Play All</button>
                          `}
                          <button class="am-btn am-btn-sm" onClick=${() => setMoodPlaylists(null)}>Close</button>
                        </div>
                      </div>
                      ${moodPlaylists.tracks?.length > 0 && html`
                        <div class="am-tracks" style=${{ marginBottom: "18px" }}>
                          ${moodPlaylists.tracks.slice(0, 10).map((tr, i) => TrackRow(tr, moodPlaylists.tracks, i))}
                        </div>
                      `}
                      ${moodPlaylists.items?.length > 0 ? html`
                        <div class="am-grid">
                          ${moodPlaylists.items.map((it) => html`
                            <button key=${it.playlistId} class="am-card" onClick=${async () => {
                              try {
                                const res = await fetch(`/api/yt-playlist/${encodeURIComponent(it.playlistId)}`);
                                if (!res.ok) throw new Error("Playlist unavailable");
                                const pl = await res.json();
                                setDrilldown({ title: pl.title, sub: pl.author, thumb: pl.thumbnail, tracks: pl.tracks || [] });
                              } catch {
                                showToast(`Could not open ${it.title}`);
                              }
                            }}>
                              <div class="am-cover-box"><img src=${it.thumbnail || FALLBACK_ART} alt="" /></div>
                              <div class="am-card-title">${it.title}</div>
                              <div class="am-card-sub">${it.subtitle}</div>
                            </button>
                          `)}
                        </div>
                      ` : (!moodPlaylists.tracks?.length && html`<div style=${{ fontSize: "13px", color: "var(--text-secondary)" }}>No tracks found for this filter.</div>`)}
                    </div>
                  `}
                </div>
              `}
            </div>
          `}

          <!-- RECENTS -->
          ${view === "recents" && html`
            <div>
              <div class="am-topbar">
                <h1 class="am-page-title">Recents</h1>
                ${replayMix.length > 0 && html`
                  <button class="am-btn am-btn-sm" onClick=${async () => {
                    const r = await fetch("/api/history", { method: "DELETE" });
                    if (r.ok) { setReplayMix([]); showToast("Recents cleared"); }
                  }}>Clear Recents</button>
                `}
              </div>
              <div class="am-tracks">
                ${replayMix.length ? replayMix.map((tr, i) => TrackRow(tr, replayMix, i)) : html`<div style=${{ color: "var(--text-secondary)", fontSize: "13px" }}>Songs you play will show up here.</div>`}
              </div>
            </div>
          `}

          <!-- SONGS (Favorites + Local Audio) -->
          ${view === "songs" && html`
            <div>
              <div class="am-topbar">
                <h1 class="am-page-title">Songs</h1>
                <label class="am-btn am-btn-sm">
                  + Import Local Audio
                  <input type="file" accept="audio/*" multiple hidden onChange=${(e) => {
                    const added = Array.from(e.target.files || []).map((f) => ({
                      videoId: `local_${f.name}_${f.size}`, title: f.name.replace(/\.[^.]+$/, ""),
                      artist: "Local Audio", album: "Device", duration: "", durationSec: 0, thumbnail: "",
                      source: "local", objectUrl: URL.createObjectURL(f),
                    }));
                    if (added.length) { setLocalTracks((prev) => [...prev, ...added]); if (!currentTrack) playTrack(added[0], added, 0); }
                  }} />
                </label>
              </div>
              <div class="am-section-head">
                <h2 class="am-section-title">Offline Downloads (${offlineTracks.length} · ${(offlineBytes / (1024 * 1024)).toFixed(1)} MB)</h2>
                ${offlineTracks.length > 0 && html`
                  <button class="am-btn am-btn-sm am-btn-accent" onClick=${() => playTrack(offlineTracks[0], offlineTracks, 0)}>Play Offline</button>
                `}
              </div>
              <div class="am-tracks">
                ${offlineTracks.length
                  ? offlineTracks.map((tr, i) => TrackRow(tr, offlineTracks, i))
                  : html`<div style=${{ color: "var(--text-secondary)", fontSize: "13px", padding: "6px 0" }}>Click the download icon on any song to play it offline without internet.</div>`}
              </div>
              <div class="am-section-head"><h2 class="am-section-title">Favorites (${favorites.length})</h2></div>
              <div class="am-tracks">${favorites.map((tr, i) => TrackRow(tr, favorites, i))}</div>
              ${localTracks.length ? html`<div class="am-section-head"><h2 class="am-section-title">Local Files (${localTracks.length})</h2></div><div class="am-tracks">${localTracks.map((tr, i) => TrackRow(tr, localTracks, i))}</div>` : null}
            </div>
          `}

          <!-- ALBUMS -->
          ${view === "albums" && html`
            <div>
              <h1 class="am-page-title" style=${{ marginBottom: "16px" }}>Albums</h1>
              <div class="am-grid">
                ${savedAlbums.length
                  ? savedAlbums.map((al) => html`
                      <button key=${al.browseId} class="am-card" onClick=${() => openAlbum(al.browseId)}>
                        <div class="am-cover-box"><img src=${al.thumbnail || FALLBACK_ART} alt="" /></div>
                        <div class="am-card-title">${al.title}</div>
                        <div class="am-card-sub">${al.artist}</div>
                      </button>
                    `)
                  : html`<div style=${{ color: "var(--text-secondary)", fontSize: "13px" }}>Open any album from Search to keep it here.</div>`}
              </div>
            </div>
          `}

          <!-- ARTISTS -->
          ${view === "artists" && (() => {
            const followedMap = new Map();
            followedArtists.forEach((fa) => followedMap.set(fa.name.toLowerCase(), fa));
            (mlProfile.favArtists || []).forEach((name) => {
              if (!followedMap.has(name.toLowerCase())) {
                followedMap.set(name.toLowerCase(), { name, channelId: "", thumbnail: "", subscribers: "Favorite Artist" });
              }
            });
            const artistCards = Array.from(followedMap.values());
            const showSoloList = artistTab === "solo" ? (activeArtist?.soloSongs || activeArtist?.songs || []) : (activeArtist?.songs || []);
            return html`
              <div>
                <div class="am-topbar">
                  <h1 class="am-page-title">Artists</h1>
                  <div style=${{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                    <button class="am-btn am-btn-accent am-btn-sm" onClick=${() => playFavArtistsMlMix("")}>▶ Play Fav Artists ML Mix</button>
                    <button class="am-btn am-btn-sm" onClick=${() => setShowGuide(true)}>+ Edit Taste</button>
                  </div>
                </div>

                ${artistCards.length > 0 ? html`
                  <div class="am-section-head" style=${{ marginTop: "6px" }}>
                    <h2 class="am-section-title">Followed & Favorite Artists (${artistCards.length})</h2>
                    <span class="am-section-sub">ML trained on your artists</span>
                  </div>
                  <div class="am-hscroll" style=${{ marginBottom: "18px" }}>
                    ${artistCards.map((ar) => {
                      const isSel = activeArtist?.name?.toLowerCase() === ar.name.toLowerCase();
                      const fol = isArtistFollowed(ar.name) || (ar.channelId && isArtistFollowed(ar.channelId));
                      return html`
                        <div key=${ar.channelId || ar.name} class="am-card" style=${{ cursor: "pointer" }} onClick=${() => openArtist(ar)}>
                          <div class="am-cover-box is-round" style=${{ border: isSel ? "2px solid var(--accent)" : undefined }}>
                            <img src=${ar.thumbnail || FALLBACK_ART} alt=${ar.name} />
                            <span class="am-card-play" onClick=${(e) => { e.stopPropagation(); playFavArtistsMlMix(ar.name); }}>▶</span>
                          </div>
                          <div class="am-card-title">${ar.name}</div>
                          <div style=${{ display: "flex", gap: "4px", alignItems: "center" }}>
                            <button
                              class=${`am-chip ${fol ? "active" : ""}`}
                              style=${{ fontSize: "10.5px" }}
                              onClick=${(e) => { e.stopPropagation(); toggleFollowArtist(ar); }}
                            >${fol ? "Following" : "+ Follow"}</button>
                          </div>
                        </div>
                      `;
                    })}
                  </div>
                ` : html`
                  <div class="am-banner" style=${{ marginBottom: "18px" }}>
                    <div>
                      <strong>No Followed Artists Yet</strong>
                      <div class="am-section-sub">Search any artist or click an artist's name on any song to open their Albums & Solo Songs, follow them, and train ML recommendations.</div>
                    </div>
                    <button class="am-btn am-btn-accent am-btn-sm" onClick=${() => setShowGuide(true)}>Pick Artists</button>
                  </div>
                `}

                ${artistLoading && html`<div class="am-empty-picks">Loading artist albums & solo songs…</div>`}

                ${!artistLoading && activeArtist && html`
                  <div>
                    <div class="sp-artist-hero">
                      <img class="sp-artist-hero-img" src=${activeArtist.thumbnail || FALLBACK_ART} alt=${activeArtist.name} />
                      <div class="sp-artist-hero-meta">
                        <h2 class="sp-artist-hero-name">${activeArtist.name}</h2>
                        <div class="am-section-sub">
                          ${[activeArtist.subscribers, `${(activeArtist.albums || []).length} albums`, `${(activeArtist.singles || []).length} singles`, `${(activeArtist.soloSongs || []).length} solo songs`].filter(Boolean).join(" · ")}
                        </div>
                        <div class="sp-artist-hero-actions">
                          <button
                            class=${`am-btn am-btn-sm ${(activeArtist.followed || isArtistFollowed(activeArtist.name)) ? "am-btn-accent" : ""}`}
                            onClick=${() => toggleFollowArtist(activeArtist)}
                          >${(activeArtist.followed || isArtistFollowed(activeArtist.name)) ? "Following ✓" : "+ Follow Artist"}</button>
                          ${showSoloList.length > 0 && html`
                            <button class="am-btn am-btn-sm am-btn-accent" onClick=${() => playTrack(showSoloList[0], showSoloList, 0)}>▶ Play Songs</button>
                          `}
                          <button class="am-btn am-btn-sm" onClick=${() => playFavArtistsMlMix(activeArtist.name)}>✦ Play ML Artist Mix</button>
                        </div>
                      </div>
                    </div>

                    <div class="chips-row" style=${{ marginBottom: "14px" }}>
                      <button class=${`am-chip ${artistTab === "all" ? "active" : ""}`} onClick=${() => setArtistTab("all")}>All</button>
                      <button class=${`am-chip ${artistTab === "solo" ? "active" : ""}`} onClick=${() => setArtistTab("solo")}>
                        Solo Songs & Singles (${(activeArtist.soloSongs || []).length + (activeArtist.singles || []).length})
                      </button>
                      <button class=${`am-chip ${artistTab === "albums" ? "active" : ""}`} onClick=${() => setArtistTab("albums")}>
                        Albums (${(activeArtist.albums || []).length})
                      </button>
                    </div>

                    ${(artistTab === "all" || artistTab === "solo") && showSoloList.length > 0 && html`
                      <div>
                        <div class="am-section-head">
                          <h2 class="am-section-title">${artistTab === "solo" ? `Solo Songs (${showSoloList.length})` : `Top & Solo Songs`}</h2>
                          <button class="am-btn am-btn-sm" onClick=${() => playTrack(showSoloList[0], showSoloList, 0)}>Play All</button>
                        </div>
                        <div class="am-tracks">${showSoloList.map((tr, i) => TrackRow(tr, showSoloList, i))}</div>
                      </div>
                    `}

                    ${(artistTab === "all" || artistTab === "solo") && (activeArtist.singles || []).length > 0 && html`
                      <div>
                        <div class="am-section-head">
                          <h2 class="am-section-title">Singles & Solo Releases</h2>
                          <span class="am-section-sub">${activeArtist.singles.length} releases</span>
                        </div>
                        <div class="am-grid">
                          ${activeArtist.singles.map((sg) => html`
                            <div key=${sg.browseId || sg.title} class="am-card" style=${{ cursor: "pointer" }} onClick=${() => sg.browseId && openAlbum(sg.browseId)}>
                              <div class="am-cover-box">
                                <img src=${sg.thumbnail || FALLBACK_ART} alt=${sg.title} />
                                <span class="am-card-play" onClick=${(e) => { e.stopPropagation(); playAlbum(sg.browseId); }}>▶</span>
                              </div>
                              <div class="am-card-title">${sg.title}</div>
                              <div class="am-card-sub">${sg.year || "Single"}</div>
                            </div>
                          `)}
                        </div>
                      </div>
                    `}

                    ${(artistTab === "all" || artistTab === "albums") && (activeArtist.albums || []).length > 0 && html`
                      <div>
                        <div class="am-section-head">
                          <h2 class="am-section-title">Albums</h2>
                          <span class="am-section-sub">${activeArtist.albums.length} albums</span>
                        </div>
                        <div class="am-grid">
                          ${activeArtist.albums.map((al) => html`
                            <div key=${al.browseId || al.title} class="am-card" style=${{ cursor: "pointer" }} onClick=${() => al.browseId && openAlbum(al.browseId)}>
                              <div class="am-cover-box">
                                <img src=${al.thumbnail || FALLBACK_ART} alt=${al.title} />
                                <span class="am-card-play" onClick=${(e) => { e.stopPropagation(); playAlbum(al.browseId); }}>▶</span>
                              </div>
                              <div class="am-card-title">${al.title}</div>
                              <div class="am-card-sub">${al.year || "Album"}</div>
                            </div>
                          `)}
                        </div>
                      </div>
                    `}
                  </div>
                `}
              </div>
            `;
          })()}

          <!-- PLAYLISTS (Open Sharing + Personal) -->
          ${view === "playlists" && html`
            <div>
              <div class="am-topbar">
                <h1 class="am-page-title">Playlists</h1>
                <div style=${{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  <button class="am-btn am-btn-sm" onClick=${() => { const n = prompt("Playlist name:"); if (n?.trim()) setLocalPlaylists((p) => [{ id: `pl_${Date.now()}`, name: n.trim(), tracks: [] }, ...p]); }}>+ New</button>
                  <button class="am-btn am-btn-sm am-btn-accent" onClick=${() => setAccountModalOpen(true)}>Connect Accounts</button>
                  <button class="am-btn am-btn-sm" onClick=${() => setSyncModalOpen(true)}>Sync URL</button>
                  <button class="am-btn am-btn-sm" onClick=${() => setBackupModalOpen(true)}>Import Backup</button>
                  <button class="am-btn am-btn-sm" onClick=${async () => {
                    const passphrase = prompt("Optional encryption password (leave blank for vault-key encryption):") || "";
                    try {
                      const r = await fetch("/api/vault/export-encrypted", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ playlists: localPlaylists, passphrase }),
                      });
                      if (!r.ok) throw new Error("Export failed");
                      const d = await r.json();
                      const blob = new Blob([d.bundle], { type: "text/plain;charset=utf-8" });
                      const a = document.createElement("a");
                      a.href = URL.createObjectURL(blob);
                      a.download = d.filename || "simppod-library-encrypted.enc";
                      a.click();
                      showToast(`Exported encrypted backup (${d.cipher})`);
                    } catch {
                      showToast("Could not export encrypted backup");
                    }
                  }}>Export Encrypted</button>
                  <button class="am-btn am-btn-sm" onClick=${() => setShareModal({ title: "My Mix", tracks: queue.length ? queue : favorites })}>Share Playlist</button>
                </div>
              </div>

              ${syncedPlaylists.length > 0 && html`
                <div>
                  <div class="am-section-head">
                    <h2 class="am-section-title">Synced Spotify & YouTube Playlists</h2>
                    <span class="am-section-sub">Auto-synced in background</span>
                  </div>
                  <div class="am-grid">
                    ${syncedPlaylists.map((pl) => html`
                      <div key=${pl.syncId} class="am-card">
                        <div class="am-cover-box" style=${{ cursor: "pointer" }} onClick=${() => setActivePlaylist({ kind: "synced", data: pl })}>
                          <img src=${pl.coverUrl || FALLBACK_ART} alt="" />
                          <span class="am-card-play" onClick=${(e) => { e.stopPropagation(); pl.tracks?.length && playTrack(pl.tracks[0], pl.tracks, 0); }}>▶</span>
                        </div>
                        <div class="am-card-title">${pl.title}</div>
                        <div class="am-card-sub">${pl.provider.toUpperCase()} · ${pl.trackCount} tracks</div>
                        <div style=${{ display: "flex", gap: "6px", marginTop: "2px" }}>
                          <button class="am-btn am-btn-sm" onClick=${async () => {
                            const r = await fetch(`/api/playlists/synced/${encodeURIComponent(pl.syncId)}/refresh`, { method: "POST" });
                            if (r.ok) { await loadSharedPlaylists(""); showToast("Synced latest tracks"); }
                          }}>Sync Now</button>
                          <button class="am-btn am-btn-sm" onClick=${() => setShareModal({ title: pl.title, tracks: pl.tracks })}>Share</button>
                        </div>
                      </div>
                    `)}
                  </div>
                </div>
              `}

              <div class="am-section-head">
                <h2 class="am-section-title">Open Community Playlists</h2>
                <input class="am-input" style=${{ maxWidth: "220px", height: "30px" }} placeholder="Filter..." value=${sharedFilter} onInput=${(e) => { setSharedFilter(e.target.value); loadSharedPlaylists(e.target.value); }} />
              </div>
              <div class="am-grid">
                ${sharedPlaylists.map((pl) => html`
                  <button key=${pl.shareId} class="am-card" onClick=${() => openSharedDetail(pl.shareId, true)}>
                    <div class="am-cover-box"><img src=${pl.coverUrl || FALLBACK_ART} alt="" /><span class="am-card-play" onClick=${(e) => { e.stopPropagation(); pl.tracks?.length && playTrack(pl.tracks[0], pl.tracks, 0); }}>▶</span></div>
                    <div class="am-card-title">${pl.title}</div>
                    <div class="am-card-sub">by ${pl.author} · ${pl.trackCount} tracks</div>
                  </button>
                `)}
              </div>

              <div class="am-section-head"><h2 class="am-section-title">Your Playlists</h2></div>
              <div class="am-grid">
                ${localPlaylists.map((pl) => html`
                  <div key=${pl.id} class="am-card">
                    <div class="am-cover-box" style=${{ cursor: "pointer" }} onClick=${() => setActivePlaylist({ kind: "local", data: pl })}><img src=${pl.tracks?.[0]?.thumbnail || FALLBACK_ART} alt="" /></div>
                    <div class="am-card-title">${pl.name}</div>
                    <div style=${{ display: "flex", gap: "6px" }}>
                      <button class="am-btn am-btn-sm" onClick=${() => setActivePlaylist({ kind: "local", data: pl })}>Open</button>
                      <button class="am-btn am-btn-sm am-btn-accent" onClick=${() => setShareModal({ title: pl.name, tracks: pl.tracks })}>Share</button>
                    </div>
                  </div>
                `)}
              </div>

              ${activePlaylist && html`
                <div class="am-banner" style=${{ marginTop: "20px", flexDirection: "column", alignItems: "stretch" }}>
                  <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
                    <div><strong style=${{ fontSize: "17px" }}>${activePlaylist.data.title || activePlaylist.data.name}</strong><div class="am-section-sub">${activePlaylist.data.tracks.length} tracks</div></div>
                    <div style=${{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      <button class="am-btn am-btn-accent am-btn-sm" onClick=${() => activePlaylist.data.tracks?.length && playTrack(activePlaylist.data.tracks[0], activePlaylist.data.tracks, 0)}>Play All</button>
                      <button class="am-btn am-btn-sm" onClick=${async () => {
                        const list = (activePlaylist.data.tracks || []).slice(0, 25);
                        for (const tr of list) {
                          if (!isDownloaded(tr)) await downloadTrackOffline(tr);
                        }
                      }}>Download All Offline</button>
                      ${activePlaylist.kind === "shared" ? html`
                        <button class="am-btn am-btn-sm" onClick=${() => { const u = `${location.origin}/share/${activePlaylist.data.shareId}`; navigator.clipboard?.writeText(u); showToast("Copied open playlist link"); }}>Copy Link</button>
                        <button class="am-btn am-btn-sm" onClick=${() => { togglePin({ id: activePlaylist.data.shareId, shareId: activePlaylist.data.shareId, title: activePlaylist.data.title }); showToast("Updated Pinned"); }}>Pin</button>
                        <button class="am-btn am-btn-sm" onClick=${async () => { if (!currentTrack) { showToast("Play a song first"); return; } await fetch(`/api/playlists/shared/${activePlaylist.data.shareId}/append`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(currentTrack) }); openSharedDetail(activePlaylist.data.shareId, false); showToast("Added song to shared playlist"); }}>+ Add Current Song</button>
                      ` : html`
                        <button class="am-btn am-btn-sm" onClick=${() => setShareModal({ title: activePlaylist.data.title || activePlaylist.data.name, tracks: activePlaylist.data.tracks || [] })}>Share Playlist</button>
                      `}
                    </div>
                  </div>
                  <div class="am-tracks">${activePlaylist.data.tracks.map((tr, i) => TrackRow(tr, activePlaylist.data.tracks, i))}</div>
                </div>
              `}
            </div>
          `}

          <!-- BROADCAST (Simple Listen Together + Live Chat) -->
          ${view === "broadcast" && html`
            <div>
              <div class="am-topbar">
                <h1 class="am-page-title">Broadcast</h1>
                <div style=${{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <input
                    class="am-input"
                    style=${{ width: "145px", height: "32px" }}
                    value=${listenerName}
                    onInput=${(e) => { setListenerName(e.target.value); localStorage.setItem("simppod_name", e.target.value); }}
                    placeholder="Your name"
                  />
                  ${!activeRoom && html`<button class="am-btn am-btn-sm" onClick=${fetchBroadcastRooms}>Refresh</button>`}
                </div>
              </div>

              ${!activeRoom ? html`
                <div class="bc-grid">
                  <div class="bc-card">
                    <strong>Start a Listening Room</strong>
                    <input
                      class="am-input"
                      value=${roomTitleInput}
                      onInput=${(e) => setRoomTitleInput(e.target.value)}
                      placeholder="Room name (e.g. Chill Vibes)"
                    />
                    <button class="am-btn am-btn-accent" onClick=${async () => {
                      const r = await fetch("/api/broadcast/rooms", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          title: roomTitleInput.trim() || "Listening Room",
                          hostName: listenerName || "Host",
                          currentTrack,
                          isPlaying,
                          positionSec: curTime,
                          queue,
                        }),
                      });
                      if (r.ok) {
                        const room = (await r.json()).room;
                        await connectBroadcastRoom(room.roomId, true);
                        showToast(`Room ${room.roomId} started`);
                      }
                    }}>Start Broadcast</button>

                    <form style=${{ borderTop: "1px solid var(--border)", paddingTop: "12px", marginTop: "4px", display: "flex", gap: "8px" }} onSubmit=${(e) => { e.preventDefault(); connectBroadcastRoom(joinCodeInput, false); }}>
                      <input
                        class="am-input"
                        value=${joinCodeInput}
                        onInput=${(e) => setJoinCodeInput(e.target.value)}
                        placeholder="Paste room code or link"
                      />
                      <button class="am-btn am-btn-accent" type="submit">Join Room</button>
                    </form>
                  </div>

                  <div class="bc-card">
                    <strong>Live Rooms (${broadcastRooms.length})</strong>
                    ${broadcastRooms.length ? html`
                      <div style=${{ display: "flex", flexDirection: "column", gap: "8px" }}>
                        ${broadcastRooms.map((rm) => html`
                          <div key=${rm.roomId} class="bc-room-row">
                            <img src=${rm.currentTrack?.thumbnail || FALLBACK_ART} alt="" style=${{ width: "42px", height: "42px", borderRadius: "8px", objectFit: "cover" }} />
                            <div style=${{ flex: "1", minWidth: "0" }}>
                              <div style=${{ fontWeight: "600", fontSize: "13.5px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>${rm.title}</div>
                              <div style=${{ fontSize: "11.5px", color: "var(--text-secondary)" }}>${rm.hostName} · ${(rm.listeners || []).length} listening · ${rm.roomId}</div>
                            </div>
                            <button class="am-btn am-btn-sm am-btn-accent" onClick=${() => connectBroadcastRoom(rm.roomId, false)}>Join</button>
                            <button class="am-btn am-btn-sm" title="Delete broadcast" onClick=${async () => {
                              await fetch(`/api/broadcast/rooms/${encodeURIComponent(rm.roomId)}`, { method: "DELETE" });
                              fetchBroadcastRooms();
                              showToast("Broadcast deleted");
                            }}>Delete</button>
                          </div>
                        `)}
                      </div>
                    ` : html`<div style=${{ fontSize: "13px", color: "var(--text-secondary)", padding: "12px 0" }}>No active rooms right now.</div>`}
                    <${BroadcastAdSlot} placement="lobby" adsConfig=${adsConfig} />
                  </div>
                </div>
              ` : html`
                <div class="bc-grid">
                  <div class="bc-card">
                    <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <div>
                        <div style=${{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <span class="bc-live-dot"></span>
                          <strong style=${{ fontSize: "16px" }}>${activeRoom.title}</strong>
                        </div>
                        <div class="am-section-sub">Code: <span class="mono">${activeRoom.roomId}</span> · ${(activeRoom.listeners || []).length} listening</div>
                      </div>
                      <div style=${{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                        <button class="am-btn am-btn-sm" onClick=${async () => {
                          const isLocalHost = ["localhost", "127.0.0.1", "0.0.0.0"].includes(location.hostname);
                          const base = (isLocalHost && lanUrls[0]) ? lanUrls[0].replace(/\/player$/, "") : location.origin;
                          const rTok = encodeRoomShare(activeRoom);
                          const inviteUrl = `${base}/listen/${encodeURIComponent(activeRoom.roomId)}${rTok ? `?r=${encodeURIComponent(rTok)}` : ""}`;
                          const ok = await copyTextSafe(inviteUrl);
                          showToast(ok ? "Invite link copied" : `Invite: ${activeRoom.roomId}`);
                        }}>Copy Link</button>
                        <button class="am-btn am-btn-sm" onClick=${leaveBroadcastRoom}>Leave Room</button>
                        <button class="am-btn am-btn-sm" style=${{ color: "var(--accent)", borderColor: "var(--accent)" }} onClick=${async () => {
                          const rid = activeRoom.roomId;
                          await fetch(`/api/broadcast/rooms/${encodeURIComponent(rid)}`, { method: "DELETE" });
                          leaveBroadcastRoom();
                          showToast("Room deleted");
                        }}>Delete Room</button>
                      </div>
                    </div>

                    ${activeRoom.currentTrack ? html`
                      <div class="bc-room-row">
                        <img src=${activeRoom.currentTrack.thumbnail || FALLBACK_ART} alt="" style=${{ width: "56px", height: "56px", borderRadius: "10px", objectFit: "cover" }} />
                        <div style=${{ flex: "1", minWidth: "0" }}>
                          <div style=${{ fontWeight: "700", fontSize: "14.5px" }}>${activeRoom.currentTrack.title}</div>
                          <div style=${{ fontSize: "12px", color: "var(--text-secondary)" }}>${activeRoom.currentTrack.artist}</div>
                          <div class="mono" style=${{ fontSize: "11px", color: "var(--accent)", marginTop: "2px" }}>
                            ${activeRoom.isPlaying ? "Playing" : "Paused"} · ${fmtTime(activeRoom.positionSec || 0)}
                          </div>
                        </div>
                        ${!isRoomHost && html`
                          <button class="am-btn am-btn-sm am-btn-accent" onClick=${() => {
                            dspRef.current?.ensureGraph();
                            playTrack(activeRoom.currentTrack, activeRoom.queue?.length ? activeRoom.queue : [activeRoom.currentTrack], 0);
                          }}>Sync</button>
                        `}
                      </div>
                    ` : html`<div style=${{ fontSize: "13px", color: "var(--text-secondary)", padding: "8px 0" }}>
                      ${isRoomHost ? "Play any song to share it with the room." : "Waiting for host to play a song..."}
                    </div>`}

                    <div style=${{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                      ${(activeRoom.listeners || []).map((l, idx) => html`<span key=${l?.id || idx} class="am-chip">${typeof l === "string" ? l : (l?.name || "Listener")}</span>`)}
                    </div>
                  </div>

                  <div class="bc-card">
                    <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <strong>Chat</strong>
                      <div style=${{ display: "flex", gap: "4px" }}>
                        ${["🔥", "❤️", "🎧"].map((em) => html`
                          <button key=${em} class="am-btn am-btn-sm" onClick=${async () => {
                            if (wsRef.current?.readyState === 1) {
                              wsRef.current.send(JSON.stringify({ type: "reaction", emoji: em }));
                            } else {
                              const r = await fetch(`/api/broadcast/rooms/${encodeURIComponent(activeRoom.roomId)}/chat`, {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ sender: listenerName || "Listener", text: em }),
                              });
                              if (r.ok) {
                                const msg = (await r.json()).message;
                                setActiveRoom((prev) => prev ? { ...prev, chat: [...(prev.chat || []), msg] } : prev);
                              }
                            }
                          }}>${em}</button>
                        `)}
                      </div>
                    </div>

                    <div ref=${chatBoxRef} class="bc-chat-msgs">
                      ${(activeRoom.chat || []).length ? (activeRoom.chat || []).map((m, idx) => html`
                        <div key=${m.id || idx} class=${`bc-msg ${(m.isSystem || m.system) ? "sys" : ""}`}>
                          ${(m.isSystem || m.system) ? m.text : html`<strong>${m.sender}: </strong><span>${m.text}</span>`}
                        </div>
                      `) : html`<div style=${{ fontSize: "12.5px", color: "var(--text-secondary)" }}>No messages yet. Say hi!</div>`}
                    </div>

                    <form style=${{ display: "flex", gap: "8px" }} onSubmit=${async (e) => {
                      e.preventDefault();
                      const txt = chatInput.trim();
                      if (!txt) return;
                      setChatInput("");
                      if (wsRef.current?.readyState === 1) {
                        wsRef.current.send(JSON.stringify({ type: "chat", text: txt }));
                      } else {
                        const r = await fetch(`/api/broadcast/rooms/${encodeURIComponent(activeRoom.roomId)}/chat`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ sender: listenerName || "Listener", text: txt }),
                        });
                        if (r.ok) {
                          const msg = (await r.json()).message;
                          setActiveRoom((prev) => prev ? { ...prev, chat: [...(prev.chat || []), msg] } : prev);
                        }
                      }
                    }}>
                      <input class="am-input" value=${chatInput} onInput=${(e) => setChatInput(e.target.value)} placeholder="Message..." />
                      <button class="am-btn am-btn-accent" type="submit">Send</button>
                    </form>
                    <${BroadcastAdSlot} placement="chat" adsConfig=${adsConfig} />
                  </div>
                </div>
              `}
            </div>
          `}

          <!-- EQUALIZER & STUDIO AUDIO DSP -->
          ${view === "dsp" && html`
            <div>
              <div class="am-topbar" style=${{ marginBottom: "16px" }}>
                <h1 class="am-page-title">Studio Audio DSP</h1>
                <${JellyRadio}
                  size="sm"
                  items=${[
                    { value: "slowed-reverb", label: "Slowed + Reverb" },
                    { value: "nightcore", label: "Nightcore" },
                    { value: "8d-concert", label: "8D Concert" },
                    { value: "wide-stage", label: "Wide Stage" },
                    { value: "studio-reset", label: "Reset" },
                  ]}
                  value=${activeScene}
                  onChange=${(id) => {
                    setActiveScene(id);
                    dspRef.current?.ensureGraph();
                    dspRef.current?.applyScene(id);
                    drawEq();
                    setDspTick((n) => n + 1);
                    showToast(`Applied: ${id}`);
                  }}
                  ariaLabel="DSP Scenes"
                />
              </div>

              <div class="am-banner" style=${{ flexDirection: "column", alignItems: "stretch" }}>
                <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                  <strong>10-Band Parametric EQ</strong>
                  <${JellyRadio}
                    size="sm"
                    items=${["flat", "bass", "vocal", "treble", "club"].map((p) => ({ value: p, label: p }))}
                    value=${activeEqPreset}
                    onChange=${(p) => {
                      setActiveEqPreset(p);
                      dspRef.current?.ensureGraph();
                      dspRef.current?.applyPreset(p);
                      drawEq();
                      setDspTick((n) => n + 1);
                    }}
                    ariaLabel="EQ Presets"
                  />
                </div>
                <canvas ref=${eqCanvasRef} class="eq-canvas" width="820" height="180"
                  onPointerDown=${(e) => {
                    dspRef.current?.ensureGraph();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const x = (e.clientX - rect.left) * (820 / rect.width);
                    const y = (e.clientY - rect.top) * (180 / rect.height);
                    const padX = 34, stepX = (820 - padX * 2) / 9;
                    let best = 0, minD = Infinity;
                    for (let i = 0; i < 10; i++) { const d = Math.abs(x - (padX + i * stepX)); if (d < minD) { minD = d; best = i; } }
                    draggingBandRef.current = best;
                    dspRef.current?.setBandGain(best, (((90 - y) / 72) * 15).toFixed(1));
                    drawEq();
                  }}
                  onPointerMove=${(e) => {
                    if (e.buttons !== 1 || draggingBandRef.current < 0) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    dspRef.current?.setBandGain(draggingBandRef.current, (((90 - (e.clientY - rect.top) * (180 / rect.height)) / 72) * 15).toFixed(1));
                    drawEq();
                  }}
                  onPointerUp=${() => { draggingBandRef.current = -1; }}
                />
                <div class="eq-labels">${EQ_LABELS.map((l) => html`<span key=${l}>${l}</span>`)}</div>
              </div>

              <!-- Tone + Spatial Effects Grid -->
              <div style=${{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "14px" }}>
                <div class="am-banner" style=${{ flexDirection: "column", alignItems: "stretch", marginBottom: "0" }}>
                  <strong>Tone & Stereo</strong>
                  <label class="mono" style=${{ fontSize: "11px" }}>Preamp: ${(dspRef.current?.state.preampDb || 0).toFixed(1)} dB
                    <input type="range" min="-12" max="12" step="0.5" value=${dspRef.current?.state.preampDb || 0} style=${{ width: "100%" }}
                      onInput=${(e) => { dspRef.current?.ensureGraph(); dspRef.current.state.preampDb = Number(e.target.value); syncDspUi(); }} />
                  </label>
                  <label class="mono" style=${{ fontSize: "11px" }}>Bass Boost: +${(dspRef.current?.state.bassDb || 0).toFixed(1)} dB
                    <input type="range" min="0" max="15" step="0.5" value=${dspRef.current?.state.bassDb || 0} style=${{ width: "100%" }}
                      onInput=${(e) => { dspRef.current?.ensureGraph(); dspRef.current.state.bassDb = Number(e.target.value); syncDspUi(); }} />
                  </label>
                  <label class="mono" style=${{ fontSize: "11px" }}>Treble Tone: ${(dspRef.current?.state.trebleDb || 0).toFixed(1)} dB
                    <input type="range" min="-6" max="12" step="0.5" value=${dspRef.current?.state.trebleDb || 0} style=${{ width: "100%" }}
                      onInput=${(e) => { dspRef.current?.ensureGraph(); dspRef.current.state.trebleDb = Number(e.target.value); syncDspUi(); }} />
                  </label>
                  <label class="mono" style=${{ fontSize: "11px" }}>Stereo Expand: ${Math.round((dspRef.current?.state.stereoWidth ?? 1.0) * 100)}%
                    <input type="range" min="0.5" max="1.8" step="0.05" value=${dspRef.current?.state.stereoWidth ?? 1.0} style=${{ width: "100%" }}
                      onInput=${(e) => { dspRef.current?.ensureGraph(); dspRef.current.state.stereoWidth = Number(e.target.value); syncDspUi(); }} />
                  </label>
                </div>

                <div class="am-banner" style=${{ flexDirection: "column", alignItems: "stretch", marginBottom: "0" }}>
                  <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong>Reverb & Delay</strong>
                    <label style=${{ fontSize: "12px", display: "flex", gap: "6px", alignItems: "center" }}>
                      <input type="checkbox" checked=${Boolean(dspRef.current?.state.reverbEnabled)}
                        onChange=${(e) => { dspRef.current?.ensureGraph(); dspRef.current.state.reverbEnabled = e.target.checked; syncDspUi(); }} />
                      Reverb
                    </label>
                  </div>
                  <select class="am-input" value=${dspRef.current?.state.reverbRoom || "hall"}
                    onChange=${(e) => { dspRef.current?.ensureGraph(); dspRef.current?.setReverbRoom(e.target.value); syncDspUi(); }}>
                    <option value="studio">Warm Studio</option>
                    <option value="plate">Vintage Plate</option>
                    <option value="hall">Concert Hall</option>
                    <option value="cathedral">Cathedral</option>
                  </select>
                  <label class="mono" style=${{ fontSize: "11px" }}>Reverb Wet: ${Math.round((dspRef.current?.state.reverbWet ?? 0.3) * 100)}%
                    <input type="range" min="0" max="85" value=${Math.round((dspRef.current?.state.reverbWet ?? 0.3) * 100)} style=${{ width: "100%" }}
                      onInput=${(e) => { dspRef.current?.ensureGraph(); dspRef.current.state.reverbWet = Number(e.target.value) / 100; syncDspUi(); }} />
                  </label>
                  <label style=${{ fontSize: "12px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span>Stereo Delay (Echo)</span>
                    <input type="checkbox" checked=${Boolean(dspRef.current?.state.delayEnabled)}
                      onChange=${(e) => { dspRef.current?.ensureGraph(); dspRef.current.state.delayEnabled = e.target.checked; syncDspUi(); }} />
                  </label>
                  <label class="mono" style=${{ fontSize: "11px" }}>Delay Time: ${Math.round((dspRef.current?.state.delayTime ?? 0.28) * 1000)} ms
                    <input type="range" min="80" max="600" step="10" value=${Math.round((dspRef.current?.state.delayTime ?? 0.28) * 1000)} style=${{ width: "100%" }}
                      onInput=${(e) => { dspRef.current?.ensureGraph(); dspRef.current.state.delayTime = Number(e.target.value) / 1000; syncDspUi(); }} />
                  </label>
                </div>

                <div class="am-banner" style=${{ flexDirection: "column", alignItems: "stretch", marginBottom: "0" }}>
                  <strong>8D Audio, Speed & Background ML</strong>
                  <label style=${{ display: "flex", justifyContent: "space-between", fontSize: "13px" }}>
                    <span>8D Spatial Audio (360° Pan)</span>
                    <input type="checkbox" checked=${Boolean(dspRef.current?.state.spatial8d)}
                      onChange=${(e) => { dspRef.current?.ensureGraph(); dspRef.current.state.spatial8d = e.target.checked; syncDspUi(); }} />
                  </label>
                  <label class="mono" style=${{ fontSize: "11px" }}>8D Speed: ${(dspRef.current?.state.spatialRate ?? 0.14).toFixed(2)} Hz
                    <input type="range" min="0.05" max="0.45" step="0.01" value=${dspRef.current?.state.spatialRate ?? 0.14} style=${{ width: "100%" }}
                      onInput=${(e) => { dspRef.current?.ensureGraph(); dspRef.current.state.spatialRate = Number(e.target.value); syncDspUi(); }} />
                  </label>
                  <label class="mono" style=${{ fontSize: "11px" }}>Tempo / Speed: ${(dspRef.current?.state.speed ?? 1.0).toFixed(2)}×
                    <input type="range" min="0.65" max="1.5" step="0.02" value=${dspRef.current?.state.speed ?? 1.0} style=${{ width: "100%" }}
                      onInput=${(e) => { dspRef.current?.ensureGraph(); dspRef.current.state.speed = Number(e.target.value); syncDspUi(); }} />
                  </label>
                  <label style=${{ display: "flex", justifyContent: "space-between", fontSize: "13px" }}>
                    <span>Soft Clipper (Limiter)</span>
                    <input type="checkbox" checked=${Boolean(dspRef.current?.state.softClipper ?? true)}
                      onChange=${(e) => { dspRef.current?.ensureGraph(); dspRef.current.state.softClipper = e.target.checked; syncDspUi(); }} />
                  </label>
                  <label style=${{ display: "flex", justifyContent: "space-between", fontSize: "13px" }}>
                    <span>SponsorBlock Auto-Skip</span>
                    <input type="checkbox" checked=${sbEnabled} onChange=${(e) => { setSbEnabled(e.target.checked); localStorage.setItem("simppod_sb", JSON.stringify(e.target.checked)); }} />
                  </label>
                  <div class="mono" style=${{ fontSize: "10.5px", color: "var(--text-secondary)", borderTop: "1px solid var(--border)", paddingTop: "8px" }}>
                    ML Engine: ${mlProfile.engine || "scikit-learn SGDClassifier"} · BG Epochs: ${mlProfile.bgEpochs || 0} · Updates: ${mlProfile.steps || 0}
                  </div>
                </div>
              </div>
            </div>
          `}
          <!-- ADMIN PANEL (Encrypted Owner Auth + Live Users/Activity/Security) -->
          ${view === "admin" && html`
            <${AdminPanelView}
              adminToken=${adminToken}
              onSetToken=${(tok) => {
                setAdminToken(tok);
                if (tok) sessionStorage.setItem("simppod_admin_token", tok);
                else sessionStorage.removeItem("simppod_admin_token");
              }}
              onAdsUpdated=${(cfg) => setAdsConfig(cfg)}
              onSiteUpdated=${(cfg) => { setSiteConfig(cfg); setNoticeDismissed(false); }}
              showToast=${showToast}
            />
          `}

          <footer class="am-rating-footer">
            <span>
              Enjoying SimpPod? ${userRating ? `Your rating: ${userRating}/5` : "Leave a quick rating"}
              ${ratingSummary.totalRatings > 0 ? ` · ★ ${ratingSummary.averageRating} (${ratingSummary.totalRatings.toLocaleString()} total)` : ""}
              ${" · "}
              <button class="am-link-inline" style=${{ background: "transparent", border: "none", padding: 0, color: "inherit", font: "inherit" }} onClick=${() => setAboutModalOpen(true)}>Built by Rishu (@findrishu)</button>
            </span>
            <${PeekRating}
              value=${userRating}
              labels=${["Meh", "Okay", "Good", "Great", "Fire!"]}
              activeColor=${adaptivePalette[0]}
              idleColor="var(--text-tertiary)"
              size=${20}
              onChange=${async (val) => {
                setUserRating(val);
                localStorage.setItem("simppod_user_rating", String(val));
                if (val > 0) {
                  let raterId = localStorage.getItem("simppod_rater_id");
                  if (!raterId) {
                    raterId = `sp_${Math.random().toString(36).slice(2, 10)}`;
                    localStorage.setItem("simppod_rater_id", raterId);
                  }
                  showToast(`Thanks for rating SimpPod ${val}/5!`);
                  try {
                    const r = await fetch("/api/ratings", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ raterId, stars: val, name: listenerName || "Listener" }),
                    });
                    if (r.ok) setRatingSummary(await r.json());
                  } catch {}
                }
              }}
            />
          </footer>
        </main>
      </div>

      <!-- Full-Width Sleek Bottom Player Bar (Floating Mini-Player on Mobile) -->
      <footer class="am-player-dock">
        <div class="sp-mob-mini-prog" aria-hidden="true"><div style=${{ width: `${duration > 0 ? Math.min(100, (curTime / duration) * 100) : 0}%` }}></div></div>
        <div class="am-dock-left">
          <img class="am-now-art" src=${currentTrack?.thumbnail || FALLBACK_ART} alt="" onClick=${() => currentTrack && setShowFull(true)} />
          <div class="am-now-meta">
            <div class="am-now-title-row">
              <div class="am-now-title" onClick=${() => currentTrack && setShowFull(true)}>${currentTrack?.title || "Nothing playing"}</div>
              <${PulseHeart}
                liked=${Boolean(currentTrack && isFav(currentTrack))}
                showCount=${false}
                size=${17}
                pillColor="transparent"
                idleColor="var(--text-secondary)"
                likedColor="var(--accent)"
                onChange=${() => currentTrack && toggleFav(currentTrack)}
                label="Favorite"
              />
            </div>
            <div
              class="am-now-artist"
              onClick=${() => {
                if (activeVerseText && isPlaying) { setShowFull(true); }
                else if (currentTrack?.artist && currentTrack.artist !== "Local Audio") {
                  openArtist({ name: currentTrack.artist, channelId: currentTrack.artistId || "" });
                } else if (currentTrack) {
                  setShowFull(true);
                }
              }}
            >${activeVerseText && isPlaying ? `♪ ${activeVerseText}` : (currentTrack?.artist || "")}</div>
          </div>
        </div>

        <div class="am-dock-center">
          <div class="am-transport">
            <${Dock}
              baseItemSize=${34}
              magnification=${46}
              panelHeight=${48}
              distance=${105}
              gap=${12}
              items=${[
                { key: "shuffle", icon: Icon.shuffle, label: "Shuffle", active: shuffle, onClick: () => setShuffle(!shuffle) },
                { key: "prev", icon: Icon.prev, label: "Previous", onClick: playPrev },
                {
                  key: "play",
                  icon: isPlaying ? Icon.pause : Icon.play,
                  label: isPlaying ? "Pause" : "Play",
                  isPlay: true,
                  baseSize: 40,
                  magnification: 52,
                  onClick: togglePlay,
                  menu: [
                    { label: isPlaying ? "Pause Track" : "Play Track", onClick: togglePlay },
                    { label: "Play Smart Mix", onClick: playSmartMix },
                    { separator: true },
                    { label: "Open Broadcast", onClick: () => { navigateTo("broadcast"); fetchBroadcastRooms(); } },
                  ],
                },
                { key: "next", icon: Icon.next, label: "Next", onClick: () => playNext(false) },
                { key: "repeat", icon: Icon.repeat, label: repeat === "one" ? "Repeat One" : "Repeat", badge: repeat === "one" ? "1" : null, active: repeat !== "off", onClick: () => setRepeat((r) => (r === "off" ? "all" : r === "all" ? "one" : "off")) },
              ]}
            />
          </div>
          <div class="am-scrubber-row">
            <span>${fmtTime(curTime)}</span>
            <div class="am-pill-progress" onClick=${(e) => {
              if (!audioRef.current || !duration) return;
              const rect = e.currentTarget.getBoundingClientRect();
              audioRef.current.currentTime = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * duration;
            }}>
              <div class="am-pill-fill" style=${{ width: `${duration > 0 ? Math.min(100, (curTime / duration) * 100) : 0}%` }}></div>
              ${sponsorSegs.map((s) => duration > 0 ? html`<span key=${s.uuid} class="sb-mark" style=${{ left: `${(s.start / duration) * 100}%`, width: `${Math.max(1, ((s.end - s.start) / duration) * 100)}%` }}></span>` : null)}
            </div>
            <span>${fmtTime(duration)}</span>
          </div>
        </div>

        <div class="am-player-right">
          <${Dock}
            baseSize=${32}
            magnification=${42}
            distance=${90}
            gap=${6}
            items=${[
              { key: "lyrics", icon: Icon.lyrics, label: "Lyrics", active: showFull, onClick: () => setShowFull((v) => !v) },
              { key: "eq", icon: Icon.eq, label: "Equalizer & DSP", active: view === "dsp", onClick: () => navigateTo("dsp") },
              { key: "queue", icon: Icon.queue, label: "Queue", active: showQueue, onClick: () => setShowQueue((v) => !v) },
            ]}
          />
          <div class="am-volume-wrap" title="Volume">
            <span class="am-volume-ico">${Icon.volume}</span>
            <input class="am-volume-slider" type="range" min="0" max="1" step="0.02" value=${volume} style=${{ background: `linear-gradient(to right, var(--text) ${Math.round(volume * 100)}%, var(--border-strong) ${Math.round(volume * 100)}%)` }} onInput=${(e) => { const v = Number(e.target.value); setVolume(v); if (audioRef.current) audioRef.current.volume = v; }} />
          </div>
          <${Dock}
            baseSize=${32}
            magnification=${42}
            distance=${80}
            gap=${4}
            items=${[
              { key: "expand", icon: Icon.expand, label: "Full Screen", onClick: () => currentTrack && setShowFull(true) },
            ]}
          />
        </div>
      </footer>

      <!-- Native Mobile Bottom Tab Bar (Home · Search · Broadcast · Library) -->
      <nav class="sp-mob-nav" aria-label="Mobile Navigation">
        <button class=${`sp-mob-tab ${view === "home" ? "active" : ""}`} onClick=${() => navigateTo("home")}>
          ${Icon.home}<span>${t.home}</span>
        </button>
        <button class=${`sp-mob-tab ${view === "search" ? "active" : ""}`} onClick=${() => navigateTo("search")}>
          ${Icon.search}<span>${t.search}</span>
        </button>
        <button class=${`sp-mob-tab ${view === "broadcast" ? "active" : ""}`} onClick=${() => { navigateTo("broadcast"); fetchBroadcastRooms(); }}>
          ${Icon.broadcast}<span>Broadcast</span>
        </button>
        <button class=${`sp-mob-tab ${["songs", "albums", "artists", "playlists", "recents", "dsp"].includes(view) ? "active" : ""}`} onClick=${() => navigateTo("songs")}>
          ${Icon.songs}<span>${t.library}</span>
        </button>
      </nav>

      ${showQueue && html`
        <aside class="am-drawer">
          <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
            <strong>Up Next (${queue.length})</strong>
            <div style=${{ display: "flex", gap: "6px" }}>
              ${queue.length > 0 && html`<button class="am-btn am-btn-sm" onClick=${() => setShareModal({ title: "Up Next Queue", tracks: queue })}>Share</button>`}
              <button class="am-btn am-btn-sm" onClick=${() => setShowQueue(false)}>✕</button>
            </div>
          </div>
          <div style=${{ flex: "1", overflowY: "auto" }}>${queue.map((tr, i) => TrackRow(tr, queue, i))}</div>
        </aside>
      `}

      ${showFull && currentTrack && html`
        <div class="am-full">
          <div ref=${fullBgRef} class="am-full-bg" style=${{ backgroundImage: `url('${currentTrack.thumbnail || ""}')` }}></div>
          <div class="am-full-inner">
            <div class="am-full-top">
              <span class="am-full-status">
                ${lyrics.synced ? "Synced Lyrics" : plainLines.length ? "Lyrics" : "Now Playing"}
              </span>
              <div class="am-full-actions">
                <div class="am-full-sync-pill" title="Translate lyrics">
                  <select class="am-full-trans-select" value=${transLang} onChange=${(e) => setTransLang(e.target.value)}>
                    <option value="off">Translate: Off</option>
                    <option value="en">EN</option>
                    <option value="hi">HI</option>
                    <option value="ja">JA</option>
                    <option value="es">ES</option>
                    <option value="ko">KO</option>
                    <option value="fr">FR</option>
                  </select>
                </div>
                <div class="am-full-sync-pill" title="Adjust lyrics timing offset">
                  <button type="button" onClick=${() => setLyricOffset((o) => Number((o - 0.5).toFixed(1)))}>−0.5s</button>
                  <button type="button" class="am-full-sync-val" onClick=${() => setLyricOffset(0)} title="Reset offset">${lyricOffset === 0 ? "Sync" : lyricOffset > 0 ? `+${lyricOffset}s` : `${lyricOffset}s`}</button>
                  <button type="button" onClick=${() => setLyricOffset((o) => Number((o + 0.5).toFixed(1)))}>+0.5s</button>
                </div>
                <button type="button" class="am-full-close" onClick=${() => setShowFull(false)} aria-label="Close">✕</button>
              </div>
            </div>
            <div class="am-full-grid">
              <div style=${{ display: "flex", flexDirection: "column", gap: "16px" }}>
                <img ref=${fullArtRef} class="am-full-art" src=${currentTrack.thumbnail || FALLBACK_ART} alt="" />
                <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
                  <div style=${{ minWidth: "0" }}>
                    <div style=${{ fontSize: "22px", fontWeight: "700", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>${currentTrack.title}</div>
                    <div
                      class="am-link-inline"
                      style=${{ fontSize: "14px", opacity: "0.8" }}
                      onClick=${() => {
                        if (currentTrack.artist && currentTrack.artist !== "Local Audio") {
                          setShowFull(false);
                          openArtist({ name: currentTrack.artist, channelId: currentTrack.artistId || "" });
                        }
                      }}
                    >${currentTrack.artist}</div>
                  </div>
                  <${PulseHeart}
                    liked=${isFav(currentTrack)}
                    showCount=${false}
                    size=${22}
                    pillColor="rgba(255,255,255,0.08)"
                    idleColor="rgba(255,255,255,0.8)"
                    likedColor="var(--accent)"
                    onChange=${() => toggleFav(currentTrack)}
                    label="Favorite"
                  />
                </div>
                <input class="am-volume-slider" style=${{ width: "100%", accentColor: "#fff" }} type="range" min="0" max=${duration || 100} value=${curTime} onInput=${(e) => { if (audioRef.current) audioRef.current.currentTime = Number(e.target.value); }} />
                <div style=${{ display: "flex", justifyContent: "center", gap: "20px", alignItems: "center" }}>
                  <button class="am-t-btn" style=${{ color: "#fff", opacity: "0.95" }} onClick=${playPrev} title="Previous">${Icon.prev}</button>
                  <button class="am-t-btn play" style=${{ width: "50px", height: "50px", background: "#fff", color: "#000", borderRadius: "50%" }} onClick=${togglePlay} title="Play / Pause">${isPlaying ? Icon.pause : Icon.play}</button>
                  <button class="am-t-btn" style=${{ color: "#fff", opacity: "0.95" }} onClick=${() => playNext(false)} title="Next">${Icon.next}</button>
                </div>
              </div>
              <div style=${{ display: "flex", flexDirection: "column", minHeight: "0", height: "100%", justifyContent: "center" }}>
                <div ref=${lyricsBoxRef} class="am-lyrics-scroll">
                  ${lyrics.synced && lyrics.lines?.length
                    ? lyrics.lines.map((ln, idx) => html`
                        <div
                          key=${idx}
                          ref=${idx === activeLyricIdx ? activeLyricElRef : null}
                          class=${`am-lyric ${idx === activeLyricIdx ? "active" : ""}`}
                          onClick=${() => { if (audioRef.current) audioRef.current.currentTime = Math.max(0, ln.time - lyricOffset); }}
                        >
                          ${ln.text}
                          ${(transLang !== "off" && translatedLines[idx] && translatedLines[idx] !== ln.text)
                            ? html`<span class="am-lyric-sub">${translatedLines[idx]}</span>`
                            : null}
                        </div>
                      `)
                    : plainLines.length
                    ? plainLines.map((txt, idx) => html`
                        <div
                          key=${idx}
                          ref=${idx === activeLyricIdx ? activeLyricElRef : null}
                          class=${`am-lyric ${idx === activeLyricIdx ? "active" : ""}`}
                          onClick=${() => { if (audioRef.current && duration > 0) audioRef.current.currentTime = (idx / plainLines.length) * duration; }}
                        >
                          ${txt}
                          ${(transLang !== "off" && translatedLines[idx] && translatedLines[idx] !== txt)
                            ? html`<span class="am-lyric-sub">${translatedLines[idx]}</span>`
                            : null}
                        </div>
                      `)
                    : html`<div class="am-lyric active" style=${{ fontSize: "18px" }}>No lyrics found for this track.</div>`}
                </div>
              </div>
            </div>
          </div>
        </div>
      `}

      ${showGuide && html`
        <${WelcomeGuideModal}
          mlProfile=${mlProfile}
          theme=${theme}
          themes=${allThemes}
          onTheme=${(tId) => setTheme(tId)}
          onSave=${async (favArtists, favGenres) => {
            localStorage.setItem("simppod_welcomed_v2", "1");
            const r = await fetch("/api/ml/preferences", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ favArtists, favGenres }) });
            if (r.ok) setMlProfile(await r.json());
            setShowGuide(false);
          }}
          onClose=${() => { localStorage.setItem("simppod_welcomed_v2", "1"); setShowGuide(false); }}
        />
      `}

      ${customThemeModal && html`
        <${CustomThemeModal}
          initial=${customThemeModal}
          onClose=${() => setCustomThemeModal(null)}
          onSave=${(ct) => {
            setCustomThemes((prev) => [ct, ...prev.filter((x) => x.id !== ct.id)]);
            setTheme(ct.id);
            setCustomThemeModal(null);
            showToast(`Applied custom theme: ${ct.label}`);
          }}
        />
      `}

      ${shareModal && html`
        <${SharePlaylistModal}
          initial=${shareModal}
          onClose=${() => setShareModal(null)}
          onPublished=${(pl) => {
            setShareModal(null);
            loadSharedPlaylists("");
            openSharedDetail(pl.shareId, false);
            const url = `${location.origin}/share/${pl.shareId}`;
            navigator.clipboard?.writeText(url).catch(() => {});
            showToast("Playlist shared & link copied!");
          }}
        />
      `}

      ${syncModalOpen && html`
        <${SyncPlaylistModal}
          onClose=${() => setSyncModalOpen(false)}
          onSynced=${(pl) => {
            setSyncModalOpen(false);
            loadSharedPlaylists("");
            setActivePlaylist({ kind: "synced", data: pl });
            showToast(`Synced ${pl.trackCount} tracks from ${pl.provider}`);
          }}
        />
      `}

      ${accountModalOpen && html`
        <${AccountImportModal}
          onClose=${() => setAccountModalOpen(false)}
          onImportedPlaylist=${(plData) => {
            const newPl = {
              id: `pl_acc_${Date.now()}`,
              name: plData.name || "Imported Playlist",
              tracks: plData.tracks || [],
            };
            setLocalPlaylists((prev) => [newPl, ...prev]);
            setActivePlaylist({ kind: "local", data: newPl });
            navigateTo("playlists");
            showToast(`Imported "${newPl.name}" (${newPl.tracks.length} songs)`);
          }}
          showToast=${showToast}
        />
      `}

      ${backupModalOpen && html`
        <${ImportBackupModal}
          onClose=${() => setBackupModalOpen(false)}
          onImported=${(data) => {
            setBackupModalOpen(false);
            const imported = (data.playlists || []).map((pl, idx) => ({
              id: `pl_bk_${Date.now()}_${idx}`,
              name: pl.name || `Imported Playlist ${idx + 1}`,
              tracks: pl.tracks || [],
            }));
            if (imported.length) {
              setLocalPlaylists((prev) => [...imported, ...prev]);
              setActivePlaylist({ kind: "local", data: imported[0] });
            }
            if (data.followedArtists) setFollowedArtists(data.followedArtists);
            if (data.profile) setMlProfile(data.profile);
            const st = data.stats || {};
            showToast(`Imported ${st.playlistCount || imported.length} playlists (${st.trackCount || 0} songs) & ${st.followedArtistCount || 0} artists`);
          }}
        />
      `}

      ${updateAlertOpen && updateInfo?.updateAvailable && html`
        <div class="am-modal-bg" onClick=${() => {
          localStorage.setItem("simppod_dismissed_update_v1", updateInfo.latestVersion || "");
          setUpdateAlertOpen(false);
        }}>
          <div class="am-modal" onClick=${(e) => e.stopPropagation()}>
            <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
              <strong style=${{ fontSize: "17px" }}>Update Available · v${updateInfo.latestVersion}</strong>
              <button class="am-btn am-btn-sm" onClick=${() => {
                localStorage.setItem("simppod_dismissed_update_v1", updateInfo.latestVersion || "");
                setUpdateAlertOpen(false);
              }}>✕</button>
            </div>
            <div class="mono" style=${{ fontSize: "11.5px", color: "var(--accent)", marginBottom: "8px" }}>
              Installed: v${updateInfo.currentVersion} → Latest: v${updateInfo.latestVersion}
            </div>
            <p style=${{ fontSize: "13px", color: "var(--text-secondary)", margin: "0 0 12px", whiteSpace: "pre-line" }}>
              ${updateInfo.notes || "A new version of SimpPod is ready with the latest fixes and features."}
            </p>
            <div style=${{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button class="am-btn am-btn-accent" onClick=${() => {
                const isAndroid = /android/i.test(navigator.userAgent || "") || Boolean(window.SimpPodAndroid);
                const url = isAndroid ? (updateInfo.androidUrl || updateInfo.releaseUrl) : (updateInfo.windowsUrl || updateInfo.releaseUrl);
                if (url) window.open(url, "_blank");
              }}>Download Update</button>
              ${updateInfo.releaseUrl && html`
                <button class="am-btn" onClick=${() => window.open(updateInfo.releaseUrl, "_blank")}>Release Notes</button>
              `}
              <button class="am-btn" onClick=${() => {
                localStorage.setItem("simppod_dismissed_update_v1", updateInfo.latestVersion || "");
                setUpdateAlertOpen(false);
              }}>Later</button>
            </div>
          </div>
        </div>
      `}

      ${aboutModalOpen && html`
        <div class="am-modal-bg" onClick=${() => setAboutModalOpen(false)}>
          <div class="am-modal" style=${{ maxWidth: "500px" }} onClick=${(e) => e.stopPropagation()}>
            <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
              <div style=${{ display: "flex", alignItems: "center", gap: "10px" }}>
                <img src="/static/assets/favicon-64.png" alt="SimpPod" style=${{ width: "36px", height: "36px", borderRadius: "10px" }} />
                <div>
                  <strong style=${{ fontSize: "17px" }}>About SimpPod · v${appVersion}</strong>
                  <div class="mono" style=${{ fontSize: "11px", color: "var(--accent)" }}>Local-First Music & Studio Audio Player</div>
                </div>
              </div>
              <button class="am-btn am-btn-sm" onClick=${() => setAboutModalOpen(false)}>✕</button>
            </div>
            <div style=${{ padding: "12px 14px", borderRadius: "12px", background: "var(--surface)", border: "1px solid var(--border)", marginBottom: "12px" }}>
              <div style=${{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--text-secondary)", marginBottom: "4px" }}>Creator & Developer</div>
              <div style=${{ fontSize: "15.5px", fontWeight: "700", marginBottom: "4px" }}>Rishu (@findrishu)</div>
              <p style=${{ margin: "0", fontSize: "12.5px", color: "var(--text-secondary)", lineHeight: "1.45" }}>
                Hi! I’m Rishu, the creator of SimpPod. I built SimpPod to combine clean design, zero-build speed, Studio 10-Band EQ & 8D DSP, offline downloads with separated folders, self-training scikit-learn music recommendations, and encrypted playlist portability in one open-source app.
              </p>
              <div style=${{ display: "flex", gap: "8px", marginTop: "10px", flexWrap: "wrap" }}>
                <a class="am-btn am-btn-sm am-btn-accent" href="https://github.com/findrishu/simppod" target="_blank" rel="noopener">GitHub · @findrishu</a>
                <a class="am-btn am-btn-sm" href="/download" target="_blank" rel="noopener">Download PC & APK</a>
              </div>
            </div>
            <div style=${{ fontSize: "12px", color: "var(--text-secondary)", lineHeight: "1.5" }}>
              <div>• <strong>ML Engine:</strong> scikit-learn SGDClassifier + HashingVectorizer + Online Taste Bandit</div>
              <div>• <strong>Security:</strong> ChaCha20-Poly1305 / AES-256-GCM AEAD Vault + OWASP Top 10 protections</div>
              <div>• <strong>License:</strong> Open Source MIT License</div>
            </div>
          </div>
        </div>
      `}

      ${addPlTrack && html`
        <div class="am-modal-bg" onClick=${() => setAddPlTrack(null)}>
          <div class="am-modal" onClick=${(e) => e.stopPropagation()}>
            <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
              <strong>Add "${addPlTrack.title}" to Playlist</strong>
              <button class="am-btn am-btn-sm" onClick=${() => setAddPlTrack(null)}>✕</button>
            </div>
            <div style=${{ display: "flex", flexDirection: "column", gap: "8px" }}>
              ${localPlaylists.map((pl) => html`
                <button key=${pl.id} class="am-btn" onClick=${() => {
                  setLocalPlaylists((prev) => prev.map((x) => x.id === pl.id ? { ...x, tracks: [...x.tracks, addPlTrack] } : x));
                  setAddPlTrack(null);
                }}>${pl.name} (${pl.tracks.length})</button>
              `)}
              <button class="am-btn am-btn-accent" onClick=${() => {
                const name = prompt("New playlist name:");
                if (name?.trim()) setLocalPlaylists((prev) => [{ id: `pl_${Date.now()}`, name: name.trim(), tracks: [addPlTrack] }, ...prev]);
                setAddPlTrack(null);
              }}>+ New Playlist</button>
            </div>
          </div>
        </div>
      `}
      ${toastMsg && html`<div class="sp-toast">${toastMsg}</div>`}
    </${ClickSpark}>
  `;
}

function BroadcastAdSlot({ placement = "chat", adsConfig }) {
  const slotRef = useRef(null);
  const trackedRef = useRef(false);

  const enabled = adsConfig?.enabled !== false;
  const sponsor = adsConfig?.sponsor;
  const adsense = adsConfig?.adsense;
  const slotId = placement === "lobby" ? adsense?.slotLobby : adsense?.slotChat;
  const provider = adsConfig?.provider || (adsense ? "adsense" : sponsor ? "sponsor" : "ready");

  useEffect(() => {
    if (!enabled || !adsConfig || trackedRef.current) return;
    if (!sponsor && !(adsense?.client && slotId)) return;
    trackedRef.current = true;
    fetch("/api/ads/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ placement, eventType: "impression", provider }),
    }).catch(() => {});
  }, [enabled, adsConfig, sponsor, adsense, slotId, placement, provider]);

  useEffect(() => {
    if (!enabled || !adsense?.client || !slotId) return;
    const scriptId = "simppod-adsense-sdk";
    const pushUnit = () => {
      try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch {}
    };
    if (!document.getElementById(scriptId)) {
      const s = document.createElement("script");
      s.id = scriptId;
      s.async = true;
      s.crossOrigin = "anonymous";
      s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(adsense.client)}`;
      s.onload = pushUnit;
      document.head.appendChild(s);
    } else {
      pushUnit();
    }
  }, [enabled, adsense?.client, slotId]);

  if (!enabled || !adsConfig) return null;

  if (adsense?.client && slotId) {
    return html`
      <div class="bc-ad-slot" ref=${slotRef}>
        <div class="bc-ad-top"><span class="bc-ad-badge">Sponsored</span><span>Supports free music & rooms</span></div>
        <ins
          class="adsbygoogle"
          style=${{ display: "block", minHeight: "64px" }}
          data-ad-client=${adsense.client}
          data-ad-slot=${slotId}
          data-ad-format="auto"
          data-full-width-responsive="true"
        ></ins>
      </div>
    `;
  }

  if (sponsor?.url && sponsor?.title) {
    return html`
      <div class="bc-ad-slot">
        <div class="bc-ad-top"><span class="bc-ad-badge">Sponsored</span><span>Partner</span></div>
        <div class="bc-ad-body">
          ${sponsor.image && html`<img class="bc-ad-thumb" src=${sponsor.image} alt="" />`}
          <div style=${{ flex: "1", minWidth: "0" }}>
            <div class="bc-ad-title">${sponsor.title}</div>
            ${sponsor.text && html`<div class="bc-ad-text">${sponsor.text}</div>`}
          </div>
          <a
            class="am-btn am-btn-sm am-btn-accent"
            href=${sponsor.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick=${() => {
              fetch("/api/ads/event", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ placement, eventType: "click", provider: "sponsor" }),
              }).catch(() => {});
            }}
          >${sponsor.cta || "Open"}</a>
        </div>
      </div>
    `;
  }

  return html`
    <div class="bc-ad-slot">
      <div class="bc-ad-top"><span class="bc-ad-badge">Ad Space</span><span>Broadcast & Chat Monetization Ready</span></div>
      <div class="bc-ad-text">
        Set <code>SIMPPOD_AD_CLIENT</code> + <code>SIMPPOD_AD_SLOT_CHAT</code> (AdSense), <code>SIMPPOD_ADMOB_BANNER_ID</code> (Android), or <code>SIMPPOD_SPONSOR_*</code> env vars to display live ads here.
      </div>
    </div>
  `;
}

function WelcomeGuideModal({ mlProfile, theme, themes, onTheme, onSave, onClose }) {
  const [step, setStep] = useState(1);
  const [genres, setGenres] = useState(() => new Set(mlProfile.favGenres || []));
  const [artists, setArtists] = useState(() => new Set(mlProfile.favArtists || []));
  const [artistInput, setArtistInput] = useState("");
  const cardRef = useRef(null);

  const artistCatalog = [
    { name: "The Weeknd", grad: "linear-gradient(135deg,#e11d48,#1e1b4b)" },
    { name: "Daft Punk", grad: "linear-gradient(135deg,#f59e0b,#111827)" },
    { name: "Arijit Singh", grad: "linear-gradient(135deg,#0ea5e9,#1e293b)" },
    { name: "Taylor Swift", grad: "linear-gradient(135deg,#a855f7,#3b0764)" },
    { name: "Tame Impala", grad: "linear-gradient(135deg,#ec4899,#4c1d95)" },
    { name: "Kendrick Lamar", grad: "linear-gradient(135deg,#ef4444,#18181b)" },
    { name: "Frank Ocean", grad: "linear-gradient(135deg,#10b981,#064e3b)" },
    { name: "AP Dhillon", grad: "linear-gradient(135deg,#f97316,#27272a)" },
    { name: "Radiohead", grad: "linear-gradient(135deg,#64748b,#0f172a)" },
    { name: "Pritam", grad: "linear-gradient(135deg,#14b8a6,#134e4a)" },
    { name: "Billie Eilish", grad: "linear-gradient(135deg,#22c55e,#052e16)" },
    { name: "Karan Aujla", grad: "linear-gradient(135deg,#eab308,#1c1917)" },
  ];

  // Include any custom artists the user already added
  const allArtists = [...artistCatalog];
  artists.forEach((name) => {
    if (!allArtists.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
      allArtists.unshift({ name, grad: "linear-gradient(135deg,#fa243c,#1c1c1e)" });
    }
  });

  const visibleArtists = artistInput.trim()
    ? allArtists.filter((a) => a.name.toLowerCase().includes(artistInput.trim().toLowerCase()))
    : allArtists;

  useEffect(() => {
    if (window.gsap && cardRef.current) {
      gsap.fromTo(cardRef.current, { y: 18, opacity: 0, scale: 0.97 }, { y: 0, opacity: 1, scale: 1, duration: 0.28, ease: "power2.out" });
    }
  }, [step]);

  const toggleArtist = (name) => {
    setArtists((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const addCustomArtist = (e) => {
    e.preventDefault();
    const val = artistInput.trim();
    if (!val) return;
    setArtists((prev) => new Set([...prev, val]));
    setArtistInput("");
  };

  return html`
    <div class="am-modal-bg" onClick=${onClose}>
      <div ref=${cardRef} class="sp-onboard" onClick=${(e) => e.stopPropagation()}>
        <div class="sp-onboard-head">
          <div>
            <div class="jp-kicker" style=${{ marginBottom: "4px" }}>STEP ${step} OF 2 · TASTE SETUP</div>
            <h2 class="sp-onboard-title">
              ${step === 1 ? "What music moves you?" : "Choose artists you like"}
            </h2>
            <p class="sp-onboard-sub">
              ${step === 1
                ? "Pick your genres and visual atmosphere. Our ML model learns from every song you play."
                : "Select 3 or more artists — or type any artist name — to personalize your Home & Smart Mix."}
            </p>
          </div>
          <button class="am-btn am-btn-sm" onClick=${onClose}>Skip</button>
        </div>

        <div class="sp-onboard-body">
          ${step === 1 ? html`
            <div>
              <div class="sp-genre-grid">
                ${(mlProfile.availableGenres || []).map((g) => {
                  const sel = genres.has(g);
                  return html`
                    <button
                      key=${g}
                      type="button"
                      class=${`sp-genre-card ${sel ? "selected" : ""}`}
                      onClick=${() => setGenres((prev) => {
                        const next = new Set(prev);
                        if (next.has(g)) next.delete(g); else next.add(g);
                        return next;
                      })}
                    >
                      ${sel && html`<span class="sp-check-dot">✓</span>`}
                      <span>${g}</span>
                    </button>
                  `;
                })}
              </div>

              <div style=${{ marginTop: "20px", paddingTop: "16px", borderTop: "1px solid var(--border)" }}>
                <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "10px" }}>
                  <strong style=${{ fontSize: "13px" }}>Visual Atmosphere & Ambient Lighting</strong>
                </div>
                <${JellyRadio}
                  size="sm"
                  items=${(themes || THEMES).map((t) => ({ value: t.id, label: t.label }))}
                  value=${theme}
                  onChange=${(id) => onTheme(id)}
                  ariaLabel="Visual Theme"
                />
              </div>
            </div>
          ` : html`
            <div>
              <form onSubmit=${addCustomArtist} style=${{ display: "flex", gap: "8px" }}>
                <input
                  class="am-input"
                  placeholder="Search or type any artist and press Enter..."
                  value=${artistInput}
                  onInput=${(e) => setArtistInput(e.target.value)}
                />
                ${artistInput.trim() && html`<button type="submit" class="am-btn am-btn-accent">+ Add</button>`}
              </form>

              <div class="sp-artist-grid">
                ${visibleArtists.map((a) => {
                  const sel = artists.has(a.name);
                  const initials = a.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
                  return html`
                    <button
                      key=${a.name}
                      type="button"
                      class=${`sp-artist-card ${sel ? "selected" : ""}`}
                      onClick=${() => toggleArtist(a.name)}
                    >
                      <div class="sp-artist-avatar" style=${{ background: a.grad }}>
                        <span>${initials}</span>
                        ${sel && html`<span class="sp-check-dot" style=${{ top: "2px", right: "2px" }}>✓</span>`}
                      </div>
                      <span class="sp-artist-name">${a.name}</span>
                    </button>
                  `;
                })}
              </div>
            </div>
          `}
        </div>

        <div class="sp-onboard-foot">
          <div style=${{ fontSize: "12px", color: "var(--text-secondary)" }}>
            ${step === 1
              ? `${genres.size} music type(s) selected`
              : `${artists.size} artist(s) selected`}
          </div>
          <div style=${{ display: "flex", gap: "8px" }}>
            ${step === 2 && html`<button class="am-btn" type="button" onClick=${() => setStep(1)}>Back</button>`}
            ${step === 1
              ? html`<button class="sp-pill-cta" type="button" onClick=${() => setStep(2)}>Next</button>`
              : html`<button class="sp-pill-cta accent" type="button" onClick=${() => onSave(Array.from(artists), Array.from(genres))}>Start Listening</button>`}
          </div>
        </div>
      </div>
    </div>
  `;
}

function SharePlaylistModal({ initial, onClose, onPublished }) {
  const [title, setTitle] = useState(initial.title || "Midnight Mix");
  const [author, setAuthor] = useState("Listener");
  const [desc, setDesc] = useState("");
  const tracks = (initial.tracks || []).filter((t) => t.videoId || t.title);

  return html`
    <div class="am-modal-bg" onClick=${onClose}>
      <div class="am-modal" onClick=${(e) => e.stopPropagation()}>
        <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
          <strong style=${{ fontSize: "17px" }}>Share Playlist Openly</strong>
          <button class="am-btn am-btn-sm" onClick=${onClose}>✕</button>
        </div>
        <div style=${{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <input class="am-input" value=${title} onInput=${(e) => setTitle(e.target.value)} placeholder="Playlist Title" />
          <input class="am-input" value=${author} onInput=${(e) => setAuthor(e.target.value)} placeholder="Your Name" />
          <textarea class="am-input" rows="2" value=${desc} onInput=${(e) => setDesc(e.target.value)} placeholder="Description (optional)"></textarea>
          <div class="mono" style=${{ fontSize: "11px", color: "var(--text-secondary)" }}>${tracks.length} tracks included</div>
          <button class="am-btn am-btn-accent" onClick=${async () => {
            const r = await fetch("/api/playlists/share", {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ title, author, description: desc, tags: ["Open Mix"], tracks, isPublic: true }),
            });
            if (r.ok) onPublished((await r.json()).playlist);
          }}>Publish Open Playlist</button>
        </div>
      </div>
    </div>
  `;
}

function SyncPlaylistModal({ onClose, onSynced }) {
  const [urlOrId, setUrlOrId] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  const handleSync = async (e) => {
    e.preventDefault();
    if (!urlOrId.trim()) return;
    setLoading(true);
    setErr("");
    try {
      const r = await fetch("/api/playlists/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ urlOrId: urlOrId.trim() }),
      });
      if (!r.ok) {
        const txt = await r.text();
        throw new Error(txt || "Sync failed");
      }
      onSynced((await r.json()).playlist);
    } catch (ex) {
      setErr(ex.message || "Could not sync playlist");
    } finally {
      setLoading(false);
    }
  };

  return html`
    <div class="am-modal-bg" onClick=${onClose}>
      <div class="am-modal" onClick=${(e) => e.stopPropagation()}>
        <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
          <strong style=${{ fontSize: "17px" }}>Sync Spotify or YouTube Playlist</strong>
          <button class="am-btn am-btn-sm" onClick=${onClose}>✕</button>
        </div>
        <p style=${{ fontSize: "12.5px", color: "var(--text-secondary)", margin: "0 0 12px" }}>
          Paste any public <strong>Spotify</strong> (<span class="mono">open.spotify.com/playlist/...</span>) or <strong>YouTube / YouTube Music</strong> playlist URL. No login required.
        </p>
        <form onSubmit=${handleSync} style=${{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <input class="am-input" value=${urlOrId} onInput=${(e) => setUrlOrId(e.target.value)} placeholder="https://open.spotify.com/playlist/... or YouTube playlist URL" />
          ${err && html`<div class="mono" style=${{ fontSize: "11px", color: "var(--accent)" }}>${err}</div>`}
          <button class="am-btn am-btn-accent" type="submit" disabled=${loading}>
            ${loading ? "Syncing tracks..." : "Sync Playlist Now"}
          </button>
        </form>
      </div>
    </div>
  `;
}

function ImportBackupModal({ onClose, onImported }) {
  const [file, setFile] = useState(null);
  const [passphrase, setPassphrase] = useState("");
  const [includeLocal, setIncludeLocal] = useState(true);
  const [includeLiked, setIncludeLiked] = useState(true);
  const [includeLibrary, setIncludeLibrary] = useState(true);
  const [includeArtists, setIncludeArtists] = useState(true);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  const handleImport = async (e) => {
    e.preventDefault();
    if (!file) {
      setErr("Choose a .backup, .zip, .db, .json, or .enc file first.");
      return;
    }
    setLoading(true);
    setErr("");
    try {
      const qs = new URLSearchParams({
        filename: file.name || "",
        includeLocal: String(includeLocal),
        includeLiked: String(includeLiked),
        includeLibrary: String(includeLibrary),
        includeArtists: String(includeArtists),
      });
      const buf = await file.arrayBuffer();
      const headers = {
        "Content-Type": "application/octet-stream",
        "X-Backup-Filename": file.name || "",
      };
      if (passphrase.trim()) headers["X-Backup-Passphrase"] = passphrase.trim();
      const r = await fetch(`/api/playlists/import-backup?${qs}`, {
        method: "POST",
        headers,
        body: buf,
      });
      if (!r.ok) {
        const txt = await r.text();
        throw new Error(txt || "Import failed");
      }
      onImported(await r.json());
    } catch (ex) {
      setErr(ex.message || "Could not import backup");
    } finally {
      setLoading(false);
    }
  };

  return html`
    <div class="am-modal-bg" onClick=${onClose}>
      <div class="am-modal" onClick=${(e) => e.stopPropagation()}>
        <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
          <strong style=${{ fontSize: "17px" }}>Import Music Backup</strong>
          <button class="am-btn am-btn-sm" onClick=${onClose}>✕</button>
        </div>
        <p style=${{ fontSize: "12.5px", color: "var(--text-secondary)", margin: "0 0 12px" }}>
          Upload a <span class="mono">.backup</span>, <span class="mono">.zip</span>, <span class="mono">.db</span>, <span class="mono">.json</span>, or encrypted <span class="mono">.enc</span> backup. Private settings & third-party session tokens are skipped cleanly.
        </p>
        <form onSubmit=${handleImport} style=${{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <label class="am-btn" style=${{ justifyContent: "space-between", cursor: "pointer" }}>
            <span style=${{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              ${file ? `${file.name} (${(file.size / 1024).toFixed(0)} KB)` : "Choose .backup / .zip / .db / .json / .enc"}
            </span>
            <input type="file" accept=".backup,.zip,.db,.sqlite,.json,.enc" hidden onChange=${(e) => setFile(e.target.files?.[0] || null)} />
          </label>
          <input
            type="password"
            class="am-input"
            value=${passphrase}
            onInput=${(e) => setPassphrase(e.target.value)}
            placeholder="Passphrase (only needed for password-encrypted .enc)"
          />
          <div style=${{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", fontSize: "12px" }}>
            <label style=${{ display: "flex", gap: "6px", alignItems: "center" }}>
              <input type="checkbox" checked=${includeLocal} onChange=${(e) => setIncludeLocal(e.target.checked)} />
              <span>Local Playlists</span>
            </label>
            <label style=${{ display: "flex", gap: "6px", alignItems: "center" }}>
              <input type="checkbox" checked=${includeLiked} onChange=${(e) => setIncludeLiked(e.target.checked)} />
              <span>Liked Songs</span>
            </label>
            <label style=${{ display: "flex", gap: "6px", alignItems: "center" }}>
              <input type="checkbox" checked=${includeLibrary} onChange=${(e) => setIncludeLibrary(e.target.checked)} />
              <span>Saved Playlists</span>
            </label>
            <label style=${{ display: "flex", gap: "6px", alignItems: "center" }}>
              <input type="checkbox" checked=${includeArtists} onChange=${(e) => setIncludeArtists(e.target.checked)} />
              <span>Follow Artists & Train ML</span>
            </label>
          </div>
          ${err && html`<div class="mono" style=${{ fontSize: "11px", color: "var(--accent)" }}>${err}</div>`}
          <button class="am-btn am-btn-accent" type="submit" disabled=${loading}>
            ${loading ? "Importing backup..." : "Import Playlists Now"}
          </button>
        </form>
      </div>
    </div>
  `;
}

function AccountImportModal({ onClose, onImportedPlaylist, showToast }) {
  const [tab, setTab] = useState("ytmusic");
  const [cipher, setCipher] = useState("ChaCha20-Poly1305");
  const [connections, setConnections] = useState([]);
  const [playlists, setPlaylists] = useState([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  const [ytCookie, setYtCookie] = useState("");
  const [spToken, setSpToken] = useState("");
  const [spClientId, setSpClientId] = useState("");
  const [appleMut, setAppleMut] = useState("");
  const [appleDev, setAppleDev] = useState("");
  const [appleUrl, setAppleUrl] = useState("");

  const refreshConns = useCallback(async () => {
    try {
      const r = await fetch("/api/auth/connections");
      if (r.ok) {
        const d = await r.json();
        setCipher(d.cipher || "AEAD Encrypted");
        setConnections(d.connections || []);
      }
    } catch {}
  }, []);

  useEffect(() => {
    refreshConns();
    const onMsg = (ev) => {
      if (ev.origin === location.origin && ev.data?.type === "simppod_oauth") {
        refreshConns();
        if (ev.data.ok) showToast("Spotify connected (encrypted vault)!");
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [refreshConns, showToast]);

  const activeConn = connections.find((c) => c.provider === tab);

  const fetchMyPlaylists = async (prov = tab) => {
    setLoading(true);
    setErr("");
    setPlaylists([]);
    try {
      const r = await fetch(`/api/auth/${encodeURIComponent(prov)}/playlists`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Could not load playlists");
      setPlaylists(d.playlists || []);
    } catch (ex) {
      setErr(ex.message || "Fetch failed");
    } finally {
      setLoading(false);
    }
  };

  const importPlaylist = async (prov, playlistIdOrUrl) => {
    setLoading(true);
    setErr("");
    try {
      const r = await fetch(`/api/auth/${encodeURIComponent(prov)}/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playlistIdOrUrl }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Import failed");
      onImportedPlaylist(d);
    } catch (ex) {
      setErr(ex.message || "Import failed");
    } finally {
      setLoading(false);
    }
  };

  return html`
    <div class="am-modal-bg" onClick=${onClose}>
      <div class="am-modal" style=${{ maxWidth: "520px" }} onClick=${(e) => e.stopPropagation()}>
        <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
          <div>
            <strong style=${{ fontSize: "17px" }}>Connect Accounts & Import Playlists</strong>
            <div class="mono" style=${{ fontSize: "10.5px", color: "var(--accent)" }}>Vault Encrypted (${cipher}) · OWASP Protected</div>
          </div>
          <button class="am-btn am-btn-sm" onClick=${onClose}>✕</button>
        </div>

        <div class="chips-row" style=${{ marginBottom: "12px" }}>
          ${[
            ["ytmusic", "YouTube Music"],
            ["spotify", "Spotify"],
            ["apple", "Apple Music"],
          ].map(([id, label]) => {
            const isConn = connections.some((c) => c.provider === id);
            return html`
              <button key=${id} class=${`am-chip ${tab === id ? "active" : ""}`} onClick=${() => { setTab(id); setPlaylists([]); setErr(""); }}>
                ${label}${isConn ? " ✓" : ""}
              </button>
            `;
          })}
        </div>

        ${activeConn && html`
          <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", padding: "8px 10px", borderRadius: "10px", background: "var(--surface)", border: "1px solid var(--border)", marginBottom: "10px", flexWrap: "wrap" }}>
            <div style=${{ fontSize: "12px" }}>
              <strong>${activeConn.accountLabel || tab}</strong>
              <span class="mono" style=${{ marginLeft: "6px", fontSize: "10.5px", color: "var(--text-secondary)" }}>${activeConn.maskedHint}</span>
            </div>
            <div style=${{ display: "flex", gap: "6px" }}>
              <button class="am-btn am-btn-sm am-btn-accent" disabled=${loading} onClick=${() => fetchMyPlaylists(tab)}>Load My Playlists</button>
              <button class="am-btn am-btn-sm" onClick=${async () => {
                await fetch(`/api/auth/disconnect/${tab}`, { method: "DELETE" });
                setPlaylists([]);
                refreshConns();
                showToast("Credentials wiped from vault");
              }}>Disconnect</button>
            </div>
          </div>
        `}

        ${tab === "ytmusic" && html`
          <div style=${{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <textarea class="am-input" rows="3" value=${ytCookie} onInput=${(e) => setYtCookie(e.target.value)} placeholder="Paste YouTube Music Cookie header or JSON headers to access private & Liked playlists" />
            <button class="am-btn am-btn-accent" disabled=${loading} onClick=${async () => {
              setLoading(true); setErr("");
              try {
                const r = await fetch("/api/auth/connect/ytmusic", {
                  method: "POST", headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ cookieOrHeaders: ytCookie, accountLabel: "YouTube Music" }),
                });
                const d = await r.json();
                if (!r.ok) throw new Error(d.detail || "Login failed");
                setYtCookie("");
                await refreshConns();
                await fetchMyPlaylists("ytmusic");
              } catch (ex) { setErr(ex.message); } finally { setLoading(false); }
            }}>Save Encrypted & Connect YouTube Music</button>
          </div>
        `}

        ${tab === "spotify" && html`
          <div style=${{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <input type="password" class="am-input" value=${spToken} onInput=${(e) => setSpToken(e.target.value)} placeholder="Paste Spotify Access Token or sp_dc cookie" />
            <button class="am-btn am-btn-accent" disabled=${loading} onClick=${async () => {
              setLoading(true); setErr("");
              try {
                const r = await fetch("/api/auth/connect/spotify", {
                  method: "POST", headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ tokenOrCookie: spToken }),
                });
                const d = await r.json();
                if (!r.ok) throw new Error(d.detail || "Spotify connect failed");
                setSpToken("");
                await refreshConns();
                await fetchMyPlaylists("spotify");
              } catch (ex) { setErr(ex.message); } finally { setLoading(false); }
            }}>Connect Spotify (Encrypted)</button>
            <div style=${{ borderTop: "1px solid var(--border)", paddingTop: "8px", display: "flex", gap: "6px" }}>
              <input class="am-input" value=${spClientId} onInput=${(e) => setSpClientId(e.target.value)} placeholder="Optional Spotify App Client ID (OAuth PKCE)" />
              <button class="am-btn am-btn-sm" onClick=${async () => {
                setErr("");
                try {
                  const r = await fetch("/api/auth/spotify/pkce-start", {
                    method: "POST", headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ clientId: spClientId }),
                  });
                  const d = await r.json();
                  if (!r.ok) throw new Error(d.detail || "PKCE start failed");
                  window.open(d.authUrl, "sp_oauth", "width=480,height=680");
                } catch (ex) { setErr(ex.message); }
              }}>OAuth Login</button>
            </div>
          </div>
        `}

        ${tab === "apple" && html`
          <div style=${{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <div style=${{ display: "flex", gap: "6px" }}>
              <input class="am-input" value=${appleUrl} onInput=${(e) => setAppleUrl(e.target.value)} placeholder="https://music.apple.com/.../playlist/..." />
              <button class="am-btn am-btn-sm am-btn-accent" disabled=${loading} onClick=${() => appleUrl.trim() && importPlaylist("apple", appleUrl.trim())}>Import URL</button>
            </div>
            <div style=${{ borderTop: "1px solid var(--border)", paddingTop: "8px", display: "flex", flexDirection: "column", gap: "6px" }}>
              <input type="password" class="am-input" value=${appleMut} onInput=${(e) => setAppleMut(e.target.value)} placeholder="Apple Music-User-Token (for private library)" />
              <input type="password" class="am-input" value=${appleDev} onInput=${(e) => setAppleDev(e.target.value)} placeholder="Apple MusicKit Developer Token (JWT)" />
              <button class="am-btn am-btn-sm" disabled=${loading} onClick=${async () => {
                setLoading(true); setErr("");
                try {
                  const r = await fetch("/api/auth/connect/apple", {
                    method: "POST", headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ mediaUserToken: appleMut, developerToken: appleDev }),
                  });
                  const d = await r.json();
                  if (!r.ok) throw new Error(d.detail || "Apple connect failed");
                  setAppleMut(""); setAppleDev("");
                  await refreshConns();
                  await fetchMyPlaylists("apple");
                } catch (ex) { setErr(ex.message); } finally { setLoading(false); }
              }}>Save Encrypted Apple Music Login</button>
            </div>
          </div>
        `}

        ${err && html`<div class="mono" style=${{ fontSize: "11px", color: "var(--accent)", marginTop: "8px" }}>${err}</div>`}

        ${playlists.length > 0 && html`
          <div style=${{ marginTop: "12px", maxHeight: "220px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "6px" }}>
            ${playlists.map((pl) => html`
              <div key=${pl.id} class="bc-room-row">
                <img src=${pl.thumbnail || FALLBACK_ART} alt="" style=${{ width: "36px", height: "36px", borderRadius: "6px", objectFit: "cover" }} />
                <div style=${{ flex: "1", minWidth: "0" }}>
                  <div style=${{ fontSize: "13px", fontWeight: "600", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>${pl.title}</div>
                  ${pl.count !== "" && html`<div style=${{ fontSize: "11px", color: "var(--text-secondary)" }}>${pl.count} tracks</div>`}
                </div>
                <button class="am-btn am-btn-sm am-btn-accent" disabled=${loading} onClick=${() => importPlaylist(tab, pl.id)}>Import</button>
              </div>
            `)}
          </div>
        `}
      </div>
    </div>
  `;
}

function AdminPanelView({ adminToken, onSetToken, onAdsUpdated, onSiteUpdated, showToast }) {
  const [configured, setConfigured] = useState(true);
  const [cipher, setCipher] = useState("ChaCha20-Poly1305");
  const [username, setUsername] = useState("");
  const [passcode, setPasscode] = useState("");
  const [overview, setOverview] = useState(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);

  // Live Ads Manager state
  const [adsEnabled, setAdsEnabled] = useState(true);
  const [adClient, setAdClient] = useState("");
  const [slotLobby, setSlotLobby] = useState("");
  const [slotChat, setSlotChat] = useState("");
  const [admobAppId, setAdmobAppId] = useState("");
  const [admobBannerId, setAdmobBannerId] = useState("");
  const [sponsorTitle, setSponsorTitle] = useState("");
  const [sponsorText, setSponsorText] = useState("");
  const [sponsorCta, setSponsorCta] = useState("Visit Sponsor");
  const [sponsorUrl, setSponsorUrl] = useState("");
  const [sponsorImage, setSponsorImage] = useState("");

  // Live App / Announcement Manager state
  const [announceOn, setAnnounceOn] = useState(false);
  const [announceText, setAnnounceText] = useState("");
  const [allowShare, setAllowShare] = useState(true);
  const [allowBroadcast, setAllowBroadcast] = useState(true);
  const [githubRepo, setGithubRepo] = useState("findrishu/simppod");

  // Rotate credentials state
  const [newUser, setNewUser] = useState("");
  const [newPass, setNewPass] = useState("");

  const hydrateForms = (d) => {
    const rawAds = d.adsRaw || {};
    const liveAds = d.adsConfig || {};
    setAdsEnabled(rawAds.enabled ?? liveAds.enabled ?? true);
    setAdClient(rawAds.adClient ?? liveAds.adsense?.client ?? "");
    setSlotLobby(rawAds.slotLobby ?? liveAds.adsense?.slotLobby ?? "");
    setSlotChat(rawAds.slotChat ?? liveAds.adsense?.slotChat ?? "");
    setAdmobAppId(rawAds.admobAppId ?? liveAds.admob?.appId ?? "");
    setAdmobBannerId(rawAds.admobBannerId ?? liveAds.admob?.bannerId ?? "");
    setSponsorTitle(rawAds.sponsorTitle ?? liveAds.sponsor?.title ?? "");
    setSponsorText(rawAds.sponsorText ?? liveAds.sponsor?.text ?? "");
    setSponsorCta(rawAds.sponsorCta ?? liveAds.sponsor?.cta ?? "Visit Sponsor");
    setSponsorUrl(rawAds.sponsorUrl ?? liveAds.sponsor?.url ?? "");
    setSponsorImage(rawAds.sponsorImage ?? liveAds.sponsor?.image ?? "");

    const sc = d.siteConfig || {};
    setAnnounceOn(Boolean(sc.announcementEnabled));
    setAnnounceText(sc.announcementText || "");
    setAllowShare(sc.allowOpenSharing !== false);
    setAllowBroadcast(sc.allowBroadcastCreation !== false);
    setGithubRepo(sc.githubRepo || "findrishu/simppod");
  };

  const loadStatusAndOverview = useCallback(async (tok = adminToken) => {
    try {
      const sr = await fetch("/api/admin/status");
      if (sr.ok) {
        const sd = await sr.json();
        setConfigured(Boolean(sd.configured));
        if (sd.cipher) setCipher(sd.cipher);
      }
    } catch {}
    if (!tok) { setOverview(null); return; }
    setLoading(true);
    try {
      const r = await fetch("/api/admin/overview", { headers: { "X-Admin-Token": tok } });
      if (r.status === 401) {
        onSetToken("");
        setOverview(null);
        return;
      }
      if (r.ok) {
        const d = await r.json();
        setOverview(d);
        hydrateForms(d);
      }
    } catch {} finally {
      setLoading(false);
    }
  }, [adminToken, onSetToken]);

  useEffect(() => { loadStatusAndOverview(); }, [loadStatusAndOverview]);

  const submitAuth = async (e) => {
    e.preventDefault();
    setErr("");
    setLoading(true);
    try {
      const endpoint = configured ? "/api/admin/login" : "/api/admin/setup";
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, passcode }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Authentication failed");
      onSetToken(d.token);
      setPasscode("");
      showToast(configured ? "Admin unlocked" : "Encrypted Admin credentials created!");
    } catch (ex) {
      setErr(ex.message || "Auth error");
    } finally {
      setLoading(false);
    }
  };

  if (!adminToken || !overview) {
    return html`
      <div>
        <div class="am-topbar"><h1 class="am-page-title">Admin Panel</h1></div>
        <div class="bc-card" style=${{ maxWidth: "420px" }}>
          <strong>${configured ? "Unlock Owner Admin Panel" : "Setup Encrypted Admin Credentials"}</strong>
          <div class="mono" style=${{ fontSize: "11px", color: "var(--text-secondary)" }}>
            Stored with ${cipher} + 310k-round PBKDF2-HMAC-SHA256
          </div>
          <form onSubmit=${submitAuth} style=${{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "6px" }}>
            <input class="am-input" value=${username} onInput=${(e) => setUsername(e.target.value)} placeholder="Admin Username" required />
            <input type="password" class="am-input" value=${passcode} onInput=${(e) => setPasscode(e.target.value)} placeholder="Admin Password (min 4 chars)" required />
            ${err && html`<div class="mono" style=${{ fontSize: "11px", color: "var(--accent)" }}>${err}</div>`}
            <button class="am-btn am-btn-accent" type="submit" disabled=${loading}>
              ${configured ? "Unlock Admin Dashboard" : "Encrypt & Save Admin Login"}
            </button>
          </form>
        </div>
      </div>
    `;
  }

  return html`
    <div>
      <div class="am-topbar">
        <div>
          <h1 class="am-page-title">Admin Panel</h1>
          <div class="mono" style=${{ fontSize: "11px", color: "var(--accent)" }}>
            Signed in as ${overview.adminUser} · ${overview.securityStatus?.vaultCipher || cipher}
          </div>
        </div>
        <div style=${{ display: "flex", gap: "8px" }}>
          <button class="am-btn am-btn-sm" onClick=${() => loadStatusAndOverview(adminToken)}>Refresh</button>
          <button class="am-btn am-btn-sm" onClick=${() => { onSetToken(""); setOverview(null); }}>Lock</button>
        </div>
      </div>

      <div style=${{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "10px", marginBottom: "18px" }}>
        ${[
          ["Live Listeners", overview.activeListenersCount || 0],
          ["Live Rooms", overview.activeRoomsCount || 0],
          ["Total Plays", overview.totalPlays || 0],
          ["Shared Playlists", overview.sharedPlaylistsCount || 0],
          ["Offline Downloads", overview.offlineTracksCount || 0],
          ["App Rating", `${overview.ratingSummary?.averageRating || 0} ★ (${overview.ratingSummary?.totalRatings || 0})`],
        ].map(([lbl, val]) => html`
          <div key=${lbl} class="bc-card" style=${{ padding: "12px 14px", gap: "4px" }}>
            <div style=${{ fontSize: "11px", color: "var(--text-secondary)" }}>${lbl}</div>
            <div style=${{ fontSize: "20px", fontWeight: "800" }}>${val}</div>
          </div>
        `)}
      </div>

      <div class="bc-grid">
        <div class="bc-card">
          <strong>Live Broadcast Rooms & Active Users</strong>
          ${(overview.liveRooms || []).length ? overview.liveRooms.map((rm) => html`
            <div key=${rm.roomId} class="bc-room-row">
              <div style=${{ flex: "1", minWidth: "0" }}>
                <div style=${{ fontWeight: "700", fontSize: "13px" }}>${rm.title} (${rm.roomId})</div>
                <div style=${{ fontSize: "11.5px", color: "var(--text-secondary)" }}>
                  Host: ${rm.hostName} · Users: ${(rm.listeners || []).map((l) => typeof l === "string" ? l : l?.name).join(", ") || "0"}
                </div>
              </div>
            </div>
          `) : html`<div style=${{ fontSize: "12.5px", color: "var(--text-secondary)" }}>No active Broadcast listeners right now.</div>`}

          <strong style=${{ marginTop: "8px" }}>Recent User Plays</strong>
          <div style=${{ maxHeight: "200px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "6px" }}>
            ${(overview.recentPlays || []).map((p, i) => html`
              <div key=${i} style=${{ fontSize: "12px", display: "flex", justifyContent: "space-between", gap: "8px" }}>
                <span style=${{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}><strong>${p.title}</strong> · ${p.artist}</span>
              </div>
            `)}
          </div>
        </div>

        <div class="bc-card">
          <strong>Ratings, Ads & OWASP Security Audit Log</strong>
          ${(overview.adStats || []).length > 0 && html`
            <div class="mono" style=${{ fontSize: "11px", color: "var(--text-secondary)" }}>
              ${overview.adStats.map((a) => `${a.placement}: ${a.impressions} imp / ${a.clicks} clicks`).join(" · ")}
            </div>
          `}
          ${(overview.recentRatings || []).slice(0, 5).map((rt, i) => html`
            <div key=${i} style=${{ fontSize: "12px" }}>★ ${rt.stars}/5 — <strong>${rt.name}</strong> ${rt.comment || ""}</div>
          `)}
          <div style=${{ maxHeight: "200px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "5px", borderTop: "1px solid var(--border)", paddingTop: "8px" }}>
            ${(overview.securityStatus?.recentEvents || []).map((ev, i) => html`
              <div key=${i} class="mono" style=${{ fontSize: "10.5px", color: ev.severity === "warn" ? "var(--accent)" : "var(--text-secondary)" }}>
                [${ev.event_type}] ${ev.detail}
              </div>
            `)}
          </div>
        </div>
      </div>

      <div class="bc-grid" style=${{ marginTop: "16px" }}>
        <form class="bc-card" onSubmit=${async (e) => {
          e.preventDefault();
          const r = await fetch("/api/admin/ads", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
            body: JSON.stringify({
              enabled: adsEnabled, adClient, slotLobby, slotChat, admobAppId, admobBannerId,
              sponsorTitle, sponsorText, sponsorCta, sponsorUrl, sponsorImage,
            }),
          });
          if (r.ok) {
            const d = await r.json();
            onAdsUpdated?.(d.adsConfig);
            showToast("Live Ads config updated & encrypted!");
          } else {
            showToast("Could not save Ads config");
          }
        }}>
          <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong>Live Ads & Monetization Control</strong>
            <label style=${{ fontSize: "12px", display: "flex", gap: "6px", alignItems: "center" }}>
              <input type="checkbox" checked=${adsEnabled} onChange=${(e) => setAdsEnabled(e.target.checked)} />
              <span>Ads Enabled</span>
            </label>
          </div>
          <input class="am-input" value=${sponsorTitle} onInput=${(e) => setSponsorTitle(e.target.value)} placeholder="Sponsor Ad Title (e.g. Studio Headphones)" />
          <input class="am-input" value=${sponsorText} onInput=${(e) => setSponsorText(e.target.value)} placeholder="Sponsor Short Description" />
          <div style=${{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
            <input class="am-input" value=${sponsorUrl} onInput=${(e) => setSponsorUrl(e.target.value)} placeholder="Sponsor Click URL (https://...)" />
            <input class="am-input" value=${sponsorCta} onInput=${(e) => setSponsorCta(e.target.value)} placeholder="Button Text (e.g. Visit)" />
          </div>
          <input class="am-input" value=${sponsorImage} onInput=${(e) => setSponsorImage(e.target.value)} placeholder="Sponsor Banner Image URL (optional https://...)" />
          <div style=${{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", borderTop: "1px solid var(--border)", paddingTop: "8px" }}>
            <input class="am-input" value=${adClient} onInput=${(e) => setAdClient(e.target.value)} placeholder="AdSense Client (ca-pub-...)" />
            <input class="am-input" value=${slotLobby} onInput=${(e) => setSlotLobby(e.target.value)} placeholder="AdSense Lobby Slot ID" />
            <input class="am-input" value=${slotChat} onInput=${(e) => setSlotChat(e.target.value)} placeholder="AdSense Chat Slot ID" />
            <input class="am-input" value=${admobBannerId} onInput=${(e) => setAdmobBannerId(e.target.value)} placeholder="Android AdMob Banner ID" />
          </div>
          <button class="am-btn am-btn-accent" type="submit">Save & Apply Ads Live</button>
        </form>

        <div style=${{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <form class="bc-card" onSubmit=${async (e) => {
            e.preventDefault();
            const r = await fetch("/api/admin/site-config", {
              method: "POST",
              headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
              body: JSON.stringify({
                announcementEnabled: announceOn,
                announcementText: announceText,
                allowOpenSharing: allowShare,
                allowBroadcastCreation: allowBroadcast,
                githubRepo,
              }),
            });
            if (r.ok) {
              const d = await r.json();
              onSiteUpdated?.(d.siteConfig);
              showToast("App settings saved live!");
            }
          }}>
            <strong>App Notice Banner & Controls</strong>
            <label style=${{ fontSize: "12px", display: "flex", gap: "6px", alignItems: "center" }}>
              <input type="checkbox" checked=${announceOn} onChange=${(e) => setAnnounceOn(e.target.checked)} />
              <span>Show Global Notice Banner to All Users</span>
            </label>
            <input class="am-input" value=${announceText} onInput=${(e) => setAnnounceText(e.target.value)} placeholder="Announcement or maintenance message..." />
            <div style=${{ display: "flex", gap: "12px", flexWrap: "wrap", fontSize: "12px" }}>
              <label style=${{ display: "flex", gap: "6px", alignItems: "center" }}>
                <input type="checkbox" checked=${allowShare} onChange=${(e) => setAllowShare(e.target.checked)} />
                <span>Open Sharing</span>
              </label>
              <label style=${{ display: "flex", gap: "6px", alignItems: "center" }}>
                <input type="checkbox" checked=${allowBroadcast} onChange=${(e) => setAllowBroadcast(e.target.checked)} />
                <span>Live Broadcasts</span>
              </label>
            </div>
            <input class="am-input" value=${githubRepo} onInput=${(e) => setGithubRepo(e.target.value)} placeholder="GitHub OTA Repo (user/repo)" />
            <button class="am-btn am-btn-accent" type="submit">Save App Settings</button>
          </form>

          <form class="bc-card" onSubmit=${async (e) => {
            e.preventDefault();
            const r = await fetch("/api/admin/update-credentials", {
              method: "POST",
              headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
              body: JSON.stringify({ username: newUser, passcode: newPass }),
            });
            if (r.ok) {
              setNewUser(""); setNewPass("");
              showToast("Admin username & password rotated (encrypted)!");
            } else {
              showToast("Failed to update admin credentials");
            }
          }}>
            <strong>Rotate Encrypted Admin Username & Password</strong>
            <input class="am-input" value=${newUser} onInput=${(e) => setNewUser(e.target.value)} placeholder="New Admin Username" required />
            <input type="password" class="am-input" value=${newPass} onInput=${(e) => setNewPass(e.target.value)} placeholder="New Admin Password" required />
            <button class="am-btn" type="submit">Update Encrypted Login</button>
          </form>
        </div>
      </div>
    </div>
  `;
}

function CustomThemeModal({ initial, onClose, onSave }) {
  const [name, setName] = useState(initial?.name || "");
  const [accent, setAccent] = useState(initial?.accent || "#fa243c");
  const [bgColor, setBgColor] = useState(initial?.bgColor || "#09090d");
  const [lightText, setLightText] = useState(initial?.lightText ?? true);
  const [shader, setShader] = useState(initial?.shader || "none");
  const [mediaUrl, setMediaUrl] = useState(initial?.mediaUrl || "");
  const [mediaType, setMediaType] = useState(initial?.mediaType || "image");

  const handleFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMediaType(file.type.startsWith("video") ? "video" : "image");
    if (file.type.startsWith("video")) {
      setMediaUrl(URL.createObjectURL(file));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setMediaUrl(String(reader.result || ""));
    reader.readAsDataURL(file);
  };

  return html`
    <div class="am-modal-bg" onClick=${onClose}>
      <div class="am-modal" onClick=${(e) => e.stopPropagation()}>
        <div style=${{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
          <strong style=${{ fontSize: "17px" }}>Create Custom Theme</strong>
          <button class="am-btn am-btn-sm" onClick=${onClose}>✕</button>
        </div>
        <form style=${{ display: "flex", flexDirection: "column", gap: "10px" }} onSubmit=${(e) => {
          e.preventDefault();
          const label = name.trim() || "My Theme";
          onSave({
            id: `custom_${Date.now()}`,
            label,
            isCustom: true,
            dot: accent,
            accent,
            bgColor,
            lightText,
            shader,
            mediaUrl: mediaUrl.trim(),
            mediaType,
          });
        }}>
          <input class="am-input" value=${name} onInput=${(e) => setName(e.target.value)} placeholder="Theme Name (e.g. Neon Night)" />
          <div style=${{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", fontSize: "12px" }}>
            <label style=${{ display: "flex", flexDirection: "column", gap: "4px" }}>
              <span>Accent Color</span>
              <input type="color" value=${accent} onInput=${(e) => setAccent(e.target.value)} style=${{ width: "100%", height: "34px", borderRadius: "8px", border: "1px solid var(--border)", background: "transparent" }} />
            </label>
            <label style=${{ display: "flex", flexDirection: "column", gap: "4px" }}>
              <span>Background Base</span>
              <input type="color" value=${bgColor} onInput=${(e) => setBgColor(e.target.value)} style=${{ width: "100%", height: "34px", borderRadius: "8px", border: "1px solid var(--border)", background: "transparent" }} />
            </label>
          </div>
          <label style=${{ fontSize: "12px", display: "flex", flexDirection: "column", gap: "4px" }}>
            <span>Shader Overlay</span>
            <select class="am-input" value=${shader} onChange=${(e) => setShader(e.target.value)}>
              <option value="none">Solid / Wallpaper Only</option>
              <option value="aurora">Aurora Flow</option>
              <option value="rays">Volumetric Light Rays</option>
              <option value="ascii">Album Art ASCII</option>
            </select>
          </label>
          <input class="am-input" value=${mediaUrl} onInput=${(e) => {
            const v = e.target.value;
            setMediaUrl(v);
            setMediaType(/\.(mp4|webm)(\?|$)/i.test(v) ? "video" : "image");
          }} placeholder="Wallpaper Image or MP4 Video URL (optional)" />
          <label class="am-btn am-btn-sm" style=${{ textAlign: "center" }}>
            Upload Wallpaper Image / Video
            <input type="file" accept="image/*,video/*" style=${{ display: "none" }} onChange=${handleFile} />
          </label>
          <label style=${{ display: "flex", gap: "8px", alignItems: "center", fontSize: "12.5px" }}>
            <input type="checkbox" checked=${lightText} onChange=${(e) => setLightText(e.target.checked)} />
            <span>Use light text (for dark backgrounds)</span>
          </label>
          <button class="am-btn am-btn-accent" type="submit">Save & Apply Theme</button>
        </form>
      </div>
    </div>
  `;
}

ReactDOM.createRoot(document.getElementById("root")).render(html`<${App} />`);
