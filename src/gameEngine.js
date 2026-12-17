/**
 * NEON PULSE // CYBER-BEAT Rhythm Engine & Cyberpunk Canvas Renderer
 * Draws the 3D-perspective neon highway, synthwave cyber-sun, audio-reactive skyline,
 * 4-stem incoming notes + hold beams, particle explosions, and glowing hands.
 */

import { DIFFICULTIES, LANES, getActiveLanes } from './config.js';
import { HandRenderer } from './handRenderer.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export class GameEngine {
  constructor(canvas, tracker, audioEngine, xray, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.tracker = tracker;
    this.audio = audioEngine;
    this.xray = xray;
    this.handRenderer = new HandRenderer();
    this.callbacks = callbacks;

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.state = 'menu'; // 'menu' | 'playing' | 'results'
    this.difficultyKey = 'normal';
    this.currentTrack = null;
    this.notes = [];

    // Scoring
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.overdrive = 0; // 0..100
    this.overdriveActive = false;
    this.overdriveTimer = 0;
    this.counts = { perfect: 0, good: 0, miss: 0 };

    // Visual FX
    this.particles = [];
    this.floatingTexts = [];
    this.laneFlash = [0, 0, 0, 0];
    this.stars = this._createStars(90);
    this.skyline = this._createSkyline(28);
    this.beatPulse = 0;
    this.showCamBackdrop = true;

    // Track which lanes have hands currently hovering inside them
    this.laneHoverState = [false, false, false, false];
    this.prevLaneHoverState = [false, false, false, false];

    this._lastFrameTime = performance.now();
    this._running = false;

    this.resize();
    window.addEventListener('resize', () => this.resize());

    // Keyboard simulator lane hits
    this.tracker.onLaneKeyDown = (lane, side) => {
      if (this.state === 'playing') {
        this.laneFlash[lane] = Math.max(this.laneFlash[lane] || 0, 0.34);
        const handSide = side || (this.getActiveLanes().length === 2 ? (lane === 0 ? 'left' : 'right') : lane <= 1 ? 'left' : 'right');
        this._tryHitLane(lane, handSide);
      }
    };
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  _createStars(count) {
    return Array.from({ length: count }, () => ({
      x: Math.random(),
      y: Math.random() * 0.48,
      r: 0.7 + Math.random() * 1.9,
      phase: Math.random() * Math.PI * 2,
      color: ['#ffffff', '#00f5ff', '#ff2a85', '#c8ff00'][Math.floor(Math.random() * 4)],
    }));
  }

  _createSkyline(count) {
    return Array.from({ length: count }, (_, i) => ({
      t: i / count,
      w: 0.022 + Math.random() * 0.028,
      h: 0.05 + Math.random() * 0.14,
      accent: LANES[i % 4].color,
      windows: Math.floor(2 + Math.random() * 4),
    }));
  }

  startLoop() {
    if (this._running) return;
    this._running = true;
    this._lastFrameTime = performance.now();
    const tick = (now) => {
      if (!this._running) return;
      const dt = Math.min(0.05, (now - this._lastFrameTime) / 1000);
      this._lastFrameTime = now;
      this.update(dt, now / 1000);
      this.render(now / 1000);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  getActiveLanes() {
    return getActiveLanes(this.tracker.laneCount);
  }

  startSong(packedTrack, difficultyKey, boostSparseBass) {
    const laneCount = this.tracker.laneCount;
    this.currentTrack = packedTrack;
    this.difficultyKey = difficultyKey;
    this.notes = this.audio.generateChart(packedTrack, difficultyKey, boostSparseBass, laneCount);

    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.overdrive = 0;
    this.overdriveActive = false;
    this.overdriveTimer = 0;
    this.counts = { perfect: 0, good: 0, miss: 0 };
    this.particles = [];
    this.floatingTexts = [];
    this.laneFlash = [0, 0, 0, 0];

    this.audio.startTrack(packedTrack);
    this.state = 'playing';

    if (this.callbacks.onHudUpdate) {
      this.callbacks.onHudUpdate(this._getHudSnapshot(0));
    }
  }

  stopToMenu() {
    this.audio.stop();
    this.state = 'menu';
  }

  getMultiplier() {
    const base = Math.min(4, 1 + Math.floor(this.combo / 10));
    return this.overdriveActive ? base * 2 : base;
  }

  getAccuracy() {
    const total = this.counts.perfect + this.counts.good + this.counts.miss;
    if (total === 0) return 100;
    return Math.round(((this.counts.perfect + this.counts.good * 0.7) / total) * 100);
  }

  _getHudSnapshot(songTime) {
    return {
      score: this.score,
      combo: this.combo,
      maxCombo: this.maxCombo,
      multiplier: this.getMultiplier(),
      accuracy: this.getAccuracy(),
      overdrive: this.overdrive,
      overdriveActive: this.overdriveActive,
      songTime,
      duration: this.currentTrack ? this.currentTrack.duration : 0,
      title: this.currentTrack ? this.currentTrack.meta.title : '',
      counts: { ...this.counts },
      stemDuckState: [...this.audio.stemDuckState],
      stemLevels: [...this.audio.stemLevels],
    };
  }

  /**
   * 3D-perspective geometry for the 4-lane cyber highway
   */
  _getHighwayGeometry() {
    const layout = this.tracker.getLaneLayout();
    const horizonY = this.height * 0.25;
    const hitY = this.height * 0.80;
    const bottomY = this.height * 1.04;
    const hitHalfW = this.width * layout.halfWidthNorm;
    const topHalfW = hitHalfW * 0.40;
    const centerX = this.width * 0.5;
    return { horizonY, hitY, bottomY, topHalfW, hitHalfW, centerX };
  }

  /**
   * Project (laneIndex 0..3, depthProgress 0=horizon .. 1=hitZone) -> screen coordinates
   */
  _projectLane(laneIndex, progress) {
    const g = this._getHighwayGeometry();
    const count = this.getActiveLanes().length;
    // Perspective foreshortening curve
    const zCurve = Math.pow(Math.max(0, progress), 1.85);
    const y = g.horizonY + (g.hitY - g.horizonY) * zCurve;
    const halfW = g.topHalfW + (g.hitHalfW - g.topHalfW) * zCurve;
    const laneFrac = (laneIndex + 0.5) / count;
    const x = g.centerX - halfW + laneFrac * (halfW * 2);
    const laneWidth = (halfW * 2) / count;
    return { x, y, laneWidth, scale: 0.24 + zCurve * 0.86 };
  }

  update(dt, timeSec) {
    const songTime = this.state === 'playing' ? this.audio.getSongTime() : 0;
    const meters = this.audio.updateMeters();
    this.beatPulse = Math.max(this.beatPulse * Math.pow(0.08, dt), meters.bassPulse);

    // Update hand tracker (passing upcoming notes for AI showcase demo)
    this.tracker.update(dt, this.notes, songTime);
    this.xray.update(this.tracker, meters);

    // Determine which lanes currently have an active glowing hand over them
    const laneCount = this.getActiveLanes().length;
    this.prevLaneHoverState = [...this.laneHoverState];
    this.laneHoverState = [false, false, false, false];
    const activeHands = this.tracker.getActiveHands();

    for (const h of activeHands) {
      if (h.laneIndex >= 0 && h.laneIndex < laneCount) {
        this.laneHoverState[h.laneIndex] = true;
        // Let players feel Air-Drum Strikes light up lanes even on the Start Menu preview
        if (h.strikeTriggered && this.state !== 'playing') {
          this.laneFlash[h.laneIndex] = Math.max(this.laneFlash[h.laneIndex], 0.55);
        }
      }
    }

    // Decay lane flashes
    for (let i = 0; i < 4; i++) {
      this.laneFlash[i] = Math.max(0, this.laneFlash[i] - dt * 3.8);
    }

    if (this.state === 'playing' && this.currentTrack) {
      this._updateGameplay(dt, songTime, activeHands);
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 320 * dt;
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }

    // Update floating judgment callouts
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.y -= 55 * dt;
      ft.life -= dt;
      if (ft.life <= 0) this.floatingTexts.splice(i, 1);
    }

    if (this.callbacks.onFrameInfo) {
      this.callbacks.onFrameInfo(this.tracker, this.state === 'playing' ? this._getHudSnapshot(songTime) : null);
    }
  }

  _updateGameplay(dt, songTime, activeHands) {
    const diff = DIFFICULTIES[this.difficultyKey] || DIFFICULTIES.normal;

    // Overdrive countdown
    if (this.overdriveActive) {
      this.overdriveTimer -= dt;
      this.overdrive = Math.max(0, (this.overdriveTimer / 8.0) * 100);
      if (this.overdriveTimer <= 0) {
        this.overdriveActive = false;
        this.overdrive = 0;
      }
    }

    const lanes = this.getActiveLanes();

    // Webcam & Air-Drum Hit Check:
    // Triggers on a downward bounce/tap, pinch/fist pulse, OR a brisk swipe into the lane!
    for (const hand of activeHands) {
      if (hand.laneIndex < 0 || hand.laneIndex >= lanes.length) continue;
      const lane = hand.laneIndex;
      const enteredLane = !this.prevLaneHoverState[lane] && Math.abs(hand.velocityX) > 0.012;
      if (hand.strikeTriggered || enteredLane) {
        this.laneFlash[lane] = Math.max(this.laneFlash[lane], 0.34);
        this._tryHitLane(lane, hand.slot || hand.side);
      }
    }

    // Process active hold beams & missed notes
    for (const note of this.notes) {
      if (note.missed) continue;
      const laneCfg = lanes[note.lane] || lanes[0];

      // Active Hold Beam continuation
      if (note.holding && !note.holdComplete) {
        const holdEnd = note.time + note.duration;
        if (this.laneHoverState[note.lane]) {
          // Award continuous neon flow points & sparks!
          this.score += Math.round(240 * dt * this.getMultiplier());
          this.laneFlash[note.lane] = Math.max(this.laneFlash[note.lane], 0.55);
          if (Math.random() < 0.4) {
            const pt = this._projectLane(note.lane, 1.0);
            this._spawnParticles(pt.x, pt.y, laneCfg.color, 2);
          }
          if (songTime >= holdEnd - 0.04) {
            note.holdComplete = true;
            note.holding = false;
            this._spawnFloatingText(this._projectLane(note.lane, 1.0).x, this.height * 0.72, 'HOLD +200', laneCfg.color);
            this.score += 200 * this.getMultiplier();
          }
        } else if (songTime < holdEnd - 0.12) {
          note.holding = false;
        }
      }

      // Miss check
      if (!note.hit && songTime - note.time > diff.hitWindowGood) {
        note.missed = true;
        this.combo = 0;
        this.counts.miss++;
        for (const stemIdx of laneCfg.stemIndices) {
          this.audio.duckStem(stemIdx);
        }
        this.audio.playHitSfx(laneCfg.stemIndices[0], 'miss');

        const pt = this._projectLane(note.lane, 1.0);
        this._spawnFloatingText(pt.x, pt.y - 26, 'MISS', '#ff3864');
      }
    }

    // Check song completion
    if (songTime >= this.currentTrack.duration - 0.15) {
      this.audio.stop();
      this.state = 'results';
      if (this.callbacks.onSongComplete) {
        this.callbacks.onSongComplete(this._getHudSnapshot(this.currentTrack.duration));
      }
    }
  }

  _tryHitLane(lane, handSide) {
    const diff = DIFFICULTIES[this.difficultyKey] || DIFFICULTIES.normal;
    const songTime = this.audio.getSongTime();

    // Find closest unhit note in this lane
    let bestNote = null;
    let bestAbs = Infinity;

    for (const note of this.notes) {
      if (note.lane !== lane || note.hit || note.missed) continue;
      const delta = songTime - note.time; // negative = early, positive = late
      const absDelta = Math.abs(delta);

      if (absDelta > diff.hitWindowGood) continue;

      if (absDelta < bestAbs) {
        bestAbs = absDelta;
        bestNote = note;
      }
    }

    if (!bestNote) return;

    const deltaMs = (songTime - bestNote.time) * 1000;
    const isPerfect = bestAbs <= diff.hitWindowPerfect;

    bestNote.hit = true;
    if (bestNote.isHold) {
      bestNote.holding = true;
    }

    this.combo++;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;

    if (isPerfect) this.counts.perfect++;
    else this.counts.good++;

    const mult = this.getMultiplier();
    this.score += (isPerfect ? 300 : 180) * mult;

    // Charge Overdrive gauge
    if (!this.overdriveActive) {
      this.overdrive = Math.min(100, this.overdrive + (isPerfect ? 4.2 : 2.5));
      if (this.overdrive >= 100) {
        this.overdriveActive = true;
        this.overdriveTimer = 8.0;
        this._spawnFloatingText(this.width * 0.5, this.height * 0.42, '⚡ OVERDRIVE 2X! ⚡', '#c8ff00', 30);
      }
    }

    const lanes = this.getActiveLanes();
    const laneCfg = lanes[lane] || lanes[0];

    // Restore stem volume(s) immediately on hit! (2-Lane Mode restores both paired stems!)
    for (const stemIdx of laneCfg.stemIndices) {
      this.audio.restoreStem(stemIdx);
    }
    this.audio.playHitSfx(laneCfg.stemIndices[0], isPerfect ? 'perfect' : 'good');
    this.tracker.triggerHitPulse(handSide);
    this.xray.recordTimingDelta(deltaMs);

    // Visual explosion!
    this.laneFlash[lane] = 1.0;
    const pt = this._projectLane(lane, 1.0);
    const color = laneCfg.color;
    this._spawnParticles(pt.x, pt.y, color, isPerfect ? 22 : 13);
    this._spawnFloatingText(
      pt.x,
      pt.y - 34,
      isPerfect ? 'PERFECT!' : 'GREAT!',
      isPerfect ? '#c8ff00' : color
    );
  }

  _spawnParticles(x, y, color, count) {
    for (let i = 0; i < count; i++) {
      const ang = -Math.PI + Math.random() * Math.PI * 2;
      const spd = 90 + Math.random() * 290;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 90,
        size: 2.5 + Math.random() * 4.5,
        color: Math.random() < 0.28 ? '#ffffff' : color,
        life: 0.32 + Math.random() * 0.34,
        maxLife: 0.66,
      });
    }
  }

  _spawnFloatingText(x, y, text, color, size = 20) {
    this.floatingTexts.push({
      x,
      y,
      text,
      color,
      size,
      life: 0.72,
      maxLife: 0.72,
    });
  }

  /* ===================== RENDERING ===================== */

  render(timeSec) {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    // 1. Deep Cyberpunk Void Sky Gradient
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#050314');
    sky.addColorStop(0.28, this.overdriveActive ? '#22063e' : '#14062b');
    sky.addColorStop(0.55, '#09071d');
    sky.addColorStop(1, '#04030e');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // 1b. Optional Mirrored Cyber-Cam Ghost Backdrop (when Browser MediaPipe webcam is running)
    const camVideo = this.showCamBackdrop && this.tracker.getWebcamVideo ? this.tracker.getWebcamVideo() : null;
    if (camVideo && camVideo.videoWidth > 0) {
      ctx.save();
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
      ctx.globalAlpha = 0.22;
      ctx.filter = 'contrast(1.25) saturate(1.35) hue-rotate(15deg)';
      // Cover-fit video cleanly to viewport
      const vAspect = camVideo.videoWidth / camVideo.videoHeight;
      const cAspect = w / h;
      let dw = w;
      let dh = h;
      let dx = 0;
      let dy = 0;
      if (vAspect > cAspect) {
        dw = h * vAspect;
        dx = (w - dw) * 0.5;
      } else {
        dh = w / vAspect;
        dy = (h - dh) * 0.5;
      }
      ctx.drawImage(camVideo, dx, dy, dw, dh);
      ctx.restore();
    }

    // 2. Twinkling Cyber Stars
    for (const s of this.stars) {
      const tw = 0.35 + 0.65 * Math.abs(Math.sin(timeSec * 1.8 + s.phase));
      ctx.globalAlpha = tw;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 3. Synthwave Cyber-Sun & Skyline on Horizon
    const g = this._getHighwayGeometry();
    this._drawSynthSunAndSkyline(ctx, w, h, g.horizonY, timeSec);

    // 4. Outer Perspective Neon Floor Grid
    this._drawPerspectiveFloor(ctx, w, h, g.horizonY, timeSec);

    // 5. 4-Track Cyber Beat Highway & Receptors
    this._drawHighway(ctx, w, h, g, timeSec);

    // 6. Incoming Notes & Hold Beams
    if (this.state === 'playing' && this.currentTrack) {
      this._drawNotes(ctx, timeSec);
    }

    // 7. Particles & Floating Callouts
    this._drawParticlesAndText(ctx);

    // 8. Glowing Cyberpunk Hands (2 hands in 1P mode, up to 4 hands in 2P mode!)
    this.handRenderer.draw(
      ctx,
      w,
      h,
      this.tracker.hands,
      timeSec,
      this.xray.visible,
      this.getActiveLanes(),
      this.tracker.twoPlayerMode
    );

    // 9. Holographic "HOLD HANDS UP" cue when webcam is active and 0 hands are in view
    if (this.state === 'playing' && this.tracker.getActiveHands().length === 0) {
      const pulse = 0.65 + 0.35 * Math.sin(timeSec * 5.0);
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.textAlign = 'center';
      ctx.shadowBlur = 18;
      ctx.shadowColor = '#00f5ff';
      ctx.font = '700 18px "Orbitron", sans-serif';
      ctx.fillStyle = '#00f5ff';
      const prompt = this.tracker.twoPlayerMode
        ? '🖐️  2-PLAYER MODE: BOTH PLAYERS HOLD HANDS UP IN VIEW OF WEBCAM  🖐️'
        : '🖐️  HOLD BOTH HANDS UP IN VIEW OF YOUR WEBCAM  🖐️';
      ctx.fillText(prompt, w * 0.5, g.hitY - 54);
      ctx.shadowBlur = 0;
      ctx.font = '12px "Share Tech Mono", monospace';
      ctx.fillStyle = '#ffffff';
      ctx.fillText('(Keyboard D / F / J / K always works anytime too!)', w * 0.5, g.hitY - 32);
      ctx.restore();
    }
  }

  _drawSynthSunAndSkyline(ctx, w, h, horizonY, timeSec) {
    const sunR = Math.min(w, h) * (0.145 + this.beatPulse * 0.018);
    const sunX = w * 0.5;
    const sunY = horizonY - sunR * 0.22;

    ctx.save();
    // Outer atmospheric magenta/cyan bloom
    const glow = ctx.createRadialGradient(sunX, sunY, sunR * 0.2, sunX, sunY, sunR * 2.1);
    glow.addColorStop(0, this.overdriveActive ? 'rgba(200, 255, 0, 0.42)' : 'rgba(255, 42, 133, 0.42)');
    glow.addColorStop(0.5, 'rgba(184, 41, 255, 0.16)');
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(sunX, sunY, sunR * 2.1, 0, Math.PI * 2);
    ctx.fill();

    // Sun body clipped to horizon
    ctx.beginPath();
    ctx.rect(0, 0, w, horizonY + 2);
    ctx.clip();

    const sunGrad = ctx.createLinearGradient(sunX, sunY - sunR, sunX, sunY + sunR);
    sunGrad.addColorStop(0, '#fff36b');
    sunGrad.addColorStop(0.45, '#ff9500');
    sunGrad.addColorStop(1, '#ff2a85');
    ctx.fillStyle = sunGrad;
    ctx.beginPath();
    ctx.arc(sunX, sunY, sunR, 0, Math.PI * 2);
    ctx.fill();

    // Retro laser slices across lower sun
    ctx.fillStyle = '#14062b';
    for (let i = 0; i < 6; i++) {
      const sy = sunY + sunR * (0.1 + i * 0.145);
      const sh = 2 + i * 2.3;
      ctx.fillRect(sunX - sunR - 5, sy, sunR * 2 + 10, sh);
    }

    // Audio-Reactive Cyberpunk Skyline Towers on left & right flanks
    const spec = this.audio.spectrumData;
    for (let i = 0; i < this.skyline.length; i++) {
      const b = this.skyline[i];
      const bx = b.t * w;
      // Leave center open around the sun
      if (Math.abs(bx - w * 0.5) < w * 0.14) continue;

      const specVal = spec ? spec[(i * 2) % 32] / 255 : 0;
      const bw = b.w * w;
      const bh = b.h * h * (0.85 + specVal * 0.75);
      const by = horizonY - bh;

      ctx.fillStyle = 'rgba(10, 8, 28, 0.92)';
      ctx.fillRect(bx, by, bw, bh);

      ctx.strokeStyle = b.accent;
      ctx.globalAlpha = 0.45 + specVal * 0.55;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx, by, bw, bh);
      ctx.globalAlpha = 1;
    }

    ctx.restore();

    // Glowing Horizon Laser Line
    ctx.save();
    ctx.shadowBlur = 18;
    ctx.shadowColor = this.overdriveActive ? '#c8ff00' : '#ff2a85';
    ctx.strokeStyle = this.overdriveActive ? '#c8ff00' : '#ff2a85';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    ctx.lineTo(w, horizonY);
    ctx.stroke();
    ctx.restore();
  }

  _drawPerspectiveFloor(ctx, w, h, horizonY, timeSec) {
    ctx.save();
    ctx.strokeStyle = this.overdriveActive ? 'rgba(200, 255, 0, 0.22)' : 'rgba(0, 245, 255, 0.16)';
    ctx.lineWidth = 1;

    // Radiating vertical perspective lines
    const cx = w * 0.5;
    for (let i = -10; i <= 10; i++) {
      ctx.beginPath();
      ctx.moveTo(cx + i * (w * 0.045), horizonY);
      ctx.lineTo(cx + i * (w * 0.24), h);
      ctx.stroke();
    }

    // Scrolling horizontal grid lines
    const scroll = (timeSec * 0.9) % 1;
    for (let i = 0; i < 12; i++) {
      const t = (i + scroll) / 12;
      const y = horizonY + Math.pow(t, 2.2) * (h - horizonY);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawHighway(ctx, w, h, g, timeSec) {
    const { horizonY, hitY, bottomY, topHalfW, hitHalfW, centerX } = g;
    const bottomScale = (bottomY - horizonY) / (hitY - horizonY);
    const botHalfW = topHalfW + (hitHalfW - topHalfW) * bottomScale;

    ctx.save();
    // Dark translucent highway roadbed
    ctx.beginPath();
    ctx.moveTo(centerX - topHalfW, horizonY);
    ctx.lineTo(centerX + topHalfW, horizonY);
    ctx.lineTo(centerX + botHalfW, bottomY);
    ctx.lineTo(centerX - botHalfW, bottomY);
    ctx.closePath();

    const roadGrad = ctx.createLinearGradient(0, horizonY, 0, bottomY);
    roadGrad.addColorStop(0, 'rgba(10, 7, 30, 0.92)');
    roadGrad.addColorStop(0.7, 'rgba(14, 10, 38, 0.88)');
    roadGrad.addColorStop(1, 'rgba(18, 12, 48, 0.96)');
    ctx.fillStyle = roadGrad;
    ctx.fill();

    // Per-lane hover spotlight + hit flash
    const lanes = this.getActiveLanes();
    const count = lanes.length;

    for (let lane = 0; lane < count; lane++) {
      const f0 = lane / count;
      const f1 = (lane + 1) / count;
      const xTop0 = centerX - topHalfW + f0 * topHalfW * 2;
      const xTop1 = centerX - topHalfW + f1 * topHalfW * 2;
      const xBot0 = centerX - botHalfW + f0 * botHalfW * 2;
      const xBot1 = centerX - botHalfW + f1 * botHalfW * 2;

      const laneCfg = lanes[lane];
      const hover = this.laneHoverState[lane];
      const flash = this.laneFlash[lane];
      const ducked = laneCfg.stemIndices.some((idx) => this.audio.stemDuckState[idx]);

      if (hover || flash > 0.02) {
        const laneGrad = ctx.createLinearGradient(0, horizonY, 0, hitY);
        const alphaHex = Math.round(clamp((hover ? 0.14 : 0) + flash * 0.28, 0, 0.45) * 255)
          .toString(16)
          .padStart(2, '0');
        laneGrad.addColorStop(0, 'rgba(0,0,0,0)');
        laneGrad.addColorStop(1, `${laneCfg.color}${alphaHex}`);

        ctx.beginPath();
        ctx.moveTo(xTop0, horizonY);
        ctx.lineTo(xTop1, horizonY);
        ctx.lineTo(xBot1, bottomY);
        ctx.lineTo(xBot0, bottomY);
        ctx.closePath();
        ctx.fillStyle = laneGrad;
        ctx.fill();
      }

      // Subtle red-dim warning tint if this stem is currently ducked from a miss
      if (ducked && this.state === 'playing') {
        ctx.beginPath();
        ctx.moveTo(xTop0, horizonY);
        ctx.lineTo(xTop1, horizonY);
        ctx.lineTo(xBot1, bottomY);
        ctx.lineTo(xBot0, bottomY);
        ctx.closePath();
        ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
        ctx.fill();
      }
    }

    // Lane Divider Rails
    for (let i = 0; i <= count; i++) {
      const f = i / count;
      const isOuter = i === 0 || i === count;
      ctx.beginPath();
      ctx.moveTo(centerX - topHalfW + f * topHalfW * 2, horizonY);
      ctx.lineTo(centerX - botHalfW + f * botHalfW * 2, bottomY);

      ctx.strokeStyle = isOuter
        ? this.overdriveActive
          ? '#c8ff00'
          : '#00f5ff'
        : 'rgba(255, 255, 255, 0.26)';
      ctx.lineWidth = isOuter ? 3.2 : 1.8;
      ctx.shadowBlur = isOuter ? 18 : 0;
      ctx.shadowColor = this.overdriveActive ? '#c8ff00' : '#00f5ff';
      ctx.stroke();
    }
    ctx.shadowBlur = 0;

    // Moving Beat-Measure Horizontal Bars on Highway
    const bpm = this.currentTrack?.meta?.bpm || 120;
    const beatSec = 60 / bpm;
    const songTime = this.state === 'playing' ? this.audio.getSongTime() : timeSec;
    const approach = (DIFFICULTIES[this.difficultyKey] || DIFFICULTIES.normal).approachTime;
    const firstBeat = Math.floor(songTime / beatSec);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.2;
    for (let b = firstBeat; b <= firstBeat + 8; b++) {
      const bt = b * beatSec;
      const prog = 1 - (bt - songTime) / approach;
      if (prog <= 0.02 || prog > 1.08) continue;
      const zCurve = Math.pow(prog, 1.85);
      const y = horizonY + (hitY - horizonY) * zCurve;
      const hw = topHalfW + (hitHalfW - topHalfW) * zCurve;
      ctx.beginPath();
      ctx.moveTo(centerX - hw, y);
      ctx.lineTo(centerX + hw, y);
      ctx.stroke();
    }

    // Glowing Hit-Zone Bar
    ctx.shadowBlur = 22;
    ctx.shadowColor = this.overdriveActive ? '#c8ff00' : '#00f5ff';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(centerX - hitHalfW, hitY);
    ctx.lineTo(centerX + hitHalfW, hitY);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Glowing Lane Receptor Rings + Labels (4-Lane or 2-Lane Simple Mode)
    for (let lane = 0; lane < count; lane++) {
      const pt = this._projectLane(lane, 1.0);
      const laneCfg = lanes[lane];
      const hover = this.laneHoverState[lane];
      const flash = this.laneFlash[lane];
      const rxFactor = count === 2 ? 0.27 : 0.37;
      const rx = Math.min(pt.laneWidth * rxFactor, 115) * (1 + flash * 0.22);
      const ry = rx * 0.44;

      // Receptor ellipse
      ctx.save();
      ctx.shadowBlur = hover || flash > 0.1 ? 26 : 12;
      ctx.shadowColor = laneCfg.color;
      ctx.fillStyle = hover || flash > 0.1 ? `${laneCfg.color}55` : `${laneCfg.color}1c`;
      ctx.strokeStyle = hover || flash > 0.1 ? '#ffffff' : laneCfg.color;
      ctx.lineWidth = hover || flash > 0.1 ? 3.5 : 2.2;

      ctx.beginPath();
      ctx.ellipse(pt.x, pt.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Lane instrument name & hand/key hint below receptor
      ctx.shadowBlur = 8;
      ctx.font = '700 12px "Orbitron", sans-serif';
      ctx.fillStyle = hover ? '#ffffff' : laneCfg.color;
      ctx.textAlign = 'center';
      ctx.fillText(laneCfg.short, pt.x, pt.y + ry + 22);

      ctx.shadowBlur = 0;
      ctx.font = '11px "Share Tech Mono", monospace';
      ctx.fillStyle = 'rgba(220, 232, 255, 0.72)';
      ctx.fillText(`[${laneCfg.keyLabel}] ${laneCfg.handHint}-HAND`, pt.x, pt.y + ry + 37);
      ctx.restore();
    }

    ctx.restore();
  }

  _drawNotes(ctx) {
    const diff = DIFFICULTIES[this.difficultyKey] || DIFFICULTIES.normal;
    const lanes = this.getActiveLanes();
    const isSimple = lanes.length === 2;
    const approach = diff.approachTime;
    const songTime = this.audio.getSongTime();

    // Draw far notes first so closer notes overlap properly
    for (let i = this.notes.length - 1; i >= 0; i--) {
      const note = this.notes[i];
      if (note.missed) continue;
      if (note.hit && !note.holding) continue;

      const headProg = 1 - (note.time - songTime) / approach;
      const tailTime = note.time + note.duration;
      const tailProg = 1 - (tailTime - songTime) / approach;

      if (headProg < 0.0 || tailProg > 1.16) continue;

      const laneCfg = lanes[note.lane] || lanes[0];

      // 1. Draw Hold Beam Tail (if sustained note — awesome for Bass & Keys!)
      if (note.isHold) {
        const clampedHead = clamp(note.holding ? 1.0 : headProg, 0.01, 1.1);
        const clampedTail = clamp(tailProg, 0.01, 1.05);
        if (clampedHead > clampedTail) {
          const pHead = this._projectLane(note.lane, clampedHead);
          const pTail = this._projectLane(note.lane, clampedTail);
          const beamFactor = isSimple ? 0.15 : 0.22;
          const wHead = pHead.laneWidth * beamFactor;
          const wTail = pTail.laneWidth * beamFactor;

          ctx.save();
          ctx.beginPath();
          ctx.moveTo(pTail.x - wTail, pTail.y);
          ctx.lineTo(pTail.x + wTail, pTail.y);
          ctx.lineTo(pHead.x + wHead, pHead.y);
          ctx.lineTo(pHead.x - wHead, pHead.y);
          ctx.closePath();

          ctx.fillStyle = note.holding ? `${laneCfg.color}cc` : `${laneCfg.color}66`;
          ctx.shadowBlur = 18;
          ctx.shadowColor = laneCfg.color;
          ctx.fill();

          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.restore();
        }
      }

      // 2. Draw Note Head Puck
      if (!note.hit && headProg >= 0.01 && headProg <= 1.14) {
        const pt = this._projectLane(note.lane, headProg);
        const rx = pt.laneWidth * (isSimple ? 0.26 : 0.36);
        const ry = rx * 0.42;

        ctx.save();
        ctx.shadowBlur = 22;
        ctx.shadowColor = laneCfg.color;

        // Outer glowing neon disc
        ctx.fillStyle = laneCfg.color;
        ctx.beginPath();
        ctx.ellipse(pt.x, pt.y, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();

        // Inner crisp white plasma core
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.ellipse(pt.x, pt.y - ry * 0.12, rx * 0.54, ry * 0.45, 0, 0, Math.PI * 2);
        ctx.fill();

        // Extra cyber-ring for hold heads
        if (note.isHold) {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.ellipse(pt.x, pt.y, rx * 1.14, ry * 1.14, 0, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.restore();
      }
    }
  }

  _drawParticlesAndText(ctx) {
    ctx.save();
    for (const p of this.particles) {
      ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
      ctx.fillStyle = p.color;
      ctx.shadowBlur = 12;
      ctx.shadowColor = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.textAlign = 'center';
    for (const ft of this.floatingTexts) {
      const a = clamp(ft.life / ft.maxLife, 0, 1);
      ctx.globalAlpha = a;
      ctx.font = `900 ${ft.size}px "Orbitron", sans-serif`;
      ctx.shadowBlur = 16;
      ctx.shadowColor = ft.color;
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
    }
    ctx.restore();
  }
}
