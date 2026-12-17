# ⚡ NEONPULSE 2

A bright neon cyberpunk rhythm game for **10–16 year olds** powered by **any standard webcam** — playable right in Chrome/Edge with zero installs, or locally with **Python + MediaPipe + `cvzone` + OpenCV**!

---

## ✨ Key Features

- **1-Player (2 Lanes / 2 Hands) & 2-Player Co-Op (4 Lanes / 4 Hands):** Starts in 2-lane mode by default; toggle **2 Player Mode** to unlock 4 lanes and track up to **4 hands simultaneously** on a single webcam!
- **Play Anywhere (Zero-Install Web or Local App):**
  1. **Browser MediaPipe Hands (`src/browserWebcamTracker.js`):** Runs 100% locally inside Chrome/Edge via WebAssembly/GPU — no Python install needed, works on Windows, Mac, and Chromebooks, and zero webcam video ever leaves your device.
  2. **Python `cvzone` + `mediapipe` + OpenCV Bridge (`bridge/webcam_bridge.py`):** Optional local WebSocket bridge (`ws://127.0.0.1:8765`) for teaching Python Computer Vision, including `--show-cam` to display the live `cvzone` landmark window.
  3. **Always-On Keyboard & Mouse:** Choose **Keyboard & Mouse Only** at startup, toggle **Start / Stop Webcam** anytime, and use keys `D` `F` `J` `K` even while webcam tracking is active.
- **4-Stem Multi-Track Audio Engine:** 3 built-in synthwave tracks + drag-and-drop **Demucs 4-stem folders** or single MP3s (saved automatically to `songs/` locally or privately in browser IndexedDB on web hosts), per-stem miss ducking, and always-on **Smart Bass Boost**.
- **Normal & Hard Modes + Tech X-Ray (`T` key):** Live FPS, 21-joint hand coordinates, hit timing delta in ms, live Web Audio FFT spectrum, and optional Cyber-Cam mirrored backdrop (`C` key).
- **Installable PWA & Standalone Windows Launcher:** Install straight from Chrome/Edge's address bar on web hosts, or double-click `START_GAME.bat` / `CREATE_DESKTOP_SHORTCUT.bat` locally for a clean maximized window with automatic cleanup on close.

---

## 🚀 Quick Start (Local)

### Option A — Instant Browser Webcam (Zero Python Setup)
1. Double-click **`START_GAME.bat`** (or run `node server.mjs` and open **http://localhost:3000**).
2. Click **📷 ENABLE WEBCAM** (or **⌨️ KEYBOARD & MOUSE ONLY**) on the startup screen.
3. Hold both hands up, pick a track, and click **⚡ LAUNCH TRACK**!

### Option B — Python `cvzone` + `mediapipe` + OpenCV Bridge *(Optional CV Workshop Mode)*
> **Python version note:** MediaPipe pre-built PyPI wheels currently target **Python 3.9–3.12**.

```powershell
py -3.12 -m venv .venv-webcam
.\.venv-webcam\Scripts\Activate.ps1
pip install -r bridge/requirements.txt

# Run the webcam bridge (or let START_GAME.bat launch it automatically!)
python bridge/webcam_bridge.py

# Optional: show the live OpenCV + cvzone skeleton debug window
python bridge/webcam_bridge.py --show-cam
```

*(Tip: Test the WebSocket pipeline without a webcam using `python bridge/webcam_bridge.py --simulate`.)*

---

## 📜 License & Remixing

**NEONPULSE 2** is licensed under **[CC BY-NC-SA 4.0](LICENSE)** (Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International):

- **Play, learn, and remix freely** for personal, classroom, or educational use.
- **Credit & link back** to this repository if you share a remix or modified version.
- **No commercial resale** — please do not sell this game or remixes of it.
