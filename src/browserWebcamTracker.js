/**
 * Built-In Browser MediaPipe Webcam Hand Tracker (Zero-Python Fallback)
 *
 * Uses Google's official `@mediapipe/tasks-vision` HandLandmarker directly in Chrome/Edge
 * via getUserMedia so NEON PULSE 2 works with any webcam even on machines without
 * a Python 3.10-3.12 cvzone environment installed.
 *
 * Outputs the exact same 21-joint hand payload format as `bridge/webcam_bridge.py`.
 */

const MEDIAPIPE_VERSION = '0.10.18';
const VISION_BUNDLE_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/vision_bundle.mjs`;
const WASM_ROOT_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
const MODEL_ASSET_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function mapMirroredLandmark(pt) {
  // Mirror X so moving your right hand moves right on screen!
  const mirroredX = 1.0 - pt.x;
  const nx = clamp((mirroredX - 0.08) / 0.84, 0.03, 0.97);
  const ny = clamp(0.14 + ((pt.y - 0.10) / 0.80) * 0.80, 0.12, 0.96);
  const nz = clamp(0.5 - (pt.z || 0) * 1.4, 0.0, 1.0);
  return { x: nx, y: ny, z: nz };
}

function normToVirtualMm(normPt) {
  return {
    x: Math.round((normPt.x - 0.5) * 420 * 10) / 10,
    y: Math.round((90 + (1.0 - normPt.y) * 280) * 10) / 10,
    z: Math.round((normPt.z - 0.5) * 240 * 10) / 10,
  };
}

export class BrowserWebcamTracker {
  constructor(onHandsFrame, onStatusChange = () => {}) {
    this.onHandsFrame = onHandsFrame;
    this.onStatusChange = onStatusChange;

    this.running = false;
    this.loading = false;
    this.error = null;

    this.video = null;
    this.stream = null;
    this.landmarker = null;
    this._rafId = null;
    this._lastVideoTime = -1;
    this._sessionToken = 0;
  }

  isRunning() {
    return this.running && this.video && this.video.readyState >= 2;
  }

  getVideoElement() {
    return this.isRunning() ? this.video : null;
  }

  async start() {
    if (this.running || this.loading) return true;
    const myToken = ++this._sessionToken;
    this.loading = true;
    this.error = null;
    this.onStatusChange('Starting webcam & loading MediaPipe HandLandmarker…');

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Webcam API unavailable in this browser.');
      }

      // 1. Request webcam video stream
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 60, min: 24 },
          facingMode: 'user',
        },
        audio: false,
      });

      // If stop() was called while awaiting camera permission, release immediately!
      if (myToken !== this._sessionToken) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }
      this.stream = stream;

      if (!this.video) {
        this.video = document.createElement('video');
        this.video.playsInline = true;
        this.video.muted = true;
        this.video.autoplay = true;
      }
      this.video.srcObject = this.stream;
      await this.video.play();

      // 2. Lazy-load MediaPipe HandLandmarker once
      if (!this.landmarker) {
        this.onStatusChange('Loading Google MediaPipe Hands WASM model…');
        const visionMod = await import(VISION_BUNDLE_URL);
        const { FilesetResolver, HandLandmarker } = visionMod;
        const vision = await FilesetResolver.forVisionTasks(WASM_ROOT_URL);

        const opts = {
          runningMode: 'VIDEO',
          numHands: 4,
          // Lowered confidence keeps hands locked on through fast taps, tilt & indoor webcam blur
          minHandDetectionConfidence: 0.35,
          minHandPresenceConfidence: 0.30,
          minTrackingConfidence: 0.30,
        };

        try {
          this.landmarker = await HandLandmarker.createFromOptions(vision, {
            ...opts,
            baseOptions: { modelAssetPath: MODEL_ASSET_URL, delegate: 'GPU' },
          });
        } catch {
          // Graceful CPU fallback if WebGL delegate fails on older GPUs
          this.landmarker = await HandLandmarker.createFromOptions(vision, {
            ...opts,
            baseOptions: { modelAssetPath: MODEL_ASSET_URL, delegate: 'CPU' },
          });
        }
      }

      if (myToken !== this._sessionToken) {
        this.stop();
        return false;
      }

      this.running = true;
      this.loading = false;
      this._lastVideoTime = -1;
      this.onStatusChange('Browser MediaPipe Webcam active (up to 4 Hands)');
      this._scheduleFrame();
      return true;
    } catch (err) {
      this.stop();
      this.loading = false;
      this.error = err?.message || 'Could not start webcam.';
      this.onStatusChange(`Webcam error: ${this.error}`);
      return false;
    }
  }

  stop() {
    this._sessionToken++;
    this.running = false;
    this.loading = false;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
    }
    this.onStatusChange('Browser webcam stopped.');
  }

  _scheduleFrame() {
    if (!this.running) return;
    this._rafId = requestAnimationFrame(() => this._tick());
  }

  _tick() {
    if (!this.running || !this.video || !this.landmarker) return;

    if (this.video.readyState >= 2 && this.video.currentTime !== this._lastVideoTime) {
      this._lastVideoTime = this.video.currentTime;
      try {
        const result = this.landmarker.detectForVideo(this.video, performance.now());
        const converted = this._convertResult(result);
        this.onHandsFrame(converted);
      } catch {
        // skip transient frame error
      }
    }

    this._scheduleFrame();
  }

  _convertResult(result) {
    const landmarksList = result?.landmarks || [];
    const handednessList = result?.handednesses || [];
    const out = [];

    const fingerChains = [
      [1, 2, 3, 4],
      [5, 6, 7, 8],
      [9, 10, 11, 12],
      [13, 14, 15, 16],
      [17, 18, 19, 20],
    ];

    for (let i = 0; i < Math.min(4, landmarksList.length); i++) {
      const lm = landmarksList[i];
      if (!lm || lm.length < 21) continue;

      const mapped = lm.map(mapMirroredLandmark);
      const palmIdx = [0, 5, 9, 13, 17];
      const palmNorm = {
        x: palmIdx.reduce((s, k) => s + mapped[k].x, 0) / palmIdx.length,
        y: palmIdx.reduce((s, k) => s + mapped[k].y, 0) / palmIdx.length,
        z: palmIdx.reduce((s, k) => s + mapped[k].z, 0) / palmIdx.length,
      };
      const wristNorm = mapped[0];
      const fingersNorm = fingerChains.map((chain) => chain.map((k) => mapped[k]));

      // Pinch & grab metrics
      const palmScale = Math.max(0.04, Math.hypot(lm[5].x - lm[17].x, lm[5].y - lm[17].y));
      const pinchDist = Math.hypot(lm[4].x - lm[8].x, lm[4].y - lm[8].y);
      const pinch = clamp(1.0 - pinchDist / (palmScale * 1.15), 0, 1);

      const rawPalmX = palmIdx.reduce((s, k) => s + lm[k].x, 0) / palmIdx.length;
      const rawPalmY = palmIdx.reduce((s, k) => s + lm[k].y, 0) / palmIdx.length;
      const tipAvg =
        [8, 12, 16, 20].reduce((s, k) => s + Math.hypot(lm[k].x - rawPalmX, lm[k].y - rawPalmY) / palmScale, 0) / 4;
      const grab = clamp(1.0 - (tipAvg - 0.75) / 1.25, 0, 1);

      // MediaPipe reports handedness on the unmirrored camera frame, so flip Left<->Right for mirrored view
      const rawCat = handednessList[i]?.[0]?.categoryName?.toLowerCase();
      let side;
      if (rawCat === 'left') side = 'right';
      else if (rawCat === 'right') side = 'left';
      else side = palmNorm.x < 0.5 ? 'left' : 'right';

      out.push({
        id: i + 1,
        type: side,
        palmNorm,
        wristNorm,
        fingersNorm,
        palmMm: normToVirtualMm(palmNorm),
        pinch: Number(pinch.toFixed(3)),
        grab: Number(grab.toFixed(3)),
      });
    }

    out.sort((a, b) => a.palmNorm.x - b.palmNorm.x);
    if (out.length === 2 && out[0].type === out[1].type) {
      out[0].type = 'left';
      out[1].type = 'right';
    }

    return out;
  }
}
