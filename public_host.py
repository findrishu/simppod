"""1-click Public Host Launcher for SimpPod.

Starts SimpPod locally (no login or cookies needed for full 3-5+ min audio)
and creates an instant HTTPS Cloudflare Quick Tunnel URL copied to clipboard
so phones, Android APK, and Broadcast friends can stream full tracks anywhere.
"""

from __future__ import annotations

import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser

import uvicorn

from backend.main import app


_TUNNEL_URL_RE = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com", re.I)


def _find_free_port(preferred: int = 8000) -> int:
    for port in range(preferred, preferred + 20):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            if sock.connect_ex(("127.0.0.1", port)) != 0:
                return port
    return preferred


def _wait_health(url: str, timeout: float = 15.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.25)
    return False


def _ensure_cloudflared() -> str | None:
    found = shutil.which("cloudflared")
    if found:
        return found
    candidates = [
        r"C:\Program Files (x86)\cloudflared\cloudflared.exe",
        r"C:\Program Files\cloudflared\cloudflared.exe",
    ]
    for path in candidates:
        if Path(path).is_file():
            return path
    winget = shutil.which("winget")
    if winget:
        print("[SimpPod] Installing Cloudflare Quick Tunnel (one-time setup)...")
        subprocess.run(
            [
                winget,
                "install",
                "--id",
                "Cloudflare.cloudflared",
                "-e",
                "--accept-source-agreements",
                "--accept-package-agreements",
            ],
            check=False,
        )
        found = shutil.which("cloudflared")
        if found:
            return found
        for path in candidates:
            if Path(path).is_file():
                return path
    return None


def _copy_clipboard(text: str) -> None:
    if sys.platform != "win32":
        return
    try:
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        subprocess.run(["clip"], input=text.encode("utf-8"), check=False, creationflags=flags)
    except Exception:
        pass


def main() -> None:
    bg_mode = "--background" in sys.argv
    port = _find_free_port(int(os.environ.get("SIMPPOD_PORT", "8000")))
    local_url = f"http://127.0.0.1:{port}"
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    threading.Thread(target=server.run, daemon=True).start()
    _wait_health(f"{local_url}/api/health")

    cf = _ensure_cloudflared()
    if not cf:
        if not bg_mode:
            print(f"\n[SimpPod] Local server running at {local_url}/player")
            print("[SimpPod] Install Cloudflare Tunnel from https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/ for public URLs.")
            webbrowser.open(f"{local_url}/player")
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            server.should_exit = True
        return

    if not bg_mode:
        print("\n[SimpPod] Creating instant public HTTPS link (full 3-5+ min audio, zero cookies)...")
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0
    proc = subprocess.Popen(
        [cf, "tunnel", "--url", local_url],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="ignore",
        creationflags=flags,
    )
    opened = False
    url_file = Path(__file__).resolve().parent / "data" / "public_url.txt"
    try:
        assert proc.stdout is not None
        for line in proc.stdout:
            m = _TUNNEL_URL_RE.search(line)
            if m and not opened:
                opened = True
                pub_url = f"{m.group(0)}/player"
                _copy_clipboard(pub_url)
                try:
                    url_file.parent.mkdir(parents=True, exist_ok=True)
                    url_file.write_text(pub_url, encoding="utf-8")
                except Exception:
                    pass
                if not bg_mode:
                    print("\n============================================================")
                    print("  LIVE PUBLIC LINK (copied to clipboard!):")
                    print(f"  {pub_url}")
                    print("============================================================\n")
                    print("Share this link with friends, phone Chrome, or paste in Android App -> Server URL.")
                    print("Keep this window open while listening. Press Ctrl+C to stop.\n")
                    webbrowser.open(pub_url)
    except KeyboardInterrupt:
        pass
    finally:
        proc.terminate()
        server.should_exit = True


if __name__ == "__main__":
    main()
