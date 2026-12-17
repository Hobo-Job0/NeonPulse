"""
NEON PULSE 2 // MediaPipe + cvzone Dual-Hand Webcam Bridge
----------------------------------------------------------
Captures live video from a standard webcam using OpenCV, detects up to 2 hands
(21 landmarks per hand) via `cvzone.HandTrackingModule.HandDetector` (powered by
Google MediaPipe Hands), and streams 60 FPS skeletal hand frames over
ws://127.0.0.1:8765 to the NEON PULSE 2 browser game.

Usage:
  1) Standard webcam tracking (headless, silent):
       python bridge/webcam_bridge.py
  2) Show live OpenCV + cvzone debug preview window (great for teaching kids CV!):
       python bridge/webcam_bridge.py --show-cam
  3) Select a specific USB webcam index (default 0):
       python bridge/webcam_bridge.py --camera 1
  4) Test WebSocket pipeline without a webcam plugged in:
       python bridge/webcam_bridge.py --simulate

Note on Python versions:
  MediaPipe pre-built PyPI wheels currently support Python 3.9 - 3.12.
  If your PC has Python 3.13/3.14, create a Python 3.12 venv (.venv) or use
  NEON PULSE 2's built-in Browser MediaPipe Webcam mode directly in Chrome/Edge.
"""

import argparse
import asyncio
import json
import math
import sys
import threading
import time

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

try:
    import websockets
except ImportError:
    raise SystemExit(
        "Missing dependency: websockets.\n"
        "Install dependencies with:  pip install -r bridge/requirements.txt"
    )


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


class SharedFrameStore:
    def __init__(self):
        self._lock = threading.Lock()
        self._hands = []
        self._frame_id = 0
        self._device_connected = False
        self._camera_label = ""
        self._tracker_name = "CVZONE + MEDIAPIPE"

    def set_device(self, connected: bool, label: str = "", tracker_name: str = "CVZONE + MEDIAPIPE"):
        with self._lock:
            self._device_connected = connected
            self._camera_label = label
            self._tracker_name = tracker_name
            if not connected:
                self._hands = []

    def update(self, hands, frame_id: int):
        with self._lock:
            self._hands = hands
            self._frame_id = frame_id
            if frame_id > 0 or hands:
                self._device_connected = True

    def snapshot(self):
        with self._lock:
            return {
                "frameId": self._frame_id,
                "tracker": self._tracker_name,
                "deviceConnected": self._device_connected,
                "deviceSerial": self._camera_label,
                "hands": self._hands,
            }


def _norm_point(px: float, py: float, pz: float, img_w: int, img_h: int):
    """Map webcam pixel coords into comfortable game-screen normalized coords (0..1)."""
    # Slight horizontal margin (0.08..0.92) lets students reach Lanes 1 & 4 effortlessly
    raw_x = px / max(1, img_w)
    raw_y = py / max(1, img_h)
    nx = clamp((raw_x - 0.08) / 0.84, 0.03, 0.97)
    # Map webcam vertical range comfortably across playfield (0.14..0.94)
    ny = clamp(0.14 + ((raw_y - 0.10) / 0.80) * 0.80, 0.12, 0.96)
    nz = clamp(0.5 - (pz / max(1, img_w)) * 1.4, 0.0, 1.0)
    return {"x": round(nx, 4), "y": round(ny, 4), "z": round(nz, 4)}


def _norm_to_virtual_mm(norm_pt: dict):
    """
    Convert normalized webcam coordinates into virtual millimeter coordinates
    compatible with NEON PULSE's Air-Drum downward strike detector & Tech X-Ray:
      - x: -210..+210 mm (left to right)
      - y:  370..90 mm  (higher hand on screen -> larger y mm; downward chop -> negative vyMmPerSec!)
      - z: -120..+120 mm
    """
    return {
        "x": round((norm_pt["x"] - 0.5) * 420.0, 1),
        "y": round(90.0 + (1.0 - norm_pt["y"]) * 280.0, 1),
        "z": round((norm_pt["z"] - 0.5) * 240.0, 1),
    }


def _convert_cvzone_hands(raw_hands, img_w: int, img_h: int):
    """Convert cvzone HandDetector output (up to 4 hands for 2-player mode) into 21-joint hand frames."""
    converted = []

    for idx, h in enumerate(raw_hands[:4]):
        lm = h.get("lmList", [])
        if len(lm) < 21:
            continue

        # MediaPipe 21-landmark indices:
        # 0 = wrist; palm core = average of wrist(0) & knuckles(5, 9, 13, 17)
        palm_indices = (0, 5, 9, 13, 17)
        palm_px = sum(lm[i][0] for i in palm_indices) / len(palm_indices)
        palm_py = sum(lm[i][1] for i in palm_indices) / len(palm_indices)
        palm_pz = sum((lm[i][2] if len(lm[i]) > 2 else 0.0) for i in palm_indices) / len(palm_indices)

        palm_norm = _norm_point(palm_px, palm_py, palm_pz, img_w, img_h)
        wrist_norm = _norm_point(lm[0][0], lm[0][1], lm[0][2] if len(lm[0]) > 2 else 0.0, img_w, img_h)

        # 5 fingers x 4 joints: [MCP/CMC, PIP/MCP, DIP/IP, TIP]
        finger_chains = (
            (1, 2, 3, 4),      # Thumb
            (5, 6, 7, 8),      # Index
            (9, 10, 11, 12),   # Middle
            (13, 14, 15, 16),  # Ring
            (17, 18, 19, 20),  # Pinky
        )
        fingers_norm = [
            [
                _norm_point(lm[j][0], lm[j][1], lm[j][2] if len(lm[j]) > 2 else 0.0, img_w, img_h)
                for j in chain
            ]
            for chain in finger_chains
        ]

        # Pinch (thumb tip 4 <-> index tip 8) & Grab (fingertip closeness to palm)
        palm_scale = max(25.0, math.hypot(lm[5][0] - lm[17][0], lm[5][1] - lm[17][1]))
        pinch_dist = math.hypot(lm[4][0] - lm[8][0], lm[4][1] - lm[8][1])
        pinch = clamp(1.0 - (pinch_dist / (palm_scale * 1.15)), 0.0, 1.0)

        tip_dists = [
            math.hypot(lm[t][0] - palm_px, lm[t][1] - palm_py) / palm_scale
            for t in (8, 12, 16, 20)
        ]
        avg_tip_ratio = sum(tip_dists) / 4.0
        grab = clamp(1.0 - ((avg_tip_ratio - 0.75) / 1.25), 0.0, 1.0)

        # Determine handedness robustly (handles cvzone v2 "Unknown" fallback cleanly!)
        raw_type = str(h.get("type", "")).strip().lower()
        if raw_type in ("left", "right"):
            side = raw_type
        else:
            side = "left" if palm_norm["x"] < 0.5 else "right"

        converted.append(
            {
                "id": idx + 1,
                "type": side,
                "palmNorm": palm_norm,
                "wristNorm": wrist_norm,
                "fingersNorm": fingers_norm,
                "palmMm": _norm_to_virtual_mm(palm_norm),
                "pinch": round(pinch, 3),
                "grab": round(grab, 3),
            }
        )

    # Sort left-to-right on screen for stable 1-player (2-hand) and 2-player (4-hand) assignment
    converted.sort(key=lambda item: item["palmNorm"]["x"])
    if len(converted) == 2 and converted[0]["type"] == converted[1]["type"]:
        converted[0]["type"] = "left"
        converted[1]["type"] = "right"

    return converted


def start_webcam_thread(
    store: SharedFrameStore,
    stop_event: threading.Event,
    camera_index: int = 0,
    show_cam: bool = False,
):
    try:
        import cv2
        from cvzone.HandTrackingModule import HandDetector
    except ImportError as exc:
        raise SystemExit(
            f"\nMissing Computer Vision dependency: {exc}\n"
            "Install MediaPipe + cvzone + OpenCV in a Python 3.10-3.12 virtual environment:\n"
            "  pip install -r bridge/requirements.txt\n\n"
            "Or test the WebSocket pipeline without a camera:\n"
            "  python bridge/webcam_bridge.py --simulate\n"
        )

    def runner():
        # Prefer DirectShow on Windows for fast camera startup
        cap = cv2.VideoCapture(camera_index, cv2.CAP_DSHOW) if sys.platform.startswith("win") else cv2.VideoCapture(camera_index)
        if not cap.isOpened():
            cap = cv2.VideoCapture(camera_index)

        if not cap.isOpened():
            print(f"[Webcam] Could not open webcam index {camera_index}.", flush=True)
            store.set_device(False, "")
            return

        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
        cap.set(cv2.CAP_PROP_FPS, 60)

        detector = HandDetector(
            staticMode=False,
            maxHands=4,
            modelComplexity=1,
            detectionCon=0.65,
            minTrackCon=0.6,
        )

        store.set_device(True, f"Webcam #{camera_index}", "CVZONE + MEDIAPIPE")
        print(f"[Webcam] MediaPipe + cvzone tracking live on Webcam #{camera_index}!", flush=True)

        frame_id = 0
        try:
            while not stop_event.is_set():
                ok, frame = cap.read()
                if not ok or frame is None:
                    time.sleep(0.01)
                    continue

                # Mirror horizontally so moving your right hand moves right on screen!
                frame = cv2.flip(frame, 1)
                h, w = frame.shape[:2]

                hands, annotated = detector.findHands(frame, draw=show_cam, flipType=False)
                frame_id += 1
                converted = _convert_cvzone_hands(hands, w, h)
                store.update(converted, frame_id)

                if show_cam:
                    cv2.putText(
                        annotated,
                        f"NEON PULSE 2 // cvzone + MediaPipe | Hands: {len(converted)} (Q to close)",
                        (12, 28),
                        cv2.FONT_HERSHEY_SIMPLEX,
                        0.55,
                        (0, 245, 255),
                        2,
                    )
                    cv2.imshow("NEON PULSE 2 // Webcam CV View", annotated)
                    if (cv2.waitKey(1) & 0xFF) == ord("q"):
                        stop_event.set()
                        break
        finally:
            cap.release()
            if show_cam:
                cv2.destroyAllWindows()
            store.set_device(False, "")

    t = threading.Thread(target=runner, daemon=True)
    t.start()
    return t


def start_simulator_thread(store: SharedFrameStore, stop_event: threading.Event):
    print("[Simulator] Streaming 2 synthetic MediaPipe webcam hands over WebSocket...", flush=True)
    store.set_device(True, "SIMULATED-WEBCAM", "CVZONE SIMULATOR")

    def runner():
        fid = 0
        t0 = time.perf_counter()
        while not stop_event.is_set():
            t = time.perf_counter() - t0
            fid += 1
            hands = []
            for side, base_x, phase in (("left", 0.36, 0.0), ("right", 0.64, 1.7)):
                nx = clamp(base_x + math.sin(t * 2.1 + phase) * 0.11, 0.1, 0.9)
                ny = clamp(0.74 + math.cos(t * 3.2 + phase) * 0.09, 0.25, 0.9)
                palm_norm = {"x": round(nx, 4), "y": round(ny, 4), "z": 0.5}
                hands.append(
                    {
                        "id": 1 if side == "left" else 2,
                        "type": side,
                        "palmNorm": palm_norm,
                        "palmMm": _norm_to_virtual_mm(palm_norm),
                        "pinch": 0.0,
                        "grab": round(0.35 + 0.35 * math.sin(t * 3.5 + phase), 3),
                    }
                )
            store.update(hands, fid)
            time.sleep(1.0 / 60.0)

    t = threading.Thread(target=runner, daemon=True)
    t.start()
    return t


async def run_ws_server(store: SharedFrameStore, host: str, port: int, stop_event: threading.Event):
    clients = set()

    async def handler(ws):
        clients.add(ws)
        print(f"[Bridge] Browser connected ({len(clients)} client(s))", flush=True)
        try:
            async for _ in ws:
                pass
        finally:
            clients.discard(ws)
            print(f"[Bridge] Browser disconnected ({len(clients)} client(s))", flush=True)

    async def broadcaster():
        while not stop_event.is_set():
            if clients:
                payload = json.dumps(store.snapshot())
                dead = []
                for ws in list(clients):
                    try:
                        await asyncio.wait_for(ws.send(payload), timeout=0.5)
                    except Exception:
                        dead.append(ws)
                for ws in dead:
                    clients.discard(ws)
            await asyncio.sleep(1.0 / 60.0)

    async with websockets.serve(handler, host, port, max_size=65536):
        print(f"\n  ⚡ NEONPULSE 2 Webcam Bridge (MediaPipe + cvzone) listening on ws://{host}:{port}\n", flush=True)
        await broadcaster()


def main():
    parser = argparse.ArgumentParser(description="MediaPipe + cvzone 2-Hand Webcam Bridge for NEON PULSE 2")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--camera", type=int, default=0, help="Webcam index (default: 0)")
    parser.add_argument("--show-cam", action="store_true", help="Display live OpenCV + cvzone hand tracking preview window")
    parser.add_argument("--simulate", action="store_true", help="Stream simulated 2-hand data without a webcam")
    args = parser.parse_args()

    store = SharedFrameStore()
    stop_event = threading.Event()

    if args.simulate:
        worker = start_simulator_thread(store, stop_event)
    else:
        worker = start_webcam_thread(store, stop_event, camera_index=args.camera, show_cam=args.show_cam)

    try:
        asyncio.run(run_ws_server(store, args.host, args.port, stop_event))
    except KeyboardInterrupt:
        print("\n[Bridge] Shutting down...")
    finally:
        stop_event.set()
        worker.join(timeout=1.5)


if __name__ == "__main__":
    main()
