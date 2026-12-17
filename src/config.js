/**
 * NEON PULSE
 * Central configuration — easy for students & Antigravity to remix live!
 */

export const LANES = [
  {
    id: 'drums',
    label: 'DRUMS',
    short: 'DRM',
    key: 'd',
    keyLabel: 'D',
    color: '#ff2a85',      // Hot Neon Magenta
    glow: 'rgba(255, 42, 133, 0.85)',
    pale: '#ff9ec8',
    handHint: 'P1-L',
    stemIndices: [0],
  },
  {
    id: 'bass',
    label: 'BASS / GROOVE',
    short: 'BAS',
    key: 'f',
    keyLabel: 'F',
    color: '#00f5ff',      // Electric Cyan
    glow: 'rgba(0, 245, 255, 0.85)',
    pale: '#a6fbff',
    handHint: 'P1-R',
    stemIndices: [1],
  },
  {
    id: 'keys',
    label: 'KEYS / SYNTH',
    short: 'KEY',
    key: 'j',
    keyLabel: 'J',
    color: '#c8ff00',      // Acid Cyber Lime
    glow: 'rgba(200, 255, 0, 0.85)',
    pale: '#ebff99',
    handHint: 'P2-L',
    stemIndices: [2],
  },
  {
    id: 'lead',
    label: 'LEAD / VOCALS',
    short: 'LED',
    key: 'k',
    keyLabel: 'K',
    color: '#ff9500',      // Solar Neon Orange
    glow: 'rgba(255, 149, 0, 0.85)',
    pale: '#ffd599',
    handHint: 'P2-R',
    stemIndices: [3],
  },
];

export const SIMPLE_LANES = [
  {
    id: 'rhythm',
    label: 'DRUMS + BASS',
    short: 'DRUMS + BASS',
    key: 'd',
    keyLabel: 'D/F',
    color: '#00f5ff',      // Electric Cyan
    glow: 'rgba(0, 245, 255, 0.85)',
    pale: '#a6fbff',
    handHint: 'L',
    stemIndices: [0, 1],
  },
  {
    id: 'melody',
    label: 'KEYS + LEAD',
    short: 'KEYS + LEAD',
    key: 'j',
    keyLabel: 'J/K',
    color: '#c8ff00',      // Acid Cyber Lime
    glow: 'rgba(200, 255, 0, 0.85)',
    pale: '#ebff99',
    handHint: 'R',
    stemIndices: [2, 3],
  },
];

export function getActiveLanes(laneCount = 2) {
  return laneCount === 4 ? LANES : SIMPLE_LANES;
}

export const DIFFICULTIES = {
  normal: {
    name: 'NORMAL',
    approachTime: 2.3,     // seconds for note to travel highway
    hitWindowPerfect: 0.13,
    hitWindowGood: 0.24,
    minGapSec: 0.34,
    densityScale: 0.65,
    description: 'Smooth arcade groove with generous timing windows',
  },
  hard: {
    name: 'HARD',
    approachTime: 1.85,
    hitWindowPerfect: 0.10,
    hitWindowGood: 0.19,
    minGapSec: 0.22,
    densityScale: 1.0,
    description: 'Faster highway speed & full-energy note flow',
  },
};

export const HAND_COLORS = {
  left: {
    primary: '#00f5ff',
    secondary: '#ff2a85',
    core: '#ffffff',
  },
  right: {
    primary: '#c8ff00',
    secondary: '#ff9500',
    core: '#ffffff',
  },
  p2Left: {
    primary: '#c8ff00',
    secondary: '#00f5ff',
    core: '#ffffff',
  },
  p2Right: {
    primary: '#ff9500',
    secondary: '#ff2a85',
    core: '#ffffff',
  },
};

export const TRACKING_DEFAULTS = {
  bridgeUrl: 'ws://127.0.0.1:8765',
  // Smoothing factor for webcam landmark interpolation (0..1, higher = snappier)
  smoothing: 0.48,
};

export const LANE_SPACING_CONFIG = {
  min: 0.85,
  max: 1.65,
  default: 1.15,
  step: 0.05,
};

/**
 * Single source of truth for both visual highway width and physical Ultraleap X-span
 * so glowing hands always line up 1:1 with the 4 lanes at any hand-size setting.
 */
export function getLaneLayout(laneSpacing = LANE_SPACING_CONFIG.default, laneCount = 4) {
  const s = Math.max(LANE_SPACING_CONFIG.min, Math.min(LANE_SPACING_CONFIG.max, Number(laneSpacing) || LANE_SPACING_CONFIG.default));
  const count = laneCount === 2 ? 2 : 4;
  const halfWidthNorm = Math.max(0.21, Math.min(0.435, 0.255 * s));
  const leftNorm = 0.5 - halfWidthNorm;
  const rightNorm = 0.5 + halfWidthNorm;
  const physicalFullHalfMm = Math.round(Math.max(190, Math.min(275, 210 + (s - 1.0) * 90)));
  const totalSpanMm = Math.round(2 * physicalFullHalfMm * (halfWidthNorm * 2));
  const totalSpanCm = Math.round(totalSpanMm / 10);
  const perLaneCm = +(totalSpanMm / (count * 10)).toFixed(1);

  let label = 'STANDARD';
  if (s < 0.96) label = 'COMPACT';
  else if (s < 1.12) label = 'SNUG';
  else if (s < 1.32) label = 'STANDARD';
  else if (s < 1.52) label = 'WIDE';
  else label = 'XL HANDS';

  return {
    scale: s,
    laneCount: count,
    halfWidthNorm,
    leftNorm,
    rightNorm,
    physicalFullHalfMm,
    totalSpanCm,
    perLaneCm,
    label,
  };
}

export const AIR_DRUM_DEFAULTS = {
  // Gentle downward bounce velocity (virtual mm/s) tuned for 24-60 FPS RGB webcams
  strikeVelocityMmSec: -135,
  // Slight upward lift or pause re-arms the hand quickly
  rearmVelocityMmSec: 45,
  rearmLiftMm: 8,
  // Minimum time between consecutive strikes on the same hand (allows rapid beats without double-hits)
  cooldownSec: 0.11,
  // Finger-tap / pinch / fist-pulse thresholds so players can tap beats facing the camera
  pinchTriggerDelta: 0.24,
  grabTriggerDelta: 0.22,
};

export const STEM_BALANCE_DEFAULTS = {
  // Boosts sparse bass stems by catching softer groove transients + adding hold/pulse notes
  boostSparseBass: true,
  // Ducks a stem's volume briefly when you miss a note on that lane (Rock Band style)
  duckStemOnMiss: true,
  duckVolume: 0.22,
  duckRecoverySec: 0.45,
};
