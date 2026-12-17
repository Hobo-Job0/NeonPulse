/**
 * Modern VR Holographic Human Hand Renderer
 * Draws a sculpted, translucent VR-style human hand silhouette with a crisp neon Fresnel rim,
 * subtle softer-toned internal 21-joint skeleton, glowing fingertip pads, and Air-Drum Strike rings.
 */

import { HAND_COLORS, LANES } from './config.js';

function dist(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function lerpPt(a, b, t) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function unitNormal(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: -dy / len, y: dx / len };
}

export class HandRenderer {
  constructor() {
    // Reusable offscreen buffer for seamless unified VR hand silhouette compositing (zero joint seams)
    this._maskCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    this._maskCtx = this._maskCanvas ? this._maskCanvas.getContext('2d') : null;
  }

  /**
   * Draw all active glowing VR hands (2 hands in 1P mode, up to 4 hands in 2P Co-Op mode)
   */
  draw(ctx, width, height, hands, timeSec, showXray = false, lanes = LANES, twoPlayerMode = false) {
    const slots = twoPlayerMode ? ['left', 'right', 'p2Left', 'p2Right'] : ['left', 'right'];
    for (const slot of slots) {
      const hand = hands[slot];
      if (!hand || hand.appearProgress <= 0.02) continue;
      this._drawSingleHand(ctx, width, height, hand, timeSec, showXray, lanes, twoPlayerMode);
    }
  }

  /**
   * Trace a tapered organic capsule segment between two points (used to sculpt smooth human fingers)
   */
  _drawTaperedSegment(ctx, a, b, rA, rB) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.5) {
      ctx.beginPath();
      ctx.arc(a.x, a.y, Math.max(rA, rB), 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    const nx = -dy / len;
    const ny = dx / len;

    ctx.beginPath();
    ctx.moveTo(a.x + nx * rA, a.y + ny * rA);
    ctx.lineTo(b.x + nx * rB, b.y + ny * rB);
    ctx.lineTo(b.x - nx * rB, b.y - ny * rB);
    ctx.lineTo(a.x - nx * rA, a.y - ny * rA);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.arc(a.x, a.y, rA, 0, Math.PI * 2);
    ctx.arc(b.x, b.y, rB, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * Paint the unified anatomical human hand silhouette (wrist cuff + palm + thumb webbing + 5 tapered fingers)
   * onto a target 2D context in local coordinates.
   */
  _paintHandSilhouette(mctx, palm, wrist, fingers, palmScale, isLeft) {
    const knuckles = fingers.map((f) => f[0]); // [thumb, index, middle, ring, pinky]
    const kThumb = knuckles[0];
    const kIndex = knuckles[1];
    const kMiddle = knuckles[2];
    const kRing = knuckles[3];
    const kPinky = knuckles[4];

    // Perpendicular axis across wrist based on index -> pinky direction
    const acrossDx = kPinky.x - kIndex.x;
    const acrossDy = kPinky.y - kIndex.y;
    const acrossLen = Math.hypot(acrossDx, acrossDy) || 1;
    const ux = acrossDx / acrossLen; // points toward pinky side
    const uy = acrossDy / acrossLen;

    const wristHalf = palmScale * 0.34;
    const wristThumbSide = { x: wrist.x - ux * wristHalf * 1.05, y: wrist.y - uy * wristHalf * 1.05 };
    const wristPinkySide = { x: wrist.x + ux * wristHalf * 0.98, y: wrist.y + uy * wristHalf * 0.98 };

    // Outward flesh padding at outer palm edges (thenar thumb pad & hypothenar pinky heel)
    const pinkyHeel = {
      x: lerpPt(wristPinkySide, kPinky, 0.52).x + ux * palmScale * 0.14,
      y: lerpPt(wristPinkySide, kPinky, 0.52).y + uy * palmScale * 0.14,
    };
    const pinkyOuter = {
      x: kPinky.x + ux * palmScale * 0.13,
      y: kPinky.y + uy * palmScale * 0.13,
    };
    const indexOuter = {
      x: kIndex.x - ux * palmScale * 0.14,
      y: kIndex.y - uy * palmScale * 0.14,
    };
    const thumbWeb = lerpPt(kIndex, fingers[0][1] || kThumb, 0.45);
    const thumbPad = {
      x: lerpPt(wristThumbSide, kThumb, 0.55).x - ux * palmScale * 0.14,
      y: lerpPt(wristThumbSide, kThumb, 0.55).y - uy * palmScale * 0.14,
    };

    // 1. Sculpted Human Palm + Wrist Cuff Base
    mctx.beginPath();
    mctx.moveTo(wristThumbSide.x, wristThumbSide.y);
    mctx.quadraticCurveTo(thumbPad.x, thumbPad.y, kThumb.x, kThumb.y);
    mctx.quadraticCurveTo(thumbWeb.x, thumbWeb.y, indexOuter.x, indexOuter.y);
    mctx.lineTo(kIndex.x, kIndex.y);
    mctx.lineTo(kMiddle.x, kMiddle.y);
    mctx.lineTo(kRing.x, kRing.y);
    mctx.lineTo(kPinky.x, kPinky.y);
    mctx.lineTo(pinkyOuter.x, pinkyOuter.y);
    mctx.quadraticCurveTo(pinkyHeel.x, pinkyHeel.y, wristPinkySide.x, wristPinkySide.y);
    // Rounded futuristic wrist cuff closure
    const wristBack = lerpPt(wrist, palm, -0.18);
    mctx.quadraticCurveTo(wristBack.x, wristBack.y, wristThumbSide.x, wristThumbSide.y);
    mctx.closePath();
    mctx.fill();

    // Soft thumb-webbing bridge between thumb proximal & index base for natural VR hand shape
    if (fingers[0].length >= 2) {
      const thumbMid = lerpPt(fingers[0][0], fingers[0][1], 0.55);
      mctx.beginPath();
      mctx.moveTo(kThumb.x, kThumb.y);
      mctx.lineTo(thumbMid.x, thumbMid.y);
      mctx.quadraticCurveTo(
        lerpPt(thumbMid, kIndex, 0.5).x + (palm.x - thumbMid.x) * 0.15,
        lerpPt(thumbMid, kIndex, 0.5).y + (palm.y - thumbMid.y) * 0.15,
        indexOuter.x,
        indexOuter.y
      );
      mctx.lineTo(palm.x, palm.y);
      mctx.closePath();
      mctx.fill();
    }

    // 2. Sculpted Anatomically Tapered Human Fingers (5 digits x 3 phalanges)
    // Relative finger base widths (thumb widest, pinky slimmest)
    const fingerBaseScale = [0.165, 0.125, 0.13, 0.12, 0.102];
    const jointTaper = [1.0, 0.88, 0.77, 0.66];

    for (let fIdx = 0; fIdx < 5; fIdx++) {
      const pts = fingers[fIdx];
      const baseR = Math.max(4.5, palmScale * fingerBaseScale[fIdx]);

      for (let j = 0; j < pts.length - 1; j++) {
        const r0 = baseR * jointTaper[j];
        const r1 = baseR * jointTaper[j + 1];
        this._drawTaperedSegment(mctx, pts[j], pts[j + 1], r0, r1);
      }

      // Subtle fleshy knuckle cushion connecting finger base cleanly into palm
      mctx.beginPath();
      mctx.arc(pts[0].x, pts[0].y, baseR * 1.05, 0, Math.PI * 2);
      mctx.fill();
    }
  }

  _drawSingleHand(ctx, width, height, hand, timeSec, showXray, lanes = LANES, twoPlayerMode = false) {
    const palette = HAND_COLORS[hand.slot] || HAND_COLORS[hand.side] || HAND_COLORS.left;
    const laneColor =
      hand.laneIndex >= 0 && hand.laneIndex < lanes.length
        ? lanes[hand.laneIndex].color
        : palette.primary;

    const handLabel = twoPlayerMode
      ? (hand.slot === 'left' ? 'P1-L' : hand.slot === 'right' ? 'P1-R' : hand.slot === 'p2Left' ? 'P2-L' : 'P2-R')
      : (hand.side === 'left' ? 'L-HAND' : 'R-HAND');

    const alpha = hand.appearProgress;
    const px = hand.palm.x * width;
    const py = hand.palm.y * height;
    const wx = hand.wrist.x * width;
    const wy = hand.wrist.y * height;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1. Electric Neon Motion Trail behind palm
    if (hand.trail.length > 2) {
      for (let i = 1; i < hand.trail.length; i++) {
        const prev = hand.trail[i - 1];
        const curr = hand.trail[i];
        const frac = i / hand.trail.length;
        ctx.beginPath();
        ctx.moveTo(prev.x * width, prev.y * height);
        ctx.lineTo(curr.x * width, curr.y * height);
        ctx.strokeStyle = laneColor;
        ctx.globalAlpha = alpha * frac * 0.28;
        ctx.lineWidth = 3 + frac * 16;
        ctx.stroke();
      }
      ctx.globalAlpha = alpha;
    }

    // 2. Materialization / Lock-On Scan Ring when hand first enters camera FOV
    if (hand.lockFlash > 0.01) {
      const r = 36 + (1 - hand.lockFlash) * 95;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = hand.lockFlash * 0.85;
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.font = '700 12px "Orbitron", sans-serif';
      ctx.fillStyle = palette.primary;
      ctx.textAlign = 'center';
      ctx.fillText(`${hand.side.toUpperCase()} HAND LOCKED`, px, py - r - 10);
      ctx.globalAlpha = alpha;
    }

    // 2b. Air-Drum Strike Shockwave Ring (instant tactile feedback on downward chop)
    if (hand.strikeVisual > 0.02) {
      const sr = 24 + (1 - hand.strikeVisual) * 72;
      ctx.beginPath();
      ctx.arc(px, py, sr, 0, Math.PI * 2);
      ctx.strokeStyle = laneColor;
      ctx.shadowBlur = 22;
      ctx.shadowColor = laneColor;
      ctx.globalAlpha = alpha * hand.strikeVisual * 0.9;
      ctx.lineWidth = 3.5 * hand.strikeVisual + 1;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = alpha;
    }

    // 3. Soft Ambient Holographic Aura behind hand
    const auraRadius = 66 + hand.hitPulse * 30;
    const aura = ctx.createRadialGradient(px, py, 6, px, py, auraRadius);
    aura.addColorStop(0, `${laneColor}44`);
    aura.addColorStop(0.6, `${palette.primary}18`);
    aura.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(px, py, auraRadius, 0, Math.PI * 2);
    ctx.fill();

    // 4. Sculpted VR Human Hand Silhouette (Seamless Fresnel Shell) + Softer Internal Skeleton
    if (hand.fingers && hand.fingers.length === 5) {
      const fingersPx = hand.fingers.map((f) =>
        f.map((j) => ({ x: j.x * width, y: j.y * height }))
      );
      const palmPt = { x: px, y: py };
      const wristPt = { x: wx, y: wy };
      const palmScale = Math.max(36, Math.min(130, dist(wristPt, fingersPx[2][0]) * 1.02));

      // Compute tight bounding box for fast offscreen compositing
      let minX = Math.min(px, wx);
      let maxX = Math.max(px, wx);
      let minY = Math.min(py, wy);
      let maxY = Math.max(py, wy);
      for (const f of fingersPx) {
        for (const p of f) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
      }
      const pad = Math.ceil(palmScale * 0.6 + 26);
      const bx = Math.floor(minX - pad);
      const by = Math.floor(minY - pad);
      const bw = Math.max(64, Math.ceil(maxX - minX + pad * 2));
      const bh = Math.max(64, Math.ceil(maxY - minY + pad * 2));

      if (this._maskCanvas && this._maskCtx) {
        if (this._maskCanvas.width !== bw || this._maskCanvas.height !== bh) {
          this._maskCanvas.width = bw;
          this._maskCanvas.height = bh;
        }
        const mctx = this._maskCtx;
        mctx.clearRect(0, 0, bw, bh);

        const localPalm = { x: px - bx, y: py - by };
        const localWrist = { x: wx - bx, y: wy - by };
        const localFingers = fingersPx.map((f) => f.map((p) => ({ x: p.x - bx, y: p.y - by })));

        // Step A: Build unified opaque hand silhouette
        mctx.save();
        mctx.globalCompositeOperation = 'source-over';
        mctx.fillStyle = '#ffffff';
        this._paintHandSilhouette(mctx, localPalm, localWrist, localFingers, palmScale, hand.side === 'left');

        // Step B: Tint unified hand with translucent VR cyber-glass gradient
        mctx.globalCompositeOperation = 'source-in';
        const bodyGrad = mctx.createRadialGradient(
          localPalm.x,
          localPalm.y,
          palmScale * 0.08,
          localPalm.x,
          localPalm.y,
          palmScale * 1.55
        );
        bodyGrad.addColorStop(0, `${laneColor}66`);
        bodyGrad.addColorStop(0.55, `${laneColor}38`);
        bodyGrad.addColorStop(1, `${laneColor}8c`);
        mctx.fillStyle = bodyGrad;
        mctx.fillRect(0, 0, bw, bh);

        // Step C: Subtle futuristic holographic scanlines clipped cleanly inside the hand silhouette
        mctx.globalCompositeOperation = 'source-atop';
        mctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
        const scanOffset = Math.floor((timeSec * 28) % 6);
        for (let y = scanOffset; y < bh; y += 6) {
          mctx.fillRect(0, y, bw, 1.2);
        }
        mctx.restore();

        // Draw glowing Fresnel outer neon rim + VR glass body onto main canvas
        ctx.save();
        ctx.shadowBlur = 18 + hand.hitPulse * 14;
        ctx.shadowColor = laneColor;
        ctx.drawImage(this._maskCanvas, bx, by);

        // Second crisp edge-definition pass for that clean Quest/VR rim glow
        ctx.shadowBlur = 5;
        ctx.shadowColor = '#ffffff';
        ctx.globalAlpha = alpha * (hand.strikeArmed === false ? 0.55 : 0.85);
        ctx.drawImage(this._maskCanvas, bx, by);
        ctx.restore();
      }

      // 5. Subtle Softer-Shade Internal Cyber Skeleton (visible inside the translucent VR hand!)
      ctx.save();
      ctx.globalAlpha = alpha * 0.44;
      ctx.strokeStyle = laneColor;
      ctx.shadowBlur = 6;
      ctx.shadowColor = laneColor;
      ctx.lineWidth = 2.0;

      const knuckles = fingersPx.map((f) => f[0]);
      // Metacarpal bones (wrist -> knuckles)
      for (const k of knuckles) {
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.lineTo(k.x, k.y);
        ctx.stroke();
      }

      // Subtle knuckle arch bridge
      ctx.beginPath();
      knuckles.forEach((k, idx) => {
        if (idx === 0) ctx.moveTo(k.x, k.y);
        else ctx.lineTo(k.x, k.y);
      });
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Finger phalanges & delicate internal joint nodes
      for (let fIdx = 0; fIdx < 5; fIdx++) {
        const pts = fingersPx[fIdx];
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let j = 1; j < pts.length; j++) {
          ctx.lineTo(pts[j].x, pts[j].y);
        }
        ctx.strokeStyle = laneColor;
        ctx.lineWidth = 2.1;
        ctx.stroke();

        // Faint soft white marrow highlight inside bone
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = 0.9;
        ctx.stroke();

        for (let j = 0; j < pts.length; j++) {
          const isTip = j === pts.length - 1;
          ctx.beginPath();
          ctx.arc(pts[j].x, pts[j].y, isTip ? 3.2 : 2.3, 0, Math.PI * 2);
          ctx.fillStyle = isTip ? 'rgba(255, 255, 255, 0.85)' : `${laneColor}cc`;
          ctx.fill();
        }
      }
      ctx.restore();

      // 6. Crisp Holographic Wrist Cuff Accent Bar (VR glove detail)
      const nWrist = unitNormal(wristPt, palmPt);
      const cuffHalf = palmScale * 0.34;
      ctx.save();
      ctx.strokeStyle = hand.strikeArmed === false ? `${laneColor}88` : '#ffffff';
      ctx.shadowBlur = 12;
      ctx.shadowColor = laneColor;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(wx - nWrist.x * cuffHalf, wy - nWrist.y * cuffHalf);
      ctx.lineTo(wx + nWrist.x * cuffHalf, wy + nWrist.y * cuffHalf);
      ctx.stroke();
      ctx.restore();
    }

    // 7. Subtle Palm Reactor Ring (dims slightly while waiting to lift & re-arm Air-Drum Strike)
    ctx.save();
    ctx.translate(px, py);
    const spin = timeSec * (hand.side === 'left' ? 1.8 : -1.8);
    ctx.rotate(spin);

    const coreR = 11 + hand.hitPulse * 8 + (hand.strikeVisual || 0) * 5;
    ctx.shadowBlur = hand.strikeArmed === false ? 6 : 18;
    ctx.shadowColor = laneColor;
    ctx.strokeStyle = hand.strikeArmed === false ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.88)';
    ctx.lineWidth = hand.strikeArmed === false ? 1.4 : 2.0;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.arc(0, 0, coreR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = hand.strikeArmed === false ? `${laneColor}66` : `${laneColor}dd`;
    ctx.beginPath();
    ctx.arc(0, 0, 4.2 + hand.hitPulse * 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 8. Side / Player Tag + X-Ray Coordinate Readout
    ctx.shadowBlur = 10;
    ctx.shadowColor = laneColor;
    ctx.font = '700 10px "Share Tech Mono", monospace';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(handLabel, wx, wy + 22);

    if (showXray) {
      ctx.shadowBlur = 0;
      ctx.font = '11px "Share Tech Mono", monospace';
      ctx.fillStyle = '#c8ff00';
      ctx.fillText(`(${hand.rawMm.x}, ${hand.rawMm.y}, ${hand.rawMm.z})mm`, wx, wy + 36);
    }

    ctx.restore();
  }
}
