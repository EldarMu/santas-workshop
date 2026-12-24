/**
 * Santa's Workshop — Standalone WebGL2 / Three.js Entry Point.
 * Wires deterministic simulation, NorthPoleWorld 3D scene, SunRig shadows,
 * 3D orthographic tilt-shift, Web Audio, localStorage persistence, quality scaling,
 * and Victorian HTML/CSS UI into one responsive 60fps loop.
 */
import * as THREE from 'three';
import { WorkshopAudio } from './audio';
import * as glossary from './sim/glossary';
import * as leaderboard from './sim/leaderboard';
import { NorthPoleSeason, SITES } from './sim/season';
import { C, Simulation } from './sim/simulation';
import type { DifficultyKey, SiteKey } from './sim/types';
import { WALL_MODES, type WallMode } from './render/building';
import { SunRig } from './render/lighting';
import { TiltShiftPipeline } from './render/tilt_shift';
import { NorthPoleWorld, type PickAction } from './render/world';
import { WorkshopUI, type UIHost } from './ui/panels';
import './ui/styles.css';

const SAVE_STORAGE_KEY = 'santas_workshop_save_v2';

function clamp(x: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, x));
}
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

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
  private film = 21.0;
  private targetFilm = 21.0;
  private heading = 34.0;
  private targetHeading = 34.0;
  private elevation = 42.0;
  private targetElevation = 42.0;
  private wallMode: WallMode = 'Cutaway';
  private underground = false;

  // Simulation playback state
  private speed = 0;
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
    ['The toy press', [4, -1, 1.2], 12],
    ['Letters become wish pieces', [-7.7, -0.8, 0.7], 14],
    ['Dispatch selects a working line', [-7, -5.5, 0.8], 13],
    ['Customers and their own sleds', [-18, -7, 0.7], 15],
    ['Wrapping and collection', [-8.5, -12.8, 0.7], 13],
    ['Research at the engineers’ bench', [17, 5.8, 1], 14],
    ['Prepare moulds and assign presses', [5, 5.7, 1], 14],
    ['The head elf’s ledger and charts', [-7.5, 5.8, 1], 13],
  ];

  // Input & Picking
  private keys = new Set<string>();
  private dragStart: { x: number; y: number; focus: THREE.Vector3 } | null = null;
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

    this.applyQualityPreset();
    this.initSimulation();
    this.bindHud();
    this.bindInput();
    this.onResize();
  }

  private get sim(): Simulation {
    return this.season.player;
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

  startFreshCampaign(startRunning: boolean, showGuide = false): void {
    const sim = new Simulation({ seed: 241226, physical_visits: true });
    sim.manual_rollout = true;
    this.season = new NorthPoleSeason(sim, null, 60, null, this.selectedDifficulty);
    this.speed = startRunning && !showGuide ? 1 : 0;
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
    this.tell(`New 90-day season (${this.selectedDifficulty}) started! Build your workshop to beat Vixen & Snowglobe.`);
    this.updateHud();
  }

  resumeSavedCampaign(): void {
    this.ui.close();
    this.speed = 1;
    this.audio.unlock();
    this.updateHud();
  }

  continueSandbox(): void {
    this.ui.close();
    this.speed = 1;
    this.updateHud();
  }

  setSpeed(speed: number): void {
    this.speed = speed;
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

  toggleMute(): void {
    this.audio.toggleMute();
    const volSlider = document.getElementById('vol-slider') as HTMLInputElement | null;
    if (volSlider) volSlider.value = String(this.audio.muted ? 0 : this.audio.musicVolume);
  }

  setMusicVolume(v: number): void {
    this.audio.setMusicVolume(v);
    const volSlider = document.getElementById('vol-slider') as HTMLInputElement | null;
    if (volSlider) volSlider.value = String(this.audio.muted ? 0 : this.audio.musicVolume);
  }

  visitSite(key: SiteKey | 'santa'): void {
    this.activeSite = key;
    this.ui.close();
    if (key === 'santa') {
      this.targetFocus.set(0, -39, 1);
      this.targetFilm = 25;
    } else {
      const [ox, oy, oz] = SITES[key].offset;
      this.targetFocus.set(ox - 1, oy - 3, oz + 0.7);
      this.targetFilm = 58;
    }
    this.targetHeading = 23;
  }

  overview(): void {
    this.activeSite = 'village';
    this.targetFocus.set(-6, 4, 0.5);
    this.targetFilm = 195;
    this.targetHeading = 8;
    this.ui.close();
  }

  transact(kind: string, data: Record<string, any> = {}): boolean {
    try {
      this.sim.command(kind, data);
      this.tell('The workshop has its instructions.');
      this.saveCampaign(true);
      return true;
    } catch (e: any) {
      this.tell(glossary.translateReason(e?.message ?? String(e)) ?? 'Cannot perform action.');
      return false;
    }
  }

  saveCampaign(quiet = false): void {
    try {
      this.sim.north_pole = this.season.pack();
      const serialized = this.sim.save();
      delete this.sim.north_pole;
      localStorage.setItem(SAVE_STORAGE_KEY, serialized);
      if (!quiet) this.tell('Workshop ledger saved to browser storage.');
    } catch {
      if (!quiet) this.tell('Could not write browser storage.');
    }
  }

  loadCampaign(): void {
    const loaded = this.tryLoadStoredSave();
    if (!loaded) {
      this.tell('There is no saved workshop ledger yet.');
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
    this.tell('Ledger restored paused. Press Space to resume.');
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
    this.tell('Exported workshop ledger JSON.');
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
    this.updateHud();
  }

  private applyQualityPreset(): void {
    const p = this.qualityPreset;
    if (p !== 'auto') this.effectiveQuality = p;
    const dprCap = this.effectiveQuality === 'high' ? 2.0 : this.effectiveQuality === 'medium' ? 1.5 : 1.0;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    this.sun.setShadowQuality(this.effectiveQuality === 'high' ? 2048 : this.effectiveQuality === 'medium' ? 1024 : 0);
    const qBtn = document.getElementById('btn-quality');
    if (qBtn) {
      const label = p === 'auto' ? `Auto (${this.effectiveQuality})` : p[0].toUpperCase() + p.slice(1);
      qBtn.textContent = `Graphics: ${label}`;
    }
    this.onResize();
  }

  private bindHud(): void {
    const navToggle = document.getElementById('btn-nav-toggle')!;
    const navMenu = document.getElementById('nav-dropdown')!;
    const navName = document.getElementById('nav-player-name')!;
    navName.textContent = this.workshopName();

    navToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      this.playClick();
      navMenu.classList.toggle('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!navMenu.contains(e.target as Node) && e.target !== navToggle) navMenu.classList.add('hidden');
    });

    navMenu.querySelectorAll<HTMLButtonElement>('[data-nav]').forEach((b) => {
      b.addEventListener('click', () => {
        this.playClick();
        navMenu.classList.add('hidden');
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
    const syncFpsBtn = () => {
      fpsBtn.textContent = `FPS Limit: ${this.fpsCap === 0 ? 'Auto' : this.fpsCap + ' FPS'}`;
    };
    syncFpsBtn();
    fpsBtn.addEventListener('click', () => {
      this.playClick();
      const order: glossary.FpsCapOption[] = [0, 60, 30];
      this.fpsCap = glossary.setFpsCap(order[(order.indexOf(this.fpsCap) + 1) % order.length]);
      syncFpsBtn();
    });

    document.getElementById('race-ribbon')!.addEventListener('click', () => {
      this.playClick();
      this.ui.open('season');
    });

    document.querySelectorAll<HTMLButtonElement>('.spd-btn').forEach((b) => {
      b.addEventListener('click', () => {
        this.playClick();
        this.speed = Number(b.dataset.speed);
        this.updateHud();
      });
    });

    const muteBtn = document.getElementById('btn-mute')!;
    const volSlider = document.getElementById('vol-slider') as HTMLInputElement;
    volSlider.value = String(this.audio.musicVolume);
    const syncAudioDom = () => {
      muteBtn.textContent = this.audio.muted || this.audio.musicVolume <= 0.001 ? '🔇' : '🔊';
      volSlider.value = String(this.audio.muted ? 0 : this.audio.musicVolume);
    };
    syncAudioDom();
    muteBtn.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.toggleMute();
      syncAudioDom();
    });
    volSlider.addEventListener('input', () => {
      this.audio.unlock();
      this.audio.setMusicVolume(Number(volSlider.value));
      syncAudioDom();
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

    document.getElementById('pill-storm')!.addEventListener('click', () => {
      this.tell('2× Letter Rush! Children’s wish letters arrive twice as fast during snow squalls.');
    });
    document.getElementById('pill-repair')!.addEventListener('click', () => {
      if (this.repairingRoom !== null) {
        const [x, y] = C.ports[this.repairingRoom];
        this.activeSite = 'player';
        this.targetFocus.set(x + 5, -y - 1, 1.2);
        this.targetFilm = 14;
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
        this.tell('Imported save ledger (paused). Press Space to resume.');
        this.updateHud();
      } catch {
        this.tell('Invalid or incompatible save JSON file.');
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
    this.tell('All 8 press rooms are built! Click any press to upgrade it.');
    this.ui.open('assign', null, 'player');
  }

  private cycleWalls(): void {
    this.wallMode = WALL_MODES[(WALL_MODES.indexOf(this.wallMode) + 1) % WALL_MODES.length];
    document.getElementById('btn-walls')!.textContent = `V · Walls: ${this.wallMode}`;
    this.tell(`Walls: ${this.wallMode}`);
  }

  private cycleTilt(): void {
    this.targetElevation = this.targetElevation === 42 ? 58 : this.targetElevation === 58 ? 30 : 42;
    document.getElementById('btn-tilt')!.textContent = `T · Tilt: ${this.targetElevation}°`;
  }

  private syncTiltShiftBtn(): void {
    const btn = document.getElementById('btn-tilt-shift')!;
    btn.textContent = this.tiltShift.enabled ? '✓ Tilt-Shift' : '☐ Tilt-Shift';
    btn.classList.toggle('sel', this.tiltShift.enabled);
  }

  private toggleTiltShift(): void {
    this.tiltShift.enabled = glossary.setTiltShift(!this.tiltShift.enabled);
    this.syncTiltShiftBtn();
    this.tell(this.tiltShift.enabled ? 'Tilt-Shift ON (active at 30° & 42°)' : 'Tilt-Shift OFF');
  }

  private bindInput(): void {
    window.addEventListener('resize', () => this.onResize());

    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.ui.isModal()) return;
      this.audio.unlock();
      this.dragStart = { x: e.clientX, y: e.clientY, focus: this.targetFocus.clone() };
      this.canvas.setPointerCapture(e.pointerId);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      if (this.dragStart) {
        const dx = ((e.clientX - this.dragStart.x) / rect.width) * 2;
        const dy = -((e.clientY - this.dragStart.y) / rect.height) * 2;
        const h = (this.heading * Math.PI) / 180;
        const right = new THREE.Vector3(Math.cos(h), Math.sin(h), 0);
        const fwd = new THREE.Vector3(-Math.sin(h), Math.cos(h), 0);
        this.targetFocus
          .copy(this.dragStart.focus)
          .addScaledVector(right, -dx * this.film * 0.5)
          .addScaledVector(fwd, -dy * this.film * 0.65);
      }
    });

    this.canvas.addEventListener('pointerup', (e) => {
      if (!this.dragStart) return;
      const dist = Math.hypot(e.clientX - this.dragStart.x, e.clientY - this.dragStart.y);
      this.dragStart = null;
      if (dist < 6) {
        const hit = this.pickWorld();
        if (hit) this.handlePick(hit);
      }
    });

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
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      this.audio.unlock();
      const k = e.key.toLowerCase();
      this.keys.add(k);

      if (k === 'escape') {
        this.ui.close();
      } else if (k === ' ') {
        e.preventDefault();
        if (!this.ui.isModal()) {
          this.speed = this.speed === 0 ? 1 : 0;
          this.updateHud();
        }
      } else if (k === '1') {
        this.speed = 1;
        this.updateHud();
      } else if (k === '2') {
        this.speed = 2;
        this.updateHud();
      } else if (k === '3') {
        this.speed = 4;
        this.updateHud();
      } else if (k === 'q') this.targetHeading -= 15;
      else if (k === 'e') this.targetHeading += 15;
      else if (k === 'v') this.cycleWalls();
      else if (k === 't') this.cycleTilt();
      else if (k === 'u') {
        this.underground = !this.underground;
        this.tell(this.underground ? 'Underground view: rails & carriers visible.' : 'Underground view hidden.');
      } else if (k === 'b') this.openBuildNext();
      else if (k === 'r') this.ui.open('research');
      else if (k === 'p' || k === 'm') this.ui.open('assign');
      else if (k === 'c') this.ui.open('charts', null, this.activeSite === 'vixen' || this.activeSite === 'snowglobe' ? this.activeSite : 'player');
      else if (k === 'l') this.ui.open('season');
      else if (k === 'h') this.ui.open('guide');
      else if (k === 'x') {
        this.audio.toggleMute();
        document.getElementById('btn-mute')!.textContent = this.audio.muted ? '🔇' : '🔊';
      } else if (k === 'home') this.overview();
      else if (k === 'tab') {
        e.preventDefault();
        const [name, pos, film] = this.tours[this.tourIndex++ % this.tours.length];
        const sk: SiteKey = this.activeSite === 'vixen' || this.activeSite === 'snowglobe' ? this.activeSite : 'player';
        const [ox, oy, oz] = SITES[sk].offset;
        this.targetFocus.set(pos[0] + ox, pos[1] + oy, pos[2] + oz);
        this.targetFilm = film;
        this.ui.close();
        this.tell(name);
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

  private pickWorld(): PickAction | null {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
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
      // Fine mechanisms (cabinet tiles, knob, disk, copy dock) take priority over coarse press box
      if (act.kind === 'press') {
        if (!fallback) fallback = act;
        continue;
      }
      return act;
    }
    return fallback;
  }

  private handlePick(act: PickAction): void {
    this.playClick();
    if (act.kind === 'stoke') {
      this.world.stokeFire(String(act.data ?? ''));
      this.tell('Stoked the hearth fire!');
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
    this.renderer.setSize(w, h, false);
    const pr = this.renderer.getPixelRatio();
    this.tiltShift.resize(w * pr, h * pr);
  }

  private updateCamera(dt: number): void {
    const blend = 1 - Math.exp(-dt * 7);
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
    document.getElementById('hud-cash')!.textContent = Math.floor(s.cash / 10000).toLocaleString();
    document.getElementById('hud-days')!.textContent = this.season.finished ? 'DONE' : `${this.season.days_left}d`;

    const viewKey: SiteKey = this.activeSite === 'vixen' || this.activeSite === 'snowglobe' ? this.activeSite : 'player';
    const titleEl = document.getElementById('hud-title')!;
    const subEl = document.getElementById('hud-subtitle')!;
    titleEl.textContent =
      this.activeSite === 'santa'
        ? 'SANTA’S RECEIVING YARD'
        : viewKey === 'player'
          ? this.workshopName().toUpperCase()
          : SITES[viewKey].name.toUpperCase();
    const vst = stats[viewKey];
    subEl.textContent = `${vst.delivered.toLocaleString()} delivered · ${Math.round(vst.score).toLocaleString()} pts`;

    // Speed buttons
    document.querySelectorAll<HTMLButtonElement>('.spd-btn').forEach((b) => {
      const spd = Number(b.dataset.speed);
      const act = (spd === 0 && this.speed === 0) || (spd > 0 && Math.abs(this.speed - spd) < 0.01);
      b.classList.toggle('sel', act);
    });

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
      document.getElementById('pill-storm-txt')!.textContent = 'LETTER RUSH 2×!';
      stormPill.classList.remove('hidden');
    } else if (rushSoon) {
      document.getElementById('pill-storm-txt')!.textContent = `RUSH 2× IN ${Math.max(1, Math.ceil(dCfg.stormStart - cycT))}s`;
      stormPill.classList.remove('hidden');
    } else {
      stormPill.classList.add('hidden');
    }

    const rep = s.gpus.find((g) => g.status === 'REPAIRING');
    const repPill = document.getElementById('pill-repair')!;
    if (rep) {
      this.repairingRoom = rep.id;
      document.getElementById('pill-repair-txt')!.textContent = `Fix R${rep.id + 1}`;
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
          ? `Canary Soak: ${fn} (${Math.max(0, Math.ceil(s.rollout.end - s.now))}s)`
          : `Rollout: ${fn} (${s.rollout.done_gids}/${s.rollout.total_gids})`;
      roPill.classList.remove('hidden');
    } else if (s.pending_rollouts.length > 0) {
      document.getElementById('pill-rollout-txt')!.textContent = `Disk Ready: ${glossary.researchName(s.pending_rollouts[0]).slice(0, 16)} [R]`;
      roPill.classList.remove('hidden');
    } else {
      roPill.classList.add('hidden');
    }

    document.getElementById('dock-rollout-dot')!.classList.toggle('hidden', s.pending_rollouts.length === 0);

    // Early-game Next-Goal Pill
    const gpusBuilt = s.gpus.filter((g) => g.status !== 'EMPTY').length;
    const goalEl = document.getElementById('goal-pill')!;
    if (!this.goalDismissed && gpusBuilt < 4) {
      let text = '';
      if (s.pending_rollouts.length > 0) {
        text = 'Next: Roll out ready works disk (click or press R)';
        this.goalAction = ['research', null];
      } else if (gpusBuilt < 2) {
        text = `Next: Build a 2nd press (${C.hardware.A100.price} Bucks · click or press B)`;
        this.goalAction = ['build', null];
      } else if (!s.researched.includes('tray')) {
        text = `Next: Research ${glossary.researchName('tray')} (click or press R)`;
        this.goalAction = ['research', null];
      } else if (!s.researched.includes('continuous')) {
        text = `Next: Research ${glossary.researchName('continuous')} (click or press R)`;
        this.goalAction = ['research', null];
      } else if (!s.masters.includes('medium')) {
        text = `Next: Unlock ${glossary.modelName('medium')} (${C.models.medium.price} Bucks · click)`;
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
    status.textContent = 'Loading sculpted sleigh, reindeer & storybook elves…';

    await this.world.load(this.workshopName());

    bar.style.width = '100%';
    status.textContent = 'Ready!';
    setTimeout(() => {
      document.getElementById('loading-overlay')!.classList.add('hidden');
    }, 180);

    this.updateCamera(1);
    this.updateHud();
    this.ui.open('start');

    this.lastFrameMs = performance.now();
    requestAnimationFrame((t) => this.loop(t));
  }

  private loop(nowMs: number): void {
    requestAnimationFrame((t) => this.loop(t));

    // Optional FPS cap for battery / low-power laptops
    if (this.fpsCap > 0) {
      const minInterval = 1000 / this.fpsCap;
      if (nowMs - this.lastRenderedMs < minInterval - 1.2) return;
    }
    this.lastRenderedMs = nowMs;

    const rawDtMs = Math.max(1, nowMs - this.lastFrameMs);
    this.lastFrameMs = nowMs;
    const dt = Math.min(0.25, rawDtMs / 1000);
    const nowSec = nowMs / 1000;

    // Gentle auto hardware quality scaler (ignore startup/tab-switch hitches; only step down on sustained < 22 FPS)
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

    // Advance deterministic simulation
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
      this.tell('Christmas Morning! Official 90-day scores recorded — your workshop keeps humming in overtime.');
    }

    // Storm mood & keyboard panning
    this.stormMood += ((this.sim.is_storm ? 1 : 0) - this.stormMood) * Math.min(1, dt * 2.4);
    if (!this.ui.isModal()) {
      const mx = Number(this.keys.has('d') || this.keys.has('arrowright')) - Number(this.keys.has('a') || this.keys.has('arrowleft'));
      const my = Number(this.keys.has('w') || this.keys.has('arrowup')) - Number(this.keys.has('s') || this.keys.has('arrowdown'));
      if (mx !== 0 || my !== 0) {
        const h = (this.heading * Math.PI) / 180;
        const right = new THREE.Vector3(Math.cos(h), Math.sin(h), 0);
        const fwd = new THREE.Vector3(-Math.sin(h), Math.cos(h), 0);
        const step = dt * this.film * 0.4;
        this.targetFocus.addScaledVector(right, mx * step).addScaledVector(fwd, my * step);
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

    // Feed sim.log milestones/research/faults to toast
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

    // Throttled hover tooltip (12 Hz)
    if (!this.ui.isModal() && !this.dragStart && nowSec - this.lastPickTime > 0.08) {
      this.lastPickTime = nowSec;
      this.hoveredAction = this.pickWorld();
      const tip = document.getElementById('hover-tooltip')!;
      if (this.hoveredAction) {
        tip.textContent = this.hoveredAction.help;
        tip.classList.remove('hidden');
      } else {
        tip.classList.add('hidden');
      }
    }

    // Throttled HUD & FPS meter update (4 Hz)
    if (nowSec - this.lastHudUpdate > 0.25) {
      this.lastHudUpdate = nowSec;
      this.updateHud();
      if (this.fpsOn) {
        const fps = Math.round(1000 / Math.max(1, this.smoothFrameMs));
        document.getElementById('fps-meter')!.textContent =
          `${fps} FPS · ${this.smoothFrameMs.toFixed(1)}ms · ${this.tiltShift.lastSceneDraws} draws · ${(this.tiltShift.lastSceneTris / 1000).toFixed(0)}k tris`;
      }
    }

    // Autosave every 30 simulation seconds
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
  if (st) st.textContent = `Failed to load: ${err?.message ?? err}`;
});
