"""Self-training background ML taste & mood engine powered by scikit-learn SGDClassifier + HashingVectorizer."""

from __future__ import annotations

import hashlib
import json
import math
import time
from datetime import datetime
from typing import Any

import numpy as np
from sklearn.feature_extraction.text import HashingVectorizer
from sklearn.linear_model import SGDClassifier

from . import db

MUSIC_TYPES = [
    "Pop",
    "Hip-Hop",
    "Lo-Fi",
    "Indie",
    "Electronic",
    "Rock",
    "R&B",
    "Desi / Hindi",
    "Jazz",
    "Classical",
]

MOODS = ["auto", "chill", "focus", "energy", "late-night", "feel-good"]

_GENRE_KEYWORDS: dict[str, tuple[str, ...]] = {
    "Pop": ("pop", "taylor", "weeknd", "dua lipa", "ariana", "billie", "bruno"),
    "Hip-Hop": ("hip hop", "rap", "trap", "drake", "kendrick", "kanye", "travis", "eminem", "sidhu", "ap dhillon"),
    "Lo-Fi": ("lofi", "lo-fi", "chillhop", "beats", "study", "sleep", "rain"),
    "Indie": ("indie", "alt", "arctic", "tame impala", "mitski", "mac demarco", "lana"),
    "Electronic": ("edm", "synth", "house", "techno", "daft punk", "fred again", "remix", "electronic"),
    "Rock": ("rock", "metal", "punk", "nirvana", "queen", "linkin", "radiohead", "guitar"),
    "R&B": ("r&b", "soul", "sza", "frank ocean", "daniel caesar", "giveon"),
    "Desi / Hindi": ("hindi", "bollywood", "punjabi", "arijit", "pritam", "shreya", "diljit", "karan aujla", "desi"),
    "Jazz": ("jazz", "sax", "blues", "bossa", "swing"),
    "Classical": ("classical", "piano", "orchestra", "symphony", "violin", "acoustic", "ambient"),
}

_MOOD_KEYWORDS: dict[str, tuple[str, ...]] = {
    "chill": ("chill", "lofi", "slow", "reverb", "acoustic", "soft", "calm", "ambient"),
    "focus": ("focus", "study", "instrumental", "piano", "deep", "synth", "ambient", "classical"),
    "energy": ("workout", "hype", "bass", "phonk", "party", "dance", "club", "rock", "pump"),
    "late-night": ("night", "midnight", "dark", "moon", "dream", "drive", "after hours", "slowed"),
    "feel-good": ("happy", "sun", "summer", "love", "vibe", "dance", "pop", "good"),
}

_DIM = 64
_LR = 0.14
_L2 = 0.004

# Real scikit-learn online classifier trained continuously in background
_SK_VEC = HashingVectorizer(n_features=256, alternate_sign=False, ngram_range=(1, 2))
_SK_CLF = SGDClassifier(loss="log_loss", penalty="l2", alpha=0.0005, learning_rate="optimal", random_state=42)
_SK_FITTED = False
_BG_EPOCHS = 0
_LAST_BG_TRAIN_AT = 0


def _track_to_text(track: dict[str, Any], mood: str) -> str:
    genres, moods = infer_track_tags(track)
    return (
        f"artist:{track.get('artist', '')} "
        f"title:{track.get('title', '')} "
        f"album:{track.get('album', '')} "
        f"mood:{mood} "
        f"{' '.join('genre:' + g for g in genres)} "
        f"{' '.join('vibe:' + m for m in moods)}"
    )


def background_train_epoch() -> dict[str, Any]:
    """Autonomous background trainer: replays listening history + events into scikit-learn SGDClassifier."""
    global _SK_FITTED, _BG_EPOCHS, _LAST_BG_TRAIN_AT
    st = _load_or_init_state()

    with db._db_conn() as conn:
        ev_rows = conn.execute(
            "SELECT title, artist, mood, reward FROM ml_events ORDER BY id DESC LIMIT 200"
        ).fetchall()
        hist_rows = conn.execute(
            "SELECT title, artist, album FROM play_history ORDER BY id DESC LIMIT 100"
        ).fetchall()

    texts: list[str] = []
    labels: list[int] = []

    for r in ev_rows:
        texts.append(_track_to_text({"title": r["title"], "artist": r["artist"]}, r["mood"] or "chill"))
        labels.append(1 if float(r["reward"]) >= 0.5 else 0)

    # Implicit positive samples from recent full play history
    cur_mood = detect_time_mood()
    for r in hist_rows:
        texts.append(_track_to_text({"title": r["title"], "artist": r["artist"], "album": r["album"]}, cur_mood))
        labels.append(1)

    # Ensure both classes exist for initial partial_fit
    merged_favs = _merged_fav_artists(st)
    for fa in merged_favs[:8]:
        texts.append(f"artist:{fa} mood:{cur_mood}")
        labels.append(1)
    for fg in st["favGenres"][:5]:
        texts.append(f"genre:{fg} mood:{cur_mood}")
        labels.append(1)

    if texts:
        if len(set(labels)) < 2:
            texts.append("artist:__neutral_bg__ title:__noise__")
            labels.append(0 if labels[0] == 1 else 1)
        X = _SK_VEC.transform(texts)
        _SK_CLF.partial_fit(X, np.array(labels), classes=np.array([0, 1]))
        _SK_FITTED = True
        _BG_EPOCHS += 1
        _LAST_BG_TRAIN_AT = int(time.time())

    # Auto-discover emerging top artists from play_history when user plays them 2+ times
    with db._db_conn() as conn:
        top_hist = conn.execute(
            """
            SELECT artist, COUNT(*) AS cnt FROM play_history
            WHERE artist != '' AND artist != 'Unknown Artist' AND artist != 'Local Audio'
            GROUP BY LOWER(artist) HAVING cnt >= 2
            ORDER BY cnt DESC LIMIT 6
            """
        ).fetchall()
    discovered = [r["artist"].split(",")[0].strip() for r in top_hist]
    return {"bgEpochs": _BG_EPOCHS, "lastTrainedAt": _LAST_BG_TRAIN_AT, "discoveredArtists": discovered}


def _sigmoid(z: float) -> float:
    z = max(-20.0, min(20.0, z))
    return 1.0 / (1.0 + math.exp(-z))


def _dot(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


def _hash_bucket(token: str, offset: int = 0, span: int = 32) -> int:
    h = int(hashlib.md5(token.encode("utf-8")).hexdigest(), 16)
    return offset + (h % span)


def detect_time_mood() -> str:
    """Infer baseline contextual mood from local time of day."""
    hour = datetime.now().hour
    if 5 <= hour < 12:
        return "feel-good"
    if 12 <= hour < 17:
        return "focus"
    if 17 <= hour < 22:
        return "chill"
    return "late-night"


def infer_track_tags(track: dict[str, Any]) -> tuple[list[str], list[str]]:
    """Infer likely music types and mood tags from track metadata."""
    blob = f"{track.get('title', '')} {track.get('artist', '')} {track.get('album', '')} {track.get('genre', '')}".lower()
    genres = [g for g, kws in _GENRE_KEYWORDS.items() if any(k in blob for k in kws)]
    moods = [m for m, kws in _MOOD_KEYWORDS.items() if any(k in blob for k in kws)]
    return genres, moods


def _featurize(
    track: dict[str, Any],
    mood: str,
    fav_artists: list[str],
    fav_genres: list[str],
) -> list[float]:
    vec = [0.0] * _DIM
    vec[0] = 1.0  # bias

    artist_raw = (track.get("artist") or "").lower()
    # Buckets 1..32: hashed artist & title n-grams
    for part in artist_raw.replace("&", ",").split(","):
        p = part.strip()
        if p:
            vec[_hash_bucket(f"art:{p}", 1, 32)] += 1.0
    for tok in (track.get("title") or "").lower().split()[:6]:
        if len(tok) > 2:
            vec[_hash_bucket(f"tok:{tok}", 1, 32)] += 0.4

    # Buckets 33..42: 10 canonical music types
    inferred_genres, inferred_moods = infer_track_tags(track)
    for idx, g in enumerate(MUSIC_TYPES):
        if g in inferred_genres:
            vec[33 + idx] = 1.0

    # Buckets 43..47: mood context alignment
    resolved_mood = detect_time_mood() if mood == "auto" else mood
    mood_list = ["chill", "focus", "energy", "late-night", "feel-good"]
    if resolved_mood in mood_list:
        m_idx = mood_list.index(resolved_mood)
        vec[43 + m_idx] = 1.0 if resolved_mood in inferred_moods else 0.35

    # Buckets 48..50: explicit user favorite artist / genre alignment
    fav_art_match = any(fa.lower() in artist_raw for fa in fav_artists if fa.strip())
    fav_gen_match = any(fg in inferred_genres for fg in fav_genres)
    vec[48] = 1.2 if fav_art_match else 0.0
    vec[49] = 1.0 if fav_gen_match else 0.0

    # Bucket 50: normalized track duration (sweet spot 2-6 mins)
    dur = int(track.get("durationSec") or 210)
    vec[50] = min(1.0, dur / 360.0)

    # Buckets 51..63: artist-mood cross features
    if artist_raw and resolved_mood:
        vec[_hash_bucket(f"xm:{artist_raw}:{resolved_mood}", 51, 13)] = 0.8

    return vec


def _load_or_init_state() -> dict[str, Any]:
    with db._db_conn() as conn:
        row = conn.execute("SELECT * FROM ml_state WHERE id = 1").fetchone()
        if row:
            return {
                "weights": json.loads(row["weights_json"]),
                "moodWeights": json.loads(row["mood_weights_json"]),
                "favArtists": json.loads(row["fav_artists_json"]),
                "favGenres": json.loads(row["fav_genres_json"]),
                "activeMood": row["active_mood"],
                "steps": row["steps"],
                "updatedAt": row["updated_at"],
            }
        weights = [0.0] * _DIM
        weights[48] = 1.25  # initial prior favoring favorite artists
        weights[49] = 0.95  # initial prior favoring favorite music types
        mood_weights = {m: [0.0] * _DIM for m in MOODS if m != "auto"}
        now = int(time.time())
        conn.execute(
            """
            INSERT INTO ml_state (id, weights_json, mood_weights_json, fav_artists_json, fav_genres_json, active_mood, steps, updated_at)
            VALUES (1, ?, ?, '[]', '[]', 'auto', 0, ?)
            """,
            (json.dumps(weights), json.dumps(mood_weights), now),
        )
        return {
            "weights": weights,
            "moodWeights": mood_weights,
            "favArtists": [],
            "favGenres": [],
            "activeMood": "auto",
            "steps": 0,
            "updatedAt": now,
        }


def _merged_fav_artists(st: dict[str, Any]) -> list[str]:
    """Combine explicit ML favorite artists with persisted followed_artists from SQLite."""
    seen: set[str] = set()
    merged: list[str] = []
    for raw in st.get("favArtists") or []:
        clean = str(raw or "").strip()
        if clean and clean.lower() not in seen:
            seen.add(clean.lower())
            merged.append(clean)
    try:
        for row in db.list_followed_artists():
            clean = str(row.get("name") or "").strip()
            if clean and clean.lower() not in seen:
                seen.add(clean.lower())
                merged.append(clean)
    except Exception:
        pass
    return merged[:30]


def _save_state(st: dict[str, Any]) -> None:
    with db._db_conn() as conn:
        conn.execute(
            """
            UPDATE ml_state
            SET weights_json = ?, mood_weights_json = ?, fav_artists_json = ?,
                fav_genres_json = ?, active_mood = ?, steps = ?, updated_at = ?
            WHERE id = 1
            """,
            (
                json.dumps(st["weights"]),
                json.dumps(st["moodWeights"]),
                json.dumps(st["favArtists"]),
                json.dumps(st["favGenres"]),
                st["activeMood"],
                st["steps"],
                int(time.time()),
            ),
        )


def update_preferences(
    fav_artists: list[str] | None = None,
    fav_genres: list[str] | None = None,
    active_mood: str | None = None,
) -> dict[str, Any]:
    """Save favorite artists, music types, and mood, reinforcing corresponding model weights."""
    st = _load_or_init_state()
    if fav_artists is not None:
        st["favArtists"] = [a.strip() for a in fav_artists if a.strip()][:20]
    if fav_genres is not None:
        st["favGenres"] = [g.strip() for g in fav_genres if g.strip()][:12]
    if active_mood is not None and active_mood in MOODS:
        st["activeMood"] = active_mood

    # Reinforce explicit preferences in global weights
    for idx, g in enumerate(MUSIC_TYPES):
        if g in st["favGenres"]:
            st["weights"][33 + idx] = max(st["weights"][33 + idx], 0.85)
    for fa in st["favArtists"]:
        b = _hash_bucket(f"art:{fa.lower()}", 1, 32)
        st["weights"][b] = max(st["weights"][b], 0.9)

    st["steps"] += 1
    _save_state(st)
    return get_profile()


def sync_followed_artist(name: str, follow: bool = True) -> dict[str, Any]:
    """Reinforce or remove a followed artist inside ML preferences and online weights."""
    clean = (name or "").strip()
    if not clean:
        return get_profile()
    st = _load_or_init_state()
    low = clean.lower()
    existing = [a for a in st["favArtists"] if a.strip().lower() != low]
    if follow:
        st["favArtists"] = [clean, *existing][:25]
        b = _hash_bucket(f"art:{low}", 1, 32)
        st["weights"][b] = max(st["weights"][b], 1.15)
        st["steps"] += 1
        _save_state(st)
        with db._db_conn() as conn:
            conn.execute(
                """
                INSERT INTO ml_events (video_id, title, artist, mood, event_type, reward, created_at)
                VALUES (?, ?, ?, ?, 'follow', 1.0, ?)
                """,
                (f"artist:{low}", f"Followed {clean}", clean, detect_time_mood(), int(time.time())),
            )
    else:
        st["favArtists"] = existing
        _save_state(st)
    return get_profile()


def train_step(track: dict[str, Any], event_type: str, mood: str = "auto") -> dict[str, Any]:
    """Run an online L2-regularized SGD update from a user listening interaction."""
    reward_map = {
        "favorite": 1.0,
        "complete": 0.92,
        "play": 0.72,
        "skip": 0.08,
        "dislike": 0.0,
    }
    target = reward_map.get(event_type, 0.7)
    st = _load_or_init_state()
    resolved_mood = detect_time_mood() if mood == "auto" else mood
    if resolved_mood not in st["moodWeights"]:
        resolved_mood = "chill"

    x = _featurize(track, resolved_mood, st["favArtists"], st["favGenres"])
    w = st["weights"]
    mw = st["moodWeights"][resolved_mood]

    pred = _sigmoid(_dot(w, x) + 0.5 * _dot(mw, x))
    err = target - pred

    for i in range(_DIM):
        if x[i] != 0.0:
            w[i] = w[i] + _LR * err * x[i] - _L2 * w[i]
            mw[i] = mw[i] + (_LR * 0.8) * err * x[i] - _L2 * mw[i]

    st["steps"] += 1
    _save_state(st)

    with db._db_conn() as conn:
        conn.execute(
            """
            INSERT INTO ml_events (video_id, title, artist, mood, event_type, reward, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                track.get("videoId") or track.get("title", ""),
                track.get("title", ""),
                track.get("artist", ""),
                resolved_mood,
                event_type,
                target,
                int(time.time()),
            ),
        )
    return get_profile()


def score_tracks(
    tracks: list[dict[str, Any]],
    mood: str = "auto",
    artist_filter: str = "",
    genre_filter: str = "",
) -> list[dict[str, Any]]:
    """Filter and rank candidate tracks using the trained taste & mood ML model."""
    st = _load_or_init_state()
    merged_fav_artists = _merged_fav_artists(st)
    resolved_mood = detect_time_mood() if mood == "auto" else mood
    mw = st["moodWeights"].get(resolved_mood, [0.0] * _DIM)
    w = st["weights"]

    scored: list[tuple[float, dict[str, Any]]] = []
    for tr in tracks:
        inferred_genres, inferred_moods = infer_track_tags(tr)
        if artist_filter.strip() and artist_filter.strip().lower() not in (tr.get("artist") or "").lower():
            continue
        if genre_filter.strip() and genre_filter.strip() not in inferred_genres:
            # Soft allow if genre word appears in title/album
            blob = f"{tr.get('title', '')} {tr.get('album', '')}".lower()
            if genre_filter.strip().lower().split("/")[0].strip() not in blob:
                continue

        x = _featurize(tr, resolved_mood, merged_fav_artists, st["favGenres"])
        raw = _dot(w, x) + 0.5 * _dot(mw, x)
        prob = _sigmoid(raw) * 100
        art_low = (tr.get("artist") or "").lower()
        if any(fa.lower() in art_low for fa in merged_fav_artists if fa):
            prob = min(99.5, prob + 14.0)
        if _SK_FITTED:
            try:
                sk_prob = float(_SK_CLF.predict_proba(_SK_VEC.transform([_track_to_text(tr, resolved_mood)]))[0][1]) * 100
                prob = 0.55 * prob + 0.45 * sk_prob
            except Exception:
                pass
        prob = round(prob, 1)
        enriched = {
            **tr,
            "mlScore": prob,
            "inferredGenres": inferred_genres,
            "inferredMoods": inferred_moods,
        }
        scored.append((prob, enriched))

    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [pair[1] for pair in scored]


def get_profile() -> dict[str, Any]:
    """Summarize the trained ML model's learned taste, mood affinities, and training count."""
    st = _load_or_init_state()
    w = st["weights"]

    # Rank music types by learned weight
    genre_scores = [
        {"genre": g, "weight": round(w[33 + idx], 3)}
        for idx, g in enumerate(MUSIC_TYPES)
    ]
    genre_scores.sort(key=lambda x: x["weight"], reverse=True)

    # Top artists from positive interaction history
    with db._db_conn() as conn:
        rows = conn.execute(
            """
            SELECT artist, SUM(CASE WHEN reward >= 0.5 THEN 1 ELSE -1 END) AS net_score, COUNT(*) AS cnt
            FROM ml_events
            WHERE artist != ''
            GROUP BY LOWER(artist)
            ORDER BY net_score DESC, cnt DESC
            LIMIT 8
            """
        ).fetchall()

    learned_artists = [{"artist": r["artist"], "score": r["net_score"], "events": r["cnt"]} for r in rows]
    confidence = min(98, int(25 + st["steps"] * 3.5))

    return {
        "engine": "scikit-learn SGDClassifier + Online Bandit",
        "steps": st["steps"],
        "bgEpochs": _BG_EPOCHS,
        "lastTrainedAt": _LAST_BG_TRAIN_AT,
        "confidence": confidence,
        "detectedMood": detect_time_mood(),
        "activeMood": st["activeMood"],
        "favArtists": _merged_fav_artists(st),
        "favGenres": st["favGenres"],
        "topGenres": genre_scores[:5],
        "learnedArtists": learned_artists,
        "availableGenres": MUSIC_TYPES,
        "availableMoods": MOODS,
    }
