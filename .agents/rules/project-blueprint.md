---
trigger: always_on
description: Project blueprint, work ethic, and architecture for NEONPULSE 2 (Webcam Edition).
---

# NEONPULSE 2 — Project Blueprint & Agent Guidelines

## 1. Mission & Audience
- **What we are building:** A bright neon cyberpunk rhythm game (**NEONPULSE 2**, branched from `main`) powered by **any standard webcam + MediaPipe + cvzone** — supporting **1-Player (2 Lanes / 2 Hands)** by default and **2-Player Co-Op (4 Lanes / 4 Hands)**! *(The original Ultraleap IR-camera edition + Air-Drum Kit remain preserved on `main`.)*
- **Target audience:** Children aged **10–16**.
- **Educational goal:** Teach kids real-world technologies (RGB computer vision, MediaPipe 21-landmark hand tracking, `cvzone` + OpenCV, WebSockets, Web Audio 4-stem DSP / AI stem separation, PWAs) and show how **Antigravity** lets people build and remix interactive software rapidly.

## 2. Work Ethic & Engineering Principles
- **Zero build friction:** Keep the web app clean, modular **Vanilla HTML5 + CSS + ES Modules (`src/*.js`)** with zero npm/bundler bloat so kids can inspect code, live-prompt Antigravity, and refresh in seconds.
- **Bright neon cyberpunk aesthetic:** Preserve high-contrast neon energy on deep obsidian (`#ff2a85` Magenta, `#00f5ff` Cyan, `#c8ff00` Acid Lime, `#ff9500` Solar Orange, `#b829ff` Violet) with clean, uncluttered menus and playfield.
- **Always dual-mode & web-host ready:** Works identically both locally (`START_GAME.bat` / `server.mjs` + optional Python `cvzone` bridge) AND on static HTTPS hosts (GitHub Pages / Firebase Hosting / Cloudflare Pages via Browser MediaPipe + IndexedDB song storage). Keyboard controls (`D`/`F`/`J`/`K`) always remain active alongside webcam tracking.
- **Security & hygiene:** Never use `innerHTML` with user-supplied filenames/strings, keep `server.mjs` restricted to public web assets (never serve `.git/`, `.agents/`, or scripts), and keep Smart Bass Boost always ON.
- **Verify every change:** Run syntax checks (`node --check` on `.js`/`.mjs`, `python -m py_compile` on `.py`) after edits.

## 3. Lightweight Architecture Map
- `index.html` & `styles.css` — Startup Webcam vs. Keyboard choice popup, Song/4-Stem Menu (`Normal`/`Hard`, `2 Player` toggle, `Start/Stop Webcam`), slim top progress meter & HUD, Tech X-Ray panel.
- `manifest.webmanifest` & `sw.js` — Subpath-safe PWA metadata & network-first service worker.
- `server.mjs` / `START_GAME.bat` / `launch_game.ps1` / `CREATE_DESKTOP_SHORTCUT.bat` — Hardened local static server + custom `songs/` API + silent maximized Windows app launcher.
- `src/config.js` — Lane definitions (2-lane 1P & 4-lane 2P), `normal`/`hard` presets, lane spacing layout, Air-Drum strike thresholds, and Smart Bass defaults.
- `src/browserWebcamTracker.js` — Zero-Python in-browser MediaPipe HandLandmarker (`@mediapipe/tasks-vision`, up to 4 hands) with mirrored `<video>` feed.
- `src/handTracker.js` — Unified 4-hand tracker (Python `cvzone` bridge on `localhost` → Browser MediaPipe → Keyboard/Mouse & AI Demo) + vertical velocity Air-Drum strike detection.
- `src/handRenderer.js` — Holographic VR-style human hand renderer (2 hands in 1P, 4 hands in 2P) with Fresnel rim glow, 21-joint internal skeleton, and strike rings.
- `src/audioEngine.js` — 4-stem Web Audio engine (3 built-in offline-rendered synthwave tracks, drag-and-drop Demucs 4-stem / single MP3 auto-charter, always-on Smart Bass Boost, per-stem miss ducking, automatic local `songs/` or browser IndexedDB persistence).
- `src/gameEngine.js` — 3D-perspective cyber highway, optional Cyber-Cam mirrored backdrop (`C`), synthwave horizon/skyline, hold beams, particles, and Overdrive 2X.
- `src/techXray.js` — Toggleable (`T`) live telemetry overlay (FPS, packet rate, 1P/2P hand coordinates, hit timing delta, live FFT spectrum).
- `src/main.js` — Safe DOM wiring, hotkeys, webcam toggle, and game lifecycle.
- `bridge/webcam_bridge.py` & `bridge/requirements.txt` — Optional Python `cvzone` + `mediapipe` + OpenCV 4-hand WebSocket bridge (`--show-cam`, `--camera N`, `--simulate`; requires Python 3.9–3.12).

## 4. Future Note
- When revisiting `drum_kit/` on `main`, use the **first segment of the index finger** as the drumstick strike point for higher precision.
