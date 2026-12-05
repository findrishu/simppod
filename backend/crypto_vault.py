"""Authenticated encryption vault (AEAD) for SimpPod credentials, cookies, and encrypted backups.

Uses AES-256-GCM when `cryptography` is available, otherwise pure-Python RFC 8439
ChaCha20-Poly1305 with HKDF-SHA256 subkey derivation and PBKDF2-HMAC-SHA256 passphrases.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import struct
import sys
from pathlib import Path
from typing import Any

try:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM as _AESGCM
except Exception:
    _AESGCM = None


def _vault_key_path() -> Path:
    from . import db

    return db.DB_PATH.parent / ".simppod_vault.key"


# ---------------------------------------------------------------------------
# Pure-Python RFC 8439 ChaCha20-Poly1305 (zero-dependency fallback AEAD)
# ---------------------------------------------------------------------------


def _rotl32(v: int, c: int) -> int:
    return ((v << c) & 0xFFFFFFFF) | (v >> (32 - c))


def _quarter_round(x: list[int], a: int, b: int, c: int, d: int) -> None:
    x[a] = (x[a] + x[b]) & 0xFFFFFFFF
    x[d] = _rotl32(x[d] ^ x[a], 16)
    x[c] = (x[c] + x[d]) & 0xFFFFFFFF
    x[b] = _rotl32(x[b] ^ x[c], 12)
    x[a] = (x[a] + x[b]) & 0xFFFFFFFF
    x[d] = _rotl32(x[d] ^ x[a], 8)
    x[c] = (x[c] + x[d]) & 0xFFFFFFFF
    x[b] = _rotl32(x[b] ^ x[c], 7)


def _chacha20_block(key: bytes, counter: int, nonce: bytes) -> bytes:
    state = [
        0x61707865,
        0x3320646E,
        0x79622D32,
        0x6B206574,
        *struct.unpack("<8I", key),
        counter & 0xFFFFFFFF,
        *struct.unpack("<3I", nonce),
    ]
    working = state[:]
    for _ in range(10):
        _quarter_round(working, 0, 4, 8, 12)
        _quarter_round(working, 1, 5, 9, 13)
        _quarter_round(working, 2, 6, 10, 14)
        _quarter_round(working, 3, 7, 11, 15)
        _quarter_round(working, 0, 5, 10, 15)
        _quarter_round(working, 1, 6, 11, 12)
        _quarter_round(working, 2, 7, 8, 13)
        _quarter_round(working, 3, 4, 9, 14)
    return struct.pack("<16I", *[(working[i] + state[i]) & 0xFFFFFFFF for i in range(16)])


def _chacha20_xor(key: bytes, counter: int, nonce: bytes, data: bytes) -> bytes:
    out = bytearray(len(data))
    for i in range(0, len(data), 64):
        block = _chacha20_block(key, counter + (i // 64), nonce)
        chunk = data[i : i + 64]
        for j in range(len(chunk)):
            out[i + j] = chunk[j] ^ block[j]
    return bytes(out)


def _poly1305_mac(msg: bytes, key: bytes) -> bytes:
    r = int.from_bytes(key[:16], "little") & 0x0FFFFFFC0FFFFFFC0FFFFFFC0FFFFFFF
    s = int.from_bytes(key[16:32], "little")
    p = (1 << 130) - 5
    acc = 0
    for i in range(0, len(msg), 16):
        block = msg[i : i + 16]
        n = int.from_bytes(block + b"\x01", "little")
        acc = ((acc + n) * r) % p
    return ((acc + s) & ((1 << 128) - 1)).to_bytes(16, "little")


def _pad16(data: bytes) -> bytes:
    rem = len(data) % 16
    return b"" if rem == 0 else b"\x00" * (16 - rem)


def _chacha20_poly1305_seal(key: bytes, nonce: bytes, plaintext: bytes, aad: bytes) -> tuple[bytes, bytes]:
    otk = _chacha20_block(key, 0, nonce)[:32]
    ciphertext = _chacha20_xor(key, 1, nonce, plaintext)
    mac_data = (
        aad
        + _pad16(aad)
        + ciphertext
        + _pad16(ciphertext)
        + struct.pack("<QQ", len(aad), len(ciphertext))
    )
    tag = _poly1305_mac(mac_data, otk)
    return ciphertext, tag


def _chacha20_poly1305_open(key: bytes, nonce: bytes, ciphertext: bytes, tag: bytes, aad: bytes) -> bytes:
    otk = _chacha20_block(key, 0, nonce)[:32]
    mac_data = (
        aad
        + _pad16(aad)
        + ciphertext
        + _pad16(ciphertext)
        + struct.pack("<QQ", len(aad), len(ciphertext))
    )
    expected = _poly1305_mac(mac_data, otk)
    if not hmac.compare_digest(expected, tag):
        raise ValueError("Encrypted payload failed integrity verification")
    return _chacha20_xor(key, 1, nonce, ciphertext)


# ---------------------------------------------------------------------------
# Key Management & Envelope API
# ---------------------------------------------------------------------------


def _hkdf_sha256(ikm: bytes, info: bytes, length: int = 32) -> bytes:
    prk = hmac.new(b"SimpPod-HKDF-Salt-v1", ikm, hashlib.sha256).digest()
    t = b""
    okm = bytearray()
    counter = 1
    while len(okm) < length:
        t = hmac.new(prk, t + info + bytes([counter]), hashlib.sha256).digest()
        okm.extend(t)
        counter += 1
    return bytes(okm[:length])


def get_master_key() -> bytes:
    """Return a 32-byte master key from SIMPPOD_VAULT_KEY, Vercel env seed, or persisted keyfile."""
    env_key = os.environ.get("SIMPPOD_VAULT_KEY", "").strip()
    if env_key:
        try:
            raw = base64.urlsafe_b64decode(env_key + "==")
            if len(raw) >= 32:
                return raw[:32]
        except Exception:
            pass
        return hashlib.sha256(env_key.encode("utf-8")).digest()

    # On serverless platforms (e.g. Vercel), derive a consistent multi-instance key from admin secret if present
    if os.environ.get("VERCEL") == "1":
        seed = (
            os.environ.get("SIMPPOD_ADMIN_KEY_HASH", "").strip()
            or os.environ.get("SIMPPOD_ADMIN_KEY", "").strip()
        )
        if seed:
            return hashlib.sha256(f"simppod-serverless-vault-v1:{seed}".encode("utf-8")).digest()

    kpath = _vault_key_path()
    kpath.parent.mkdir(parents=True, exist_ok=True)
    if kpath.exists():
        raw = kpath.read_bytes().strip()
        try:
            decoded = base64.urlsafe_b64decode(raw + b"==")
            if len(decoded) == 32:
                return decoded
        except Exception:
            pass
        if len(raw) == 32:
            return raw

    new_key = secrets.token_bytes(32)
    kpath.write_bytes(base64.urlsafe_b64encode(new_key))
    try:
        os.chmod(kpath, 0o600)
    except Exception:
        pass
    return new_key


def vault_algorithm() -> str:
    return "AES-256-GCM" if _AESGCM is not None else "ChaCha20-Poly1305 (RFC 8439)"


def _derive_passphrase_key(passphrase: str, salt: bytes) -> bytes:
    return hashlib.pbkdf2_hmac("sha256", passphrase.encode("utf-8"), salt, 310_000, dklen=32)


def encrypt_bytes(plaintext: bytes, context: str = "vault", passphrase: str = "") -> str:
    """Encrypt bytes with AEAD + HKDF subkey and return compact authenticated token."""
    nonce = secrets.token_bytes(12)
    aad = context.encode("utf-8")
    salt = b""
    if passphrase:
        salt = secrets.token_bytes(16)
        base_key = _derive_passphrase_key(passphrase, salt)
        alg_prefix = "spv1p"
    else:
        base_key = get_master_key()
        alg_prefix = "spv1"
    subkey = _hkdf_sha256(base_key, b"simppod:" + aad)

    if _AESGCM is not None:
        ct_tag = _AESGCM(subkey).encrypt(nonce, plaintext, aad)
        ct, tag = ct_tag[:-16], ct_tag[-16:]
        scheme = "aesgcm"
    else:
        ct, tag = _chacha20_poly1305_seal(subkey, nonce, plaintext, aad)
        scheme = "chacha"

    parts = [
        alg_prefix,
        scheme,
        base64.urlsafe_b64encode(salt).decode("ascii") if salt else "",
        base64.urlsafe_b64encode(nonce).decode("ascii"),
        base64.urlsafe_b64encode(ct).decode("ascii"),
        base64.urlsafe_b64encode(tag).decode("ascii"),
    ]
    return ":".join(parts)


def decrypt_bytes(token: str, context: str = "vault", passphrase: str = "") -> bytes:
    """Verify AEAD authentication tag and decrypt envelope bytes."""
    parts = (token or "").strip().split(":")
    if len(parts) != 6 or parts[0] not in ("spv1", "spv1p"):
        raise ValueError("Invalid encrypted vault envelope")
    alg_prefix, scheme, salt_b64, nonce_b64, ct_b64, tag_b64 = parts
    salt = base64.urlsafe_b64decode(salt_b64) if salt_b64 else b""
    nonce = base64.urlsafe_b64decode(nonce_b64)
    ct = base64.urlsafe_b64decode(ct_b64)
    tag = base64.urlsafe_b64decode(tag_b64)
    aad = context.encode("utf-8")

    if alg_prefix == "spv1p":
        if not passphrase:
            raise ValueError("Passphrase required to unlock encrypted bundle")
        base_key = _derive_passphrase_key(passphrase, salt)
    else:
        base_key = get_master_key()

    subkey = _hkdf_sha256(base_key, b"simppod:" + aad)
    if scheme == "aesgcm":
        if _AESGCM is None:
            raise ValueError("AES-GCM backend unavailable for this envelope")
        try:
            return _AESGCM(subkey).decrypt(nonce, ct + tag, aad)
        except Exception as exc:
            raise ValueError("Encrypted payload failed integrity verification") from exc
    if scheme == "chacha":
        return _chacha20_poly1305_open(subkey, nonce, ct, tag, aad)
    raise ValueError("Unsupported cipher scheme")


def encrypt_json(obj: Any, context: str = "vault", passphrase: str = "") -> str:
    raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return encrypt_bytes(raw, context=context, passphrase=passphrase)


def decrypt_json(token: str, context: str = "vault", passphrase: str = "") -> Any:
    raw = decrypt_bytes(token, context=context, passphrase=passphrase)
    return json.loads(raw.decode("utf-8"))


def mask_secret(secret: str) -> str:
    s = (secret or "").strip()
    if not s:
        return ""
    if len(s) <= 8:
        return "****"
    return f"{s[:3]}••••{s[-4:]}"
