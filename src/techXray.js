/**
 * Tech X-Ray Educational Telemetry Panel
 * Shows students live WebSocket tracking coordinates, FPS, hit timing delta,
 * and a real-time FFT audio frequency spectrum from the Web Audio API.
 */

export class TechXray {
  constructor() {
    this.visible = false;
    this.panel = document.getElementById('xrayPanel');
    this.fpsEl = document.getElementById('xrayFps');
    this.sourceEl = document.getElementById('xraySource');
    this.wsStateEl = document.getElementById('xrayWsState');
    this.leftEl = document.getElementById('xrayLeftHand');
    this.rightEl = document.getElementById('xrayRightHand');
    this.timingEl = document.getElementById('xrayTiming');
    this.timingMarker = document.getElementById('xrayTimingMarker');
    this.specCanvas = document.getElementById('xraySpectrumCanvas');
    this.specCtx = this.specCanvas ? this.specCanvas.getContext('2d') : null;

    this._frameCount = 0;
    this._fpsTimer = performance.now();
    this.fps = 60;
  }

  toggle(forceState) {
    this.visible = typeof forceState === 'boolean' ? forceState : !this.visible;
    this.panel.classList.toggle('hidden', !this.visible);
    return this.visible;
  }

  recordTimingDelta(deltaMs) {
    if (!this.timingEl) return;
    const clamped = Math.max(-180, Math.min(180, Math.round(deltaMs)));
    const label = Math.abs(clamped) <= 25 ? 'ON BEAT' : clamped < 0 ? 'EARLY' : 'LATE';
    this.timingEl.textContent = `${clamped >= 0 ? '+' : ''}${clamped} ms (${label})`;
    const pct = 50 + (clamped / 180) * 46;
    if (this.timingMarker) {
      this.timingMarker.style.left = `${pct}%`;
    }
  }

  update(tracker, audioMeters) {
    this._frameCount++;
    const now = performance.now();
    if (now - this._fpsTimer >= 500) {
      this.fps = Math.round((this._frameCount * 1000) / (now - this._fpsTimer));
      this._frameCount = 0;
      this._fpsTimer = now;
    }

    if (!this.visible) return;

    this.fpsEl.textContent = `${this.fps} FPS | ${tracker.packetsPerSec} pkt/s`;
    this.sourceEl.textContent = tracker.source;
    this.wsStateEl.textContent = tracker.wsStatusText;

    const fmtHand = (h, label) =>
      h?.active
        ? `${label} (${h.rawMm.x},${h.rawMm.y}) L${h.laneIndex >= 0 ? h.laneIndex + 1 : '-'}`
        : `${label}: IDLE`;

    if (tracker.twoPlayerMode) {
      this.leftEl.textContent = `${fmtHand(tracker.hands.left, 'P1-L')} | ${fmtHand(tracker.hands.right, 'P1-R')}`;
      this.rightEl.textContent = `${fmtHand(tracker.hands.p2Left, 'P2-L')} | ${fmtHand(tracker.hands.p2Right, 'P2-R')}`;
    } else {
      const l = tracker.hands.left;
      this.leftEl.textContent = l.active
        ? `X:${l.rawMm.x} Y:${l.rawMm.y} Z:${l.rawMm.z}mm | Lane ${l.laneIndex >= 0 ? l.laneIndex + 1 : '-'}`
        : 'NOT DETECTED';

      const r = tracker.hands.right;
      this.rightEl.textContent = r.active
        ? `X:${r.rawMm.x} Y:${r.rawMm.y} Z:${r.rawMm.z}mm | Lane ${r.laneIndex >= 0 ? r.laneIndex + 1 : '-'}`
        : 'NOT DETECTED';
    }

    // Draw live FFT audio spectrum
    if (this.specCtx && audioMeters && audioMeters.spectrum) {
      const ctx = this.specCtx;
      const w = this.specCanvas.width;
      const h = this.specCanvas.height;
      ctx.clearRect(0, 0, w, h);

      const spec = audioMeters.spectrum;
      const bars = 40;
      const bw = w / bars;
      for (let i = 0; i < bars; i++) {
        const val = spec[i] / 255;
        const bh = Math.max(2, val * (h - 6));
        const hue = i < 10 ? '#ff2a85' : i < 20 ? '#00f5ff' : i < 30 ? '#c8ff00' : '#ff9500';
        ctx.fillStyle = hue;
        ctx.fillRect(i * bw + 1, h - bh, bw - 2, bh);
      }
    }
  }
}
