/**
 * Unified Dual-Hand Tracking Manager (NEON PULSE 2 // WEBCAM EDITION)
 * Supports:
 *   1. Python MediaPipe + cvzone Webcam Bridge (ws://127.0.0.1:8765) -> Full 2 hands, 21 joints each
 *   2. Built-In Browser MediaPipe HandLandmarker (getUserMedia) -> Zero-Python 2-hand webcam fallback
 *   3. Interactive Dual-Hand Simulator (Mouse + Keys D/F/J/K) + AI Showcase Demo
 */

import { AIR_DRUM_DEFAULTS, LANE_SPACING_CONFIG, TRACKING_DEFAULTS, getLaneLayout } from './config.js';
import { BrowserWebcamTracker } from './browserWebcamTracker.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Generates an articulated 21-joint hand skeleton around a palm point
 * (Used for Simulator mode, AI Demo mode, and TouchFree single-cursor fallback)
 */
export function buildProceduralHand(side, palmX, palmY, scale = 1.0, curl = 0.0, time = 0) {
  const mirror = side === 'left' ? -1 : 1;
  // Base radius in normalized screen coordinates
  const rx = 0.048 * scale;
  const ry = 0.085 * scale;

  const wrist = { x: palmX - mirror * rx * 0.05, y: palmY + ry * 0.72 };

  // Finger specs: [angleOffset, lengthFactor, baseOffsetX, baseOffsetY]
  const fingerDefs = [
    { angle: -0.92 * mirror, len: 0.72, bx: -0.58 * mirror, by: 0.16 }, // Thumb
    { angle: -0.26 * mirror, len: 1.02, bx: -0.34 * mirror, by: -0.34 }, // Index
    { angle: -0.04 * mirror, len: 1.14, bx: -0.05 * mirror, by: -0.40 }, // Middle
    { angle: 0.18 * mirror, len: 1.04, bx: 0.24 * mirror, by: -0.34 },   // Ring
    { angle: 0.42 * mirror, len: 0.84, bx: 0.48 * mirror, by: -0.20 },   // Pinky
  ];

  const fingers = fingerDefs.map((f, idx) => {
    const wave = Math.sin(time * 3.2 + idx * 0.8 + (side === 'left' ? 0 : 1.5)) * 0.03;
    const effectiveLen = f.len * (1 - curl * 0.38);
    const mcp = {
      x: palmX + f.bx * rx,
      y: palmY + f.by * ry,
    };

    const dirX = Math.sin(f.angle + wave);
    const dirY = -Math.cos(f.angle + wave);

    const pip = {
      x: mcp.x + dirX * rx * 0.48 * effectiveLen,
      y: mcp.y + dirY * ry * 0.46 * effectiveLen,
    };
    const dip = {
      x: pip.x + dirX * rx * 0.36 * effectiveLen,
      y: pip.y + dirY * ry * 0.34 * effectiveLen,
    };
    const tip = {
      x: dip.x + dirX * rx * 0.28 * effectiveLen,
      y: dip.y + dirY * ry * 0.26 * effectiveLen,
    };

    return [mcp, pip, dip, tip];
  });

  return { wrist, fingers };
}

const ALL_HAND_SLOTS = ['left', 'right', 'p2Left', 'p2Right'];

function createEmptyHandState(slot) {
  const isLeftAnatomical = slot === 'left' || slot === 'p2Left';
  const defaultX =
    slot === 'left' ? 0.30 : slot === 'right' ? 0.44 : slot === 'p2Left' ? 0.56 : 0.70;
  return {
    slot,
    side: isLeftAnatomical ? 'left' : 'right',
    player: slot === 'p2Left' || slot === 'p2Right' ? 2 : 1,
    active: false,
    appearProgress: 0,
    lockFlash: 0,
    palm: { x: defaultX, y: 0.78, z: 0.5 },
    rawMm: { x: 0, y: 0, z: 0 },
    wrist: { x: defaultX, y: 0.86 },
    fingers: [],
    pinch: 0,
    grab: 0,
    velocityX: 0,
    velocityY: 0,
    vyMmPerSec: 0,
    ySamples: [],
    strikeArmed: true,
    strikeTriggered: false,
    _pendingStrike: false,
    strikeCooldown: 0,
    strikeVisual: 0,
    strikeLowestY: 0,
    laneIndex: -1,
    trail: [],
    hitPulse: 0,
    lastSeenMs: 0,
  };
}

export class HandTracker {
  constructor() {
    this.autoDemo = false;
    this.laneSpacing = LANE_SPACING_CONFIG.default;
    this.twoPlayerMode = false;
    this.laneCount = 2; // Default 1-Player (2 lanes); toggle "2 Player" -> 4 lanes (4 hands)
    this.webcamEnabled = false; // Controlled by startup popup & Start/Stop Webcam button

    this.hands = {
      left: createEmptyHandState('left'),
      right: createEmptyHandState('right'),
      p2Left: createEmptyHandState('p2Left'),
      p2Right: createEmptyHandState('p2Right'),
    };

    // Connection states
    this.source = 'KEYBOARD & MOUSE';
    this.webcamConnected = false; // True when Python cvzone bridge OR Browser MediaPipe webcam is active
    this.bridgeTrackerName = 'CVZONE + MEDIAPIPE';
    this.wsStatusText = 'Checking cvzone + MediaPipe bridge on ws://127.0.0.1:8765…';
    this.bridgeWs = null;
    this.lastExternalFrameMs = 0;
    this.packetsPerSec = 0;
    this._packetCounterWindow = 0;
    this._packetTimer = performance.now();

    // Built-in Browser MediaPipe Webcam fallback
    this.browserWebcam = new BrowserWebcamTracker(
      (hands) => {
        if (!this.webcamEnabled) return;
        // Prefer Python cvzone bridge if it is actively streaming
        if (this.bridgeWs && this.bridgeWs.readyState === WebSocket.OPEN && this._bridgeDeviceConnected) return;
        this._ingestBridgeFrame(hands, 'WEBCAM (BROWSER MP)');
      },
      (statusMsg) => {
        if (!this._bridgeDeviceConnected) {
          this.wsStatusText = statusMsg;
        }
      }
    );
    this._bridgeDeviceConnected = false;

    // Simulator input state (always available when webcam is off; keys D/F/J/K ALWAYS work!)
    this.mouse = { x: 0.66, y: 0.78, active: false, down: false };
    this.simPresence = { left: true, right: true };
    this.simWaveMode = false;
    this.simTargets = {
      left: { x: 0.34, y: 0.80, curl: 0 },
      right: { x: 0.66, y: 0.80, curl: 0 },
      p2Left: { x: 0.56, y: 0.80, curl: 0 },
      p2Right: { x: 0.70, y: 0.80, curl: 0 },
    };
    this.keyPressed = new Set();

    // Event callback for explicit key triggers
    this.onLaneKeyDown = null;

    this._bindDomInputs();
    this._connectBridges();
  }

  setTwoPlayerMode(enabled) {
    this.twoPlayerMode = Boolean(enabled);
    this.laneCount = this.twoPlayerMode ? 4 : 2;
    if (!this.twoPlayerMode) {
      this.hands.p2Left.active = false;
      this.hands.p2Right.active = false;
    }
    this._syncRestingSimTargets();
    return this.getLaneLayout();
  }

  setLaneCount(count) {
    return this.setTwoPlayerMode(count === 4);
  }

  async enableWebcam() {
    this.webcamEnabled = true;
    // If Python cvzone + MediaPipe bridge is already connected, use it immediately!
    if (this._bridgeDeviceConnected) {
      this.webcamConnected = true;
      return true;
    }
    const ok = await this.browserWebcam.start();
    if (!ok) {
      this.webcamEnabled = false;
    }
    return ok;
  }

  stopWebcam() {
    this.webcamEnabled = false;
    if (this.browserWebcam.running) {
      this.browserWebcam.stop();
    }
    for (const slot of ALL_HAND_SLOTS) {
      this.hands[slot].active = false;
    }
    this.webcamConnected = false;
  }

  async toggleWebcam(forceState) {
    const wantOn = typeof forceState === 'boolean' ? forceState : !this.isWebcamActive();
    if (wantOn) return await this.enableWebcam();
    this.stopWebcam();
    return false;
  }

  isWebcamActive() {
    return this.webcamEnabled && (this._bridgeDeviceConnected || this.browserWebcam.running);
  }

  getWebcamVideo() {
    return this.webcamEnabled ? this.browserWebcam.getVideoElement() : null;
  }

  setAutoDemo(enabled) {
    this.autoDemo = enabled;
  }

  setLaneSpacing(value) {
    const layout = getLaneLayout(value, this.laneCount);
    this.laneSpacing = layout.scale;
    if (this.simTargets) {
      this._syncRestingSimTargets();
    }
    return layout;
  }

  _syncRestingSimTargets() {
    if (this.laneCount === 2) {
      this.simTargets.left.x = this.getLaneNormalizedX(0);
      this.simTargets.right.x = this.getLaneNormalizedX(1);
    } else {
      this.simTargets.left.x = this.getLaneNormalizedX(0);
      this.simTargets.right.x = this.getLaneNormalizedX(1);
      this.simTargets.p2Left.x = this.getLaneNormalizedX(2);
      this.simTargets.p2Right.x = this.getLaneNormalizedX(3);
    }
  }

  getLaneLayout() {
    return getLaneLayout(this.laneSpacing, this.laneCount);
  }

  toggleSimHand(side, force) {
    const next = typeof force === 'boolean' ? force : !this.simPresence[side];
    this.simPresence[side] = next;
    return next;
  }

  toggleSimWave(force) {
    this.simWaveMode = typeof force === 'boolean' ? force : !this.simWaveMode;
    if (this.simWaveMode) {
      this.simPresence.left = true;
      this.simPresence.right = true;
    }
    return this.simWaveMode;
  }

  _bindDomInputs() {
    window.addEventListener('pointermove', (e) => {
      this.mouse.x = clamp(e.clientX / Math.max(1, window.innerWidth), 0, 1);
      this.mouse.y = clamp(e.clientY / Math.max(1, window.innerHeight), 0, 1);
      this.mouse.active = true;
    });

    window.addEventListener('pointerdown', (e) => {
      this.mouse.down = true;
      this.mouse.active = true;
      // Clicking inside keyboard/mouse mode triggers an air-drum strike on that lane's hand
      if (!this.isWebcamActive()) {
        const normX = e.clientX / Math.max(1, window.innerWidth);
        const slot = this.twoPlayerMode
          ? (normX < 0.38 ? 'left' : normX < 0.5 ? 'right' : normX < 0.62 ? 'p2Left' : 'p2Right')
          : (normX < 0.5 ? 'left' : 'right');
        if (this.hands[slot]?.active) {
          this.hands[slot]._pendingStrike = true;
          this.hands[slot].strikeVisual = 1.0;
        }
      }
    });

    window.addEventListener('pointerup', () => {
      this.mouse.down = false;
    });

    // Keyboard D / F / J / K ALWAYS work — even while Webcam is enabled!
    const laneKeys = { d: 0, f: 1, j: 2, k: 3 };
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (k in laneKeys && !e.repeat) {
        this.keyPressed.add(k);
        const rawLane = laneKeys[k];
        const isLeft = rawLane <= 1;
        const lane = this.laneCount === 2 ? (isLeft ? 0 : 1) : rawLane;
        const laneX = this.getLaneNormalizedX(lane);
        const slot = this.twoPlayerMode
          ? (['left', 'right', 'p2Left', 'p2Right'][lane] || 'left')
          : (isLeft ? 'left' : 'right');
        if (this.simTargets[slot]) {
          this.simTargets[slot].x = laneX;
          this.simTargets[slot].y = 0.79;
          this.simTargets[slot].curl = 1.0;
        }
        if (this.onLaneKeyDown) this.onLaneKeyDown(lane, slot);
      }
    });

    window.addEventListener('keyup', (e) => {
      const k = e.key.toLowerCase();
      if (this.keyPressed.has(k)) {
        this.keyPressed.delete(k);
      }
    });
  }

  getLaneNormalizedX(laneIndex) {
    const layout = getLaneLayout(this.laneSpacing, this.laneCount);
    const count = layout.laneCount;
    const width = layout.rightNorm - layout.leftNorm;
    const laneFrac = (clamp(laneIndex, 0, count - 1) + 0.5) / count;
    return layout.leftNorm + laneFrac * width;
  }

  /**
   * Connect to the optional local Python cvzone + MediaPipe WebSocket bridge.
   * Skipped automatically when served over HTTPS (GitHub Pages / Firebase / Cloudflare).
   */
  _connectBridges() {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '' || host === '[::1]';
    if (!isLocal) {
      this.wsStatusText = 'Web host — using in-browser MediaPipe Hands (no install required)';
      return;
    }

    this._tryConnectPythonBridge();

    // Retry local bridge connection periodically in case user launches webcam_bridge.py later
    setInterval(() => {
      if (!this.bridgeWs || this.bridgeWs.readyState === WebSocket.CLOSED) {
        this._tryConnectPythonBridge();
      }
    }, 4500);
  }

  _tryConnectPythonBridge() {
    try {
      const ws = new WebSocket(TRACKING_DEFAULTS.bridgeUrl);
      this.bridgeWs = ws;

      ws.onopen = () => {
        this.wsStatusText = `Connected: ${TRACKING_DEFAULTS.bridgeUrl} (cvzone + MediaPipe)`;
      };

      ws.onmessage = (evt) => {
        try {
          const data = JSON.parse(evt.data);
          if (data && Array.isArray(data.hands)) {
            const hasDevice = typeof data.deviceConnected === 'boolean' ? data.deviceConnected : true;
            this._bridgeDeviceConnected = hasDevice;
            this.bridgeTrackerName = data.tracker || 'CVZONE + MEDIAPIPE';
            if (hasDevice && this.webcamEnabled) {
              this.webcamConnected = true;
              this._ingestBridgeFrame(data.hands, this.bridgeTrackerName);
            } else if (!hasDevice && !this.browserWebcam.running) {
              this.wsStatusText = 'Bridge running — waiting for webcam…';
            }
          }
        } catch {
          // ignore malformed packet
        }
      };

      ws.onerror = () => {};
      ws.onclose = () => {
        this._bridgeDeviceConnected = false;
        this.webcamConnected = this.browserWebcam.running;
        if (!this.browserWebcam.running) {
          this.wsStatusText = 'Python bridge offline — use Browser Webcam or start webcam_bridge.py';
        }
      };
    } catch {
      // ignore
    }
  }

  /**
   * Webcam-friendly Air-Drum & Gesture-Tap detector:
   * Fires on ANY natural rhythmic motion facing the webcam:
   *   1. Gentle downward hand bounce/tap (120ms window handles 24-30 FPS webcams smoothly)
   *   2. Quick pinch or fist-clench tap (keeps palm facing camera with zero edge-on dropout!)
   *   3. Crossing downward through the hit-zone line
   */
  _recordVerticalSample(state, rawYmm, nowMs) {
    if (!Number.isFinite(rawYmm)) return;
    state.ySamples.push({ y: rawYmm, t: nowMs });
    while (state.ySamples.length > 2 && nowMs - state.ySamples[0].t > 125) {
      state.ySamples.shift();
    }
    const oldest = state.ySamples[0];
    const spanSec = (nowMs - oldest.t) / 1000;
    if (spanSec >= 0.025) {
      state.vyMmPerSec = (rawYmm - oldest.y) / spanSec;
    }

    const fireStrike = () => {
      state._pendingStrike = true;
      state.strikeArmed = false;
      state.strikeCooldown = AIR_DRUM_DEFAULTS.cooldownSec;
      state.strikeVisual = 1.0;
      state.strikeLowestY = rawYmm;
    };

    if (state.strikeArmed) {
      const downwardBounce = state.vyMmPerSec <= AIR_DRUM_DEFAULTS.strikeVelocityMmSec;
      const pinchPulse = (state.pinch - (state._prevPinch ?? state.pinch)) >= AIR_DRUM_DEFAULTS.pinchTriggerDelta;
      const grabPulse = (state.grab - (state._prevGrab ?? state.grab)) >= AIR_DRUM_DEFAULTS.grabTriggerDelta;

      if (state.strikeCooldown <= 0 && (downwardBounce || pinchPulse || grabPulse)) {
        fireStrike();
      }
    } else {
      state.strikeLowestY = Math.min(state.strikeLowestY, rawYmm);
      const liftedEnough = rawYmm - state.strikeLowestY >= AIR_DRUM_DEFAULTS.rearmLiftMm;
      const movingUp = state.vyMmPerSec >= AIR_DRUM_DEFAULTS.rearmVelocityMmSec;
      const relaxedGesture = state.pinch < 0.45 && state.grab < 0.45 && Math.abs(state.vyMmPerSec) < 40;
      if (liftedEnough || movingUp || (state.strikeCooldown <= 0 && relaxedGesture)) {
        state.strikeArmed = true;
      }
    }

    state._prevPinch = state.pinch;
    state._prevGrab = state.grab;
  }

  /**
   * Ingest normalized 21-joint hand frames from either the Python cvzone bridge
   * or the built-in Browser MediaPipe tracker, assigning 1-2 hands (1P) or 1-4 hands (2P).
   */
  _ingestBridgeFrame(rawHands, sourceLabel = 'CVZONE + MEDIAPIPE') {
    const now = performance.now();
    this.lastExternalFrameMs = now;
    this.source = sourceLabel;
    this.webcamConnected = true;
    this._packetCounterWindow++;

    // Map incoming hands into normalized items sorted left-to-right
    const prepared = rawHands
      .filter((h) => h && h.palmNorm)
      .map((h) => ({
        raw: h,
        palmNorm: {
          x: clamp(h.palmNorm.x, 0.03, 0.97),
          y: clamp(h.palmNorm.y, 0.12, 0.96),
          z: clamp(h.palmNorm.z ?? 0.5, 0, 1),
        },
      }));
    prepared.sort((a, b) => a.palmNorm.x - b.palmNorm.x);

    // Assign slots:
    // - 1-Player (2 Lanes): up to 2 hands -> ['left', 'right']
    // - 2-Player (4 Lanes): up to 4 hands -> Player 1 ('left', 'right') on left half,
    //                                        Player 2 ('p2Left', 'p2Right') on right half
    const assignments = [];
    if (!this.twoPlayerMode) {
      const topTwo = prepared.slice(0, 2);
      if (topTwo.length === 1) {
        const only = topTwo[0];
        const slot = only.raw.type === 'left' ? 'left' : only.raw.type === 'right' ? 'right' : (only.palmNorm.x < 0.5 ? 'left' : 'right');
        assignments.push({ slot, ...only });
      } else if (topTwo.length === 2) {
        assignments.push({ slot: 'left', ...topTwo[0] });
        assignments.push({ slot: 'right', ...topTwo[1] });
      }
    } else {
      const topFour = prepared.slice(0, 4);
      if (topFour.length === 4) {
        assignments.push({ slot: 'left', ...topFour[0] });
        assignments.push({ slot: 'right', ...topFour[1] });
        assignments.push({ slot: 'p2Left', ...topFour[2] });
        assignments.push({ slot: 'p2Right', ...topFour[3] });
      } else {
        const p1 = topFour.filter((item) => item.palmNorm.x < 0.5);
        const p2 = topFour.filter((item) => item.palmNorm.x >= 0.5);
        if (p1[0]) assignments.push({ slot: 'left', ...p1[0] });
        if (p1[1]) assignments.push({ slot: 'right', ...p1[1] });
        if (p2[0]) assignments.push({ slot: 'p2Left', ...p2[0] });
        if (p2[1]) assignments.push({ slot: 'p2Right', ...p2[1] });
      }
    }

    const seen = new Set();

    for (const item of assignments) {
      const { slot, raw: h, palmNorm } = item;
      seen.add(slot);
      const state = this.hands[slot];
      const wasActive = state.active;

      const smooth = TRACKING_DEFAULTS.smoothing;
      const prevX = state.palm.x;
      const prevY = state.palm.y;

      state.palm.x = wasActive ? lerp(state.palm.x, palmNorm.x, smooth) : palmNorm.x;
      state.palm.y = wasActive ? lerp(state.palm.y, palmNorm.y, smooth) : palmNorm.y;
      state.palm.z = wasActive ? lerp(state.palm.z, palmNorm.z, smooth) : palmNorm.z;
      state.velocityX = state.palm.x - prevX;
      state.velocityY = state.palm.y - prevY;
      state.rawMm = h.palmMm || state.rawMm;
      state.pinch = h.pinch ?? 0;
      state.grab = h.grab ?? 0;
      if (!wasActive) {
        state.ySamples = [];
        state.vyMmPerSec = 0;
        state.strikeArmed = true;
        state.strikeLowestY = state.rawMm.y;
      }
      this._recordVerticalSample(state, state.rawMm.y, now);

      if (h.wristNorm) {
        state.wrist = h.wristNorm;
      } else {
        state.wrist = { x: state.palm.x, y: state.palm.y + 0.08 };
      }

      if (Array.isArray(h.fingersNorm) && h.fingersNorm.length === 5) {
        state.fingers = h.fingersNorm;
      } else {
        const proc = buildProceduralHand(state.side, state.palm.x, state.palm.y, 1.0, state.grab, now / 1000);
        state.wrist = proc.wrist;
        state.fingers = proc.fingers;
      }

      if (!wasActive) {
        state.lockFlash = 1.0;
        state.appearProgress = 0.05;
      }
      state.active = true;
      state.lastSeenMs = now;
    }

    // 360ms blur-coast window prevents hands from flickering out during fast webcam motion blur
    for (const slot of ALL_HAND_SLOTS) {
      if (!seen.has(slot) && now - this.hands[slot].lastSeenMs > 360) {
        this.hands[slot].active = false;
      }
    }
  }

  /**
   * Called once per animation frame
   * @param {number} dt - delta time in seconds
   * @param {Array} upcomingNotes - optional notes for AI Showcase Demo mode
   * @param {number} songTime - current song playback time
   */
  update(dt, upcomingNotes = [], songTime = 0) {
    const now = performance.now();

    // Update packet rate counter every 500ms
    if (now - this._packetTimer >= 500) {
      this.packetsPerSec = Math.round((this._packetCounterWindow * 1000) / (now - this._packetTimer));
      this._packetCounterWindow = 0;
      this._packetTimer = now;
    }

    const externalFresh = now - this.lastExternalFrameMs < 900;
    const webcamRunning = this.isWebcamActive();
    this.webcamConnected = webcamRunning;
    const useExternal = webcamRunning && externalFresh && !this.autoDemo;

    if (!useExternal) {
      if (this.autoDemo) {
        this.source = 'AI DEMO HANDS';
        this._updateAutoDemo(dt, now, upcomingNotes, songTime);
      } else if (this.webcamEnabled) {
        this.source = webcamRunning ? 'WEBCAM READY' : 'STARTING WEBCAM…';
        for (const slot of ALL_HAND_SLOTS) this.hands[slot].active = false;
      } else {
        this.source = 'KEYBOARD & MOUSE';
        this._updateSimulator(dt, now);
      }
    }

    // Post-process all 4 hand slots: animations, lane assignment, air-drum strike consumption, trails
    for (const slot of ALL_HAND_SLOTS) {
      const h = this.hands[slot];
      h.strikeCooldown = Math.max(0, h.strikeCooldown - dt);
      h.strikeVisual = Math.max(0, h.strikeVisual - dt * 4.2);

      if (h.active) {
        if (!useExternal && !this.autoDemo) {
          this._recordVerticalSample(h, h.rawMm.y, now);
        }
        h.strikeTriggered = Boolean(h._pendingStrike);
        h._pendingStrike = false;

        h.appearProgress = Math.min(1, h.appearProgress + dt * 5.0);
        h.lockFlash = Math.max(0, h.lockFlash - dt * 2.2);
        h.hitPulse = Math.max(0, h.hitPulse - dt * 4.0);
        h.laneIndex = this._computeLaneIndex(h.palm.x);

        h.trail.push({ x: h.palm.x, y: h.palm.y, t: now });
        if (h.trail.length > 14) h.trail.shift();
      } else {
        h.strikeTriggered = false;
        h._pendingStrike = false;
        h.strikeArmed = true;
        h.ySamples = [];
        h.vyMmPerSec = 0;
        h.appearProgress = Math.max(0, h.appearProgress - dt * 4.5);
        h.laneIndex = -1;
        if (h.trail.length > 0) h.trail.shift();
      }
    }
  }

  _updateSimulator(dt, now) {
    const time = now / 1000;

    // Smart Split-Mouse: moving pointer on left half guides Left Hand, right half guides Right Hand!
    const mouseOnLeft = this.mouse.active && this.mouse.x < 0.5 && !this.simWaveMode;
    const mouseOnRight = this.mouse.active && this.mouse.x >= 0.5 && !this.simWaveMode;

    // LEFT HAND
    const left = this.hands.left;
    if (!this.simPresence.left) {
      left.active = false;
    } else {
      const leftWasActive = left.active;
      const prevLX = left.palm.x;
      const prevLY = left.palm.y;

      this.simTargets.left.curl = Math.max(0, this.simTargets.left.curl - dt * 5.0);
      const leftKeyHeld = this.keyPressed.has('d') || this.keyPressed.has('f');

      let desiredLX = this.simTargets.left.x;
      let desiredLY = 0.79 + Math.sin(time * 2.1) * 0.012 - this.simTargets.left.curl * 0.025;
      let curlL = this.simTargets.left.curl * 0.7;

      if (this.simWaveMode) {
        desiredLX = 0.37 + Math.sin(time * 2.4) * 0.095;
        desiredLY = 0.78 + Math.cos(time * 3.1) * 0.035;
        curlL = 0.35 + 0.35 * Math.sin(time * 4.2);
      } else if (mouseOnLeft && !leftKeyHeld) {
        desiredLX = this.mouse.x;
        desiredLY = clamp(this.mouse.y, 0.25, 0.92);
        curlL = this.mouse.down ? 0.65 : curlL;
      }

      left.palm.x = leftWasActive ? lerp(left.palm.x, desiredLX, Math.min(1, dt * 18)) : desiredLX;
      left.palm.y = leftWasActive ? lerp(left.palm.y, desiredLY, Math.min(1, dt * 18)) : desiredLY;
      left.palm.z = 0.5 + curlL * 0.45;
      left.velocityX = left.palm.x - prevLX;
      left.velocityY = left.palm.y - prevLY;
      left.rawMm = {
        x: Math.round((left.palm.x - 0.5) * 420),
        y: Math.round((1 - left.palm.y) * 320 + 80),
        z: Math.round((left.palm.z - 0.5) * 200),
      };
      const procL = buildProceduralHand('left', left.palm.x, left.palm.y, 1.0, curlL, time);
      left.wrist = procL.wrist;
      left.fingers = procL.fingers;
      left.active = true;
      if (!leftWasActive) {
        left.lockFlash = 1.0;
        left.appearProgress = 0.08;
      }
    }

    // RIGHT HAND
    const right = this.hands.right;
    if (!this.simPresence.right) {
      right.active = false;
    } else {
      const rightWasActive = right.active;
      const prevRX = right.palm.x;
      const prevRY = right.palm.y;

      this.simTargets.right.curl = Math.max(0, this.simTargets.right.curl - dt * 5.0);
      const rightKeyHeld = this.keyPressed.has('j') || this.keyPressed.has('k');

      let desiredRX = this.simTargets.right.x;
      let desiredRY = 0.79 + Math.cos(time * 2.1) * 0.012 - this.simTargets.right.curl * 0.025;
      let curlR = this.simTargets.right.curl * 0.7;

      if (this.simWaveMode) {
        desiredRX = 0.63 + Math.sin(time * 2.4 + 1.6) * 0.095;
        desiredRY = 0.78 + Math.cos(time * 3.1 + 1.6) * 0.035;
        curlR = 0.35 + 0.35 * Math.cos(time * 4.2);
      } else if (mouseOnRight && !rightKeyHeld) {
        desiredRX = this.mouse.x;
        desiredRY = clamp(this.mouse.y, 0.25, 0.92);
        curlR = this.mouse.down ? 0.65 : curlR;
      }

      right.palm.x = rightWasActive ? lerp(right.palm.x, desiredRX, Math.min(1, dt * 20)) : desiredRX;
      right.palm.y = rightWasActive ? lerp(right.palm.y, desiredRY, Math.min(1, dt * 20)) : desiredRY;
      right.palm.z = 0.5 + curlR * 0.45;
      right.velocityX = right.palm.x - prevRX;
      right.velocityY = right.palm.y - prevRY;
      right.rawMm = {
        x: Math.round((right.palm.x - 0.5) * 420),
        y: Math.round((1 - right.palm.y) * 320 + 80),
        z: Math.round((right.palm.z - 0.5) * 200),
      };
      const procR = buildProceduralHand('right', right.palm.x, right.palm.y, 1.0, curlR, time);
      right.wrist = procR.wrist;
      right.fingers = procR.fingers;
      right.active = true;
      if (!rightWasActive) {
        right.lockFlash = 1.0;
        right.appearProgress = 0.08;
      }
    }

    // In 2-Player (4-Lane) Keyboard & Mouse mode, also animate Player 2's 2 hands over Lanes 3 & 4
    if (this.twoPlayerMode) {
      for (const slot of ['p2Left', 'p2Right']) {
        const h = this.hands[slot];
        const wasActive = h.active;
        const prevX = h.palm.x;
        const prevY = h.palm.y;
        this.simTargets[slot].curl = Math.max(0, this.simTargets[slot].curl - dt * 5.0);
        const curl = this.simTargets[slot].curl * 0.7;
        const desiredX = this.simTargets[slot].x;
        const desiredY = 0.79 + Math.sin(time * 2.1 + (slot === 'p2Left' ? 1.1 : 2.4)) * 0.012 - this.simTargets[slot].curl * 0.025;

        h.palm.x = wasActive ? lerp(h.palm.x, desiredX, Math.min(1, dt * 18)) : desiredX;
        h.palm.y = wasActive ? lerp(h.palm.y, desiredY, Math.min(1, dt * 18)) : desiredY;
        h.palm.z = 0.5 + curl * 0.45;
        h.velocityX = h.palm.x - prevX;
        h.velocityY = h.palm.y - prevY;
        h.rawMm = {
          x: Math.round((h.palm.x - 0.5) * 420),
          y: Math.round((1 - h.palm.y) * 320 + 80),
          z: Math.round((h.palm.z - 0.5) * 200),
        };
        const proc = buildProceduralHand(h.side, h.palm.x, h.palm.y, 1.0, curl, time);
        h.wrist = proc.wrist;
        h.fingers = proc.fingers;
        h.active = true;
        if (!wasActive) {
          h.lockFlash = 1.0;
          h.appearProgress = 0.08;
        }
      }
    } else {
      this.hands.p2Left.active = false;
      this.hands.p2Right.active = false;
    }
  }

  _updateAutoDemo(dt, now, upcomingNotes, songTime) {
    const time = now / 1000;
    // Find nearest upcoming note for left lanes (0, 1) and right lanes (2, 3)
    let nextLeft = null;
    let nextRight = null;

    for (const n of upcomingNotes) {
      if (n.hit || n.missed) continue;
      const delta = n.time - songTime;
      if (delta < -0.05 || delta > 0.75) continue;
      const isLeftLane = this.laneCount === 2 ? n.lane === 0 : n.lane <= 1;
      if (isLeftLane && !nextLeft) nextLeft = n;
      if (!isLeftLane && !nextRight) nextRight = n;
      if (nextLeft && nextRight) break;
    }

    const leftRestX =
      this.laneCount === 2
        ? this.getLaneNormalizedX(0)
        : (this.getLaneNormalizedX(0) + this.getLaneNormalizedX(1)) * 0.5;
    const rightRestX =
      this.laneCount === 2
        ? this.getLaneNormalizedX(1)
        : (this.getLaneNormalizedX(2) + this.getLaneNormalizedX(3)) * 0.5;

    const targets = {
      left: {
        x: nextLeft ? this.getLaneNormalizedX(nextLeft.lane) : leftRestX,
        y: nextLeft && Math.abs(nextLeft.time - songTime) < 0.08 ? 0.83 : 0.76,
        curl: nextLeft && Math.abs(nextLeft.time - songTime) < 0.09 ? 0.8 : 0.0,
        strikeNow: Boolean(nextLeft && Math.abs(nextLeft.time - songTime) < 0.045),
      },
      right: {
        x: nextRight ? this.getLaneNormalizedX(nextRight.lane) : rightRestX,
        y: nextRight && Math.abs(nextRight.time - songTime) < 0.08 ? 0.83 : 0.76,
        curl: nextRight && Math.abs(nextRight.time - songTime) < 0.09 ? 0.8 : 0.0,
        strikeNow: Boolean(nextRight && Math.abs(nextRight.time - songTime) < 0.045),
      },
    };

    for (const side of ['left', 'right']) {
      const h = this.hands[side];
      const t = targets[side];
      const prevX = h.palm.x;
      const prevY = h.palm.y;
      h.palm.x = lerp(h.palm.x, t.x, Math.min(1, dt * 18));
      h.palm.y = lerp(h.palm.y, t.y, Math.min(1, dt * 18));
      h.palm.z = 0.5 + t.curl * 0.4;
      h.velocityX = h.palm.x - prevX;
      h.velocityY = h.palm.y - prevY;
      h.rawMm = {
        x: Math.round((h.palm.x - 0.5) * 420),
        y: Math.round((1 - h.palm.y) * 320 + 80),
        z: Math.round((h.palm.z - 0.5) * 200),
      };
      if (t.strikeNow && h.strikeCooldown <= 0) {
        h._pendingStrike = true;
        h.strikeCooldown = 0.08;
        h.strikeVisual = 1.0;
      }
      const proc = buildProceduralHand(side, h.palm.x, h.palm.y, 1.0, t.curl * 0.75, time);
      h.wrist = proc.wrist;
      h.fingers = proc.fingers;
      h.active = true;
    }
  }

  _computeLaneIndex(normX) {
    const layout = getLaneLayout(this.laneSpacing, this.laneCount);
    const edgeMargin = 0.085;
    if (normX < layout.leftNorm - edgeMargin || normX > layout.rightNorm + edgeMargin) return -1;
    const t = clamp((normX - layout.leftNorm) / (layout.rightNorm - layout.leftNorm), 0, 0.9999);
    return Math.floor(t * layout.laneCount);
  }

  triggerHitPulse(slot) {
    if (this.hands[slot]) {
      this.hands[slot].hitPulse = 1.0;
    }
  }

  getActiveHands() {
    const out = [];
    for (const slot of ALL_HAND_SLOTS) {
      if (this.hands[slot]?.active) out.push(this.hands[slot]);
    }
    return out;
  }
}
