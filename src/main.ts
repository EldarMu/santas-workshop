/**
 * Santa's Workshop — Standalone WebGL2 / Three.js Entry Point.
 * Wires deterministic simulation, NorthPoleWorld 3D scene, SunRig shadows,
 * 3D orthographic tilt-shift, Web Audio, localStorage persistence, quality scaling,
 * 9-language i18n, multi-touch handheld camera + smart picking, and Victorian HTML/CSS UI.
 */
import * as THREE from 'three';
import { WorkshopAudio } from './audio';
import { LANGUAGES, fmtNum, getLanguage, setLanguage as setAppLanguage, t, type LocaleCode } from './i18n';
import * as glossary from './sim/glossary';
import * as leaderboard from './sim/leaderboard';
import { DIFFICULTIES, NorthPoleSeason, SITES } from './sim/season';
import { C, Simulation } from './sim/simulation';
import type { DifficultyKey, SiteKey } from './sim/types';
import { WALL_MODES, type WallMode } from './render/building';
import { SunRig } from './render/lighting';
import { TiltShiftPipeline } from './render/tilt_shift';
import { NorthPoleWorld, type PickAction } from './render/world';
import { WorkshopUI, type UIHost } from './ui/panels';
import './ui/styles.css';

const SAVE_STORAGE_KEY = 'santas_workshop_save_v2';
const TOUCH_SIM_PARAM =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('touchSim') === '1';

function clamp(x: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, x));
}
function lerp(a: number, b: number, tVal: number): number {
  return a + (b - a) * tVal;
}
function wrapAngleDeg(deg: number): number {
  let d = deg;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

interface TrackedPointer {
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  prevX: number;
  prevY: number;
  pointerType: string;
}

interface PinchState {
  dist: number;
  angle: number;
  midX: number;
  midY: number;
  twistAccum: number;
  twistEngaged: boolean;
}

const TOUCH_PICK_PRIORITY: Record<string, number> = {
  customer: 10,
  router: 9,
  buy_cutter: 9,
  cutter: 8,
  research: 8,
  master: 8,
  deploy: 8,
  wrapping: 8,
  stoke: 7,
  season: 7,
  charts: 6,
  build: 6,
  press: 5,
  tile: 4,
  tray: 4,
  disk: 4,
  inspect: 4,
};

class WorkshopWebApp implements UIHost {
  season!: NorthPoleSeason;
  activeSite: SiteKey | 'santa' | 'village' = 'player';
  selectedDifficulty: DifficultyKey = 'easy';

  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.OrthographicCamera;
  private sun: SunRig;
  private tiltShift: TiltShiftPipeline;
  private world: NorthPoleWorld;
  private audio: WorkshopAudio;
  private ui: WorkshopUI;

  // Camera & View state
  private focus = new THREE.Vector3(1, -2, 1.0);
  private targetFocus = new THREE.Vector3(1, -2, 1.0);
  private panVelocity = new THREE.Vector3();
  private film = 21.0;
  private targetFilm = 21.0;
  private heading = 34.0;
  private targetHeading = 34.0;
  private elevation = 42.0;
  private targetElevation = 42.0;
  private wallMode: WallMode = 'Cutaway';
  private underground = false;

  // Touch & Viewport Mode state (strictly decoupled: viewport density vs active pointer modality!)
  private activeInputMode: 'auto' | 'touch' | 'mouse' = TOUCH_SIM_PARAM ? 'touch' : 'auto';
  private lastPointerWasTouch = TOUCH_SIM_PARAM;
  private portraitDismissed = false;
  private inGame = false;
  private touchTooltipUntil = 0;
  private autoPausedByHidden = false;

  // Simulation playback state
  private speed = 0;
  private lastNonZeroSpeed = 1;
  private stormMood = 0;
  private lastAutoSave = 0;
  private seasonRecorded = false;
  private lastToastAt = -1;
  private toastUntil = 0;
  private noticeUntil = 0;
  private goalDismissed = false;
  private goalAction: [string, any] = ['build', null];
  private repairingRoom: number | null = null;
  private tourIndex = 0;
  private tours: Array<[string, [number, number, number], number]> = [
    ['notices.tour1', [4, -1, 1.2], 12],
    ['notices.tour2', [-7.7, -0.8, 0.7], 14],
    ['notices.tour3', [-7, -5.5, 0.8], 13],
    ['notices.tour4', [-18, -7, 0.7], 15],
    ['notices.tour5', [-8.5, -12.8, 0.7], 13],
    ['notices.tour6', [17, 5.8, 1], 14],
    ['notices.tour7', [5, 5.7, 1], 14],
    ['notices.tour8', [-7.5, 5.8, 1], 13],
  ];

  // Input & Multi-Touch Picking
  private keys = new Set<string>();
  private activePointers = new Map<number, TrackedPointer>();
  private pinchState: PinchState | null = null;
  private gestureHadMultiTouch = false;
  private gestureMaxDragPx = 0;
  private lastMoveMs = 0;
  private pointerNdc = new THREE.Vector2(-9, -9);
  private raycaster = new THREE.Raycaster();
  private lastPickTime = 0;
  private hoveredAction: PickAction | null = null;

  // Performance & Adaptive Quality
  private qualityPreset: glossary.QualityPreset;
  private effectiveQuality: 'high' | 'medium' | 'low' = 'high';
  private fpsCap: glossary.FpsCapOption;
  private fpsOn = false;
  private lastFrameMs = 0;
  private smoothFrameMs = 16.6;
  private autoCheckAccum = 0;
  private lastHudUpdate = 0;
  private lastRenderedMs = 0;

  constructor() {
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.qualityPreset = glossary.getQualityPreset();
    this.fpsCap = glossary.getFpsCap();

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x182d3a, 1);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x182d3a);

    this.camera = new THREE.OrthographicCamera(-10, 10, 6, -6, 8, 440);
    this.camera.up.set(0, 0, 1);

    this.sun = new SunRig(this.scene);
    this.tiltShift = new TiltShiftPipeline(window.innerWidth, window.innerHeight, 4);
    this.tiltShift.enabled = glossary.getTiltShift();

    this.world = new NorthPoleWorld(this.scene);
    this.audio = new WorkshopAudio();
    this.ui = new WorkshopUI(this);

    this.syncViewportMode();
    this.applyQualityPreset();
    this.initSimulation();
    this.bindHud();
    this.syncStaticDomLocale();
    this.bindInput();
    this.onResize();
  }

  private get sim(): Simulation {
    return this.season.player;
  }

  /** Pure input-modality detection (independent of window width so narrow desktop/itch.io mouse embeds keep desktop controls!). */
  isTouchMode(): boolean {
    if (TOUCH_SIM_PARAM) return true;
    if (this.activeInputMode === 'touch') return true;
    if (this.activeInputMode === 'mouse') return false;
    const coarse = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)').matches);
    const noHover = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(hover: none)').matches);
    return coarse && noHover;
  }

  private syncViewportMode(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const touchUi = this.isTouchMode();
    // Viewport density adapts purely to available frame shape (works for phones AND desktop itch.io embeds!)
    const compactHud = TOUCH_SIM_PARAM || h <= 560 || w <= 940;

    document.documentElement.classList.toggle('touch-ui', touchUi);
    document.documentElement.classList.toggle('compact-hud', compactHud);

    // Portrait play is first-class on mobile (especially inside mobile Chrome); never nag to rotate.
    const rotateEl = document.getElementById('rotate-overlay');
    if (rotateEl) {
      rotateEl.classList.add('hidden');
    }
  }

  private initSimulation(): void {
    const saved = this.tryLoadStoredSave();
    if (saved) {
      this.season = saved;
      this.selectedDifficulty = saved.difficulty;
      this.seasonRecorded = saved.finished;
    } else {
      const sim = new Simulation({ seed: 241226, physical_visits: true });
      sim.manual_rollout = true;
      this.season = new NorthPoleSeason(sim, null, 60, null, this.selectedDifficulty);
    }
    this.lastAutoSave = this.sim.now;
    this.audio.resetSync(this.sim);
  }

  private tryLoadStoredSave(): NorthPoleSeason | null {
    try {
      const raw = localStorage.getItem(SAVE_STORAGE_KEY);
      if (!raw) return null;
      const sim = Simulation.load(raw);
      sim.manual_rollout = true;
      const np = sim.north_pole ?? null;
      delete sim.north_pole;
      return new NorthPoleSeason(sim, np);
    } catch {
      return null;
    }
  }

  hasSavedCampaign(): boolean {
    try {
      return Boolean(localStorage.getItem(SAVE_STORAGE_KEY));
    } catch {
      return false;
    }
  }

  isInGame(): boolean {
    return this.inGame;
  }

  workshopName(): string {
    return glossary.getWorkshopName();
  }

  setWorkshopName(name: string): void {
    const clean = glossary.setWorkshopName(name);
    this.world.setPlayerName(clean);
    const navLbl = document.getElementById('nav-player-name');
    if (navLbl) navLbl.textContent = clean;
    this.updateHud();
  }

  setDifficulty(diff: DifficultyKey): void {
    this.selectedDifficulty = diff;
  }

  setLanguage(code: LocaleCode): void {
    setAppLanguage(code);
    this.syncStaticDomLocale();
    this.world.refreshLocale(this.workshopName());
    this.updateHud();
    if (this.ui.isOpen()) this.ui.render(true);
  }

  focusRoom(roomIdx: number, siteKey: SiteKey = 'player'): void {
    if (roomIdx < 0 || roomIdx >= C.ports.length) return;
    this.panVelocity.set(0, 0, 0);
    const [ox, oy, oz] = SITES[siteKey].offset;
    const [x, y] = C.ports[roomIdx];
    // Shift slightly left on landscape side-sheet so the focused press stays clearly visible beside the right drawer!
    const sideOffset = document.documentElement.classList.contains('compact-hud') ? 2.4 : 0;
    this.targetFocus.set(ox + x + 5 + sideOffset, oy - y - 1, oz + 1.0);
    this.targetFilm = clamp(this.targetFilm, 14, 34);
  }

  startFreshCampaign(startRunning: boolean, showGuide = false): void {
    this.inGame = true;
    const sim = new Simulation({ seed: 241226, physical_visits: true });
    sim.manual_rollout = true;
    this.season = new NorthPoleSeason(sim, null, 60, null, this.selectedDifficulty);
    this.speed = startRunning && !showGuide ? 1 : 0;
    if (this.speed > 0) this.lastNonZeroSpeed = this.speed;
    this.goalDismissed = false;
    this.seasonRecorded = false;
    this.lastToastAt = -1;
    this.lastAutoSave = 0;
    this.audio.resetSync(sim);
    this.world.resetViews();
    this.saveCampaign(true);
    this.ui.close();
    this.visitSite('player');
    if (showGuide) this.ui.open('guide');
    this.tell(t('notices.newSeason', { diff: DIFFICULTIES[this.selectedDifficulty].name }));
    this.updateHud();
  }

  resumeSavedCampaign(): void {
    this.inGame = true;
    this.ui.close();
    this.speed = 1;
    this.lastNonZeroSpeed = 1;
    this.audio.unlock();
    this.updateHud();
  }

  continueSandbox(): void {
    this.inGame = true;
    this.ui.close();
    this.speed = 1;
    this.lastNonZeroSpeed = 1;
    this.updateHud();
  }

  setSpeed(speed: number): void {
    this.speed = speed;
    if (speed > 0) {
      this.inGame = true;
      this.lastNonZeroSpeed = speed;
    }
    this.audio.unlock();
    this.updateHud();
  }

  getSpeed(): number {
    return this.speed;
  }

  getAudioState(): { track: string; muted: boolean; volume: number; percent: number } {
    return {
      track: 'Inference Cheer',
      muted: this.audio.muted,
      volume: this.audio.musicVolume,
      percent: Math.round((this.audio.musicVolume / 0.5) * 100),
    };
  }

  private syncAllAudioDom(): void {
    const icon = this.audio.muted || this.audio.musicVolume <= 0.001 ? '🔇' : '🔊';
    const val = String(this.audio.muted ? 0 : this.audio.musicVolume);
    const muteBtn = document.getElementById('btn-mute');
    if (muteBtn) muteBtn.textContent = icon;
    const volSlider = document.getElementById('vol-slider') as HTMLInputElement | null;
    if (volSlider) volSlider.value = val;
    const ddMute = document.getElementById('btn-dd-mute');
    if (ddMute) ddMute.textContent = icon;
    const ddVol = document.getElementById('dd-vol-slider') as HTMLInputElement | null;
    if (ddVol) ddVol.value = val;
  }

  toggleMute(): void {
    this.audio.toggleMute();
    this.syncAllAudioDom();
  }

  setMusicVolume(v: number): void {
    this.audio.setMusicVolume(v);
    this.syncAllAudioDom();
  }

  visitSite(key: SiteKey | 'santa'): void {
    this.activeSite = key;
    this.panVelocity.set(0, 0, 0);
    this.ui.close();
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const aspectScale = aspect < 1.1 ? 0.76 : 1.0;
    if (key === 'santa') {
      this.targetFocus.set(0, -39, 1);
      this.targetFilm = 25 * aspectScale;
    } else {
      const [ox, oy, oz] = SITES[key].offset;
      this.targetFocus.set(ox - 1, oy - 3, oz + 0.7);
      this.targetFilm = 58 * aspectScale;
    }
    this.targetHeading = 23;
  }

  overview(): void {
    this.activeSite = 'village';
    this.panVelocity.set(0, 0, 0);
    this.targetFocus.set(-6, 4, 0.5);
    this.targetFilm = 195;
    this.targetHeading = 8;
    this.ui.close();
  }

  transact(kind: string, data: Record<string, any> = {}): boolean {
    try {
      this.sim.command(kind, data);
      this.tell(t('notices.instructions'));
      this.saveCampaign(true);
      return true;
    } catch (e: any) {
      this.tell(glossary.translateReason(e?.message ?? String(e)) ?? t('notices.cannotAct'));
      return false;
    }
  }

  saveCampaign(quiet = false): void {
    try {
      this.sim.north_pole = this.season.pack();
      const serialized = this.sim.save();
      delete this.sim.north_pole;
      localStorage.setItem(SAVE_STORAGE_KEY, serialized);
      if (!quiet) this.tell(t('notices.saved'));
    } catch {
      if (!quiet) this.tell(t('notices.saveFailed'));
    }
  }

  loadCampaign(): void {
    const loaded = this.tryLoadStoredSave();
    if (!loaded) {
      this.tell(t('notices.noSave'));
      return;
    }
    this.season = loaded;
    this.selectedDifficulty = loaded.difficulty;
    this.speed = 0;
    this.lastAutoSave = this.sim.now;
    this.seasonRecorded = loaded.finished;
    this.audio.resetSync(this.sim);
    this.world.resetViews();
    this.ui.close();
    this.tell(t('notices.loaded'));
    this.updateHud();
  }

  exportSaveJson(): void {
    this.sim.north_pole = this.season.pack();
    const text = this.sim.save();
    delete this.sim.north_pole;
    const blob = new Blob([text], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `santas-workshop-day${90 - this.season.days_left}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    this.tell(t('notices.exported'));
  }

  triggerImportSaveJson(): void {
    const inp = document.getElementById('save-import-input') as HTMLInputElement;
    inp.value = '';
    inp.click();
  }

  playClick(): void {
    this.audio.unlock();
    this.audio.play('click');
  }

  tell(msg: string): void {
    const el = document.getElementById('notice-bar')!;
    el.textContent = msg;
    el.classList.remove('hidden');
    this.noticeUntil = performance.now() / 1000 + 5.5;
  }

  onGlossaryChanged(): void {
    this.syncStaticDomLocale();
    this.world.refreshLocale(this.workshopName());
    this.updateHud();
  }

  private localizedWallMode(m: WallMode): string {
    const map: Record<WallMode, string> = {
      Cutaway: t('hud.wallCutaway'),
      Rooms: t('hud.wallRooms'),
      Low: t('hud.wallLow'),
      Full: t('hud.wallFull'),
    };
    return map[m] ?? m;
  }

  private localizedQualityLabel(): string {
    const qMap: Record<'high' | 'medium' | 'low', string> = {
      high: t('hud.qualityHigh'),
      medium: t('hud.qualityMedium'),
      low: t('hud.qualityLow'),
    };
    if (this.qualityPreset === 'auto') {
      return t('hud.graphicsAuto', { eff: qMap[this.effectiveQuality] });
    }
    return qMap[this.qualityPreset];
  }

  private syncStaticDomLocale(): void {
    document.documentElement.lang = getLanguage();
    document.title = t('meta.pageTitle');

    const loadTitle = document.getElementById('loading-title');
    if (loadTitle) loadTitle.textContent = t('meta.gameTitle');
    const loadSub = document.getElementById('loading-sub');
    if (loadSub) loadSub.textContent = t('meta.gameSubtitle');

    const rotTitle = document.getElementById('rotate-title');
    if (rotTitle) rotTitle.textContent = t('hud.rotateTitle');
    const rotDesc = document.getElementById('rotate-desc');
    if (rotDesc) rotDesc.textContent = t('hud.rotateDesc');
    const rotCont = document.getElementById('btn-rotate-continue');
    if (rotCont) rotCont.textContent = t('hud.rotateContinue');

    const cashPill = document.getElementById('cash-pill');
    if (cashPill) cashPill.title = t('units.bucks');

    const navToggle = document.getElementById('btn-nav-toggle');
    if (navToggle) navToggle.textContent = t('hud.mapView');

    const navPlayer = document.getElementById('nav-player-name');
    if (navPlayer) navPlayer.textContent = this.workshopName();
    const navVixen = document.getElementById('nav-vixen-name');
    if (navVixen) navVixen.textContent = SITES.vixen.name;
    const navSnow = document.getElementById('nav-snowglobe-name');
    if (navSnow) navSnow.textContent = SITES.snowglobe.name;
    const navSanta = document.getElementById('nav-santa-name');
    if (navSanta) navSanta.textContent = t('sites.santa');
    const navOverview = document.getElementById('nav-overview-name');
    if (navOverview) navOverview.textContent = t('sites.village');

    const wallsBtn = document.getElementById('btn-walls');
    if (wallsBtn) wallsBtn.textContent = t('hud.walls', { mode: this.localizedWallMode(this.wallMode) });
    const tiltBtn = document.getElementById('btn-tilt');
    if (tiltBtn) tiltBtn.textContent = t('hud.tilt', { deg: this.targetElevation });
    this.syncTiltShiftBtn();

    const qBtn = document.getElementById('btn-quality');
    if (qBtn) qBtn.textContent = t('hud.graphics', { val: this.localizedQualityLabel() });
    const fpsBtn = document.getElementById('btn-fps-cap');
    if (fpsBtn) {
      const fVal = this.fpsCap === 0 ? t('hud.fpsAuto') : t('hud.fpsVal', { n: this.fpsCap });
      fpsBtn.textContent = t('hud.fpsLimit', { val: fVal });
    }
    this.syncFullscreenBtn();
    const ddAudioLbl = document.getElementById('dd-audio-lbl');
    if (ddAudioLbl) ddAudioLbl.textContent = t('hud.audioLabel');

    const navLangSel = document.getElementById('sel-nav-lang') as HTMLSelectElement | null;
    if (navLangSel) navLangSel.value = getLanguage();

    const raceRibbon = document.getElementById('race-ribbon');
    if (raceRibbon) raceRibbon.title = t('hud.raceTooltip');
    const raceCrown = document.getElementById('race-crown');
    if (raceCrown) raceCrown.textContent = t('units.first');
    const calPill = document.getElementById('cal-pill');
    if (calPill) calPill.title = t('hud.daysTooltip');
    const muteBtn = document.getElementById('btn-mute');
    if (muteBtn) muteBtn.title = t('hud.muteTooltip');
    const volSlider = document.getElementById('vol-slider');
    if (volSlider) volSlider.title = t('hud.volTooltip');
    const touchPause = document.getElementById('btn-touch-pause');
    if (touchPause) touchPause.title = t('hud.pauseTooltip');
    const touchSpd = document.getElementById('btn-touch-speed');
    if (touchSpd) touchSpd.title = t('hud.speedTooltip');
    const guideBtn = document.getElementById('btn-guide');
    if (guideBtn) guideBtn.textContent = t('hud.guide');
    const menuBtn = document.getElementById('btn-menu');
    if (menuBtn) menuBtn.textContent = t('hud.menu');

    const camTips: Array<[string, string]> = [
      ['btn-cam-zoom-in', 'hud.camZoomIn'],
      ['btn-cam-zoom-out', 'hud.camZoomOut'],
      ['btn-cam-rotate', 'hud.camRotate'],
      ['btn-cam-recenter', 'hud.camRecenter'],
      ['btn-cam-walls', 'hud.camWalls'],
    ];
    for (const [id, key] of camTips) {
      const btn = document.getElementById(id);
      if (btn) btn.title = t(key);
    }

    const dockTips: Record<string, string> = {
      build: t('hud.dockBuild'),
      research: t('hud.dockResearch'),
      assign: t('hud.dockAssign'),
      charts: t('hud.dockCharts'),
      season: t('hud.dockSeason'),
    };
    document.querySelectorAll<HTMLButtonElement>('[data-dock]').forEach((b) => {
      const k = b.dataset.dock!;
      if (dockTips[k]) b.title = dockTips[k];
    });
    const goalX = document.getElementById('goal-close-btn');
    if (goalX) goalX.title = t('hud.dismiss');

    const footer = document.getElementById('hud-footer');
    if (footer) footer.textContent = t('hud.footer');
  }

  private applyQualityPreset(): void {
    const p = this.qualityPreset;
    if (p !== 'auto') this.effectiveQuality = p;
    const dprCap = this.effectiveQuality === 'high' ? 2.0 : this.effectiveQuality === 'medium' ? 1.5 : 1.0;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    this.sun.setShadowQuality(this.effectiveQuality === 'high' ? 2048 : this.effectiveQuality === 'medium' ? 1024 : 0);
    const qBtn = document.getElementById('btn-quality');
    if (qBtn) qBtn.textContent = t('hud.graphics', { val: this.localizedQualityLabel() });
    this.onResize();
  }

  private bindHud(): void {
    const navToggle = document.getElementById('btn-nav-toggle')!;
    const navMenu = document.getElementById('nav-dropdown')!;
    const navName = document.getElementById('nav-player-name')!;
    navName.textContent = this.workshopName();

    document.getElementById('btn-rotate-continue')?.addEventListener('click', () => {
      this.playClick();
      this.portraitDismissed = true;
      this.syncViewportMode();
    });

    // Populate dropdown language selector
    const navLangSel = document.getElementById('sel-nav-lang') as HTMLSelectElement | null;
    if (navLangSel) {
      navLangSel.innerHTML = LANGUAGES.map((l) => `<option value="${l.code}">${l.nativeName}</option>`).join('');
      navLangSel.value = getLanguage();
      navLangSel.addEventListener('change', () => {
        this.playClick();
        this.setLanguage(navLangSel.value as LocaleCode);
      });
    }

    navToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      this.playClick();
      const open = !navMenu.classList.toggle('hidden');
      document.documentElement.classList.toggle('nav-open', open);
    });
    document.addEventListener('click', (e) => {
      if (!navMenu.contains(e.target as Node) && e.target !== navToggle) {
        navMenu.classList.add('hidden');
        document.documentElement.classList.remove('nav-open');
      }
    });

    navMenu.querySelectorAll<HTMLButtonElement>('[data-nav]').forEach((b) => {
      b.addEventListener('click', () => {
        this.playClick();
        navMenu.classList.add('hidden');
        document.documentElement.classList.remove('nav-open');
        const target = b.dataset.nav!;
        if (target === 'overview') this.overview();
        else this.visitSite(target as any);
      });
    });

    document.getElementById('btn-walls')!.addEventListener('click', () => {
      this.playClick();
      this.cycleWalls();
    });
    document.getElementById('btn-tilt')!.addEventListener('click', () => {
      this.playClick();
      this.cycleTilt();
    });
    document.getElementById('btn-tilt-shift')!.addEventListener('click', () => {
      this.playClick();
      this.toggleTiltShift();
    });
    document.getElementById('btn-quality')!.addEventListener('click', () => {
      this.playClick();
      const order: glossary.QualityPreset[] = ['auto', 'high', 'medium', 'low'];
      this.qualityPreset = glossary.setQualityPreset(order[(order.indexOf(this.qualityPreset) + 1) % order.length]);
      if (this.qualityPreset === 'auto') this.effectiveQuality = 'high';
      this.applyQualityPreset();
    });
    const fpsBtn = document.getElementById('btn-fps-cap')!;
    fpsBtn.addEventListener('click', () => {
      this.playClick();
      const order: glossary.FpsCapOption[] = [0, 60, 30];
      this.fpsCap = glossary.setFpsCap(order[(order.indexOf(this.fpsCap) + 1) % order.length]);
      const fVal = this.fpsCap === 0 ? t('hud.fpsAuto') : t('hud.fpsVal', { n: this.fpsCap });
      fpsBtn.textContent = t('hud.fpsLimit', { val: fVal });
    });

    const fsBtn = document.getElementById('btn-fullscreen');
    const camFsBtn = document.getElementById('btn-cam-fullscreen');
    const docAny = document as Document & {
      webkitFullscreenEnabled?: boolean;
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const rootAny = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    const fsSupported = Boolean(document.fullscreenEnabled || docAny.webkitFullscreenEnabled);
    if (fsSupported) {
      const toggleFullscreen = () => {
        this.playClick();
        const isFs = Boolean(document.fullscreenElement || docAny.webkitFullscreenElement);
        if (isFs) {
          if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
          else docAny.webkitExitFullscreen?.();
        } else if (rootAny.requestFullscreen) {
          rootAny.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions).catch(() => {
            rootAny.requestFullscreen?.().catch(() => {});
          });
        } else {
          rootAny.webkitRequestFullscreen?.();
        }
      };
      if (fsBtn) {
        fsBtn.classList.remove('hidden');
        fsBtn.addEventListener('click', toggleFullscreen);
      }
      if (camFsBtn) {
        camFsBtn.classList.remove('hidden');
        camFsBtn.addEventListener('click', toggleFullscreen);
      }
      this.syncFullscreenBtn();
      document.addEventListener('fullscreenchange', () => this.syncFullscreenBtn());
      document.addEventListener('webkitfullscreenchange', () => this.syncFullscreenBtn());
    }

    document.getElementById('race-ribbon')!.addEventListener('click', () => {
      this.playClick();
      this.ui.open('season');
    });

    // Desktop 4-button speed group
    document.querySelectorAll<HTMLButtonElement>('.spd-btn').forEach((b) => {
      b.addEventListener('click', () => {
        this.playClick();
        this.setSpeed(Number(b.dataset.speed));
      });
    });

    // Compact Handheld 2-button pause + cycle speed
    document.getElementById('btn-touch-pause')!.addEventListener('click', () => {
      this.playClick();
      this.setSpeed(this.speed === 0 ? this.lastNonZeroSpeed : 0);
    });
    document.getElementById('btn-touch-speed')!.addEventListener('click', () => {
      this.playClick();
      const order = [1, 2, 4];
      const idx = order.indexOf(this.speed > 0 ? this.speed : this.lastNonZeroSpeed);
      const next = this.speed === 0 ? this.lastNonZeroSpeed : order[(idx + 1) % order.length];
      this.setSpeed(next);
    });

    // Audio controls (desktop pill + dropdown mobile row)
    this.syncAllAudioDom();
    document.getElementById('btn-mute')!.addEventListener('click', () => {
      this.audio.unlock();
      this.toggleMute();
    });
    (document.getElementById('vol-slider') as HTMLInputElement).addEventListener('input', (e) => {
      this.audio.unlock();
      this.setMusicVolume(Number((e.target as HTMLInputElement).value));
    });
    document.getElementById('btn-dd-mute')?.addEventListener('click', () => {
      this.audio.unlock();
      this.toggleMute();
    });
    (document.getElementById('dd-vol-slider') as HTMLInputElement | null)?.addEventListener('input', (e) => {
      this.audio.unlock();
      this.setMusicVolume(Number((e.target as HTMLInputElement).value));
    });

    document.getElementById('btn-guide')!.addEventListener('click', () => {
      this.playClick();
      this.ui.open('guide');
    });
    document.getElementById('btn-menu')!.addEventListener('click', () => {
      this.playClick();
      this.ui.open('start');
    });

    document.querySelectorAll<HTMLButtonElement>('[data-dock]').forEach((b) => {
      b.addEventListener('click', () => {
        this.playClick();
        const k = b.dataset.dock!;
        if (k === 'build') this.openBuildNext();
        else this.ui.open(k as any, null, 'player');
      });
    });

    // Right-Edge Touch Camera Quick Rail
    document.getElementById('btn-cam-zoom-in')!.addEventListener('click', () => {
      this.playClick();
      this.targetFilm = clamp(this.targetFilm * 0.76, 3.4, 260);
    });
    document.getElementById('btn-cam-zoom-out')!.addEventListener('click', () => {
      this.playClick();
      this.targetFilm = clamp(this.targetFilm * 1.32, 3.4, 260);
    });
    document.getElementById('btn-cam-rotate')!.addEventListener('click', () => {
      this.playClick();
      this.targetHeading += 45;
    });
    document.getElementById('btn-cam-recenter')!.addEventListener('click', () => {
      this.playClick();
      const targetSite: SiteKey | 'santa' =
        this.activeSite === 'vixen' || this.activeSite === 'snowglobe' || this.activeSite === 'santa'
          ? this.activeSite
          : 'player';
      this.visitSite(targetSite);
    });
    document.getElementById('btn-cam-walls')!.addEventListener('click', () => {
      this.playClick();
      this.cycleWalls();
    });

    document.getElementById('pill-storm')!.addEventListener('click', () => {
      this.tell(t('notices.stormInfo'));
    });
    document.getElementById('pill-repair')!.addEventListener('click', () => {
      if (this.repairingRoom !== null) {
        this.activeSite = 'player';
        this.focusRoom(this.repairingRoom, 'player');
        this.targetFilm = 15;
      }
    });
    document.getElementById('pill-rollout')!.addEventListener('click', () => {
      this.playClick();
      this.ui.open('research');
    });

    document.getElementById('goal-action-btn')!.addEventListener('click', () => {
      this.playClick();
      if (this.goalAction[0] === 'build') this.openBuildNext();
      else this.ui.open(this.goalAction[0] as any, this.goalAction[1]);
    });
    document.getElementById('goal-close-btn')!.addEventListener('click', () => {
      this.goalDismissed = true;
      document.getElementById('goal-pill')!.classList.add('hidden');
    });

    // Save JSON import
    const importInput = document.getElementById('save-import-input') as HTMLInputElement;
    importInput.addEventListener('change', async () => {
      const file = importInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const sim = Simulation.load(text);
        sim.manual_rollout = true;
        const np = sim.north_pole ?? null;
        delete sim.north_pole;
        this.season = new NorthPoleSeason(sim, np);
        this.selectedDifficulty = this.season.difficulty;
        this.speed = 0;
        this.saveCampaign(true);
        this.world.resetViews();
        this.ui.close();
        this.tell(t('notices.imported'));
        this.updateHud();
      } catch {
        this.tell(t('notices.importFailed'));
      }
    });

    this.syncTiltShiftBtn();
  }

  private openBuildNext(): void {
    for (let i = 0; i < 8; i++) {
      if (i >= this.sim.gpus.length || this.sim.gpus[i].status === 'EMPTY') {
        this.ui.open('build', i, 'player');
        return;
      }
    }
    this.tell(t('notices.allEightBuilt'));
    this.ui.open('assign', null, 'player');
  }

  private cycleWalls(): void {
    this.wallMode = WALL_MODES[(WALL_MODES.indexOf(this.wallMode) + 1) % WALL_MODES.length];
    const locMode = this.localizedWallMode(this.wallMode);
    document.getElementById('btn-walls')!.textContent = t('hud.walls', { mode: locMode });
    this.tell(t('notices.wallsChanged', { mode: locMode }));
  }

  private cycleTilt(): void {
    this.targetElevation = this.targetElevation === 42 ? 58 : this.targetElevation === 58 ? 30 : 42;
    document.getElementById('btn-tilt')!.textContent = t('hud.tilt', { deg: this.targetElevation });
  }

  private syncTiltShiftBtn(): void {
    const btn = document.getElementById('btn-tilt-shift')!;
    btn.textContent = this.tiltShift.enabled ? t('hud.tiltShiftOn') : t('hud.tiltShiftOff');
    btn.classList.toggle('sel', this.tiltShift.enabled);
  }

  private toggleTiltShift(): void {
    this.tiltShift.enabled = glossary.setTiltShift(!this.tiltShift.enabled);
    this.syncTiltShiftBtn();
    this.tell(this.tiltShift.enabled ? t('notices.tiltShiftOn') : t('notices.tiltShiftOff'));
  }

  /** Converts a screen pixel delta into exact ground-plane world translation matching orthographic projection. */
  private screenDeltaToWorld(dxPx: number, dyPx: number, filmVal: number): THREE.Vector3 {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const aspect = w / h;
    const hRad = (this.heading * Math.PI) / 180;
    const eRad = (this.elevation * Math.PI) / 180;
    const right = new THREE.Vector3(Math.cos(hRad), Math.sin(hRad), 0);
    const fwd = new THREE.Vector3(-Math.sin(hRad), Math.cos(hRad), 0);
    const worldPerPxX = filmVal / w;
    const worldPerPxY = filmVal / aspect / h / Math.max(0.35, Math.sin(eRad));
    return new THREE.Vector3()
      .addScaledVector(right, -dxPx * worldPerPxX)
      .addScaledVector(fwd, dyPx * worldPerPxY);
  }

  private clampTargetFocus(): void {
    this.targetFocus.x = clamp(this.targetFocus.x, -95, 95);
    this.targetFocus.y = clamp(this.targetFocus.y, -68, 72);
  }

  private spawnTapRipple(clientX: number, clientY: number, isHit: boolean): void {
    const layer = document.getElementById('tap-ripple-layer');
    if (!layer) return;
    const ring = document.createElement('div');
    ring.className = isHit ? 'tap-ripple' : 'tap-ripple miss';
    ring.style.left = `${clientX}px`;
    ring.style.top = `${clientY}px`;
    layer.appendChild(ring);
    window.setTimeout(() => ring.remove(), 360);
  }

  private initPinchFromPointers(): void {
    const pts = Array.from(this.activePointers.values());
    if (pts.length < 2) {
      this.pinchState = null;
      return;
    }
    const [a, b] = pts;
    this.pinchState = {
      dist: Math.max(10, Math.hypot(b.x - a.x, b.y - a.y)),
      angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI,
      midX: (a.x + b.x) * 0.5,
      midY: (a.y + b.y) * 0.5,
      twistAccum: 0,
      twistEngaged: false,
    };
  }

  private syncFullscreenBtn(): void {
    const docAny = document as Document & { webkitFullscreenElement?: Element | null };
    const isFs = Boolean(document.fullscreenElement || docAny.webkitFullscreenElement);
    const lbl = isFs ? t('hud.fullscreenExit') : t('hud.fullscreenEnter');
    const fsBtn = document.getElementById('btn-fullscreen');
    if (fsBtn) {
      fsBtn.textContent = lbl;
      fsBtn.classList.toggle('sel', isFs);
    }
    const camFsBtn = document.getElementById('btn-cam-fullscreen');
    if (camFsBtn) {
      camFsBtn.textContent = isFs ? '✕' : '⛶';
      camFsBtn.title = lbl;
      camFsBtn.setAttribute('aria-label', lbl);
      camFsBtn.classList.toggle('sel', isFs);
    }
  }

  private bindInput(): void {
    window.addEventListener('resize', () => this.onResize());
    window.addEventListener('orientationchange', () => {
      window.setTimeout(() => this.onResize(), 80);
    });

    // Hybrid device seamless input-modality switching (touchscreen laptops, iPads with trackpad)
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (TOUCH_SIM_PARAM) return;
        const nextMode = e.pointerType === 'touch' ? 'touch' : e.pointerType === 'mouse' ? 'mouse' : null;
        if (!nextMode) return;
        const wasTouch = this.isTouchMode();
        this.activeInputMode = nextMode;
        this.lastPointerWasTouch = nextMode === 'touch';
        if (this.isTouchMode() !== wasTouch) {
          this.syncViewportMode();
          this.updateHud();
        }
      },
      { capture: true, passive: true },
    );

    // Auto-pause & cleanly suspend audio when locking phone or switching tabs
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.audio.suspend();
        if (this.speed > 0 && !this.ui.isModal()) {
          this.autoPausedByHidden = true;
          this.setSpeed(0);
        }
      } else {
        this.audio.resume();
        if (this.autoPausedByHidden) {
          this.autoPausedByHidden = false;
          this.tell(this.isTouchMode() ? t('notices.autoPausedTouch') : t('notices.autoPausedDesktop'));
        }
      }
    });

    // Safe postMessage helper for /preview.html desktop simulated pinch/twist toolbar
    window.addEventListener('message', (e) => {
      if (e.origin !== window.location.origin) return;
      const d = e.data;
      if (!d || d.type !== 'sw-preview-cam') return;
      if (d.action === 'zoomIn') this.targetFilm = clamp(this.targetFilm * 0.78, 3.4, 260);
      else if (d.action === 'zoomOut') this.targetFilm = clamp(this.targetFilm * 1.28, 3.4, 260);
      else if (d.action === 'rotLeft') this.targetHeading -= 30;
      else if (d.action === 'rotRight') this.targetHeading += 30;
      else if (d.action === 'recenter') this.visitSite('player');
      else if (d.action === 'walls') this.cycleWalls();
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (this.ui.isModal()) return;
      this.audio.unlock();

      if (e.pointerType === 'touch') {
        this.activeInputMode = 'touch';
        this.lastPointerWasTouch = true;
        this.syncViewportMode();
      } else if (e.pointerType === 'mouse' && !TOUCH_SIM_PARAM) {
        this.activeInputMode = 'mouse';
        this.lastPointerWasTouch = false;
      }

      this.panVelocity.set(0, 0, 0);
      if (this.activePointers.size === 0) {
        this.gestureHadMultiTouch = false;
        this.gestureMaxDragPx = 0;
      }

      const pt: TrackedPointer = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        prevX: e.clientX,
        prevY: e.clientY,
        pointerType: e.pointerType,
      };
      this.activePointers.set(e.pointerId, pt);
      this.lastMoveMs = performance.now();
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic pointer events
      }

      if (this.activePointers.size >= 2) {
        this.gestureHadMultiTouch = true;
        this.initPinchFromPointers();
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.pointerNdc.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      this.pointerNdc.y = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;

      const tracked = this.activePointers.get(e.pointerId);
      if (!tracked) return;

      tracked.prevX = tracked.x;
      tracked.prevY = tracked.y;
      tracked.x = e.clientX;
      tracked.y = e.clientY;
      this.gestureMaxDragPx = Math.max(this.gestureMaxDragPx, Math.hypot(tracked.x - tracked.startX, tracked.y - tracked.startY));

      const nowMs = performance.now();
      const dtSec = Math.max(0.008, (nowMs - this.lastMoveMs) / 1000);
      this.lastMoveMs = nowMs;

      if (this.activePointers.size >= 2) {
        const pts = Array.from(this.activePointers.values());
        const [a, b] = pts;
        const dist = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y));
        const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
        const midX = (a.x + b.x) * 0.5;
        const midY = (a.y + b.y) * 0.5;

        if (!this.pinchState) {
          this.initPinchFromPointers();
          return;
        }

        // 1) Pinch-anchored zoom (world point under midpoint stays anchored!)
        const oldFilm = this.targetFilm;
        const newFilm = clamp(oldFilm * (this.pinchState.dist / dist), 3.4, 260);
        const midDxFromCenter = midX - (rect.left + rect.width * 0.5);
        const midDyFromCenter = midY - (rect.top + rect.height * 0.5);
        if (Math.abs(newFilm - oldFilm) > 1e-4) {
          const anchorShift = this.screenDeltaToWorld(midDxFromCenter, midDyFromCenter, newFilm - oldFilm);
          this.targetFocus.add(anchorShift);
          this.targetFilm = newFilm;
        }

        // 2) Simultaneous 2-finger pan
        const panShift = this.screenDeltaToWorld(midX - this.pinchState.midX, midY - this.pinchState.midY, this.targetFilm);
        this.targetFocus.add(panShift);
        this.clampTargetFocus();

        // 3) 2-finger twist rotation (with gentle deadzone so clean pinches stay steady)
        const dAng = wrapAngleDeg(angle - this.pinchState.angle);
        this.pinchState.twistAccum += dAng;
        if (!this.pinchState.twistEngaged && Math.abs(this.pinchState.twistAccum) >= 5.5) {
          this.pinchState.twistEngaged = true;
        }
        if (this.pinchState.twistEngaged) {
          this.targetHeading += dAng;
        }

        this.pinchState.dist = dist;
        this.pinchState.angle = angle;
        this.pinchState.midX = midX;
        this.pinchState.midY = midY;
        this.panVelocity.set(0, 0, 0);
        return;
      }

      // Single-finger / mouse pan with smooth momentum tracking
      const dx = tracked.x - tracked.prevX;
      const dy = tracked.y - tracked.prevY;
      if (dx !== 0 || dy !== 0) {
        const delta = this.screenDeltaToWorld(dx, dy, this.film);
        this.targetFocus.add(delta);
        this.clampTargetFocus();
        if (tracked.pointerType === 'touch' || TOUCH_SIM_PARAM) {
          const instVel = delta.clone().divideScalar(dtSec);
          this.panVelocity.lerp(instVel, 0.35);
        }
      }
    });

    const handlePointerEnd = (e: PointerEvent, cancelled: boolean) => {
      const tracked = this.activePointers.get(e.pointerId);
      if (!tracked) return;
      this.activePointers.delete(e.pointerId);

      if (this.activePointers.size < 2) {
        this.pinchState = null;
      }

      if (!cancelled && this.activePointers.size === 0 && !this.gestureHadMultiTouch) {
        const isTouchTap = tracked.pointerType === 'touch' || TOUCH_SIM_PARAM;
        const tapSlop = isTouchTap ? 14 : 6;
        if (this.gestureMaxDragPx < tapSlop) {
          this.panVelocity.set(0, 0, 0);
          const hit = this.pickAtClient(e.clientX, e.clientY, isTouchTap);
          if (isTouchTap) this.spawnTapRipple(e.clientX, e.clientY, Boolean(hit));
          if (hit) {
            if (isTouchTap && hit.kind === 'stoke') {
              const tip = document.getElementById('hover-tooltip')!;
              tip.textContent = this.world.resolvePickHelp(hit);
              tip.classList.remove('hidden');
              this.touchTooltipUntil = performance.now() / 1000 + 1.8;
            }
            this.handlePick(hit);
          }
        }
      } else if (this.activePointers.size === 1) {
        // Re-anchor remaining finger so lifting 1 finger from a pinch doesn't jump
        const rem = Array.from(this.activePointers.values())[0];
        rem.prevX = rem.x;
        rem.prevY = rem.y;
        this.panVelocity.set(0, 0, 0);
      }
    };

    this.canvas.addEventListener('pointerup', (e) => handlePointerEnd(e, false));
    this.canvas.addEventListener('pointercancel', (e) => handlePointerEnd(e, true));

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (this.ui.isModal()) return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? 0.88 : 1.13;
        this.targetFilm = clamp(this.targetFilm * factor, 3.4, 260);
      },
      { passive: false },
    );

    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      this.audio.unlock();
      const k = e.key.toLowerCase();
      this.keys.add(k);

      if (k === 'escape') {
        this.ui.close();
      } else if (k === ' ') {
        e.preventDefault();
        if (!this.ui.isModal()) {
          this.setSpeed(this.speed === 0 ? this.lastNonZeroSpeed : 0);
        }
      } else if (k === '1') {
        this.setSpeed(1);
      } else if (k === '2') {
        this.setSpeed(2);
      } else if (k === '3') {
        this.setSpeed(4);
      } else if (k === 'q') this.targetHeading -= 15;
      else if (k === 'e') this.targetHeading += 15;
      else if (k === 'v') this.cycleWalls();
      else if (k === 't') this.cycleTilt();
      else if (k === 'u') {
        this.underground = !this.underground;
        this.tell(this.underground ? t('notices.undergroundOn') : t('notices.undergroundOff'));
      } else if (k === 'b') this.openBuildNext();
      else if (k === 'r') this.ui.open('research');
      else if (k === 'p' || k === 'm') this.ui.open('assign');
      else if (k === 'c') this.ui.open('charts', null, this.activeSite === 'vixen' || this.activeSite === 'snowglobe' ? this.activeSite : 'player');
      else if (k === 'l') this.ui.open('season');
      else if (k === 'h') this.ui.open('guide');
      else if (k === 'x') {
        this.toggleMute();
      } else if (k === 'home') this.overview();
      else if (k === 'tab') {
        e.preventDefault();
        const [nameKey, pos, film] = this.tours[this.tourIndex++ % this.tours.length];
        const sk: SiteKey = this.activeSite === 'vixen' || this.activeSite === 'snowglobe' ? this.activeSite : 'player';
        const [ox, oy, oz] = SITES[sk].offset;
        this.targetFocus.set(pos[0] + ox, pos[1] + oy, pos[2] + oz);
        this.targetFilm = film;
        this.ui.close();
        this.tell(t(nameKey));
      } else if (e.key === 'F1') {
        e.preventDefault();
        this.visitSite('player');
      } else if (e.key === 'F2') {
        e.preventDefault();
        this.visitSite('vixen');
      } else if (e.key === 'F3') {
        e.preventDefault();
        this.visitSite('snowglobe');
      } else if (e.key === 'F4') {
        e.preventDefault();
        this.visitSite('santa');
      } else if (e.key === 'F5') {
        e.preventDefault();
        this.saveCampaign();
      } else if (e.key === 'F9') {
        e.preventDefault();
        this.loadCampaign();
      } else if (e.key === 'F7') {
        e.preventDefault();
        this.fpsOn = !this.fpsOn;
        document.getElementById('fps-meter')!.classList.toggle('hidden', !this.fpsOn);
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.key.toLowerCase());
    });
  }

  private raycastNdc(ndc: THREE.Vector2, promotePressSubparts: boolean): PickAction | null {
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.world.pickables, false);
    let fallback: PickAction | null = null;
    for (const h of hits) {
      let cur: THREE.Object3D | null = h.object;
      let vis = true;
      let inScene = false;
      while (cur) {
        if (!cur.visible) {
          vis = false;
          break;
        }
        if (cur === this.scene) inScene = true;
        cur = cur.parent;
      }
      if (!vis || !inScene) continue;
      const act = this.world.pickMap.get(h.object);
      if (!act) continue;

      // Smart Zoom-Aware Touch Picking:
      // At normal workshop zoom (film > 18), promote tiny press sub-parts (56 tiles, knob, disk, dock)
      // to open the Press Drawer cleanly (which has the interactive Slot Grid inside!).
      // Zoomed in close (film <= 18), allow direct 3D tapping of individual Cabinet Slots & knobs!
      if (promotePressSubparts && ['tile', 'tray', 'disk', 'inspect'].includes(act.kind)) {
        const gpuId = Array.isArray(act.data) ? Number(act.data[0]) : Number(act.data ?? 0);
        return { siteKey: act.siteKey, kind: 'press', data: gpuId, help: act.help };
      }

      if (act.kind === 'press') {
        if (!fallback) fallback = act;
        continue;
      }
      return act;
    }
    return fallback;
  }

  private pickAtClient(clientX: number, clientY: number, isTouch: boolean): PickAction | null {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const promoteSubparts = isTouch && this.film > 18;
    const toNdc = (cx: number, cy: number) =>
      new THREE.Vector2(((cx - rect.left) / w) * 2 - 1, -((cy - rect.top) / h) * 2 + 1);

    const direct = this.raycastNdc(toNdc(clientX, clientY), promoteSubparts);
    if (direct || !isTouch) return direct;

    // Forgiving screen-space touch hit-assist (2 concentric 8-point rings: 14px & 26px)
    let best: PickAction | null = null;
    let bestScore = -1;
    for (const radius of [14, 26]) {
      for (let i = 0; i < 8; i++) {
        const ang = (i * Math.PI) / 4;
        const cand = this.raycastNdc(toNdc(clientX + Math.cos(ang) * radius, clientY + Math.sin(ang) * radius), promoteSubparts);
        if (!cand) continue;
        const score = (TOUCH_PICK_PRIORITY[cand.kind] ?? 1) * 10 - (radius > 15 ? 3 : 0);
        if (score > bestScore) {
          bestScore = score;
          best = cand;
        }
      }
      if (best) return best;
    }
    return best;
  }

  private pickWorld(): PickAction | null {
    return this.raycastNdc(this.pointerNdc, false);
  }

  private handlePick(act: PickAction): void {
    this.playClick();
    if (act.kind === 'stoke') {
      this.world.stokeFire(String(act.data ?? ''));
      this.tell(t('notices.stoked'));
      return;
    }
    if (act.siteKey === 'santa' || act.kind === 'season') {
      this.ui.open('season');
      return;
    }
    const site: SiteKey = act.siteKey;
    this.activeSite = site;
    const panelMap: Record<string, any> = {
      press: 'press',
      inspect: 'press',
      disk: 'press',
      tray: 'press',
      tile: 'tile',
      build: 'build',
      research: 'research',
      deploy: 'assign',
      master: 'master',
      router: 'router',
      cutter: 'cutter',
      buy_cutter: 'cutter',
      charts: 'charts',
      customer: 'order',
      wrapping: 'wrapping',
    };
    const pk = panelMap[act.kind];
    if (pk) this.ui.open(pk, act.data, site);
  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.syncViewportMode();
    this.renderer.setSize(w, h, false);
    const pr = this.renderer.getPixelRatio();
    this.tiltShift.resize(w * pr, h * pr);
  }

  private updateCamera(dt: number): void {
    // Smooth momentum inertia glide after 1-finger flick release
    if (this.activePointers.size === 0 && this.panVelocity.lengthSq() > 0.04) {
      this.targetFocus.addScaledVector(this.panVelocity, dt);
      this.clampTargetFocus();
      this.panVelocity.multiplyScalar(Math.exp(-dt * 7.5));
      if (this.panVelocity.lengthSq() <= 0.04) this.panVelocity.set(0, 0, 0);
    }

    const blend = 1 - Math.exp(-dt * 9);
    this.focus.lerp(this.targetFocus, blend);
    this.film = lerp(this.film, this.targetFilm, blend);
    this.heading = lerp(this.heading, this.targetHeading, blend);
    this.elevation = lerp(this.elevation, this.targetElevation, blend);

    const aspect = Math.max(0.1, window.innerWidth / Math.max(1, window.innerHeight));
    const halfW = this.film * 0.5;
    const halfH = halfW / aspect;
    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.updateProjectionMatrix();

    const h = (this.heading * Math.PI) / 180;
    const e = (this.elevation * Math.PI) / 180;
    const dir = new THREE.Vector3(Math.sin(h) * Math.cos(e), -Math.cos(h) * Math.cos(e), Math.sin(e));
    this.camera.position.copy(this.focus).addScaledVector(dir, 180);
    this.camera.lookAt(this.focus);

    this.sun.aim(this.focus, this.film, this.elevation, aspect, dir, this.stormMood, this.effectiveQuality !== 'low');
  }

  private updateHud(): void {
    const s = this.sim;
    const stats = {
      player: this.season.stats('player'),
      vixen: this.season.stats('vixen'),
      snowglobe: this.season.stats('snowglobe'),
    };
    document.getElementById('hud-cash')!.textContent = fmtNum(Math.floor(s.cash / 10000));
    document.getElementById('hud-days')!.textContent = this.season.finished
      ? t('units.daysDone')
      : t('units.daysShort', { n: this.season.days_left });

    const viewKey: SiteKey = this.activeSite === 'vixen' || this.activeSite === 'snowglobe' ? this.activeSite : 'player';
    const titleEl = document.getElementById('hud-title')!;
    const subEl = document.getElementById('hud-subtitle')!;
    const siteDisp =
      this.activeSite === 'santa'
        ? t('sites.santaYard')
        : viewKey === 'player'
          ? this.workshopName()
          : SITES[viewKey].name;
    titleEl.textContent = siteDisp.toUpperCase();
    const vst = stats[viewKey];
    subEl.textContent = t('hud.subtitle', {
      delivered: fmtNum(vst.delivered),
      score: fmtNum(Math.round(vst.score)),
    });

    // In compact landscape HUD, show active site name right on the Map & View pill!
    const navToggle = document.getElementById('btn-nav-toggle');
    if (navToggle) {
      navToggle.textContent = document.documentElement.classList.contains('compact-hud')
        ? `${siteDisp} ▾`
        : t('hud.mapView');
    }

    // Desktop speed buttons
    document.querySelectorAll<HTMLButtonElement>('.spd-btn').forEach((b) => {
      const spd = Number(b.dataset.speed);
      const act = (spd === 0 && this.speed === 0) || (spd > 0 && Math.abs(this.speed - spd) < 0.01);
      b.classList.toggle('sel', act);
    });

    // Compact handheld pause + speed cycle buttons
    const tp = document.getElementById('btn-touch-pause');
    const ts = document.getElementById('btn-touch-speed');
    if (tp) {
      tp.textContent = this.speed === 0 ? '▶' : 'II';
      tp.classList.toggle('sel', this.speed === 0);
    }
    if (ts) {
      const dispSpd = this.speed > 0 ? this.speed : this.lastNonZeroSpeed;
      ts.textContent = `${dispSpd}×`;
      ts.classList.toggle('sel', this.speed > 0);
    }

    // 3-Sled Race Ribbon
    const topScore = Math.max(100, stats.player.score * 1.08, stats.vixen.score * 1.08, stats.snowglobe.score * 1.08);
    const setPin = (id: string, sc: number) => {
      const pct = clamp(sc / topScore, 0, 1) * 100;
      document.getElementById(id)!.style.left = `${pct}%`;
      return pct;
    };
    const pPct = {
      player: setPin('pin-player', stats.player.score),
      vixen: setPin('pin-vixen', stats.vixen.score),
      snowglobe: setPin('pin-snowglobe', stats.snowglobe.score),
    };
    const lead: SiteKey = (['player', 'vixen', 'snowglobe'] as SiteKey[]).reduce((a, b) =>
      stats[b].score > stats[a].score ? b : a,
    );
    const crown = document.getElementById('race-crown')!;
    if (stats[lead].score > 0.1) {
      crown.classList.remove('hidden');
      crown.style.left = `${pPct[lead]}%`;
    } else {
      crown.classList.add('hidden');
    }

    // Alert pills
    const dCfg = C.demand;
    const cycT = ((s.now % dCfg.stormCycle) + dCfg.stormCycle) % dCfg.stormCycle;
    const rushSoon = !s.is_storm && s.completed >= dCfg.gates[2] && cycT >= dCfg.stormStart - 12 && cycT < dCfg.stormStart;
    const stormPill = document.getElementById('pill-storm')!;
    if (s.is_storm) {
      document.getElementById('pill-storm-txt')!.textContent = t('hud.stormNow');
      stormPill.classList.remove('hidden');
    } else if (rushSoon) {
      document.getElementById('pill-storm-txt')!.textContent = t('hud.stormSoon', { s: Math.max(1, Math.ceil(dCfg.stormStart - cycT)) });
      stormPill.classList.remove('hidden');
    } else {
      stormPill.classList.add('hidden');
    }

    const rep = s.gpus.find((g) => g.status === 'REPAIRING');
    const repPill = document.getElementById('pill-repair')!;
    if (rep) {
      this.repairingRoom = rep.id;
      document.getElementById('pill-repair-txt')!.textContent = t('hud.repairBadge', { r: rep.id + 1 });
      repPill.classList.remove('hidden');
    } else {
      this.repairingRoom = null;
      repPill.classList.add('hidden');
    }

    const roPill = document.getElementById('pill-rollout')!;
    if (s.rollout) {
      const fn = glossary.researchName(s.rollout.feature).slice(0, 14);
      document.getElementById('pill-rollout-txt')!.textContent =
        s.rollout.stage === 'soaking'
          ? t('hud.rolloutSoak', { name: fn, s: Math.max(0, Math.ceil(s.rollout.end - s.now)) })
          : t('hud.rolloutProg', { name: fn, done: s.rollout.done_gids, total: s.rollout.total_gids });
      roPill.classList.remove('hidden');
    } else if (s.pending_rollouts.length > 0) {
      document.getElementById('pill-rollout-txt')!.textContent = t('hud.diskReady', {
        name: glossary.researchName(s.pending_rollouts[0]).slice(0, 16),
      });
      roPill.classList.remove('hidden');
    } else {
      roPill.classList.add('hidden');
    }

    document.getElementById('dock-rollout-dot')!.classList.toggle('hidden', s.pending_rollouts.length === 0);

    // Early-game Next-Goal Pill (uses touch wording in Touch UI mode!)
    const gpusBuilt = s.gpus.filter((g) => g.status !== 'EMPTY').length;
    const goalEl = document.getElementById('goal-pill')!;
    const touchUi = this.isTouchMode();
    if (!this.goalDismissed && gpusBuilt < 4) {
      let text = '';
      if (s.pending_rollouts.length > 0) {
        text = touchUi ? t('hud.goalRolloutTouch') : t('hud.goalRollout');
        this.goalAction = ['research', null];
      } else if (gpusBuilt < 2) {
        text = touchUi
          ? t('hud.goalSecondPressTouch', { price: C.hardware.A100.price })
          : t('hud.goalSecondPress', { price: C.hardware.A100.price });
        this.goalAction = ['build', null];
      } else if (!s.researched.includes('tray')) {
        text = touchUi
          ? t('hud.goalResearchTouch', { name: glossary.researchName('tray') })
          : t('hud.goalResearch', { name: glossary.researchName('tray') });
        this.goalAction = ['research', null];
      } else if (!s.researched.includes('continuous')) {
        text = touchUi
          ? t('hud.goalResearchTouch', { name: glossary.researchName('continuous') })
          : t('hud.goalResearch', { name: glossary.researchName('continuous') });
        this.goalAction = ['research', null];
      } else if (!s.masters.includes('medium')) {
        text = touchUi
          ? t('hud.goalUnlockModelTouch', { name: glossary.modelName('medium'), price: C.models.medium.price })
          : t('hud.goalUnlockModel', { name: glossary.modelName('medium'), price: C.models.medium.price });
        this.goalAction = ['master', 'medium'];
      }
      if (text) {
        document.getElementById('goal-action-btn')!.textContent = text;
        goalEl.classList.remove('hidden');
      } else {
        goalEl.classList.add('hidden');
      }
    } else {
      goalEl.classList.add('hidden');
    }
  }

  async start(): Promise<void> {
    const bar = document.getElementById('loading-bar-fill')!;
    const status = document.getElementById('loading-status')!;
    bar.style.width = '35%';
    status.textContent = t('meta.loadingAssets');

    await this.world.load(this.workshopName());

    bar.style.width = '100%';
    status.textContent = t('meta.loadingReady');
    setTimeout(() => {
      document.getElementById('loading-overlay')!.classList.add('hidden');
    }, 180);

    this.updateCamera(1);
    this.updateHud();
    this.ui.open('start');

    this.lastFrameMs = performance.now();
    requestAnimationFrame((ts) => this.loop(ts));
  }

  private loop(nowMs: number): void {
    requestAnimationFrame((ts) => this.loop(ts));

    if (this.fpsCap > 0) {
      const minInterval = 1000 / this.fpsCap;
      if (nowMs - this.lastRenderedMs < minInterval - 1.2) return;
    }
    this.lastRenderedMs = nowMs;

    const rawDtMs = Math.max(1, nowMs - this.lastFrameMs);
    this.lastFrameMs = nowMs;
    const dt = Math.min(0.25, rawDtMs / 1000);
    const nowSec = nowMs / 1000;

    if (rawDtMs < 180) this.smoothFrameMs = lerp(this.smoothFrameMs, rawDtMs, 0.05);
    if (this.qualityPreset === 'auto' && !this.ui.isModal() && nowSec > 8.0) {
      this.autoCheckAccum += dt;
      if (this.autoCheckAccum >= 6.0) {
        this.autoCheckAccum = 0;
        if (this.smoothFrameMs > 44 && this.effectiveQuality === 'high') {
          this.effectiveQuality = 'medium';
          this.applyQualityPreset();
        } else if (this.smoothFrameMs > 58 && this.effectiveQuality === 'medium') {
          this.effectiveQuality = 'low';
          this.applyQualityPreset();
        }
      }
    }

    const endedBefore = this.season.finished;
    if (this.speed > 0) {
      if (endedBefore) this.season.advanceOvertime(dt * this.speed);
      else this.season.advance(dt * this.speed);
    }
    if (this.season.finished && !endedBefore) {
      if (this.speed > 1) this.speed = 1;
      this.audio.play('victory', nowSec);
      if (!this.seasonRecorded) {
        leaderboard.recordRun(this.season, this.workshopName());
        this.seasonRecorded = true;
      }
      this.ui.open('ending');
      this.tell(t('notices.christmasMorning'));
    }

    this.stormMood += ((this.sim.is_storm ? 1 : 0) - this.stormMood) * Math.min(1, dt * 2.4);
    if (!this.ui.isModal()) {
      const mx = Number(this.keys.has('d') || this.keys.has('arrowright')) - Number(this.keys.has('a') || this.keys.has('arrowleft'));
      const my = Number(this.keys.has('w') || this.keys.has('arrowup')) - Number(this.keys.has('s') || this.keys.has('arrowdown'));
      if (mx !== 0 || my !== 0) {
        this.panVelocity.set(0, 0, 0);
        const h = (this.heading * Math.PI) / 180;
        const right = new THREE.Vector3(Math.cos(h), Math.sin(h), 0);
        const fwd = new THREE.Vector3(-Math.sin(h), Math.cos(h), 0);
        const step = dt * this.film * 0.4;
        this.targetFocus.addScaledVector(right, mx * step).addScaledVector(fwd, my * step);
        this.clampTargetFocus();
      }
    }

    this.updateCamera(dt);
    this.world.update(
      this.season,
      this.focus,
      this.film,
      this.heading,
      this.camera,
      this.wallMode,
      this.stormMood,
      this.underground,
      this.effectiveQuality === 'low',
      dt,
      nowSec,
    );

    const aspect = Math.max(0.1, window.innerWidth / Math.max(1, window.innerHeight));
    this.tiltShift.render(
      this.renderer,
      this.scene,
      this.camera,
      this.film,
      this.elevation,
      aspect,
      this.effectiveQuality !== 'low',
    );

    this.audio.syncSim(this.sim, nowSec);
    this.ui.update(nowSec);

    for (const entry of this.sim.log) {
      if (entry.at > this.lastToastAt) {
        this.lastToastAt = entry.at;
        if (['milestone', 'victory', 'rollout', 'fault', 'research'].includes(entry.kind)) {
          const tb = document.getElementById('toast-bar')!;
          tb.textContent = entry.text;
          tb.classList.remove('hidden');
          this.toastUntil = nowSec + 5.5;
        }
      }
    }
    if (nowSec > this.toastUntil) document.getElementById('toast-bar')!.classList.add('hidden');
    if (nowSec > this.noticeUntil) document.getElementById('notice-bar')!.classList.add('hidden');

    // Hover tooltip: mouse pointer hovers continuously; touch shows brief tap confirmation then hides cleanly
    const tip = document.getElementById('hover-tooltip')!;
    if (this.lastPointerWasTouch) {
      if (nowSec > this.touchTooltipUntil) tip.classList.add('hidden');
    } else if (!this.ui.isModal() && this.activePointers.size === 0 && nowSec - this.lastPickTime > 0.08) {
      this.lastPickTime = nowSec;
      this.hoveredAction = this.pickWorld();
      if (this.hoveredAction) {
        tip.textContent = this.world.resolvePickHelp(this.hoveredAction);
        tip.classList.remove('hidden');
      } else {
        tip.classList.add('hidden');
      }
    }

    if (nowSec - this.lastHudUpdate > 0.25) {
      this.lastHudUpdate = nowSec;
      this.updateHud();
      if (this.fpsOn) {
        const fps = Math.round(1000 / Math.max(1, this.smoothFrameMs));
        document.getElementById('fps-meter')!.textContent =
          `${fps} FPS · ${this.smoothFrameMs.toFixed(1)}ms · ${this.tiltShift.lastSceneDraws} draws · ${(this.tiltShift.lastSceneTris / 1000).toFixed(0)}k tris`;
      }
    }

    if (this.sim.now - this.lastAutoSave >= 30) {
      this.saveCampaign(true);
      this.lastAutoSave = this.sim.now;
    }
  }
}

const app = new WorkshopWebApp();
app.start().catch((err) => {
  console.error(err);
  const st = document.getElementById('loading-status');
  if (st) st.textContent = t('meta.loadingFailed', { err: err?.message ?? String(err) });
});
