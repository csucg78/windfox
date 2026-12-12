import { ASSETS } from '../core/constants.js';
import { ScreenState } from '../core/stateMachine.js';
import { MISSIONS } from '../missions/levels/index.js';
import { MenuGrid } from './MenuGrid.js';
import { MenuShowcase } from './MenuShowcase.js';

const ACCESS_COOKIE_NAME = 'airwolf_access';
const ACCESS_HASH_HEX = '82a1930bd1eea4d1d608e59e027c2d5c69ed633b87b94c2ede3325d6b7f3e431';
const LOADING_DURATION_SEC = 4.0;

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function hasAccessCookie() {
  return document.cookie.split(';').some((c) => c.trim() === `${ACCESS_COOKIE_NAME}=1`);
}

function setAccessCookie() {
  document.cookie = `${ACCESS_COOKIE_NAME}=1; max-age=31536000; path=/; SameSite=Lax`;
}

function clearAccessCookie() {
  document.cookie = `${ACCESS_COOKIE_NAME}=; max-age=0; path=/; SameSite=Lax`;
}

export function isFullscreenSupported() {
  if (typeof document === 'undefined') return false;
  const el = document.documentElement;
  return Boolean(
    document.fullscreenEnabled ||
      document.webkitFullscreenEnabled ||
      (el && (typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function'))
  );
}

export function isFullscreenActive() {
  if (typeof document === 'undefined') return false;
  return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
}

export function toggleFullscreen() {
  if (!isFullscreenSupported()) return;
  try {
    if (isFullscreenActive()) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) {
        const res = exit.call(document);
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
    } else {
      const el = document.documentElement;
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (req) {
        const res = req.call(el);
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
    }
  } catch {
    // Ignore fullscreen permission errors
  }
}

/**
 * Coordinates the Airwolf pre-flight experience:
 * - Password auth gate & cookie persistence
 * - 4-second loading screen with rotating 3D showcase + staged lazy-loading
 * - Tilted cyan CRT grid & animated Airwolf logo intro
 * - Mission roster, dossier typewriter, options, 3D inspection showcase, and optical dissolve
 */
export class MenuController {
  constructor({
    stateMachine,
    airwolfAudio,
    menuMusic,
    gameCanvas,
    onAuthenticated = null,
    onLoadStage = null,
    onLaunchMission = null,
    onSyncFullscreen = null,
    onToggleGamepadLayout = null,
    getGamepadLayout = null,
  }) {
    this._sm = stateMachine;
    this._audio = airwolfAudio;
    this._music = menuMusic;
    this._gameCanvas = gameCanvas;
    this._onAuthenticated = onAuthenticated;
    this._onLoadStage = onLoadStage;
    this._onLaunchMission = onLaunchMission;
    this._onSyncFullscreen = onSyncFullscreen;
    this._onToggleGamepadLayout = onToggleGamepadLayout;
    this._getGamepadLayout = getGamepadLayout;

    // DOM references
    this.levelScreenEl = document.getElementById('level-screen');
    this.missionListEl = document.getElementById('mission-list');
    this.levelCodeEl = document.getElementById('level-code');
    this.levelTitleEl = document.getElementById('level-title');
    this.levelSectorEl = document.getElementById('level-sector');
    this.levelSummaryEl = document.getElementById('level-summary');
    this.levelGoalsEl = document.getElementById('level-goals');
    this.levelPromptEl = document.getElementById('level-prompt');
    this.levelLoadBarEl = document.getElementById('level-load-bar-fill');
    this.levelLaunchBtnEl = document.getElementById('level-launch-btn');
    this.optViewBtnEl = document.getElementById('opt-view-btn');
    this.optAudioBtnEl = document.getElementById('opt-audio-btn');
    this.optPadBtnEl = document.getElementById('opt-pad-btn');
    this.optFullscreenBtnEl = document.getElementById('opt-fullscreen-btn');
    this.menuLogoBtnEl = document.getElementById('menu-logo-btn');
    this.menuLogoImgEl = document.getElementById('menu-airwolf-logo');
    this.menuReplayIntroBtnEl = document.getElementById('menu-replay-intro-btn');
    this.authGateEl = document.getElementById('auth-gate');
    this.authFormEl = document.getElementById('auth-form');
    this.authInputEl = document.getElementById('auth-input');
    this.authErrorEl = document.getElementById('auth-error');
    this.loadingScreenEl = document.getElementById('loading-screen');
    this.loadingStatusEl = document.getElementById('loading-status');
    this.loadingPctEl = document.getElementById('loading-pct');
    this.loadingBarTrackEl = document.getElementById('loading-bar-track');
    this.loadingBarFillEl = document.getElementById('loading-bar-fill');
    this.loadingAudioBtnEl = document.getElementById('loading-audio-btn');
    this.loadingStartPromptEl = document.getElementById('loading-start-prompt');
    this.dissolveCanvasEl = document.getElementById('mission-dissolve-canvas');
    this._dissolveCtx = this.dissolveCanvasEl ? this.dissolveCanvasEl.getContext('2d') : null;

    if (new URLSearchParams(window.location.search).has('lock')) {
      clearAccessCookie();
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
    }

    this.isAuthenticated = hasAccessCookie();
    this.selectedMissionIdx = 0;
    this.preferredStartView = 'external';

    this._missionCardButtons = [];
    this._dossierTypeTimer = null;
    this._dissolveRafId = null;

    // Loading state
    this.loadingReady = false;
    this.loadingElapsed = 0;
    this.lazyStage = 0;
    this.lazyStagePending = false;
    this.lazyLoadFailed = false;
    this.worldReady = false;
    this._lastLoadingPctInt = -1;
    this._lastLoadingStatusText = '';
    this._lastLoadPctStr = '';

    this.menuGrid = new MenuGrid(document.getElementById('menu-grid-canvas'), {
      logoSrc: ASSETS.AIRWOLF_LOGO,
      dockTargetEl: this.menuLogoImgEl,
      onPhaseChange: (phase) => this._applyMenuIntroPhase(phase),
    });

    this.menuShowcase = new MenuShowcase(document.getElementById('menu-showcase-canvas'), {
      modelUrl: ASSETS.AIRWOLF_MODEL,
      calloutsSvg: document.getElementById('menu-showcase-callouts-svg'),
      calloutsCards: document.getElementById('menu-showcase-callouts-cards'),
      onTypeChar: (ch) => this._audio.playTypingChar(ch, 0.065),
      onRequestClose: () => {
        if (this._sm.isLoading) {
          if (this.loadingReady) {
            this.dismissLoadingScreen();
          }
          return;
        }
        this.setShowcaseActive(false);
      },
    });

    this._listeners = [];
    this._renderMissionList();
    this.selectMission(0, { animate: false });
    this._bindEvents();
    this.syncOptionButtons();

    if (this.isAuthenticated) {
      if (this.levelScreenEl) this.levelScreenEl.classList.remove('auth-locked');
      if (this.authGateEl) this.authGateEl.classList.add('is-hidden');
      this._onAuthenticated?.();
      this.startLoadingScreen();
    } else {
      this._sm.transition(ScreenState.AUTH);
      if (this.levelScreenEl) this.levelScreenEl.classList.add('auth-locked');
      if (this.authGateEl) this.authGateEl.classList.remove('is-hidden');
      if (this.authInputEl) {
        requestAnimationFrame(() => this.authInputEl.focus());
      }
    }
  }

  getSelectedMission() {
    return MISSIONS[this.selectedMissionIdx] || MISSIONS[0];
  }

  setSelectedMissionIndex(idx) {
    this.selectedMissionIdx = Math.max(0, Math.min(MISSIONS.length - 1, idx));
  }

  _applyMenuIntroPhase(phase) {
    if (!this.levelScreenEl) return;
    this.levelScreenEl.classList.toggle('intro-playing', phase === 'zoom' || phase === 'hold');
    this.levelScreenEl.classList.toggle('intro-docking', phase === 'dock');
    this.levelScreenEl.classList.toggle('intro-settled', phase === 'settled');
  }

  setShowcaseActive(active) {
    if (this._sm.isLoading || this._sm.isInSession || !this.isAuthenticated) return;
    const next = Boolean(active) && !this.menuGrid.isAnimatingIntro();
    this._sm.transition(next ? ScreenState.SHOWCASE : ScreenState.MENU);
    if (this.levelScreenEl) {
      this.levelScreenEl.classList.toggle('showcase-active', next);
    }
    this.menuShowcase.setLoadingMode(false);
    this.menuShowcase.setActive(next);
  }

  syncOptionButtons() {
    if (this.optViewBtnEl) {
      this.optViewBtnEl.textContent =
        this.preferredStartView === 'cockpit' ? 'START VIEW: COCKPIT' : 'START VIEW: EXTERNAL';
    }
    if (this.optAudioBtnEl) {
      this.optAudioBtnEl.textContent = this._audio.muted ? 'AUDIO: MUTED' : 'AUDIO: ON';
    }
    if (this.optPadBtnEl) {
      const padLayout = this._getGamepadLayout ? this._getGamepadLayout() : 'pilot';
      this.optPadBtnEl.textContent = padLayout === 'arcade' ? 'PAD: ARCADE' : 'PAD: PILOT';
      this.optPadBtnEl.title =
        padLayout === 'arcade'
          ? 'Arcade: L-Stick Fly/Turn, R-Stick Alt/Roll, R2 Guns, L2 Turbo'
          : 'Pilot (Mode 2): L-Stick Alt/Yaw, R-Stick Fly/Roll, R2 Guns, L2 Turbo';
    }
    const fsSupported = isFullscreenSupported();
    const fsActive = isFullscreenActive();
    if (this.optFullscreenBtnEl) {
      this.optFullscreenBtnEl.style.display = fsSupported ? '' : 'none';
      this.optFullscreenBtnEl.textContent = fsActive ? 'FULLSCREEN: ON' : 'FULLSCREEN: OFF';
    }
    if (this.loadingAudioBtnEl) {
      const showLoadingAudio = Boolean(
        this._sm.isLoading && this._music.awaitingGesture && !this._audio.muted
      );
      this.loadingAudioBtnEl.classList.toggle('is-hidden', !showLoadingAudio);
    }
    this._onSyncFullscreen?.(fsSupported, fsActive);
  }

  cancelDossierTypewriter() {
    if (this._dossierTypeTimer !== null) {
      clearInterval(this._dossierTypeTimer);
      this._dossierTypeTimer = null;
    }
  }

  selectMission(index, { animate = true } = {}) {
    this.cancelDossierTypewriter();
    this.selectedMissionIdx = Math.max(0, Math.min(MISSIONS.length - 1, index));
    const m = MISSIONS[this.selectedMissionIdx];

    for (let i = 0; i < this._missionCardButtons.length; i++) {
      const btn = this._missionCardButtons[i];
      const selected = i === this.selectedMissionIdx;
      btn.classList.toggle('is-selected', selected);
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
    }

    if (this.levelCodeEl) this.levelCodeEl.textContent = m.code || '';
    if (this.levelTitleEl) this.levelTitleEl.textContent = m.title || '';
    if (this.levelSectorEl) this.levelSectorEl.textContent = m.sector || '';
    if (this.levelLaunchBtnEl) {
      this.levelLaunchBtnEl.disabled = !m.playable;
      this.levelLaunchBtnEl.textContent = m.playable ? 'LAUNCH MISSION' : 'CLASSIFIED — LOCKED';
    }

    const summaryText = m.summary || '';
    const goalsList = Array.isArray(m.goals) ? m.goals : [];

    if (!animate) {
      if (this.levelSummaryEl) this.levelSummaryEl.textContent = summaryText;
      if (this.levelGoalsEl) {
        this.levelGoalsEl.innerHTML = '';
        for (let i = 0; i < goalsList.length; i++) {
          const li = document.createElement('li');
          li.textContent = goalsList[i];
          this.levelGoalsEl.appendChild(li);
        }
      }
      return;
    }

    const segments = [];
    if (this.levelSummaryEl) {
      this.levelSummaryEl.textContent = '';
      if (summaryText) segments.push({ el: this.levelSummaryEl, text: summaryText });
    }
    if (this.levelGoalsEl) {
      this.levelGoalsEl.innerHTML = '';
      for (let i = 0; i < goalsList.length; i++) {
        const li = document.createElement('li');
        li.textContent = '';
        this.levelGoalsEl.appendChild(li);
        if (goalsList[i]) segments.push({ el: li, text: goalsList[i] });
      }
    }

    if (segments.length === 0) return;

    let segIdx = 0;
    let charIdx = 0;
    this._dossierTypeTimer = setInterval(() => {
      const seg = segments[segIdx];
      const ch = seg.text[charIdx++];
      seg.el.textContent += ch;
      this._audio.playTypingChar(ch, 0.07);
      if (charIdx >= seg.text.length) {
        segIdx++;
        charIdx = 0;
        if (segIdx >= segments.length) {
          this.cancelDossierTypewriter();
        }
      }
    }, 20);
  }

  _renderMissionList() {
    if (!this.missionListEl) return;
    this.missionListEl.innerHTML = '';
    this._missionCardButtons.length = 0;

    for (let i = 0; i < MISSIONS.length; i++) {
      const m = MISSIONS[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mission-item${m.playable ? '' : ' is-locked'}`;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', i === this.selectedMissionIdx ? 'true' : 'false');
      btn.innerHTML =
        `<div class="mission-item-top">` +
        `<span class="mission-item-code">${m.code}</span>` +
        `<span class="mission-badge ${m.badgeClass}">${m.badge}</span>` +
        `</div>` +
        `<div class="mission-item-title">${m.title}</div>` +
        `<div class="mission-item-sub">${m.sub}</div>`;

      btn.addEventListener('click', () => this.selectMission(i));
      btn.addEventListener('dblclick', () => {
        this.selectMission(i);
        if (m.playable) this.requestLaunchSelectedMission();
      });

      this.missionListEl.appendChild(btn);
      this._missionCardButtons.push(btn);
    }
  }

  requestLaunchSelectedMission() {
    if (!this.isAuthenticated || !this._sm.isInMenu || !this.worldReady) return;
    const selected = this.getSelectedMission();
    if (!selected || !selected.playable) return;
    this.cancelDossierTypewriter();
    this.setShowcaseActive(false);
    // Free the secondary WebGL context while in gameplay (rebuilt lazily from GLTF cache on return)
    this.menuShowcase.releaseRenderer();
    if (this.levelScreenEl) {
      this.levelScreenEl.classList.add('is-hidden');
    }
    this._music.stop(320);
    this._onLaunchMission?.(selected);
  }

  open(viewportWidth, viewportHeight) {
    this.cancelDissolve();
    this.cancelDossierTypewriter();
    this._sm.transition(ScreenState.MENU);
    this.menuGrid.resize(viewportWidth, viewportHeight);
    this.menuGrid.skipIntro();
    this.setShowcaseActive(false);
    this.selectMission(this.selectedMissionIdx, { animate: false });
    this._music.setMuted(this._audio.muted);
    this._music.start({ reset: true });
    this.syncOptionButtons();
    if (this.levelScreenEl) {
      this.levelScreenEl.classList.remove('is-hidden');
    }
  }

  cancelDissolve() {
    if (this._dissolveRafId !== null) {
      cancelAnimationFrame(this._dissolveRafId);
      this._dissolveRafId = null;
    }
    if (this.dissolveCanvasEl) {
      this.dissolveCanvasEl.classList.remove('is-active', 'is-fading');
    }
  }

  triggerDissolve() {
    if (!this.dissolveCanvasEl || !this._dissolveCtx || !this._gameCanvas) return;
    this.cancelDissolve();
    if (this._gameCanvas.width > 0 && this._gameCanvas.height > 0) {
      this.dissolveCanvasEl.width = this._gameCanvas.width;
      this.dissolveCanvasEl.height = this._gameCanvas.height;
      this._dissolveCtx.drawImage(this._gameCanvas, 0, 0);
      this.dissolveCanvasEl.classList.add('is-active');
      void this.dissolveCanvasEl.offsetWidth;
      this._dissolveRafId = requestAnimationFrame(() => {
        this._dissolveRafId = null;
        this.dissolveCanvasEl.classList.remove('is-active');
        this.dissolveCanvasEl.classList.add('is-fading');
      });
    }
  }

  _setLoadingVisuals(progress01, statusText, isReady) {
    const pctInt = Math.max(0, Math.min(100, Math.round(progress01 * 100)));
    if (pctInt !== this._lastLoadingPctInt) {
      this._lastLoadingPctInt = pctInt;
      if (this.loadingBarFillEl) {
        this.loadingBarFillEl.style.width = `${pctInt}%`;
      }
      if (this.loadingBarTrackEl) {
        this.loadingBarTrackEl.setAttribute('aria-valuenow', String(pctInt));
      }
      if (this.loadingPctEl) {
        this.loadingPctEl.textContent = `${pctInt}%`;
      }
    }
    if (statusText !== this._lastLoadingStatusText) {
      this._lastLoadingStatusText = statusText;
      if (this.loadingStatusEl) {
        this.loadingStatusEl.textContent = statusText;
      }
    }
    if (this.levelScreenEl) {
      this.levelScreenEl.classList.toggle('loading-ready', Boolean(isReady));
    }
  }

  startLoadingScreen() {
    this._sm.transition(ScreenState.LOADING);
    this.loadingReady = false;
    this.loadingElapsed = 0;
    this.lazyLoadFailed = false;
    this._lastLoadingPctInt = -1;
    this._lastLoadingStatusText = '';
    if (this.levelScreenEl) {
      this.levelScreenEl.classList.add('loading-active');
      this.levelScreenEl.classList.remove('loading-ready');
    }
    if (this.loadingScreenEl) {
      this.loadingScreenEl.setAttribute('aria-hidden', 'false');
    }
    this._setLoadingVisuals(0, 'INITIALIZING AIRWOLF...', false);
    this.menuShowcase.setLoadingMode(true);
    this.menuShowcase.setActive(true);
    this._music.start();
    this.syncOptionButtons();
  }

  dismissLoadingScreen() {
    if (!this._sm.isLoading || !this.loadingReady) return;
    this._sm.transition(ScreenState.MENU);
    if (this.levelScreenEl) {
      this.levelScreenEl.classList.remove('loading-active', 'loading-ready');
    }
    if (this.loadingScreenEl) {
      this.loadingScreenEl.setAttribute('aria-hidden', 'true');
    }
    this.menuShowcase.setActive(false);
    this.menuShowcase.setLoadingMode(false);
    this._audio.unlock();
    this.menuGrid.playIntro();
    this._music.start();
    this.syncOptionButtons();
  }

  _stepLazyLoad(elapsed) {
    if (this.lazyStagePending || this.worldReady || this.lazyLoadFailed) return;
    if (!this._onLoadStage) return;

    const triggerStage = (stageNum) => {
      this.lazyStagePending = true;
      Promise.resolve(this._onLoadStage(stageNum))
        .then((completed) => {
          this.lazyStagePending = false;
          if (completed) {
            this.lazyStage = stageNum + 1;
            if (this.lazyStage >= 4) {
              this.worldReady = true;
            }
          }
        })
        .catch((err) => {
          console.error(`Failed to load stage ${stageNum}:`, err);
          this.lazyStagePending = false;
          this.lazyLoadFailed = true;
          this._setLoadingVisuals(
            Math.min(0.95, this.loadingElapsed / LOADING_DURATION_SEC),
            'SYSTEM LOAD ERROR — RELOAD PAGE',
            false
          );
        });
    };

    if (this.lazyStage === 0 && elapsed >= 0.2) {
      triggerStage(0);
    } else if (this.lazyStage === 1 && elapsed >= 1.15) {
      triggerStage(1);
    } else if (this.lazyStage === 2 && elapsed >= 2.05) {
      triggerStage(2);
    } else if (this.lazyStage === 3 && elapsed >= 2.95) {
      triggerStage(3);
    }
  }

  handleKeyDown(event) {
    if (!this.isAuthenticated) return;

    if (this._sm.isLoading) {
      if (event.code === 'KeyM') {
        event.preventDefault();
        if (!event.repeat) {
          this._audio.unlock();
          this._audio.toggleMute();
          this._music.setMuted(this._audio.muted);
          this.syncOptionButtons();
        }
        return;
      }
      if (
        !this.loadingReady &&
        !event.repeat &&
        this._music.awaitingGesture &&
        !this._audio.muted &&
        event.key !== 'Shift' &&
        event.key !== 'Control' &&
        event.key !== 'Alt' &&
        event.key !== 'Meta'
      ) {
        this._audio.unlock();
        this._music.start();
        this.syncOptionButtons();
        return;
      }
      if (
        this.loadingReady &&
        !event.repeat &&
        event.key !== 'Shift' &&
        event.key !== 'Control' &&
        event.key !== 'Alt' &&
        event.key !== 'Meta'
      ) {
        event.preventDefault();
        this.dismissLoadingScreen();
      }
      return;
    }

    if (this.menuGrid.isIntroActive()) {
      if (
        !event.repeat &&
        event.key !== 'Shift' &&
        event.key !== 'Control' &&
        event.key !== 'Alt' &&
        event.key !== 'Meta'
      ) {
        event.preventDefault();
        this.menuGrid.skipIntro();
      }
      return;
    }

    if (event.code === 'KeyM') {
      event.preventDefault();
      if (!event.repeat) {
        this._audio.unlock();
        this._audio.toggleMute();
        this._music.setMuted(this._audio.muted);
        this.syncOptionButtons();
      }
      return;
    }

    if (this.menuShowcase.isActive()) {
      if (
        !event.repeat &&
        (event.code === 'Escape' || event.code === 'Space' || event.code === 'Enter')
      ) {
        event.preventDefault();
        this.setShowcaseActive(false);
      }
      return;
    }

    if (event.code === 'ArrowUp' || event.code === 'KeyW') {
      event.preventDefault();
      if (!event.repeat) {
        this.selectMission((this.selectedMissionIdx - 1 + MISSIONS.length) % MISSIONS.length);
      }
      return;
    }
    if (event.code === 'ArrowDown' || event.code === 'KeyS') {
      event.preventDefault();
      if (!event.repeat) {
        this.selectMission((this.selectedMissionIdx + 1) % MISSIONS.length);
      }
      return;
    }
    if (event.code === 'Enter' || event.code === 'Space') {
      event.preventDefault();
      if (!event.repeat) {
        this.requestLaunchSelectedMission();
      }
    }
  }

  handleGamepadInput(gp) {
    if (!gp.connected || !this.isAuthenticated) return;

    if (this._sm.isLoading) {
      if (this.loadingReady && gp.anyFaceOrStartPressed) {
        this._audio.unlock();
        this.dismissLoadingScreen();
      }
      return;
    }

    if (this.menuGrid.isIntroActive()) {
      if (gp.anyFaceOrStartPressed) {
        this._audio.unlock();
        this.menuGrid.skipIntro();
      }
      return;
    }

    if (gp.toggleMute) {
      this._audio.unlock();
      this._audio.toggleMute();
      this._music.setMuted(this._audio.muted);
      this.syncOptionButtons();
      return;
    }

    if (this.menuShowcase.isActive()) {
      if (gp.menuBack || gp.pausePressed || gp.menuConfirm) {
        this.setShowcaseActive(false);
      }
      return;
    }

    if (gp.menuUp) {
      this.selectMission((this.selectedMissionIdx - 1 + MISSIONS.length) % MISSIONS.length);
    } else if (gp.menuDown) {
      this.selectMission((this.selectedMissionIdx + 1) % MISSIONS.length);
    } else if (gp.menuConfirm || gp.pausePressed) {
      this._audio.unlock();
      this.requestLaunchSelectedMission();
    }
  }

  update(dt, { assetsReady = false, modelOrLairReady = false } = {}) {
    this.menuGrid.update(dt);
    this.menuShowcase.update(dt);

    if (this._sm.isLoading) {
      this.loadingElapsed += dt;
      this._stepLazyLoad(this.loadingElapsed);
      if (this.lazyLoadFailed) return { inLoading: true, introAnimating: false };

      const timeProgress = Math.min(1, this.loadingElapsed / LOADING_DURATION_SEC);
      const displayProgress = this.worldReady ? timeProgress : Math.min(timeProgress, 0.96);
      const isComplete = timeProgress >= 1 && this.worldReady;

      let statusText = 'INITIALIZING AIRWOLF...';
      if (isComplete) {
        statusText = 'SYSTEMS ONLINE';
      } else if (this.lazyStage >= 3) {
        statusText = 'COMPILING FLIGHT SHADERS...';
      } else if (this.lazyStage >= 2) {
        statusText = 'ARMING WEAPONS & RADAR...';
      } else if (this.lazyStage >= 1) {
        statusText = 'LOADING TERRAIN & LAIR...';
      }

      if (isComplete && !this.loadingReady) {
        this.loadingReady = true;
      }
      this._setLoadingVisuals(isComplete ? 1 : displayProgress, statusText, this.loadingReady);
      return { inLoading: true, introAnimating: false };
    }

    const introAnimating = this.menuGrid.isAnimatingIntro();
    const fullyOnline = assetsReady && this.worldReady;
    const loadPct = fullyOnline ? '100%' : modelOrLairReady ? '65%' : '35%';
    if (this.levelLoadBarEl && loadPct !== this._lastLoadPctStr) {
      this._lastLoadPctStr = loadPct;
      this.levelLoadBarEl.style.width = loadPct;
    }
    if (this.levelPromptEl) {
      const promptText = fullyOnline ? 'SYSTEMS ONLINE' : 'LOADING...';
      if (this.levelPromptEl.textContent !== promptText) {
        this.levelPromptEl.textContent = promptText;
        this.levelPromptEl.classList.toggle('is-ready', fullyOnline);
      }
    }
    return { inLoading: false, introAnimating };
  }

  resize(width, height) {
    this.menuGrid.resize(width, height);
    this.menuShowcase.resize(width, height);
  }

  _bindEvents() {
    const on = (el, type, fn) => {
      if (!el) return;
      el.addEventListener(type, fn);
      this._listeners.push([el, type, fn]);
    };

    on(document, 'fullscreenchange', () => this.syncOptionButtons());
    on(document, 'webkitfullscreenchange', () => this.syncOptionButtons());

    on(this.loadingAudioBtnEl, 'click', (event) => {
      event.stopPropagation();
      this._audio.unlock();
      this._music.start();
      this.syncOptionButtons();
    });

    on(this.loadingStartPromptEl, 'click', (event) => {
      event.stopPropagation();
      this.dismissLoadingScreen();
    });

    on(this.authFormEl, 'submit', async (event) => {
      event.preventDefault();
      this._audio.unlock();
      this._music.prime();
      const entered = (this.authInputEl ? this.authInputEl.value : '').trim().toLowerCase();
      let matched = false;
      try {
        matched = (await sha256Hex(entered)) === ACCESS_HASH_HEX;
      } catch {
        matched = false;
      }
      if (this.isAuthenticated) return;
      if (matched) {
        setAccessCookie();
        this.isAuthenticated = true;
        if (this.authErrorEl) this.authErrorEl.textContent = '';
        this.authFormEl.classList.remove('is-error');
        if (this.authInputEl) {
          this.authInputEl.value = '';
          this.authInputEl.blur();
        }
        if (this.authGateEl) this.authGateEl.classList.add('is-hidden');
        if (this.levelScreenEl) this.levelScreenEl.classList.remove('auth-locked');
        this._onAuthenticated?.();
        this.startLoadingScreen();
        this.syncOptionButtons();
      } else {
        this._music.stop(0);
        if (this.authErrorEl) this.authErrorEl.textContent = 'ACCESS DENIED';
        this.authFormEl.classList.remove('is-error');
        void this.authFormEl.offsetWidth;
        this.authFormEl.classList.add('is-error');
        if (this.authInputEl) {
          this.authInputEl.focus();
          this.authInputEl.select();
        }
      }
    });

    on(this.authInputEl, 'input', () => {
      if (this.authErrorEl && this.authErrorEl.textContent) {
        this.authErrorEl.textContent = '';
      }
      if (this.authFormEl) {
        this.authFormEl.classList.remove('is-error');
      }
    });

    on(this.optViewBtnEl, 'click', () => {
      this.preferredStartView = this.preferredStartView === 'external' ? 'cockpit' : 'external';
      this.syncOptionButtons();
    });

    on(this.optAudioBtnEl, 'click', () => {
      this._audio.unlock();
      if (!this._audio.muted && !this._sm.isInSession && this._music.awaitingGesture) {
        this._music.start();
      } else {
        this._audio.toggleMute();
        this._music.setMuted(this._audio.muted);
      }
      this.syncOptionButtons();
    });

    on(this.optPadBtnEl, 'click', () => {
      this._onToggleGamepadLayout?.();
      this.syncOptionButtons();
    });
    on(this.optFullscreenBtnEl, 'click', () => toggleFullscreen());
    on(this.levelLaunchBtnEl, 'click', () => this.requestLaunchSelectedMission());

    on(this.menuLogoBtnEl, 'click', (event) => {
      event.stopPropagation();
      this.setShowcaseActive(!this.menuShowcase.isActive());
    });

    on(this.menuReplayIntroBtnEl, 'click', (event) => {
      event.stopPropagation();
      this.setShowcaseActive(false);
      this.menuGrid.playIntro();
    });

    on(this.levelScreenEl, 'click', () => {
      if (!this.isAuthenticated || this._sm.isLoading) return;
      if (this.menuGrid.isIntroActive()) {
        this.menuGrid.skipIntro();
      }
    });
  }

  dispose() {
    this.cancelDossierTypewriter();
    this.cancelDissolve();
    for (let i = 0; i < this._listeners.length; i++) {
      const [el, type, fn] = this._listeners[i];
      el.removeEventListener(type, fn);
    }
    this._listeners.length = 0;
    this.menuGrid.dispose();
    this.menuShowcase.dispose();
  }
}
