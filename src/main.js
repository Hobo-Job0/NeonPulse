/**
 * NEONPULSE 2 Entry Point
 * Connects startup webcam prompt, Song/4-Stem Loader, HandTracker, AudioEngine, and GameEngine.
 */

import { DIFFICULTIES, LANE_SPACING_CONFIG } from './config.js';
import { HandTracker } from './handTracker.js';
import { AudioEngine, BUILTIN_TRACKS } from './audioEngine.js';
import { TechXray } from './techXray.js';
import { GameEngine } from './gameEngine.js';

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function computeRank(accuracy) {
  if (accuracy >= 95) return 'S+';
  if (accuracy >= 88) return 'S';
  if (accuracy >= 78) return 'A';
  if (accuracy >= 65) return 'B';
  return 'C';
}

document.addEventListener('DOMContentLoaded', () => {
  const canvas = document.getElementById('gameCanvas');
  const tracker = new HandTracker();
  const audio = new AudioEngine();
  const xray = new TechXray();

  // DOM References
  const startupOverlay = document.getElementById('startupOverlay');
  const btnStartupWebcam = document.getElementById('btnStartupWebcam');
  const btnStartupKeyboard = document.getElementById('btnStartupKeyboard');
  const startupStatus = document.getElementById('startupStatus');

  const menuOverlay = document.getElementById('menuOverlay');
  const resultsOverlay = document.getElementById('resultsOverlay');
  const songListWrap = document.getElementById('songListWrap');
  const songListEl = document.getElementById('songList');
  const dropzoneDrawer = document.getElementById('dropzoneDrawer');
  const dropzoneDrawerToggle = document.getElementById('dropzoneDrawerToggle');
  const drawerBarHint = document.getElementById('drawerBarHint');
  const stemDropzone = document.getElementById('stemDropzone');
  const stemFilesInput = document.getElementById('stemFilesInput');
  const dropzoneStatus = document.getElementById('dropzoneStatus');
  const stemSlots = document.getElementById('stemSlots');

  const btnStartGame = document.getElementById('btnStartGame');
  const btnXray = document.getElementById('btnXray');
  const btnPause = document.getElementById('btnPause');
  const btnReplay = document.getElementById('btnReplay');
  const btnBackToMenu = document.getElementById('btnBackToMenu');

  const toggleTwoPlayer = document.getElementById('toggleTwoPlayer');
  const toggleStemDuck = document.getElementById('toggleStemDuck');
  const laneSpacingSlider = document.getElementById('laneSpacingSlider');
  const laneSpacingReadout = document.getElementById('laneSpacingReadout');

  const trackingDot = document.getElementById('trackingDot');
  const trackingLabel = document.getElementById('trackingLabel');
  const badgeLeftHand = document.getElementById('badgeLeftHand');
  const badgeRightHand = document.getElementById('badgeRightHand');
  const badgeP2LeftHand = document.getElementById('badgeP2LeftHand');
  const badgeP2RightHand = document.getElementById('badgeP2RightHand');
  const btnBrowserCam = document.getElementById('btnBrowserCam');
  const btnHudWebcam = document.getElementById('btnHudWebcam');
  const webcamStatusText = document.getElementById('webcamStatusText');
  const btnCamBg = document.getElementById('btnCamBg');

  const scoreCluster = document.getElementById('scoreCluster');
  const topSongProgress = document.getElementById('topSongProgress');
  const stemMixerHud = document.getElementById('stemMixerHud');

  const scoreValue = document.getElementById('scoreValue');
  const comboValue = document.getElementById('comboValue');
  const multiValue = document.getElementById('multiValue');
  const nowPlayingTitle = document.getElementById('nowPlayingTitle');
  const nowPlayingTime = document.getElementById('nowPlayingTime');
  const songProgressFill = document.getElementById('songProgressFill');
  const overdriveFill = document.getElementById('overdriveFill');
  const overdriveLabel = document.getElementById('overdriveLabel');

  function setGameplayHudVisible(visible) {
    scoreCluster?.classList.toggle('hidden', !visible);
    topSongProgress?.classList.toggle('hidden', !visible);
    stemMixerHud?.classList.toggle('hidden', !visible);
  }

  const stemChips = [0, 1, 2, 3].map((i) => document.querySelector(`.stem-chip[data-lane="${i}"]`));
  const stemMeters = [0, 1, 2, 3].map((i) => document.getElementById(`stemMeter${i}`));

  // Laptop Simulator Dock Elements
  const simDock = document.getElementById('simDock');
  const simToggleLeft = document.getElementById('simToggleLeft');
  const simToggleRight = document.getElementById('simToggleRight');
  const simToggleWave = document.getElementById('simToggleWave');
  const simToggleAuto = document.getElementById('simToggleAuto');

  function syncSimDockButtons() {
    simToggleLeft?.classList.toggle('active', tracker.simPresence.left);
    simToggleRight?.classList.toggle('active', tracker.simPresence.right);
    simToggleWave?.classList.toggle('active', tracker.simWaveMode);
    simToggleAuto?.classList.toggle('active', tracker.autoDemo);
  }

  // Selection state (Default: 1 Player / 2 Lanes, Normal difficulty)
  let selectedTrackId = BUILTIN_TRACKS[0].id;
  let selectedDifficulty = 'normal';
  let userToggledDrawer = false;

  // Restore saved 2-Player Mode (default OFF -> 2 lanes; ON -> 4 lanes / 4 hands)
  const savedTwoPlayer = localStorage.getItem('neonPulse2.twoPlayer') === '1';
  if (toggleTwoPlayer) toggleTwoPlayer.checked = savedTwoPlayer;
  tracker.setTwoPlayerMode(savedTwoPlayer);

  function syncPlayerBadgesVisibility() {
    const is2P = tracker.twoPlayerMode;
    badgeP2LeftHand?.classList.toggle('hidden', !is2P);
    badgeP2RightHand?.classList.toggle('hidden', !is2P);
  }
  syncPlayerBadgesVisibility();

  // Restore saved Lane Spacing (Hand Size)
  const savedSpacing = Number(localStorage.getItem('neonPulse.laneSpacing'));
  const initialSpacing = Number.isFinite(savedSpacing) && savedSpacing >= LANE_SPACING_CONFIG.min
    ? savedSpacing
    : LANE_SPACING_CONFIG.default;

  function applyLaneSpacing(val, persist = true) {
    const layout = tracker.setLaneSpacing(val);
    if (laneSpacingSlider) laneSpacingSlider.value = String(layout.scale);
    if (laneSpacingReadout) {
      laneSpacingReadout.textContent = `${layout.label} • ${layout.totalSpanCm} cm (~${layout.perLaneCm} cm/lane)`;
    }
    if (persist) {
      try {
        localStorage.setItem('neonPulse.laneSpacing', String(layout.scale));
      } catch {
        // ignore storage restrictions
      }
    }
  }

  applyLaneSpacing(initialSpacing, false);
  laneSpacingSlider?.addEventListener('input', () => {
    applyLaneSpacing(Number(laneSpacingSlider.value), true);
  });

  // Tracklist scroll fade indicator (shows bottom fade whenever more tracks lie below)
  function updateSongListFade() {
    if (!songListEl || !songListWrap) return;
    const hasMore = songListEl.scrollHeight - songListEl.scrollTop - songListEl.clientHeight > 6;
    songListWrap.classList.toggle('has-more', hasMore);
  }
  songListEl?.addEventListener('scroll', updateSongListFade, { passive: true });
  window.addEventListener('resize', updateSongListFade);

  // Smooth vertical drag-to-scroll for mouse/touch on scrollbar-free lists
  function enableDragScroll(el) {
    if (!el) return;
    let isDown = false;
    let startY = 0;
    let startScroll = 0;
    let moved = false;

    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      if (e.target.closest('button, input, label, a')) return;
      if (el !== songListEl && e.target.closest('#songList')) return;
      isDown = true;
      moved = false;
      startY = e.clientY;
      startScroll = el.scrollTop;
    });

    window.addEventListener('pointermove', (e) => {
      if (!isDown) return;
      const dy = e.clientY - startY;
      if (Math.abs(dy) > 6) moved = true;
      if (moved) {
        el.scrollTop = startScroll - dy;
      }
    });

    window.addEventListener('pointerup', () => {
      if (isDown && moved) {
        // Suppress accidental click right after a drag gesture
        const suppress = (ev) => {
          ev.stopPropagation();
          ev.preventDefault();
        };
        el.addEventListener('click', suppress, { capture: true, once: true });
        setTimeout(() => el.removeEventListener('click', suppress, { capture: true }), 40);
      }
      isDown = false;
      moved = false;
    });
  }

  enableDragScroll(songListEl);
  document.querySelectorAll('#menuOverlay .modal-col').forEach((col) => enableDragScroll(col));

  // Collapsible Add-Track Drawer (auto-collapses once 4+ tracks are in the list)
  function setDropzoneCollapsed(collapsed) {
    if (!dropzoneDrawer) return;
    dropzoneDrawer.classList.toggle('collapsed', collapsed);
    dropzoneDrawerToggle?.setAttribute('aria-expanded', String(!collapsed));
    if (drawerBarHint) {
      drawerBarHint.textContent = collapsed ? 'CLICK OR DROP FILES' : 'HIDE';
    }
  }

  function syncDropzoneDrawerAutoState() {
    if (userToggledDrawer) return;
    const totalTracks = audio.customTracks.length + BUILTIN_TRACKS.length;
    setDropzoneCollapsed(totalTracks >= 4);
  }

  dropzoneDrawerToggle?.addEventListener('click', () => {
    userToggledDrawer = true;
    const isCollapsed = dropzoneDrawer?.classList.contains('collapsed');
    setDropzoneCollapsed(!isCollapsed);
  });

  // Game Engine
  const engine = new GameEngine(canvas, tracker, audio, xray, {
    onFrameInfo: (tr, hud) => {
      // Update tracking connection badge
      trackingLabel.textContent = tr.source;
      trackingDot.className = 'status-dot';
      if (tr.webcamConnected) {
        trackingDot.classList.add('connected');
        simDock?.classList.add('hidden');
      } else {
        simDock?.classList.remove('hidden');
      }

      // Sync webcam toggle buttons & status across top HUD and Menu
      const webcamActive = tr.isWebcamActive();
      const browserCamOn = tr.browserWebcam?.running && tr.webcamEnabled;
      btnCamBg?.classList.toggle('hidden', !browserCamOn);
      btnCamBg?.classList.toggle('active', Boolean(browserCamOn && engine.showCamBackdrop));

      if (!tr.browserWebcam?.loading) {
        const labelText = webcamActive ? '⏹ STOP WEBCAM' : '📷 START WEBCAM';
        if (btnBrowserCam) {
          btnBrowserCam.textContent = labelText;
          btnBrowserCam.classList.toggle('active', webcamActive);
        }
        if (btnHudWebcam) {
          btnHudWebcam.textContent = labelText;
          btnHudWebcam.classList.toggle('active', webcamActive);
        }
        if (webcamStatusText) {
          if (webcamActive && tr._bridgeDeviceConnected) {
            webcamStatusText.textContent = `Python ${tr.bridgeTrackerName} active — keyboard D/F/J/K also works`;
          } else if (browserCamOn) {
            webcamStatusText.textContent = 'Webcam active (up to 4 hands) — press C to toggle backdrop';
          } else {
            webcamStatusText.textContent = 'Webcam off — Keyboard & Mouse active';
          }
        }
      }

      // Menu hand-lock indicator badges (2 badges for 1P, 4 badges for 2P)
      if (!menuOverlay.classList.contains('hidden')) {
        const is2P = tr.twoPlayerMode;
        badgeLeftHand.textContent = tr.hands.left.active
          ? `${is2P ? 'P1 LEFT' : 'LEFT HAND'}: LOCKED ⚡`
          : `${is2P ? 'P1 LEFT' : 'LEFT HAND'}: IDLE`;
        badgeLeftHand.className = `ready-badge ${tr.hands.left.active ? 'locked-left' : ''}`;

        badgeRightHand.textContent = tr.hands.right.active
          ? `${is2P ? 'P1 RIGHT' : 'RIGHT HAND'}: LOCKED ⚡`
          : `${is2P ? 'P1 RIGHT' : 'RIGHT HAND'}: IDLE`;
        badgeRightHand.className = `ready-badge ${tr.hands.right.active ? (is2P ? 'locked-left' : 'locked-right') : ''}`;

        if (is2P) {
          badgeP2LeftHand.textContent = tr.hands.p2Left.active ? 'P2 LEFT: LOCKED ⚡' : 'P2 LEFT: IDLE';
          badgeP2LeftHand.className = `ready-badge ${tr.hands.p2Left.active ? 'locked-right' : ''}`;
          badgeP2RightHand.textContent = tr.hands.p2Right.active ? 'P2 RIGHT: LOCKED ⚡' : 'P2 RIGHT: IDLE';
          badgeP2RightHand.className = `ready-badge ${tr.hands.p2Right.active ? 'locked-right' : ''}`;
        }
      }

      if (hud) {
        updateHud(hud);
      }
    },
    onSongComplete: (hud) => {
      updateHud(hud);
      showResults(hud);
    },
  });

  function updateHud(hud) {
    scoreValue.textContent = String(hud.score).padStart(6, '0');
    comboValue.textContent = `${hud.combo}x`;
    multiValue.textContent = `${hud.multiplier}x`;

    const remaining = Math.max(0, hud.duration - hud.songTime);
    nowPlayingTitle.textContent = hud.title;
    nowPlayingTime.textContent = `${formatTime(remaining)} LEFT`;
    const pct = hud.duration > 0 ? Math.min(100, (hud.songTime / hud.duration) * 100) : 0;
    songProgressFill.style.width = `${pct}%`;

    overdriveFill.style.width = `${Math.min(100, hud.overdrive)}%`;
    overdriveLabel.textContent = hud.overdriveActive ? 'OVERDRIVE 2X!' : 'OVERDRIVE';
    overdriveLabel.classList.toggle('active', hud.overdriveActive);

    for (let i = 0; i < 4; i++) {
      stemChips[i]?.classList.toggle('ducked', hud.stemDuckState[i]);
      const lvl = hud.stemDuckState[i] ? 18 : Math.max(12, Math.round(hud.stemLevels[i] * 100));
      if (stemMeters[i]) stemMeters[i].style.width = `${lvl}%`;
    }
  }

  function showResults(hud) {
    document.getElementById('resultsRank').textContent = computeRank(hud.accuracy);
    document.getElementById('resultsSong').textContent = hud.title;
    document.getElementById('resScore').textContent = hud.score.toLocaleString();
    document.getElementById('resCombo').textContent = `${hud.maxCombo}x`;
    document.getElementById('resAccuracy').textContent = `${hud.accuracy}%`;
    document.getElementById('resBreakdown').textContent = `${hud.counts.perfect} / ${hud.counts.good} / ${hud.counts.miss}`;
    resultsOverlay.classList.remove('hidden');
  }

  /**
   * Build the tracklist using safe DOM APIs (textContent only — zero innerHTML XSS surface)
   */
  function renderSongList() {
    songListEl.replaceChildren();

    // Custom loaded & saved tracks first
    for (const ct of audio.customTracks) {
      const card = document.createElement('div');
      card.className = `song-card ${selectedTrackId === ct.id ? 'selected' : ''}`;

      const info = document.createElement('div');
      const titleEl = document.createElement('div');
      titleEl.className = 'song-card-title';
      titleEl.textContent = ct.meta.title;

      const metaEl = document.createElement('div');
      metaEl.className = 'song-card-meta';
      const savedTag = ct.savedOnDisk || ct.savedInBrowser ? ' • SAVED' : '';
      metaEl.textContent = `${ct.meta.artist} • ~${ct.meta.bpm} BPM • ${formatTime(ct.duration)}${savedTag}`;
      info.append(titleEl, metaEl);

      const right = document.createElement('div');
      right.className = 'song-card-right';

      const pill = document.createElement('span');
      pill.className = 'song-pill custom';
      pill.textContent = ct.isSingleMix ? 'MP3 4-BAND' : '4-STEM';

      const delBtn = document.createElement('button');
      delBtn.className = 'song-delete-btn';
      delBtn.type = 'button';
      delBtn.title = 'Delete song from saved tracklist';
      delBtn.setAttribute('aria-label', `Delete ${ct.meta.title}`);
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!window.confirm(`Remove "${ct.meta.title}" from your saved tracklist?`)) return;
        await audio.deleteCustomTrack(ct.id);
        if (selectedTrackId === ct.id) {
          selectedTrackId = audio.customTracks[0]?.id || BUILTIN_TRACKS[0].id;
          const nextCustom = audio.customTracks.find((t) => t.id === selectedTrackId);
          showCustomSlots(nextCustom || null);
        }
        renderSongList();
        dropzoneStatus.style.color = '#00f5ff';
        dropzoneStatus.textContent = `Removed "${ct.meta.title}".`;
      });

      right.append(pill, delBtn);
      card.append(info, right);

      card.addEventListener('click', () => {
        selectedTrackId = ct.id;
        renderSongList();
        showCustomSlots(ct);
      });
      songListEl.appendChild(card);
    }

    // Built-in 4-stem cyberpunk synth tracks
    for (const t of BUILTIN_TRACKS) {
      const approxSec = Math.round((t.bars * 4 * 60) / t.bpm) + 3;
      const card = document.createElement('div');
      card.className = `song-card ${selectedTrackId === t.id ? 'selected' : ''}`;

      const info = document.createElement('div');
      const titleEl = document.createElement('div');
      titleEl.className = 'song-card-title';
      titleEl.textContent = t.title;

      const metaEl = document.createElement('div');
      metaEl.className = 'song-card-meta';
      metaEl.textContent = `${t.artist} • ${t.bpm} BPM • ${formatTime(approxSec)}`;
      info.append(titleEl, metaEl);

      const pill = document.createElement('span');
      pill.className = 'song-pill';
      pill.textContent = '4-STEM SYNTH';

      card.append(info, pill);
      card.addEventListener('click', () => {
        selectedTrackId = t.id;
        renderSongList();
        stemSlots.classList.add('hidden');
      });
      songListEl.appendChild(card);
    }

    syncDropzoneDrawerAutoState();
    requestAnimationFrame(updateSongListFade);
  }

  function showCustomSlots(packed) {
    if (!packed || !packed.slotNames) {
      stemSlots.classList.add('hidden');
      return;
    }
    document.getElementById('slotDrums').textContent = packed.slotNames[0];
    document.getElementById('slotBass').textContent = packed.slotNames[1];
    document.getElementById('slotKeys').textContent = packed.slotNames[2];
    document.getElementById('slotLead').textContent = packed.slotNames[3];
    stemSlots.classList.remove('hidden');
  }

  async function handleDroppedFiles(fileList) {
    try {
      dropzoneStatus.style.color = '#00f5ff';
      const packed = await audio.loadCustomFiles(fileList, (msg) => {
        dropzoneStatus.textContent = msg;
      });
      dropzoneStatus.style.color = '#c8ff00';
      selectedTrackId = packed.id;
      userToggledDrawer = false;
      renderSongList();
      showCustomSlots(packed);
    } catch (err) {
      dropzoneStatus.style.color = '#ff2a85';
      dropzoneStatus.textContent = `Error: ${err.message}`;
    }
  }

  // Drag & Drop Handlers (work even when the drawer is collapsed!)
  const dropTargets = [dropzoneDrawer, stemDropzone].filter(Boolean);
  for (const target of dropTargets) {
    ['dragenter', 'dragover'].forEach((ev) => {
      target.addEventListener(ev, (e) => {
        e.preventDefault();
        setDropzoneCollapsed(false);
        dropzoneDrawer?.classList.add('dragover');
        stemDropzone?.classList.add('dragover');
      });
    });

    ['dragleave', 'drop'].forEach((ev) => {
      target.addEventListener(ev, (e) => {
        e.preventDefault();
        dropzoneDrawer?.classList.remove('dragover');
        stemDropzone?.classList.remove('dragover');
      });
    });
  }

  dropzoneDrawer?.addEventListener('drop', (e) => {
    if (e.dataTransfer?.files?.length) {
      handleDroppedFiles(e.dataTransfer.files);
    }
  });

  stemFilesInput.addEventListener('change', (e) => {
    if (e.target.files?.length) {
      handleDroppedFiles(e.target.files);
      e.target.value = '';
    }
  });

  // Difficulty Picker
  document.querySelectorAll('#difficultyPicker .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#difficultyPicker .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      selectedDifficulty = btn.dataset.diff;
      document.getElementById('diffHint').textContent = DIFFICULTIES[selectedDifficulty].description;
    });
  });

  // Toggles
  toggleTwoPlayer?.addEventListener('change', () => {
    const is2P = Boolean(toggleTwoPlayer.checked);
    tracker.setTwoPlayerMode(is2P);
    syncPlayerBadgesVisibility();
    applyLaneSpacing(tracker.laneSpacing, false);
    try {
      localStorage.setItem('neonPulse2.twoPlayer', is2P ? '1' : '0');
    } catch {
      // ignore storage restrictions
    }
  });

  toggleStemDuck.addEventListener('change', () => {
    audio.duckStemOnMiss = toggleStemDuck.checked;
  });

  simToggleLeft?.addEventListener('click', () => {
    tracker.toggleSimHand('left');
    syncSimDockButtons();
  });

  simToggleRight?.addEventListener('click', () => {
    tracker.toggleSimHand('right');
    syncSimDockButtons();
  });

  simToggleWave?.addEventListener('click', () => {
    tracker.toggleSimWave();
    syncSimDockButtons();
  });

  simToggleAuto?.addEventListener('click', () => {
    tracker.setAutoDemo(!tracker.autoDemo);
    syncSimDockButtons();
  });

  // Launch Game
  async function launchSelectedTrack() {
    btnStartGame.disabled = true;
    btnStartGame.textContent = '⏳ SYNTHESIZING 4 STEMS…';

    try {
      let packed = audio.loadedTracks.get(selectedTrackId);
      if (!packed) {
        const savedCustom = audio.customTracks.find((t) => t.id === selectedTrackId);
        if (savedCustom && savedCustom.needsDecode) {
          btnStartGame.textContent = '⏳ LOADING SAVED STEMS…';
          packed = await audio.ensureSavedTrackReady(savedCustom, (msg) => {
            dropzoneStatus.style.color = '#00f5ff';
            dropzoneStatus.textContent = msg;
          });
        } else {
          const meta = BUILTIN_TRACKS.find((t) => t.id === selectedTrackId) || BUILTIN_TRACKS[0];
          packed = await audio.prepareBuiltInTrack(meta);
        }
      }

      audio.duckStemOnMiss = toggleStemDuck.checked;
      audio.boostSparseBass = true;
      tracker.setTwoPlayerMode(Boolean(toggleTwoPlayer?.checked));

      menuOverlay.classList.add('hidden');
      resultsOverlay.classList.add('hidden');
      setGameplayHudVisible(true);
      engine.startSong(packed, selectedDifficulty, true);
    } catch (err) {
      console.error(err);
      dropzoneStatus.style.color = '#ff2a85';
      dropzoneStatus.textContent = `Could not start track: ${err.message}`;
    } finally {
      btnStartGame.disabled = false;
      btnStartGame.textContent = '⚡ LAUNCH TRACK';
    }
  }

  btnStartGame.addEventListener('click', launchSelectedTrack);
  btnReplay.addEventListener('click', launchSelectedTrack);

  btnBackToMenu.addEventListener('click', () => {
    engine.stopToMenu();
    setGameplayHudVisible(false);
    resultsOverlay.classList.add('hidden');
    menuOverlay.classList.remove('hidden');
  });

  btnPause.addEventListener('click', () => {
    if (menuOverlay.classList.contains('hidden') && startupOverlay?.classList.contains('hidden')) {
      engine.stopToMenu();
      setGameplayHudVisible(false);
      resultsOverlay.classList.add('hidden');
      menuOverlay.classList.remove('hidden');
    }
  });

  btnXray.addEventListener('click', () => {
    const on = xray.toggle();
    btnXray.classList.toggle('active', on);
  });

  btnCamBg?.addEventListener('click', () => {
    engine.showCamBackdrop = !engine.showCamBackdrop;
    btnCamBg.classList.toggle('active', engine.showCamBackdrop);
  });

  async function handleToggleWebcam() {
    if (tracker.isWebcamActive()) {
      await tracker.toggleWebcam(false);
      return false;
    }
    if (btnBrowserCam) {
      btnBrowserCam.disabled = true;
      btnBrowserCam.textContent = '⏳ STARTING WEBCAM…';
    }
    if (btnHudWebcam) {
      btnHudWebcam.disabled = true;
      btnHudWebcam.textContent = '⏳ STARTING…';
    }
    if (webcamStatusText) webcamStatusText.textContent = 'Starting webcam & loading MediaPipe…';

    const ok = await tracker.toggleWebcam(true);

    if (btnBrowserCam) btnBrowserCam.disabled = false;
    if (btnHudWebcam) btnHudWebcam.disabled = false;

    if (!ok && webcamStatusText) {
      webcamStatusText.textContent = tracker.browserWebcam.error || 'Could not access webcam — using Keyboard & Mouse.';
    }
    return ok;
  }

  btnBrowserCam?.addEventListener('click', handleToggleWebcam);
  btnHudWebcam?.addEventListener('click', handleToggleWebcam);

  // Startup Choice Popup: Enable Webcam vs Keyboard & Mouse Only
  btnStartupWebcam?.addEventListener('click', async () => {
    btnStartupWebcam.disabled = true;
    btnStartupKeyboard.disabled = true;
    btnStartupWebcam.textContent = '⏳ STARTING WEBCAM…';
    if (startupStatus) startupStatus.textContent = 'Requesting webcam access & loading MediaPipe Hands…';

    const ok = await tracker.enableWebcam();
    btnStartupWebcam.disabled = false;
    btnStartupKeyboard.disabled = false;
    btnStartupWebcam.textContent = '📷 ENABLE WEBCAM';

    if (ok) {
      startupOverlay?.classList.add('hidden');
      menuOverlay?.classList.remove('hidden');
    } else if (startupStatus) {
      startupStatus.style.color = '#ff2a85';
      startupStatus.textContent =
        (tracker.browserWebcam.error || 'Webcam unavailable.') + ' You can retry or choose Keyboard & Mouse Only.';
    }
  });

  btnStartupKeyboard?.addEventListener('click', () => {
    tracker.stopWebcam();
    startupOverlay?.classList.add('hidden');
    menuOverlay?.classList.remove('hidden');
  });

  // Global Hotkeys: T = Tech X-Ray, C = Cyber-Cam Backdrop, Escape = Menu, 1/2/W/A = Simulator Controls
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    const k = e.key.toLowerCase();
    if (k === 't') {
      const on = xray.toggle();
      btnXray.classList.toggle('active', on);
    } else if (k === 'c') {
      engine.showCamBackdrop = !engine.showCamBackdrop;
      btnCamBg?.classList.toggle('active', engine.showCamBackdrop);
    } else if (e.key === 'Escape') {
      if (menuOverlay.classList.contains('hidden') && startupOverlay?.classList.contains('hidden')) {
        engine.stopToMenu();
        setGameplayHudVisible(false);
        resultsOverlay.classList.add('hidden');
        menuOverlay.classList.remove('hidden');
      }
    } else if (k === '1') {
      tracker.toggleSimHand('left');
      syncSimDockButtons();
    } else if (k === '2') {
      tracker.toggleSimHand('right');
      syncSimDockButtons();
    } else if (k === 'w') {
      tracker.toggleSimWave();
      syncSimDockButtons();
    } else if (k === 'a') {
      tracker.setAutoDemo(!tracker.autoDemo);
      syncSimDockButtons();
    }
  });

  syncSimDockButtons();
  renderSongList();
  audio.loadSavedSongsList().then((saved) => {
    if (saved.length > 0) {
      renderSongList();
    }
  });
  engine.startLoop();

  // Register lightweight PWA service worker (enables "Install NEONPULSE 2" on GitHub Pages / Firebase)
  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
});
