"""Local-only WASAPI spectrum bridge for Codex Dream Skin.

The bridge captures the default Windows output device through WASAPI loopback,
serves a small JSON spectrum on 127.0.0.1, and exposes generic media-key
controls. It does not use Spotify APIs, account credentials, or network music
services.
"""

from __future__ import annotations

import argparse
import ctypes
import json
import math
import os
from pathlib import Path
import signal
import subprocess
import sys
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


SCRIPT_DIR = Path(__file__).resolve().parent
VENDOR_DIR = SCRIPT_DIR / "vendor"
if VENDOR_DIR.is_dir():
    sys.path.insert(0, str(VENDOR_DIR))

try:
    import numpy as np
    import soundcard as sc
except Exception as import_error:  # surfaced by --check and the health endpoint
    np = None
    sc = None
    IMPORT_ERROR = f"{type(import_error).__name__}: {import_error}"
else:
    IMPORT_ERROR = ""


SERVICE_NAME = "codex-dream-skin-audio"
SAMPLE_RATE = 48_000
# 2048 frames at 48 kHz gives the visualizer a fresh spectrum roughly every
# 43 ms. The former 4096-frame window added perceptible input lag.
FRAME_COUNT = 2_048
BAND_COUNT = 64
MEDIA_KEYS = {
    "next": 0xB0,
    "previous": 0xB1,
    "stop": 0xB2,
    "play-pause": 0xB3,
}


class SpectrumState:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.bands = [0.0] * BAND_COUNT
        self.rms = 0.0
        self.peak = 0.08
        self.beat_until = 0.0
        self.previous_bass = 0.0
        self.capture = "starting"
        self.device = ""
        self.error = IMPORT_ERROR
        self.updated_at = time.time()
        self.playing = False

    def update(self, samples, device_name: str) -> None:
        if np is None:
            return
        mono = np.asarray(samples, dtype=np.float32)
        if mono.ndim > 1:
            mono = mono.mean(axis=1)
        if mono.size < 32:
            return

        mono = mono - float(np.mean(mono))
        rms = float(np.sqrt(np.mean(mono * mono)))
        spectrum = np.abs(np.fft.rfft(mono * np.hanning(mono.size)))
        frequencies = np.fft.rfftfreq(mono.size, 1.0 / SAMPLE_RATE)
        edges = np.geomspace(38.0, 17_000.0, BAND_COUNT + 1)
        raw = np.zeros(BAND_COUNT, dtype=np.float32)
        for index in range(BAND_COUNT):
            mask = (frequencies >= edges[index]) & (frequencies < edges[index + 1])
            if np.any(mask):
                raw[index] = float(np.sqrt(np.mean(spectrum[mask] ** 2)))

        compressed = np.log1p(raw * 2.8)
        frame_peak = float(np.percentile(compressed, 96)) if compressed.size else 0.0
        with self.lock:
            self.peak = max(frame_peak, self.peak * 0.986, 0.025)
            normalized = np.clip(compressed / self.peak, 0.0, 1.35) ** 0.72
            previous = np.asarray(self.bands, dtype=np.float32)
            rates = np.where(normalized > previous, 0.72, 0.28)
            smoothed = previous + (normalized - previous) * rates
            self.bands = [round(float(value), 4) for value in smoothed]
            self.rms = round(min(1.0, rms * 18.0), 4)
            bass = float(np.mean(smoothed[:12]))
            if bass > max(0.22, self.previous_bass * 1.32) and time.monotonic() >= self.beat_until:
                self.beat_until = time.monotonic() + 0.13
            self.previous_bass = self.previous_bass * 0.58 + bass * 0.42
            self.capture = "live"
            self.device = device_name
            self.error = ""
            self.playing = rms > 0.00065
            self.updated_at = time.time()

    def mark_error(self, error: BaseException) -> None:
        with self.lock:
            self.capture = "unavailable"
            self.error = f"{type(error).__name__}: {error}"[:280]
            self.playing = False
            self.updated_at = time.time()

    def snapshot(self) -> dict:
        with self.lock:
            bands = list(self.bands)
            capture = self.capture
            error = self.error
            device = self.device
            updated_at = self.updated_at
            playing = self.playing
            rms = self.rms
            beat = time.monotonic() < self.beat_until
        return {
            "service": SERVICE_NAME,
            "version": 1,
            "capture": capture,
            "device": device,
            "bands": bands,
            "bass": round(sum(bands[:12]) / 12, 4),
            "mid": round(sum(bands[12:38]) / 26, 4),
            "treble": round(sum(bands[38:]) / 26, 4),
            "rms": rms,
            "beat": beat,
            "playing": playing,
            "updatedAt": updated_at,
            "error": error,
        }


def capture_loop(state: SpectrumState, stop_event: threading.Event) -> None:
    if sc is None:
        state.mark_error(RuntimeError(IMPORT_ERROR or "SoundCard is unavailable"))
        return
    while not stop_event.is_set():
        try:
            speaker = sc.default_speaker()
            if speaker is None:
                raise RuntimeError("Windows has no default output device")
            microphone = sc.get_microphone(speaker.id, include_loopback=True)
            if microphone is None:
                raise RuntimeError("WASAPI loopback device was not found")
            device_name = str(speaker)
            with microphone.recorder(samplerate=SAMPLE_RATE, blocksize=FRAME_COUNT) as recorder:
                while not stop_event.is_set():
                    state.update(recorder.record(numframes=FRAME_COUNT), device_name)
        except Exception as error:
            state.mark_error(error)
            stop_event.wait(2.0)


def send_media_key(command: str) -> None:
    virtual_key = MEDIA_KEYS.get(command)
    if virtual_key is None:
        raise ValueError(f"Unsupported media command: {command}")
    key_event_up = 0x0002
    ctypes.windll.user32.keybd_event(virtual_key, 0, 0, 0)
    ctypes.windll.user32.keybd_event(virtual_key, 0, key_event_up, 0)


def spotify_is_running() -> bool:
    creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        output = subprocess.check_output(
            ["tasklist", "/FI", "IMAGENAME eq Spotify.exe", "/NH"],
            text=True,
            errors="replace",
            creationflags=creation_flags,
        )
        return "spotify.exe" in output.lower()
    except Exception:
        return False


def launch_spotify_and_resume(stop_event: threading.Event, state: SpectrumState) -> None:
    if spotify_is_running():
        if not stop_event.wait(1.2) and not state.snapshot()["playing"]:
            send_media_key("play-pause")
        return
    candidates = [
        Path(os.environ.get("APPDATA", "")) / "Spotify" / "Spotify.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "WindowsApps" / "Spotify.exe",
    ]
    executable = next((path for path in candidates if path.is_file()), None)
    if executable is None:
        return
    creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "DETACHED_PROCESS", 0)
    subprocess.Popen(
        [str(executable)],
        cwd=str(executable.parent),
        creationflags=creation_flags,
        close_fds=True,
    )
    if not stop_event.wait(7.0):
        send_media_key("play-pause")


def make_handler(state: SpectrumState, stop_event: threading.Event):
    class Handler(BaseHTTPRequestHandler):
        server_version = "CodexDreamSkinAudio/1"

        def log_message(self, _format: str, *_args) -> None:
            return

        def _headers(self, status: int, length: int = 0) -> None:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(length))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Cross-Origin-Resource-Policy", "cross-origin")
            self.end_headers()

        def _json(self, status: int, payload: dict) -> None:
            body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            self._headers(status, len(body))
            self.wfile.write(body)

        def do_OPTIONS(self) -> None:
            self._headers(HTTPStatus.NO_CONTENT)

        def do_GET(self) -> None:
            path = self.path.partition("?")[0].rstrip("/")
            if path in ("", "/health", "/spectrum"):
                self._json(HTTPStatus.OK, state.snapshot())
                return
            self._json(HTTPStatus.NOT_FOUND, {"service": SERVICE_NAME, "error": "not found"})

        def do_POST(self) -> None:
            if self.path.rstrip("/") == "/spotify/start":
                threading.Thread(
                    target=launch_spotify_and_resume,
                    args=(stop_event, state),
                    daemon=True,
                ).start()
                self._json(HTTPStatus.ACCEPTED, {"service": SERVICE_NAME, "ok": True})
                return
            command = self.path.removeprefix("/media/").strip("/")
            if command not in MEDIA_KEYS:
                self._json(HTTPStatus.NOT_FOUND, {"service": SERVICE_NAME, "error": "unsupported command"})
                return
            try:
                send_media_key(command)
                self._json(HTTPStatus.OK, {"service": SERVICE_NAME, "ok": True, "command": command})
            except Exception as error:
                self._json(
                    HTTPStatus.INTERNAL_SERVER_ERROR,
                    {"service": SERVICE_NAME, "ok": False, "error": str(error)[:240]},
                )

    return Handler


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Codex Dream Skin local audio bridge")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=17861)
    parser.add_argument("--auto-spotify", action="store_true")
    parser.add_argument("--check", action="store_true")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if args.check:
        if IMPORT_ERROR:
            print(IMPORT_ERROR, file=sys.stderr)
            return 1
        speaker = sc.default_speaker()
        if speaker is None:
            print("No default Windows speaker is available", file=sys.stderr)
            return 1
        print(json.dumps({"service": SERVICE_NAME, "speaker": str(speaker)}, ensure_ascii=False))
        return 0
    if args.host not in ("127.0.0.1", "localhost"):
        print("The audio bridge only binds to loopback", file=sys.stderr)
        return 2
    if not 1024 <= args.port <= 65535:
        print("Port must be between 1024 and 65535", file=sys.stderr)
        return 2

    stop_event = threading.Event()
    state = SpectrumState()
    capture_thread = threading.Thread(target=capture_loop, args=(state, stop_event), daemon=True)
    capture_thread.start()
    if args.auto_spotify:
        threading.Thread(target=launch_spotify_and_resume, args=(stop_event, state), daemon=True).start()

    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(state, stop_event))
    server.daemon_threads = True

    def stop_server(_signum=None, _frame=None) -> None:
        stop_event.set()
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGINT, stop_server)
    signal.signal(signal.SIGTERM, stop_server)
    try:
        server.serve_forever(poll_interval=0.25)
    finally:
        stop_event.set()
        server.server_close()
        capture_thread.join(timeout=2.0)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
