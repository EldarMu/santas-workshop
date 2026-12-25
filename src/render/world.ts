/**
 * Complete North Pole 3D world: 3 live factories, Santa's receiving yard,
 * delivery roads, village roof LODs, instanced snow & forest, live Canvas2D wall charts,
 * and unified raycast picking.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { fmtNum, getLanguage, t as tr } from '../i18n';
import * as glossary from '../sim/glossary';
import * as L from '../sim/layout';
import { courierRoute, SITES, type NorthPoleSeason, type SiteStats } from '../sim/season';
import { C, type Simulation } from '../sim/simulation';
import type { ModelKey, SiteKey } from '../sim/types';
import { Cutter, Hatch, Press, Wrapper, type RegisterPickFn } from './apparatus';
import { CutawayBuilding, type WallMode } from './building';
import { ElfFleet, type ElfArchetypeKey, type ElfClipName } from './elves';
import { cachedBoxGeom, cachedCylinderGeom, cachedLatheGeom, cachedSphereGeom, Factory, mergeStaticGroup, setHpr } from './geometry';
import { getStorybookMaterial, upgradeGltfMaterials } from './lighting';
import { SurfaceLogistics } from './logistics';
import { makeColor, resolveHex } from './palette';

export interface PickAction {
  siteKey: SiteKey | 'santa';
  kind: string;
  data: any;
  help: string;
}

export interface LoadedModels {
  santaSleigh: THREE.Group;
  santaYardDecor: THREE.Group;
  siteExtPlayer: THREE.Group;
  siteExtRival: THREE.Group;
  workshopInterior: THREE.Group;
  logisticsStatic: THREE.Group;
}

const BAYS: Record<SiteKey, number> = { player: 0, vixen: -4, snowglobe: 4 };

const _patienceSpriteMats: Partial<Record<'warn' | 'crit', THREE.SpriteMaterial>> = {};

/** Crisp emoji-like patience badges (concerned amber vs frustrated crimson) readable from any zoom! */
function getPatienceSpriteMaterial(kind: 'warn' | 'crit'): THREE.SpriteMaterial {
  if (_patienceSpriteMats[kind]) return _patienceSpriteMats[kind]!;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const cx = 64;
  const cy = 66;
  const r = 46;

  // Soft outer drop halo for legibility against bright gifts / wood floor
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r + 6, 0, Math.PI * 2);
  ctx.fillStyle = kind === 'crit' ? 'rgba(130, 12, 10, 0.36)' : 'rgba(90, 52, 8, 0.30)';
  ctx.fill();
  ctx.restore();

  // Main face disc with warm 3D radial shading
  const grad = ctx.createRadialGradient(cx - 14, cy - 18, 6, cx, cy, r);
  if (kind === 'warn') {
    grad.addColorStop(0, '#fff29c');
    grad.addColorStop(0.55, '#f6be34');
    grad.addColorStop(1, '#d48814');
  } else {
    grad.addColorStop(0, '#ff8668');
    grad.addColorStop(0.52, '#e33229');
    grad.addColorStop(1, '#9c1414');
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = kind === 'warn' ? '#4f2c08' : '#4a0909';
  ctx.stroke();

  // Subtle top glossy highlight
  ctx.beginPath();
  ctx.ellipse(cx - 10, cy - 26, 20, 9, -0.25, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.fill();

  const inkCol = kind === 'warn' ? '#3b2108' : '#330606';
  ctx.strokeStyle = inkCol;
  ctx.fillStyle = inkCol;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (kind === 'warn') {
    // Concerned / worried face: upturned outer brows (/ \), wide oval eyes with catchlights, worried frown, blue sweat drop
    ctx.lineWidth = 6.5;
    ctx.beginPath();
    ctx.moveTo(cx - 26, cy - 14);
    ctx.quadraticCurveTo(cx - 17, cy - 23, cx - 8, cy - 20);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx + 26, cy - 14);
    ctx.quadraticCurveTo(cx + 17, cy - 23, cx + 8, cy - 20);
    ctx.stroke();

    // Wide worried eyes
    for (const sx of [-16, 16]) {
      ctx.beginPath();
      ctx.ellipse(cx + sx, cy - 3, 6.2, 8.0, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cx + sx - 2, cy - 6, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = inkCol;
    }

    // Gently downturned concerned mouth
    ctx.lineWidth = 6.2;
    ctx.beginPath();
    ctx.arc(cx, cy + 31, 15, Math.PI * 1.18, Math.PI * 1.82);
    ctx.stroke();

    // Pale sky-blue worried sweat droplet on upper-right temple
    ctx.beginPath();
    ctx.moveTo(cx + 35, cy - 39);
    ctx.quadraticCurveTo(cx + 46, cy - 21, cx + 35, cy - 14);
    ctx.quadraticCurveTo(cx + 24, cy - 21, cx + 35, cy - 39);
    ctx.closePath();
    ctx.fillStyle = '#7bd3ff';
    ctx.fill();
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = '#1b557a';
    ctx.stroke();
  } else {
    // Frustrated / angry face: steep furrowed V-brows (\ /), narrowed intense eyes, tight grimacing frown, golden frustration mark!
    ctx.lineWidth = 7.5;
    ctx.beginPath();
    ctx.moveTo(cx - 28, cy - 22);
    ctx.lineTo(cx - 6, cy - 11);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx + 28, cy - 22);
    ctx.lineTo(cx + 6, cy - 11);
    ctx.stroke();

    // Narrowed angry eyes tucked beneath furrowed brows
    for (const sx of [-16, 16]) {
      ctx.beginPath();
      ctx.ellipse(cx + sx, cy - 1, 6.8, 5.8, sx < 0 ? 0.18 : -0.18, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff3e8';
      ctx.beginPath();
      ctx.arc(cx + sx - 1.5, cy - 2.6, 2.0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = inkCol;
    }

    // Frustrated downturned grimace mouth (tight clench curve)
    ctx.lineWidth = 6.8;
    ctx.beginPath();
    ctx.moveTo(cx - 18, cy + 24);
    ctx.quadraticCurveTo(cx, cy + 11, cx + 18, cy + 24);
    ctx.stroke();

    // Crisp bright-gold frustration anger cross-spark on upper-right edge (instant readability!)
    const vx = cx + 36;
    const vy = cy - 35;
    ctx.lineWidth = 5.5;
    ctx.strokeStyle = '#4a0909';
    for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      ctx.beginPath();
      ctx.moveTo(vx + dx * 3, vy + dy * 11);
      ctx.quadraticCurveTo(vx + dx * 4, vy + dy * 4, vx + dx * 11, vy + dy * 3);
      ctx.stroke();
    }
    ctx.lineWidth = 3.0;
    ctx.strokeStyle = '#ffe359';
    for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      ctx.beginPath();
      ctx.moveTo(vx + dx * 3, vy + dy * 11);
      ctx.quadraticCurveTo(vx + dx * 4, vy + dy * 4, vx + dx * 11, vy + dy * 3);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
  });
  _patienceSpriteMats[kind] = mat;
  return mat;
}

const CHART_DEFS: Array<[string, keyof SiteStats, string | null, string]> = [
  ['world.wallChartFirst', 'serve_first_p95', 'units.sec', 'pine'],
  ['world.wallChartGap', 'gap_p95', 'units.sec', 'blue'],
  ['world.wallChartBundle', 'bundle_p95', 'units.sec', 'berry'],
  ['world.wallChartRate', 'throughput', 'units.perSec', 'pine'],
  ['world.wallChartQueue', 'queue', null, 'berry'],
  ['world.wallChartSat', 'satisfaction', 'units.pct', 'blue'],
];

function ptSegDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const d2 = dx * dx + dy * dy;
  if (d2 < 1e-9) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / d2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function isClearForTree(wx: number, wy: number, margin = 3.3): boolean {
  if (wx >= -11.8 && wx <= 11.8 && wy >= -50.0 && wy <= -28.5) return false;
  for (const key of ['player', 'vixen', 'snowglobe'] as const) {
    const [ox, oy] = SITES[key].offset;
    const lx = wx - ox;
    const ly = wy - oy;
    if (lx >= -25.5 && lx <= 25.5 && ly >= -20.5 && ly <= 11.0) return false;
    if (lx >= -47.5 && lx <= -21.5 && ly >= -17.0 && ly <= 0.5) return false;
    const pts = courierRoute(key).map(([x, y]) => [x + ox, y + oy] as const);
    for (let i = 0; i < pts.length - 1; i++) {
      if (ptSegDist(wx, wy, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) < margin) return false;
    }
  }
  return true;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildVillageRoof(f: Factory, parent: THREE.Object3D, accent: string): THREE.Group {
  const root = new THREE.Group();
  parent.add(root);
  f.box(root, [4.5, -3.5, 1.65], [37.2, 24.6, 3.3], 'pine', { tex: 'enamel', repeat: [10, 2], castShadow: false });
  f.box(root, [-18.4, -8.65, 1.55], [8.8, 14.2, 3.1], 'pine', { tex: 'enamel', repeat: [4, 2], castShadow: false });
  f.box(root, [4.5, -3.5, 3.35], [37.8, 25.2, 0.32], accent, { tex: 'enamel', repeat: [12, 1], castShadow: false });
  f.box(root, [-18.4, -8.65, 3.15], [9.4, 14.8, 0.28], accent, { tex: 'enamel', repeat: [5, 1], castShadow: false });
  const stepCols = ['pine_dark', '#cddbe0', '#dce8ec', '#eef5f7'];
  for (let step = 0; step < 4; step++) {
    const w = 38.6 - step * 5.2;
    const d = 26.2 - step * 4.2;
    const z = 3.75 + step * 0.78;
    f.box(root, [4.5, -3.5, z], [w, d, 0.78], stepCols[step], {
      tex: step >= 1 ? 'snow' : 'wood',
      repeat: [8 - step, 6 - step],
      castShadow: false,
    });
  }
  f.box(root, [-18.4, -8.65, 3.58], [10.0, 15.4, 0.62], 'snow', { tex: 'snow', repeat: [3, 4], castShadow: false });
  for (const x of [-9, -3, 3, 9, 15, 20]) {
    f.box(root, [x, -15.82, 1.85], [2.0, 0.14, 1.42], 'wood_dark', { tex: 'wood', castShadow: false });
    f.box(root, [x, -15.88, 1.85], [1.72, 0.08, 1.16], '#ffe8b0', { tex: 'frosted_glass', glow: true, castShadow: false });
  }
  for (const y of [-12, -6, 0, 5]) {
    const wy = y < -2 ? y : -8.5;
    f.box(root, [-22.82, wy, 1.75], [0.14, 1.78, 1.32], 'wood_dark', { tex: 'wood', castShadow: false });
    f.box(root, [-22.88, wy, 1.75], [0.08, 1.52, 1.08], '#ffe8b0', { tex: 'frosted_glass', glow: true, castShadow: false });
  }
  f.box(root, [-11.5, 6.2, 4.4], [1.9, 1.9, 3.2], '#d49b82', { tex: 'brick', repeat: [2, 3], castShadow: false });
  f.box(root, [-11.5, 6.2, 6.05], [2.2, 2.2, 0.26], 'snow', { tex: 'snow', castShadow: false });
  f.sphere(root, [-11.5, 6.2, 6.40], [0.45, 0.45, 0.38], 'gold', { glow: true, small: true, castShadow: false });
  for (const [dx, dy, dz, rad] of [
    [0, 0, 7.0, 0.52],
    [0.35, 0.25, 7.85, 0.66],
    [0.85, 0.50, 8.75, 0.78],
  ] as const) {
    f.sphere(root, [-11.5 + dx, 6.2 + dy, dz], rad, '#eef4f4', { tex: 'snow', small: true, castShadow: false });
  }
  // Keep courtyard walkways visible in village view (plaza top=-0.04 cleanly below lamppost bases!)
  f.box(root, [(-45 - 22.7) * 0.5, -3.1, -0.06], [22.3, 1.6, 0.12], '#bcc8c2', { tex: 'cobble', repeat: [9, 1], castShadow: false });
  f.box(root, [(-42.4 - 22.7) * 0.5, -14.15, -0.06], [19.7, 1.6, 0.12], '#bcc8c2', { tex: 'cobble', repeat: [8, 1], castShadow: false });
  f.box(root, [-27.9, -8.62, -0.09], [8.1, 9.35, 0.10], '#c4cec6', { tex: 'cobble', repeat: [3, 4], castShadow: false });
  mergeStaticGroup(root);
  root.visible = false;
  return root;
}

interface WallChartCanvas {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  titleKey: string;
  key: keyof SiteStats;
  unitKey: string | null;
  colorHex: string;
}

class WorkshopSite {
  key: SiteKey;
  offset: THREE.Vector3;
  root: THREE.Group;
  productionRoot: THREE.Group;
  villageRoof: THREE.Group;
  building: CutawayBuilding;
  logistics: SurfaceLogistics;
  presses = new Map<number, Press>();
  emptyRooms = new Map<number, THREE.Group>();
  cutters: Cutter[] = [];
  cutterSigns = new Map<number, THREE.Group>();
  wrapper: Wrapper;
  returnReceiver: Hatch;
  routerHatch: Hatch;
  routerWheel: THREE.Group;
  routerCassette: THREE.Mesh;
  routerText: { setText: (t: string) => void };
  routerLetters: THREE.Group;
  routerLetterCount = -1;
  dispatchLever: THREE.Group;
  clockHand: THREE.Group;
  researchText: { setText: (t: string) => void };
  researchDetail: { setText: (t: string) => void };
  researchBulb: THREE.Mesh;
  testHead: THREE.Mesh;
  gaugeNeedle: THREE.Group;
  pegs: THREE.Mesh[] = [];
  assignmentSummary: { setText: (t: string) => void };
  marqueeTitle: { setText: (t: string) => void };
  barometerNeedle: THREE.Group | null = null;
  stormBell: THREE.Group | null = null;
  windmill: THREE.Group | null = null;
  snowglobeFlakes: THREE.Mesh[] = [];
  laneRoot: THREE.Group;
  carrierMeshes = new Map<string, THREE.Group>();
  sleds = new Map<
    string,
    {
      root: THREE.Group;
      sig: string;
      pip: THREE.Sprite;
      pipState: 'warn' | 'crit' | null;
      pickupGift: THREE.Group | null;
      pickupGiftId: string | null;
    }
  >();
  private hearthFlames: Array<{ mesh: THREE.Mesh; bx: number; by: number; bz: number; sx: number; sz: number; speed: number; phase: number }> = [];
  private hearthStokeUntil = -10;
  activeDoors = new Set<string>();
  wallCharts: WallChartCanvas[] = [];
  lastChartSig = '';
  private f: Factory;
  private registerPick: RegisterPickFn;
  private unregisterPickSubtree: (root: THREE.Object3D) => void;
  private castOffset: number;
  private lastBoardUpdate = -1;
  private worldGlobe: THREE.Group | null = null;
  private localeUpdaters: Array<() => void> = [];
  private emptyRoomLabels = new Map<number, { setText: (s: string) => void }>();

  constructor(
    key: SiteKey,
    f: Factory,
    parent: THREE.Object3D,
    models: LoadedModels,
    onPickGlobal: (mesh: THREE.Object3D, action: PickAction) => void,
    onUnregisterPickSubtree: (root: THREE.Object3D) => void,
    workshopDisplayName: string,
  ) {
    this.key = key;
    this.f = f;
    this.unregisterPickSubtree = onUnregisterPickSubtree;
    this.castOffset = key === 'player' ? 0 : key === 'vixen' ? 47 : 88;
    const [ox, oy, oz] = SITES[key].offset;
    this.offset = new THREE.Vector3(ox, oy, oz);

    this.root = new THREE.Group();
    this.root.position.copy(this.offset);
    parent.add(this.root);

    this.productionRoot = new THREE.Group();
    this.root.add(this.productionRoot);

    this.registerPick = (obj, kind, data, help, solid) => {
      const box = solid
        ? new THREE.Mesh(
            cachedBoxGeom(solid[3] * 2, solid[4] * 2, solid[5] * 2),
            new THREE.MeshBasicMaterial({ visible: false }),
          )
        : new THREE.Mesh(cachedBoxGeom(0.5, 0.5, 0.5), new THREE.MeshBasicMaterial({ visible: false }));
      if (solid) box.position.set(solid[0], solid[1], solid[2]);
      obj.add(box);
      onPickGlobal(box, {
        siteKey: key,
        kind,
        data,
        help: key === 'player' ? help : `${SITES[key].name} · ${help}`,
      });
    };

    // 1) Shared architecture & walls
    this.building = new CutawayBuilding(f, this.productionRoot, key);

    // 2) Cloned baked handcrafted interior decor + office furniture + master dies (0 extra VRAM!)
    const interiorClone = models.workshopInterior.clone(true);
    this.productionRoot.add(interiorClone);

    // 2b) Live layered flickering hearth fire inside Santa's Office fireplace (-13.45, 7.32, facing East +90°)
    const fireRoot = new THREE.Group();
    fireRoot.position.set(-13.45, 7.32, 0);
    setHpr(fireRoot, 90);
    this.productionRoot.add(fireRoot);
    const flameGeo = cachedLatheGeom(
      [
        [0.0, 0.0],
        [0.055, 0.03],
        [0.072, 0.11],
        [0.054, 0.22],
        [0.025, 0.34],
        [0.0, 0.43],
      ],
      10,
    );
    const flameSpecs: Array<[number, number, number, number, number, string, number, number]> = [
      // [x, y, z, scaleXY, scaleZ, color, speed, phase]
      [-0.22, -0.28, 0.20, 0.85, 0.72, '#e84410', 6.4, 0.3],
      [0.21, -0.28, 0.20, 0.82, 0.68, '#eb4c12', 7.1, 1.9],
      [0.0, -0.27, 0.22, 1.18, 1.05, '#f25814', 5.8, 0.9],
      [-0.10, -0.29, 0.22, 0.88, 0.86, '#ff8a18', 8.2, 2.7],
      [0.11, -0.29, 0.22, 0.86, 0.82, '#ff941c', 7.6, 4.1],
      [-0.03, -0.30, 0.21, 0.62, 0.66, '#ffd54a', 9.4, 1.2],
      [0.05, -0.30, 0.21, 0.56, 0.60, '#ffe875', 10.1, 3.5],
    ];
    for (const [fx, fy, fz, sx, sz, col, speed, phase] of flameSpecs) {
      const m = new THREE.Mesh(flameGeo, getStorybookMaterial({ color: col, glow: true }));
      m.position.set(fx, fy, fz);
      m.scale.set(sx, sx * 0.72, sz);
      m.castShadow = false;
      m.receiveShadow = false;
      fireRoot.add(m);
      this.hearthFlames.push({ mesh: m, bx: fx, by: fy, bz: fz, sx, sz, speed, phase });
    }
    this.registerPick(fireRoot, 'stoke', `hearth_${key}`, 'Santa’s fireplace · click to stoke the fire!', [0, -0.28, 0.42, 0.56, 0.36, 0.42]);

    // 3) Cloned baked site exterior (always visible, even in village roof LOD!)
    const extClone = (key === 'player' ? models.siteExtPlayer : models.siteExtRival).clone(true);
    this.root.add(extClone);

    // 4) Dynamic timber workshop marquee on front apron
    const boardCol = key === 'player' ? 'berry' : key === 'vixen' ? 'copper' : 'blue';
    const subKey =
      key === 'player' ? 'world.marqueeSubPlayer' : key === 'vixen' ? 'world.marqueeSubVixen' : 'world.marqueeSubSnowglobe';
    const signR = new THREE.Group();
    signR.position.set(-9.0, -18.35, -0.22);
    this.root.add(signR);
    for (const sx of [-4.45, 4.45]) {
      f.cylinder(signR, [sx, 0, 0.66], 0.11, 1.32, 'wood_dark', { tex: 'wood', segs: 10 });
      f.sphere(signR, [sx, 0, 1.36], 0.135, 'gold', { metal: true, small: true });
    }
    f.box(signR, [0, 0, 0.90], [8.95, 0.24, 0.92], 'wood_dark', { tex: 'wood', repeat: [3, 1] });
    f.box(signR, [0, -0.115, 0.90], [8.62, 0.035, 0.78], 'gold', { tex: 'metal', metal: true });
    f.box(signR, [0, -0.135, 0.90], [8.42, 0.04, 0.70], boardCol, { tex: 'enamel' });
    f.box(signR, [0, 0, 1.39], [9.20, 0.34, 0.13], 'snow', { tex: 'snow', repeat: [4, 1] });
    mergeStaticGroup(signR);
    this.marqueeTitle = f.textPlane(signR, workshopDisplayName.toUpperCase(), [0, -0.165, 0.98], 7.8, 0.38, 'cream', null, 58);
    const marqueeSub = f.textPlane(signR, tr(subKey), [0, -0.165, 0.68], 6.4, 0.18, 'gold', null, 34);
    this.localeUpdaters.push(() => marqueeSub.setText(tr(subKey)));
    this.registerPick(signR, 'charts', 'marquee', 'Inspect this workshop and performance charts', [0, 0, 0.9, 4.6, 0.25, 0.65]);

    // 5) Office interactive elements + Head Elf nameplate text + 6 live Canvas2D wall charts + spinning world globe
    const officePick = new THREE.Object3D();
    officePick.position.set(-7.62, 5.8, 0.86);
    this.productionRoot.add(officePick);
    this.registerPick(officePick, 'charts', 'office', 'Head elf: open historical performance charts', [0, 0, 0.3, 1.4, 0.9, 0.7]);
    this.buildWallCharts();
    const headPlaque = f.textPlane(
      this.productionRoot,
      tr('world.headElfPlaque', { head: SITES[key].head.toUpperCase() }),
      [-7.5, 4.715, 1.00],
      2.02,
      0.22,
      'cream',
      null,
      40,
    );
    this.localeUpdaters.push(() => headPlaque.setText(tr('world.headElfPlaque', { head: SITES[key].head.toUpperCase() })));

    // Stationary tilted brass meridian cradle + independently spinning Earth globe (North Pole aligned with +Z!)
    const globeCradle = new THREE.Group();
    globeCradle.position.set(-10.7, 6.5, 1.02);
    // Earth's real 23.5° axial tilt (stationary cradle & meridian ring NEVER rotate!)
    globeCradle.rotation.set(0, (23.5 * Math.PI) / 180, -0.35, 'ZXY');
    this.productionRoot.add(globeCradle);
    const mer = f.ring(globeCradle, [0, 0, 0], 0.345, 0.015, 'gold', { metal: true });
    setHpr(mer, 0, 90, 0);
    f.rod(globeCradle, [0, 0, -0.345], [0, 0, 0.365], 0.012, 'gold', { metal: true, castShadow: false });
    f.sphere(globeCradle, [0, 0, 0.375], 0.024, 'gold', { metal: true, small: true, castShadow: false });
    f.sphere(globeCradle, [0, 0, -0.345], 0.022, 'gold', { metal: true, small: true, castShadow: false });

    // ONLY this inner sphere spins around its tilted polar spindle!
    // Orient Earth so the brass spikes enter pure open ocean (Pacific -125°,+18° at top & Indian +55°,-18° at bottom),
    // putting the North Pole (+90°) right across the center belt (~+18° height, Mexico / North Africa!) and South Pole opposite!
    this.worldGlobe = new THREE.Group();
    globeCradle.add(this.worldGlobe);
    const earthGeo = new THREE.SphereGeometry(0.31, 36, 24);
    earthGeo.rotateY((35 * Math.PI) / 180);
    earthGeo.rotateX((18 * Math.PI) / 180);
    const earthMesh = new THREE.Mesh(earthGeo, getStorybookMaterial({ color: '#ffffff', tex: 'world_globe' }));
    earthMesh.castShadow = true;
    earthMesh.receiveShadow = true;
    this.worldGlobe.add(earthMesh);

    // 6) Master Moulds pedestals & wall assignment board
    const modelKeys: ModelKey[] = ['small', 'medium', 'large'];
    for (let i = 0; i < 3; i++) {
      const mx = 1.6 + i * 3.2;
      const mKey = modelKeys[i];
      const pl = new THREE.Group();
      pl.position.set(mx, 4.43, 0.68);
      this.productionRoot.add(pl);
      f.box(pl, [0, 0, 0], [2.4, 0.12, 0.45], 'wood_dark', { tex: 'wood' });
      f.box(pl, [0, -0.075, 0], [2.33, 0.035, 0.38], 'pine_dark', { tex: 'enamel' });
      const mPlaque = f.textPlane(
        pl,
        tr('world.modelPlaque', { name: glossary.modelName(mKey), price: C.models[mKey].price }),
        [0, -0.10, 0.02],
        2.2,
        0.34,
        'cream',
        null,
        36,
      );
      this.localeUpdaters.push(() =>
        mPlaque.setText(tr('world.modelPlaque', { name: glossary.modelName(mKey), price: C.models[mKey].price })),
      );
      this.registerPick(pl, 'master', mKey, `${C.models[mKey].name}: select or purchase master mould`, [0, 0.5, 0.2, 1.2, 0.8, 0.55]);
    }
    const northMoulds = this.building.wallFor('Master moulds', 'north')?.node ?? this.productionRoot;
    const mBoard = new THREE.Group();
    mBoard.position.set(5, 8.45, 1.4 - CutawayBuilding.BASE);
    northMoulds.add(mBoard);
    f.box(mBoard, [0, 0, 0], [9.0, 0.22, 2.30], 'wood_dark', { tex: 'wood', castShadow: false });
    f.box(mBoard, [0, -0.05, 0], [8.7, 0.16, 2.06], 'pine_dark', { tex: 'enamel', castShadow: false });
    const wlHeader = f.textPlane(mBoard, tr('world.workingLines'), [0, -0.15, 0.82], 4.6, 0.36, 'gold', null, 46);
    this.localeUpdaters.push(() => wlHeader.setText(tr('world.workingLines')));
    this.assignmentSummary = f.textPlane(mBoard, '', [0, -0.15, -0.25], 8.0, 0.50, 'cream', null, 34);
    for (let i = 0; i < 8; i++) {
      const px = -3.65 + i * 1.04;
      const peg = f.sphere(mBoard, [px, -0.18, 0.25], 0.12, 'wood_light', { metal: true, small: true, castShadow: false });
      this.pegs.push(peg);
    }
    this.registerPick(mBoard, 'deploy', null, 'Open the press-assignment & topology panel', [0, 0, 0, 4.4, 0.22, 1.1]);

    // 7) Engineering animated elements (4-legged benches, disk libraries, Test Jig, bolted lantern tower,
    //    wall tool board & pressure gauge stand are ALL exported 1:1 in workshop_interior.glb!)
    this.testHead = f.cylinder(this.productionRoot, [18, 5.1, 1.23], 0.055, 0.32, 'copper', { metal: true, segs: 10 });
    this.researchBulb = f.sphere(this.productionRoot, [18.0, 5.25, 1.885], 0.105, 'pine_dark', { metal: true, small: true });
    this.registerPick(this.testHead, 'research', 'jig', 'Engineering Disk Test Jig: research & roll out works disks', [0, 0, 0, 0.65, 0.55, 0.65]);
    const pDisks = f.textPlane(this.productionRoot, tr('world.setupDisksPlaque'), [14.0, 4.84, 0.85], 1.1, 0.14, 'cream', null, 32);
    const pTested = f.textPlane(this.productionRoot, tr('world.testedDisksPlaque'), [15.6, 4.84, 0.85], 1.1, 0.14, 'cream', null, 32);
    const pJig = f.textPlane(this.productionRoot, tr('world.testJigPlaque'), [18.0, 4.992, 1.46], 0.62, 0.11, 'wood_dark', null, 32);
    const pTools = f.textPlane(this.productionRoot, tr('world.toolsPlaque'), [20.8, 8.26, 1.79], 2.0, 0.20, 'wood_dark', null, 36);
    this.localeUpdaters.push(
      () => pDisks.setText(tr('world.setupDisksPlaque')),
      () => pTested.setText(tr('world.testedDisksPlaque')),
      () => pJig.setText(tr('world.testJigPlaque')),
      () => pTools.setText(tr('world.toolsPlaque')),
    );

    this.gaugeNeedle = new THREE.Group();
    this.gaugeNeedle.position.set(20.8, 7.015, 1.02);
    this.productionRoot.add(this.gaugeNeedle);
    f.rod(this.gaugeNeedle, [0, 0, 0], [0, 0, 0.12], 0.01, 'red', { metal: false, castShadow: false });
    f.sphere(this.gaugeNeedle, [0, 0, 0], 0.022, 'gold', { metal: true, small: true, castShadow: false });

    const northEng = this.building.wallFor('Engineering', 'north')?.node ?? this.productionRoot;
    const rBoard = new THREE.Group();
    rBoard.position.set(17, 8.47, 1.52 - CutawayBuilding.BASE);
    northEng.add(rBoard);
    f.box(rBoard, [0, 0, 0], [5.6, 0.12, 1.4], 'wood_dark', { tex: 'wood', castShadow: false });
    f.box(rBoard, [0, -0.075, 0], [5.53, 0.035, 1.33], 'pine_dark', { tex: 'enamel', castShadow: false });
    this.researchText = f.textPlane(rBoard, '', [0, -0.10, 0.22], 5.2, 0.56, 'cream', null, 40);
    this.researchDetail = f.textPlane(rBoard, '', [0, -0.10, -0.32], 5.2, 0.42, 'gold', null, 30);
    this.registerPick(rBoard, 'research', 'board', 'Open works-disk research & rollout controls', [0, 0, 0, 2.8, 0.18, 0.7]);

    // 8) Reception Waiting Room wall clock & capacity plaque (4-legged counter & collection bench are in workshop_interior.glb!)
    const northRec = this.building.wallFor('Reception & sleds', 'north')?.node ?? this.productionRoot;
    const cRim = f.cylinder(northRec, [-20.7, -1.77, 1.78 - CutawayBuilding.BASE], 0.40, 0.075, 'gold', { metal: true, segs: 16, castShadow: false });
    setHpr(cRim, 0, 90, 0);
    const cDisc = f.disc(northRec, [-20.7, -1.816, 1.78 - CutawayBuilding.BASE], 0.345, '#ffffff', { tex: 'clock_face' });
    setHpr(cDisc, 0, 90, 0);
    this.clockHand = new THREE.Group();
    this.clockHand.position.set(-20.7, -1.832, 1.78 - CutawayBuilding.BASE);
    northRec.add(this.clockHand);
    f.rod(this.clockHand, [0, 0, 0], [0, 0, 0.24], 0.015, 'berry', { metal: false, castShadow: false });
    f.sphere(this.clockHand, [0, 0, 0], 0.030, 'gold', { metal: true, small: true, castShadow: false });
    f.box(northRec, [-18, -1.87, 1.74 - CutawayBuilding.BASE], [3.45, 0.12, 0.66], 'wood_dark', { castShadow: false });
    f.box(northRec, [-18, -1.94, 1.74 - CutawayBuilding.BASE], [3.38, 0.03, 0.59], 'pine_dark', { castShadow: false });
    const waitPlaque = f.textPlane(northRec, tr('world.waitingRoomPlaque'), [-18, -1.965, 1.74 - CutawayBuilding.BASE], 3.2, 0.50, 'cream', null, 40);
    this.localeUpdaters.push(() => waitPlaque.setText(tr('world.waitingRoomPlaque')));

    // 9) Letter Cutters + floor-supported "ADD CUTTER" plaques (support=True posts to floor!)
    for (let i = 0; i < 3; i++) {
      const cx = -9.9 + i * 3.0;
      this.cutters.push(new Cutter(f, this.productionRoot, [cx, -0.95, 0], i, this.registerPick));
      if (i > 0) {
        const sign = new THREE.Group();
        sign.position.set(cx, -0.95, 0.75);
        f.box(sign, [0, 0, 0], [1.44, 0.12, 0.49], 'wood_dark');
        f.box(sign, [0, -0.075, 0], [1.37, 0.035, 0.42], 'pine_dark');
        for (const sg of [-1, 1]) {
          f.rod(sign, [sg * 1.44 * 0.33, 0, -0.245], [sg * 1.44 * 0.33, 0, -0.75], 0.025, 'wood_dark', { metal: false });
        }
        mergeStaticGroup(sign);
        const addCutPlaque = f.textPlane(sign, tr('world.addCutterPlaque'), [0, -0.10, 0.02], 1.3, 0.36, 'cream', null, 34);
        this.localeUpdaters.push(() => addCutPlaque.setText(tr('world.addCutterPlaque')));
        this.registerPick(sign, 'buy_cutter', null, 'Install another letter cutter for 45 Wish Bucks', [0, 0, 0, 0.75, 0.2, 0.3]);
        this.productionRoot.add(sign);
        this.cutterSigns.set(i, sign);
      }
    }

    // 10) Dispatch Router dynamic parts (Arch, 4-legged console desk, inkwell, 7-shelf rack & switch post are in workshop_interior.glb!)
    const arch = new THREE.Group();
    arch.position.set(-6.2, -4.55, 0);
    this.productionRoot.add(arch);
    this.routerText = f.textPlane(arch, tr('world.routerModeRound'), [0, -0.095, 1.88], 2.95, 0.24, 'gold', null, 34);
    const routerPlaque = f.textPlane(arch, tr('world.routerPlaque'), [0, -0.605, 1.26], 1.46, 0.26, 'cream', null, 30);
    this.localeUpdaters.push(() => routerPlaque.setText(tr('world.routerPlaque')));

    this.routerWheel = new THREE.Group();
    this.routerWheel.position.set(0.32, 0, 1.46);
    arch.add(this.routerWheel);
    f.cylinder(this.routerWheel, [0, 0, -0.03], 0.08, 0.10, 'iron', { metal: true, segs: 10 });
    f.ring(this.routerWheel, [0, 0, 0.02], 0.33, 0.035, 'gold', { metal: true });
    f.rod(this.routerWheel, [0, 0, 0.04], [0.28, 0, 0.04], 0.024, 'copper');
    for (let ti = 0; ti < 8; ti++) {
      const a = (ti * Math.PI * 2) / 8;
      f.cylinder(this.routerWheel, [Math.cos(a) * 0.36, Math.sin(a) * 0.36, 0.02], 0.038, 0.075, 'gold', { metal: true, segs: 8 });
    }
    mergeStaticGroup(this.routerWheel);
    this.routerCassette = f.box(arch, [-0.38, 0, 1.50], [0.58, 0.46, 0.24], 'copper', { tex: 'metal', metal: true });
    this.registerPick(arch, 'router', null, 'Dispatch Router: click to switch routing policy', [0, 0, 0.9, 1.0, 0.6, 0.95]);
    this.routerLetters = new THREE.Group();
    this.productionRoot.add(this.routerLetters);

    this.dispatchLever = new THREE.Group();
    this.dispatchLever.position.set(-5.88, -5.15, 0.95);
    this.productionRoot.add(this.dispatchLever);
    f.rod(this.dispatchLever, [0, 0, 0], [0, 0, 0.22], 0.016, 'gold');
    f.sphere(this.dispatchLever, [0, 0, 0.24], 0.042, 'red', { small: true });

    this.routerHatch = new Hatch(f, this.productionRoot, [-2, -4.0, 0], 'pine');

    // 11) Wrapper, return receiver & REAL Python SurfaceLogistics (curved elbows, Gilt Arch Bridge, roller junctions!)
    this.wrapper = new Wrapper(f, this.productionRoot, [-7.5, -12.6, 0], this.registerPick);
    this.returnReceiver = new Hatch(f, this.productionRoot, L.RISE, 'copper');
    this.logistics = new SurfaceLogistics(f, this.productionRoot, models.logisticsStatic);

    // 12) Underground lanes (toggled with U)
    this.laneRoot = new THREE.Group();
    this.laneRoot.position.z = 0.30;
    this.laneRoot.visible = false;
    this.productionRoot.add(this.laneRoot);
    for (let i = 0; i < 8; i++) {
      const end = C.ports[i];
      const st = C.junction;
      const pts: [number, number, number][] = [
        [st[0], -st[1], -0.20],
        [end[0], -st[1], -0.20],
        [end[0], -end[1], -0.20],
      ];
      f.pipe(this.laneRoot, pts, 0.022, 'gold');
    }
    f.pipe(
      this.laneRoot,
      [
        [-2, -4, -0.20],
        [L.RETURN_PORT[0], -4, -0.20],
        [L.RETURN_PORT[0], -L.RETURN_PORT[1], -0.20],
        [L.RISE[0], L.RISE[1], -0.20],
      ],
      0.028,
      'copper',
    );
    mergeStaticGroup(this.laneRoot);

    // 13) Site landmarks (Courtyard storm barometer for player, Windmill for Vixen, Snowglobe for Snowglobe)
    if (key === 'player') {
      this.buildBarometer();
    } else if (key === 'vixen') {
      this.buildWindmill();
    } else {
      this.buildSnowglobe();
    }

    // 14) Village roof LOD
    this.villageRoof = buildVillageRoof(f, this.root, SITES[key].color);
  }

  private buildWallCharts(): void {
    const north = this.building.wallFor('Santa’s office', 'north')?.node ?? this.productionRoot;
    const root = new THREE.Group();
    root.position.set(-8, 8.42, -CutawayBuilding.BASE);
    north.add(root);

    for (let i = 0; i < CHART_DEFS.length; i++) {
      const [titleKey, key, unitKey, colName] = CHART_DEFS[i];
      const p = new THREE.Group();
      p.position.set(((i % 3) - 1) * 3.3, 0, 2.6 - Math.floor(i / 3) * 1.13);
      root.add(p);
      this.f.box(p, [0, 0, 0], [3.08, 0.15, 0.98], 'wood_dark', { tex: 'wood', castShadow: false });

      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 208;
      const ctx = canvas.getContext('2d')!;
      const tex = new THREE.CanvasTexture(canvas);
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = 4;
      tex.colorSpace = THREE.NoColorSpace;

      const geo = new THREE.PlaneGeometry(2.94, 0.84);
      geo.rotateX(Math.PI / 2);
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex }));
      mesh.position.set(0, -0.095, 0);
      p.add(mesh);
      this.registerPick(p, 'charts', 'office', 'Head elf: open historical performance charts', [0, 0, 0, 1.54, 0.12, 0.49]);

      this.wallCharts.push({ canvas, ctx, tex, titleKey, key, unitKey, colorHex: resolveHex(colName) });
    }
  }

  private redrawWallCharts(season: NorthPoleSeason): void {
    const hist = season.history;
    const sig = `${getLanguage()}|${glossary.isTechnical() ? 1 : 0}|${hist.length}|${hist.length > 0 ? hist[hist.length - 1].at : 0}`;
    if (sig === this.lastChartSig) return;
    this.lastChartSig = sig;
    const cur = season.stats(this.key);

    for (const ch of this.wallCharts) {
      const { ctx, canvas } = ch;
      const title = tr(ch.titleKey);
      const unit = ch.unitKey ? tr(ch.unitKey) : '';
      ctx.fillStyle = '#f6ebd0';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = '#c4a878';
      ctx.lineWidth = 2;
      for (const y of [66, 114, 162]) {
        ctx.beginPath();
        ctx.moveTo(26, y);
        ctx.lineTo(436, y);
        ctx.stroke();
      }
      ctx.fillStyle = '#2a180d';
      ctx.font = '700 26px Georgia, "Noto Serif CJK SC", "PingFang SC", "Hiragino Sans", "Malgun Gothic", "Microsoft YaHei", serif';
      ctx.textAlign = 'left';
      ctx.fillText(title, 26, 38, 420);

      const val = cur[ch.key];
      ctx.fillStyle = ch.colorHex;
      ctx.font = '700 44px "Segoe UI", "PingFang SC", "Hiragino Sans", "Malgun Gothic", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(val !== null && val !== undefined ? `${Number(val).toFixed(1)}${unit}` : '—', 614, 122);

      const series: number[] = [];
      for (const h of hist) {
        const v = h.factories[this.key][ch.key];
        if (typeof v === 'number') series.push(v);
      }
      if (series.length > 1) {
        const maxV = ch.unitKey === 'units.pct' ? 100 : Math.max(1, ...series);
        ctx.beginPath();
        for (let i = 0; i < series.length; i++) {
          const x = 26 + (i / (series.length - 1)) * 410;
          const y = 176 - (series[i] / maxV) * 112;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = ch.colorHex;
        ctx.lineWidth = 5;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.lineTo(436, 176);
        ctx.lineTo(26, 176);
        ctx.closePath();
        ctx.fillStyle = ch.colorHex + '28';
        ctx.fill();
      }
      ch.tex.needsUpdate = true;
    }
  }

  private buildBarometer(): void {
    const f = this.f;
    const r = new THREE.Group();
    r.position.set(-23.3, -5.8, 0);
    this.root.add(r);
    f.cylinder(r, [0, 0, 0.62], 0.10, 1.24, 'wood_dark', { tex: 'wood', segs: 10 });
    f.box(r, [0, 0, 0.06], [0.48, 0.48, 0.12], 'iron', { metal: true });
    const dial = f.cylinder(r, [0, -0.06, 1.38], 0.40, 0.14, 'gold', { metal: true, segs: 16 });
    setHpr(dial, 0, 90, 0);
    const face = f.disc(r, [0, -0.136, 1.38], 0.33, '#ffffff', { tex: 'clock_face' });
    setHpr(face, 0, 90, 0);
    this.barometerNeedle = new THREE.Group();
    this.barometerNeedle.position.set(0, -0.17, 1.38);
    r.add(this.barometerNeedle);
    f.rod(this.barometerNeedle, [0, 0, 0], [0, 0, 0.26], 0.016, 'wood_dark', { metal: false });
    this.stormBell = new THREE.Group();
    this.stormBell.position.set(0, 0, 1.86);
    r.add(this.stormBell);
    f.lathe(this.stormBell, [0, 0, 0], [[0.04, 0], [0.12, -0.08], [0.17, -0.24], [0.20, -0.28], [0.02, -0.26]], 'gold', { metal: true });
    this.registerPick(r, 'charts', null, 'Courtyard storm barometer: snow squalls double letter arrivals', [0, 0, 1.0, 0.45, 0.45, 1.0]);
  }

  private buildWindmill(): void {
    const f = this.f;
    const r = new THREE.Group();
    r.position.set(14.5, -18.3, 0);
    this.root.add(r);
    f.cylinder(r, [0, 0, 0.14], 1.22, 0.28, '#cfd5cc', { tex: 'cobble', segs: 16 });
    f.lathe(r, [0, 0, 0.25], [[0.88, 0], [0.80, 1], [0.56, 4.5], [0.50, 5.2]], 'wood_light', { tex: 'wood_plank', repeat: [3, 2] });
    for (const [hz, hr] of [[1.6, 0.75], [3.2, 0.64]] as const) f.ring(r, [0, 0, hz], hr, 0.032, 'gold', { metal: true });
    f.lathe(r, [0, 0, 5.35], [[0.92, 0], [0.14, 0.92], [0, 1.06]], 'red', { tex: 'enamel' });
    f.lathe(r, [0, 0, 5.75], [[0.58, 0], [0.12, 0.54], [0, 0.68]], 'snow', { tex: 'snow' });
    f.sphere(r, [0, -0.92, 4.7], 0.20, 'gold', { metal: true });
    mergeStaticGroup(r);

    this.windmill = new THREE.Group();
    this.windmill.position.set(0, -0.84, 4.7);
    r.add(this.windmill);
    for (const angle of [0, 90, 180, 270]) {
      const sail = new THREE.Group();
      setHpr(sail, 0, 0, angle);
      this.windmill.add(sail);
      f.rod(sail, [0, 0, 0.1], [0, 0, 2.65], 0.045, 'wood_dark', { metal: false });
      f.box(sail, [0.18, 0, 1.75], [0.54, 0.09, 1.68], 'cream', { tex: 'fabric', repeat: [2, 4] });
    }
    mergeStaticGroup(this.windmill);
  }

  private buildSnowglobe(): void {
    const f = this.f;
    const r = new THREE.Group();
    r.position.set(14.5, -18.3, 0);
    this.root.add(r);
    f.cylinder(r, [0, 0, 0.16], 1.78, 0.32, '#c8d0cc', { tex: 'cobble', segs: 20 });
    f.cylinder(r, [0, 0, 0.48], 1.52, 0.38, 'wood_dark', { tex: 'wood', segs: 20 });
    f.ring(r, [0, 0, 0.66], 1.52, 0.065, 'gold', { metal: true });
    f.cylinder(r, [0, 0, 0.69], 1.42, 0.08, 'snow', { tex: 'snow', segs: 20 });
    for (const [z, rad] of [[0.74, 0.62], [1.08, 0.50], [1.40, 0.35]] as const) {
      f.lathe(r, [-0.38, 0.12, z], [[rad, 0], [rad * 0.55, 0.28], [0, 0.64]], 'pine', { tex: 'foliage' });
      f.lathe(r, [-0.38, 0.12, z + 0.16], [[rad * 0.62, 0], [rad * 0.32, 0.18], [0, 0.44]], 'snow', { tex: 'snow' });
    }
    f.box(r, [0.45, -0.12, 1.02], [0.62, 0.54, 0.54], 'wood_light', { tex: 'wood_plank' });
    f.box(r, [0.45, -0.12, 1.34], [0.74, 0.64, 0.14], 'red', { tex: 'enamel' });
    f.box(r, [0.45, -0.12, 1.43], [0.76, 0.66, 0.08], 'snow', { tex: 'snow' });
    f.sphere(r, [0.45, -0.40, 1.00], [0.11, 0.04, 0.12], 'gold', { glow: true, small: true });
    mergeStaticGroup(r);
    // Frosted translucent glass dome (kept separate so alpha blends cleanly)
    f.sphere(r, [0, 0, 2.0], 1.5, [0.52, 0.74, 0.86, 0.22], { metal: true, castShadow: false });
    for (let i = 0; i < 16; i++) {
      this.snowglobeFlakes.push(f.sphere(r, [0, 0, 2], 0.032, 'snow', { small: true, castShadow: false }));
    }
  }

  stokeHearth(nowSec: number): void {
    this.hearthStokeUntil = nowSec + 3.5;
  }

  private ensurePressRoom(i: number, sim: Simulation): void {
    const hasGpu = i < sim.gpus.length && sim.gpus[i].status !== 'EMPTY';
    if (!hasGpu) {
      const old = this.presses.get(i);
      if (old) {
        this.unregisterPickSubtree(old.root);
        this.productionRoot.remove(old.root);
        this.presses.delete(i);
      }
      if (!this.emptyRooms.has(i)) {
        const [x, y] = C.ports[i];
        const r = new THREE.Group();
        this.productionRoot.add(r);
        this.f.box(r, [x + 5, -y - 1, -0.05], [9.8, 3.85, 0.12], 'wood_dark', { castShadow: false });
        for (const xx of [x + 0.1, x + 9.9]) {
          this.f.rod(r, [xx, -y + 0.8, 0.05], [xx, -y - 2.8, 0.05], 0.035, 'gold', { castShadow: false });
        }
        const pl = new THREE.Group();
        pl.position.set(x + 5, -y - 1, 0.56);
        r.add(pl);
        this.f.box(pl, [0, 0, 0], [3.0, 0.12, 0.78], 'wood_dark');
        this.f.box(pl, [0, -0.075, 0], [2.92, 0.035, 0.70], 'pine_dark');
        for (const sg of [-1, 1]) {
          this.f.rod(pl, [sg * 3.0 * 0.33, 0, -0.39], [sg * 3.0 * 0.33, 0, -0.56], 0.025, 'wood_dark', { metal: false });
        }
        mergeStaticGroup(r);
        const empLbl = this.f.textPlane(pl, tr('world.emptyRoomPlaque', { r: i + 1 }), [0, -0.10, 0.02], 2.8, 0.58, 'cream', null, 40);
        this.emptyRoomLabels.set(i, empLbl);
        this.registerPick(r, 'build', i, `Room ${i + 1} (empty): click to build a new toy press`, [x + 5, -y - 1, 0.25, 4.7, 1.8, 0.45]);
        this.emptyRooms.set(i, r);
      }
      return;
    }

    const gpu = sim.gpus[i];
    const existing = this.presses.get(i);
    if (existing && existing.hardware === gpu.hardware) return;
    if (existing) {
      this.unregisterPickSubtree(existing.root);
      this.productionRoot.remove(existing.root);
      this.presses.delete(i);
    }
    const empty = this.emptyRooms.get(i);
    if (empty) {
      this.unregisterPickSubtree(empty);
      this.productionRoot.remove(empty);
      this.emptyRooms.delete(i);
      this.emptyRoomLabels.delete(i);
    }
    const [x, y] = C.ports[i];
    this.presses.set(i, new Press(this.f, this.productionRoot, gpu, [x + 5, -y - 1, 0], this.registerPick));
  }

  private buildSledMesh(sim: Simulation, delivered: readonly (string | null)[]): THREE.Group {
    const g = new THREE.Group();
    setHpr(g, 90);
    this.f.box(g, [0.65, 0, 0.15], [0.85, 0.55, 0.13], 'wood_light', { castShadow: false });
    for (const sign of [-1, 1]) {
      this.f.pipe(g, [[0.15, sign * 0.25, 0.08], [1.1, sign * 0.25, 0.08], [1.18, sign * 0.25, 0.18]], 0.024, 'copper');
      this.f.rod(g, [0.21, sign * 0.23, 0.20], [-0.10, sign * 0.12, 0.42], 0.016, 'wood_dark', { metal: false, castShadow: false });
    }
    this.f.rod(g, [-0.10, -0.12, 0.42], [-0.10, 0.12, 0.42], 0.017, 'wood_dark', { metal: false, castShadow: false });
    for (let j = 0; j < delivered.length; j++) {
      const gid = delivered[j];
      if (!gid) continue;
      const gift = sim.gifts[gid];
      if (!gift) continue;
      const wg = this.f.wrappedGift(g, gift.quality, gift.symbol);
      wg.position.set(0.37 + j * 0.27, 0, 0.23);
    }
    mergeStaticGroup(g);
    return g;
  }

  update(
    season: NorthPoleSeason,
    elves: ElfFleet,
    focusWorld: THREE.Vector3,
    film: number,
    headingDeg: number,
    wallMode: WallMode,
    stormMood: number,
    underground: boolean,
    dt: number,
    nowSec: number,
  ): void {
    const sim = season.factories[this.key];
    const t = sim.now;
    const focusLocal = focusWorld.clone().sub(this.offset);
    const villageLod = film > 105;
    // STRICT INVARIANT: A factory ALWAYS shows either its cutaway interior OR its snowy village roof — NEVER neither!
    const near = !villageLod && focusLocal.distanceTo(new THREE.Vector3(-2, -3, 1)) < Math.max(44, film * 1.05);

    this.productionRoot.visible = near;
    this.villageRoof.visible = !near;

    // Landmarks always animate when visible
    if (this.windmill) setHpr(this.windmill, 0, 0, t * 14);
    if (this.snowglobeFlakes.length > 0 && !villageLod) {
      for (let i = 0; i < this.snowglobeFlakes.length; i++) {
        const ph = t * 0.5 + i * 2.4;
        this.snowglobeFlakes[i].position.set(
          Math.cos(ph) * (i % 2 ? 1.0 : 0.6),
          Math.sin(ph) * 0.7,
          1.1 + ((i * 0.17 + t * 0.15) % 1.6),
        );
      }
    }
    if (this.barometerNeedle) setHpr(this.barometerNeedle, 0, 0, -42 + 88 * stormMood);
    if (this.stormBell) setHpr(this.stormBell, 0, 0, stormMood > 0.08 ? Math.sin(nowSec * 11) * 18 * stormMood : 0);

    // Update customer visitors & outdoor couriers (even at village LOD so outdoor couriers walk to Santa!)
    this.activeDoors.clear();
    const liveOrders = new Set<string>();
    const recOrders = sim.renderRecords().orders;
    for (const o of recOrders) {
      liveOrders.add(o.id);
      const [pos, dir, walking] = L.actorPose(o, t);
      if (L.dist3(pos, L.ENTRY) < 1.75) this.activeDoors.add('entry');
      if (L.dist3(pos, L.EXIT) < 1.75) this.activeDoors.add('exit');

      const indoor = pos[0] > -22.7 && pos[0] < -12 && pos[1] > -15.6;
      const onReceptionRug = pos[0] > -21.8 && pos[0] < -14.6 && pos[1] > -12.6 && pos[1] < -4.8;
      const wx = pos[0] + this.offset.x;
      const wy = pos[1] + this.offset.y;
      // Lift customer boots cleanly above the red reception rug (top z=0.054) and indoor wood floor (top z=0.041)!
      const wz = pos[2] + (onReceptionRug ? 0.060 : indoor ? 0.046 : 0.0);

      // Hide indoor visitors when building roof LOD is closed
      const showCustomer = !indoor || near;
      let sledRec = this.sleds.get(o.id);
      if (!showCustomer) {
        if (sledRec) sledRec.root.visible = false;
        continue;
      }

      const hdg =
        walking && Math.hypot(dir[0], dir[1]) > 1e-5
          ? (Math.atan2(dir[0], -dir[1]) * 180) / Math.PI
          : o.at_collection
            ? 180
            : o.status === 'WAITING'
              ? 0
              : 180;

      const rem = o.overall_deadline - t;
      const tapping =
        !walking &&
        o.status === 'WAITING' &&
        (rem < 85 || (Boolean(o.at_collection) && o.delivered.some(Boolean) && o.last !== null && t - o.last > 4.5));
      const archKey: ElfArchetypeKey = (['pip', 'tink', 'barnaby'] as const)[(o.number + this.castOffset) % 3];

      // Check active gift pickup from collection shelf -> sled (exact 1:1 with game/people.py:108-121!)
      const pGift = o.pickup_gift ? sim.gifts[o.pickup_gift] : null;
      const collectingNow = Boolean(pGift && pGift.status === 'COLLECTING');
      const courierHandingOff =
        o.status.startsWith('EXITING') &&
        o.delivered.some(Boolean) &&
        o.exit_end !== undefined &&
        o.exit_end - t < 0.8;

      let elfWx = wx;
      let elfWy = wy;
      let elfHdg = hdg;
      let clip: ElfClipName = walking ? 'tow' : tapping ? 'tapping' : rem < 45 ? 'worried' : 'idle';
      let explicitPhase: number | undefined;

      if (collectingNow && pGift) {
        const p = Math.max(0, Math.min(1, (t - (pGift.pickup_start ?? t)) / L.PICKUP_SECONDS));
        const q = p * p * (3 - 2 * p);
        const j = pGift.index;
        const hRad = (hdg * Math.PI) / 180;
        const shiftY = q * (0.12 + j * 0.27);
        elfWx = wx - Math.sin(hRad) * shiftY;
        elfWy = wy + Math.cos(hRad) * shiftY;
        elfHdg = hdg + q * 180;
        clip = 'pickup';
        explicitPhase = p;
      } else if (courierHandingOff) {
        clip = 'receive';
      }

      const animT = walking ? t * Math.pow(sim.visitorSpeed / L.WALK_SPEED, 0.55) : t;
      elves.pushElf(
        archKey,
        elfWx,
        elfWy,
        wz,
        elfHdg,
        1.0,
        clip,
        animT,
        Math.floor(o.number / 3) + 100 + this.castOffset,
        'none',
        explicitPhase,
      );

      // Pull sled + expressive emoji patience badge + live pickup gift arc
      const sig = o.delivered.map((g) => g ?? '').join(',');
      if (!sledRec) {
        const root = new THREE.Group();
        this.root.add(root);
        const pip = new THREE.Sprite(getPatienceSpriteMaterial('warn'));
        pip.position.set(0, 0, 1.56);
        pip.scale.set(0.34, 0.34, 1);
        pip.visible = false;
        root.add(pip);
        this.registerPick(root, 'customer', o.id, `Inspect customer #${o.number} and their sled`, [0, 0, 0.6, 0.35, 0.35, 0.68]);
        sledRec = { root, sig: '\0', pip, pipState: null, pickupGift: null, pickupGiftId: null };
        this.sleds.set(o.id, sledRec);
      }
      sledRec.root.visible = true;
      sledRec.root.position.set(pos[0], pos[1], wz);
      setHpr(sledRec.root, hdg);
      if (sledRec.sig !== sig) {
        sledRec.sig = sig;
        for (const ch of sledRec.root.children.slice()) {
          if (ch !== sledRec.pip && ch !== sledRec.pickupGift && !(ch instanceof THREE.Mesh && !ch.material.visible)) {
            sledRec.root.remove(ch);
          }
        }
        sledRec.root.add(this.buildSledMesh(sim, o.delivered));
      }

      // Live wrapped gift arcing in the customer elf's hands from collection shelf onto their sled
      if (collectingNow && pGift) {
        if (sledRec.pickupGiftId !== pGift.id) {
          if (sledRec.pickupGift) sledRec.root.remove(sledRec.pickupGift);
          sledRec.pickupGift = this.f.wrappedGift(sledRec.root, pGift.quality, pGift.symbol);
          sledRec.pickupGiftId = pGift.id;
        }
        if (sledRec.pickupGift) {
          const p = Math.max(0, Math.min(1, (t - (pGift.pickup_start ?? t)) / L.PICKUP_SECONDS));
          const q = p * p * (3 - 2 * p);
          const j = pGift.index;
          sledRec.pickupGift.position.set(
            Math.sin(p * Math.PI) * 0.29,
            -0.30 * (1 - q) + (0.37 + j * 0.27) * q,
            0.636 * (1 - q) + 0.23 * q + Math.sin(p * Math.PI) * 0.14,
          );
          setHpr(sledRec.pickupGift, q * 180);
        }
      } else if (sledRec.pickupGift) {
        sledRec.root.remove(sledRec.pickupGift);
        sledRec.pickupGift = null;
        sledRec.pickupGiftId = null;
      }

      const pState: 'warn' | 'crit' | null =
        o.status === 'WAITING' && rem < 20 ? 'crit' : o.status === 'WAITING' && rem < 42 ? 'warn' : null;
      if (pState) {
        sledRec.pip.visible = true;
        if (pState !== sledRec.pipState) {
          sledRec.pipState = pState;
          sledRec.pip.material = getPatienceSpriteMaterial(pState);
        }
        const pulse = 1 + (pState === 'crit' ? 0.14 * Math.sin(t * 8.5) : 0.07 * Math.sin(t * 3.8));
        const sc = (pState === 'crit' ? 0.39 : 0.34) * pulse;
        sledRec.pip.scale.set(sc, sc, 1);
        const shakeX = pState === 'crit' ? Math.sin(t * 24) * 0.025 : 0;
        sledRec.pip.position.set(shakeX, 0, 1.58 + 0.035 * Math.sin(t * 4.5));
      } else {
        sledRec.pip.visible = false;
        sledRec.pipState = null;
      }
    }
    for (const [oid, rec] of this.sleds.entries()) {
      if (!liveOrders.has(oid)) {
        this.unregisterPickSubtree(rec.root);
        this.root.remove(rec.root);
        this.sleds.delete(oid);
      }
    }

    if (!near) return;

    // Interior updates (only when factory interior is visible!)
    this.building.update(headingDeg, focusLocal, wallMode, this.activeDoors, dt);
    if (this.worldGlobe) this.worldGlobe.rotation.z = t * 0.22;
    // Animate crackling layered flames in Santa's Office fireplace (flares up briefly when clicked!)
    const hearthBoost = this.hearthStokeUntil > nowSec ? 1 + 0.55 * Math.sin(Math.min(1, (this.hearthStokeUntil - nowSec) / 3.5) * Math.PI) : 1.0;
    for (const fl of this.hearthFlames) {
      const f1 = Math.sin(nowSec * fl.speed * (hearthBoost > 1.05 ? 1.35 : 1.0) + fl.phase);
      const f2 = Math.cos(nowSec * (fl.speed * 1.37) + fl.phase * 1.9);
      fl.mesh.scale.set(
        fl.sx * (1 + 0.12 * f2) * (1 + (hearthBoost - 1) * 0.45),
        fl.sx * 0.72 * (1 + 0.10 * f1) * (1 + (hearthBoost - 1) * 0.45),
        fl.sz * (1 + 0.24 * f1 + 0.09 * f2) * hearthBoost,
      );
      fl.mesh.rotation.x = 0.09 * f2;
      fl.mesh.rotation.y = 0.12 * f1;
      fl.mesh.position.x = fl.bx + 0.012 * f2;
    }

    const detailClose = film < 40;
    for (let i = 0; i < 8; i++) {
      this.ensurePressRoom(i, sim);
      const pr = this.presses.get(i);
      if (pr) {
        pr.update(sim, detailClose);
        const [ox, oy, oz] = pr.operatorPos;
        // Lift press operator cleanly above the pine operator rug (top z=0.054)
        elves.pushElf('barnaby', ox + this.offset.x, oy + this.offset.y, oz + 0.058, 180, 1.0, pr.operatorClip, t, 6 + i + this.castOffset);
      }
    }
    for (const c of this.cutters) c.update(sim);
    for (const [idx, sign] of this.cutterSigns.entries()) sign.visible = idx >= sim.tokenizers.length;

    setHpr(this.clockHand, 0, 0, (season.elapsed * 6) % 360);
    this.wrapper.update(sim);
    this.logistics.update(sim, this.routerHatch, this.returnReceiver, this.presses);

    // Dispatch hatch animation (opens whenever an order is travelling from dispatch to a press)
    const dispatchBusy = Object.values(sim.transfers).some(
      (tr) => tr.kind === 'letter' && tr.ready <= t && t < tr.start + 0.85,
    );
    this.routerHatch.update(t, dispatchBusy ? 1 : 0);

    // Underground lanes & carriers
    this.laneRoot.visible = underground && this.key === 'player';
    if (this.laneRoot.visible) {
      const seenCarriers = new Set<string>();
      for (const [tid, tr] of Object.entries(sim.transfers)) {
        if (t < tr.ready || t >= tr.arrival) continue;
        seenCarriers.add(tid);
        let cn = this.carrierMeshes.get(tid);
        if (!cn) {
          cn = new THREE.Group();
          this.f.box(cn, [0, 0, 0.04], [0.33, 0.26, 0.10], 'wood_light', { castShadow: false });
          this.f.box(cn, [0, 0, 0.13], [0.22, 0.18, 0.07], tr.kind === 'letter' ? 'paper' : 'copper', { castShadow: false });
          this.laneRoot.add(cn);
          this.carrierMeshes.set(tid, cn);
        }
        const a = tr.from;
        const b = tr.to;
        const d = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
        const p = Math.max(0, Math.min(1, (t - tr.start) / Math.max(0.001, tr.arrival - tr.start)));
        const travel = p * d;
        const horiz = Math.abs(a[0] - b[0]);
        let x = a[0];
        let y = a[1];
        if (travel <= horiz) x += horiz ? Math.sign(b[0] - a[0]) * travel : 0;
        else {
          x = b[0];
          y += b[1] !== a[1] ? Math.sign(b[1] - a[1]) * (travel - horiz) : 0;
        }
        cn.position.set(x, -y, 0.12);
      }
      for (const [tid, cn] of this.carrierMeshes.entries()) {
        if (!seenCarriers.has(tid)) {
          this.laneRoot.remove(cn);
          this.carrierMeshes.delete(tid);
        }
      }
    }

    // Staff elves: Head Elf (holding quill!), Reception Pip, Cutter Tink, Dispatch Barnaby, Wrapper Pip, 8 Engineering Tink crew
    elves.pushElf('tink', -7.7 + this.offset.x, 6.28 + this.offset.y, 0.055, 0, 1.15, 'writing', t, 73 + this.castOffset, 'quill');
    elves.pushElf('pip', -18 + this.offset.x, -2.92 + this.offset.y, 0.046, 0, 1.0, sim.reception_busy ? 'work' : 'idle', t, 481 + this.castOffset);
    elves.pushElf('pip', -7.5 + this.offset.x, -13.35 + this.offset.y, 0.055, 180, 1.0, this.wrapper.elfBusy ? 'work' : 'idle', t, 21 + this.castOffset);

    const cutPhase = (t * Math.PI * 2) / 14;
    elves.pushElf('tink', -1.35 + this.offset.x, -0.95 + 0.85 * Math.sin(cutPhase) + this.offset.y, 0.046, Math.cos(cutPhase) > 0 ? 180 : 0, 1.0, 'walk', t, 592 + this.castOffset);

    const routingNow = sim.pending.length > 0;
    setHpr(this.dispatchLever, 0, 0, routingNow ? Math.sin(t * 4.2) * 22 : Math.sin(t * 1.1) * 6);
    elves.pushElf('barnaby', -6.2 + this.offset.x, -5.42 + this.offset.y, 0.046, 180 + Math.sin(t * (routingNow ? 2.2 : 0.8)) * 14, 1.0, routingNow ? 'work' : 'idle', t, 444 + this.castOffset);

    // 8 Engineering crew (couriers walking corridors with copper disks during installs/repairs, else patrolling & working with wrenches!)
    const engStations: [number, number, number][] = [
      [18, 4.4, 180],
      [14, 6.0, 180],
      [19.95, 6.15, 0],
      [19.4, 6.05, 0],
      [15.6, 6.05, 0],
      [21.8, 6.25, 180],
      [20.8, 6.35, 180],
      [14, 4.35, 180],
    ];
    for (let i = 0; i < 8; i++) {
      const gpu = i < sim.gpus.length ? sim.gpus[i] : null;
      if (gpu && gpu.engineer_path && gpu.engineer_arrival !== undefined) {
        const start = gpu.install_start;
        const arr = gpu.engineer_arrival;
        const end = gpu.install_end;
        const path = gpu.engineer_path;
        const speed = L.engineerWalkSpeed(path, i);
        const backEnd = end + L.length(path) / speed;
        const strideT = t * Math.pow(speed / L.WALK_SPEED, 0.55);
        if (t >= start && t < backEnd) {
          if (t < arr) {
            const [pos, dir] = L.walkSample(path, (t - start) / Math.max(0.01, arr - start));
            const hdg = (Math.atan2(dir[0], -dir[1]) * 180) / Math.PI;
            elves.pushElf('tink', pos[0] + this.offset.x, pos[1] + this.offset.y, 0.046, hdg, 1.0, 'carry', strideT, 11 + i + this.castOffset, 'disk');
          } else if (t < end) {
            const endPt = path[path.length - 1];
            elves.pushElf('tink', endPt[0] + this.offset.x, endPt[1] + this.offset.y, 0.046, 180, 1.0, 'work', t, 11 + i + this.castOffset, t < arr + 1.5 ? 'disk' : 'wrench');
          } else {
            const rev = path.slice().reverse();
            const [pos, dir] = L.walkSample(rev, (t - end) / Math.max(0.01, backEnd - end));
            const hdg = (Math.atan2(dir[0], -dir[1]) * 180) / Math.PI;
            elves.pushElf('tink', pos[0] + this.offset.x, pos[1] + this.offset.y, 0.046, hdg, 1.0, 'walk', strideT, 11 + i + this.castOffset);
          }
          continue;
        }
      }
      const [sx, sy, sh] = engStations[i];
      elves.pushElf('tink', sx + this.offset.x, sy + this.offset.y, 0.046, sh, 1.0, sim.research_job && i < 3 ? 'work' : 'idle', t, 11 + i + this.castOffset, 'wrench');
    }

    this.testHead.position.z = 1.23 + (sim.research_job ? 0.05 * Math.sin(t * 2.3) : 0.018 * Math.sin(t * 0.8));
    setHpr(this.gaugeNeedle, 0, 0, -30 + Math.sin(t * 0.7) * 28);

    // Throttled wall boards & charts refresh (3 Hz)
    if (nowSec - this.lastBoardUpdate > 0.32) {
      this.lastBoardUpdate = nowSec;
      this.redrawWallCharts(season);

      if (this.key !== 'player') {
        this.researchText.setText(tr('world.refDisksBoard'));
        this.researchDetail.setText(tr('world.refDisksDetail'));
      } else {
        const cur = sim.research_job;
        if (cur) {
          this.researchText.setText(tr('world.researchingBoard', { name: glossary.researchName(cur.feature).toUpperCase() }));
          this.researchDetail.setText(tr('world.researchingDetail', { s: Math.max(0, cur.end - sim.now).toFixed(1) }));
        } else if (sim.pending_rollouts.length > 0) {
          this.researchText.setText(
            tr('world.diskReadyBoard', { name: glossary.researchName(sim.pending_rollouts[0]).toUpperCase() }),
          );
          this.researchDetail.setText(tr('world.diskReadyDetail'));
        } else {
          this.researchText.setText(
            tr('world.researchedBoard', { done: sim.researched.length, total: Object.keys(C.research).length }),
          );
          this.researchDetail.setText(tr('world.researchedDetail'));
        }
      }

      this.researchBulb.material = getStorybookMaterial({
        color: sim.pending_rollouts.length > 0 ? '#ffd84c' : sim.research_job ? '#f09436' : 'pine_dark',
        glow: sim.pending_rollouts.length > 0 || Boolean(sim.research_job),
      });

      for (let i = 0; i < 8; i++) {
        const has = i < sim.gpus.length && sim.gpus[i].status !== 'EMPTY';
        const rep = has && sim.gpus[i].status === 'REPAIRING';
        this.pegs[i].material = getStorybookMaterial({ color: rep ? 'red' : has ? 'gold' : 'wood_dark', metal: true });
      }
      const activeRooms = sim.gpus.filter((g) => g.status !== 'EMPTY').length;
      this.assignmentSummary.setText(tr('world.roomsConfigured', { n: activeRooms }));

      const rLbl = {
        round: tr('world.routerModeRound'),
        least: tr('world.routerModeLeast'),
        affinity: tr('world.routerModeAffinity'),
      }[sim.router];
      this.routerText.setText(tr('world.routerQueued', { n: sim.pending.length, mode: rLbl }));
      setHpr(this.routerWheel, sim.router_cursor * 45);
      this.routerCassette.material = getStorybookMaterial({
        color: { round: 'copper', least: 'gold', affinity: 'green' }[sim.router],
        tex: 'metal',
        metal: true,
      });

      const count = Math.min(7, sim.pending.length);
      if (count !== this.routerLetterCount) {
        this.routerLetterCount = count;
        while (this.routerLetters.children.length > 0) this.routerLetters.remove(this.routerLetters.children[0]);
        for (let j = 0; j < count; j++) {
          this.f.box(this.routerLetters, [-10, -4.70, 0.40 + j * 0.15], [1.1, 0.55, 0.025], 'paper', { castShadow: false });
        }
      }
    }
  }

  refreshLocale(displayName: string): void {
    this.marqueeTitle.setText(displayName.toUpperCase());
    for (const fn of this.localeUpdaters) fn();
    for (const [idx, lbl] of this.emptyRoomLabels) {
      lbl.setText(tr('world.emptyRoomPlaque', { r: idx + 1 }));
    }
    for (const p of this.presses.values()) p.refreshLocale();
    for (const c of this.cutters) c.refreshLocale();
    this.lastChartSig = '';
    this.lastBoardUpdate = -1;
  }

  resetViews(): void {
    this.logistics.clear();
    for (const rec of this.sleds.values()) this.root.remove(rec.root);
    this.sleds.clear();
    for (const cn of this.carrierMeshes.values()) this.laneRoot.remove(cn);
    this.carrierMeshes.clear();
    this.lastChartSig = '';
    this.lastBoardUpdate = -1;
  }
}

export class NorthPoleWorld {
  scene: THREE.Scene;
  f: Factory;
  elves: ElfFleet;
  sites!: Record<SiteKey, WorkshopSite>;
  pickables: THREE.Object3D[] = [];
  pickMap = new Map<THREE.Object3D, PickAction>();

  private santaYardGroup: THREE.Group | null = null;
  private santaBody: THREE.Object3D | null = null;
  private santaHead: THREE.Object3D | null = null;
  private santaArmL: THREE.Object3D | null = null;
  private santaArmR: THREE.Object3D | null = null;
  private calendarTitle: { setText: (s: string) => void } | null = null;
  private calendarScore: { setText: (s: string) => void } | null = null;
  private lastCalendarSig = '';
  private bayLabels = new Map<SiteKey, { name: { setText: (s: string) => void }; count: { setText: (s: string) => void } }>();
  private bayStacks = new Map<SiteKey, THREE.Group>();
  private bayHeldGifts = new Map<SiteKey, THREE.Group>();
  private bayCounts: Record<SiteKey, number> = { player: -1, vixen: -1, snowglobe: -1 };
  private yardBraziers: Array<{
    id: string;
    stokeUntil: number;
    flames: Array<{ mesh: THREE.Mesh; bx: number; by: number; sx: number; sz: number; speed: number; phase: number }>;
  }> = [];
  private lastNowSec = 0;
  private mapBanners: THREE.Group[] = [];
  private playerBannerTitle: { setText: (s: string) => void } | null = null;
  private worldLocaleUpdaters: Array<() => void> = [];
  private lastPlayerName = '';
  private snowMesh!: THREE.InstancedMesh;
  private snowData: Array<{ ox: number; oy: number; oz: number; speed: number; phase: number }> = [];
  private snowDummy = new THREE.Object3D();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.f = new Factory();
    this.elves = new ElfFleet();
  }

  async load(workshopName: string): Promise<void> {
    this.lastPlayerName = workshopName;
    const loader = new GLTFLoader();
    const loadGlb = (url: string, cast = true) =>
      new Promise<THREE.Group>((resolve, reject) => {
        loader.load(
          url,
          (gltf) => {
            upgradeGltfMaterials(gltf.scene, cast, true);
            resolve(gltf.scene);
          },
          undefined,
          reject,
        );
      });

    const [santaSleigh, santaYardDecor, siteExtPlayer, siteExtRival, workshopInterior, logisticsStatic] = await Promise.all([
      loadGlb('./assets/models/santa_sleigh.glb', true),
      loadGlb('./assets/models/santa_yard_decor.glb', true),
      loadGlb('./assets/models/site_exterior_player.glb', true),
      loadGlb('./assets/models/site_exterior_rival.glb', true),
      loadGlb('./assets/models/workshop_interior.glb', false),
      loadGlb('./assets/models/logistics_static.glb', false),
      this.elves.load(this.scene),
    ]);

    const models: LoadedModels = { santaSleigh, santaYardDecor, siteExtPlayer, siteExtRival, workshopInterior, logisticsStatic };

    // 1) Expansive snowy North Pole ground plane
    const ground = this.f.box(this.scene, [-8, 0, -0.55], [340, 260, 0.65], '#a6b8c0', {
      tex: 'snow',
      repeat: [16, 12],
      castShadow: false,
    });
    ground.receiveShadow = true;

    const registerGlobal = (mesh: THREE.Object3D, action: PickAction) => {
      this.pickables.push(mesh);
      this.pickMap.set(mesh, action);
    };

    const unregisterGlobalSubtree = (root: THREE.Object3D) => {
      const removed = new Set<THREE.Object3D>();
      root.traverse((obj) => {
        if (this.pickMap.delete(obj)) removed.add(obj);
      });
      if (removed.size > 0) {
        this.pickables = this.pickables.filter((m) => !removed.has(m));
      }
    };

    // 2) Three live factories
    this.sites = {
      player: new WorkshopSite('player', this.f, this.scene, models, registerGlobal, unregisterGlobalSubtree, workshopName),
      vixen: new WorkshopSite('vixen', this.f, this.scene, models, registerGlobal, unregisterGlobalSubtree, SITES.vixen.name),
      snowglobe: new WorkshopSite('snowglobe', this.f, this.scene, models, registerGlobal, unregisterGlobalSubtree, SITES.snowglobe.name),
    };

    // 3) Santa's Receiving Yard + Ornate Sleigh + Animated Father Christmas + 6 Reindeer
    this.buildSantaYard(models, registerGlobal, workshopName);

    // 4) Union-tessellated cobblestone delivery roads, post huts, lanterns, instanced forest & village banners
    this.buildRoadsAndLandscape(workshopName);

    // 5) GPU-instanced atmospheric snowfall
    this.buildSnow();
  }

  private buildSantaYard(
    models: LoadedModels,
    registerGlobal: (mesh: THREE.Object3D, action: PickAction) => void,
    workshopName: string,
  ): void {
    const f = this.f;
    const yard = new THREE.Group();
    this.santaYardGroup = yard;
    this.scene.add(yard);

    // Yard cobble top at +0.01 (cleanly above road z=0.00 and below bollard base z=+0.02 -> zero z-fighting!)
    f.box(yard, [0, -39, -0.06], [19, 18, 0.14], '#c6d2ce', { tex: 'cobble', repeat: [6, 6], castShadow: false });

    const sleigh = models.santaSleigh;
    sleigh.position.set(-1.15, -36.4, 0);
    setHpr(sleigh, 90);
    yard.add(sleigh);

    this.santaBody = sleigh.getObjectByName('santa_body') ?? null;
    this.santaHead = sleigh.getObjectByName('santa_head') ?? null;
    this.santaArmL = sleigh.getObjectByName('santa_arm_l') ?? null;
    this.santaArmR = sleigh.getObjectByName('santa_arm_r') ?? null;

    const santaPick = new THREE.Mesh(cachedBoxGeom(4.5, 2.8, 2.6), new THREE.MeshBasicMaterial({ visible: false }));
    santaPick.position.set(-1.15, -36.4, 1.3);
    yard.add(santaPick);
    registerGlobal(santaPick, {
      siteKey: 'santa',
      kind: 'season',
      data: 'sleigh',
      help: 'Santa’s sleigh · countdown, factory output and deliveries',
    });

    yard.add(models.santaYardDecor);

    // Live interactive flickering flames inside all 4 outdoor wrought-iron hearth braziers!
    const brazierFlameGeo = cachedLatheGeom(
      [
        [0.0, 0.0],
        [0.085, 0.04],
        [0.105, 0.13],
        [0.075, 0.27],
        [0.032, 0.40],
        [0.0, 0.50],
      ],
      10,
    );
    const brazierCoords: [number, number][] = [
      [-7.6, -46.2],
      [7.6, -46.2],
      [-7.6, -39.5],
      [7.6, -39.5],
    ];
    const bSpecs: Array<[number, number, number, number, string, number, number]> = [
      [0.0, 0.0, 1.15, 1.18, '#eb4c12', 5.8, 0.4],
      [-0.10, -0.06, 0.84, 0.88, '#f05c16', 6.9, 1.7],
      [0.10, 0.05, 0.80, 0.84, '#f56e1a', 7.4, 3.1],
      [-0.06, 0.08, 0.72, 0.80, '#ff8f1c', 8.1, 2.2],
      [0.07, -0.08, 0.68, 0.76, '#ff9c24', 7.7, 4.5],
      [-0.02, -0.02, 0.56, 0.70, '#ffd84c', 9.2, 1.1],
      [0.03, 0.02, 0.48, 0.62, '#ffeb82', 10.3, 3.8],
    ];
    brazierCoords.forEach(([bx, by], bi) => {
      const bid = `brazier_${bi}`;
      const br = new THREE.Group();
      br.position.set(bx, by, 1.07);
      yard.add(br);
      const flames: Array<{ mesh: THREE.Mesh; bx: number; by: number; sx: number; sz: number; speed: number; phase: number }> = [];
      for (const [fx, fy, sx, sz, col, speed, phase] of bSpecs) {
        const fm = new THREE.Mesh(brazierFlameGeo, getStorybookMaterial({ color: col, glow: true }));
        fm.position.set(fx, fy, 0);
        fm.scale.set(sx, sx, sz);
        fm.castShadow = false;
        fm.receiveShadow = false;
        br.add(fm);
        flames.push({ mesh: fm, bx: fx, by: fy, sx, sz, speed, phase: phase + bi * 1.37 });
      }
      const bPick = new THREE.Mesh(cachedBoxGeom(0.95, 0.95, 1.15), new THREE.MeshBasicMaterial({ visible: false }));
      bPick.position.set(0, 0, -0.15);
      br.add(bPick);
      registerGlobal(bPick, {
        siteKey: 'santa',
        kind: 'stoke',
        data: bid,
        help: 'Wrought-iron hearth brazier · click to stoke the fire!',
      });
      this.yardBraziers.push({ id: bid, stokeUntil: -10, flames });
    });

    // Three receiving bays with live toy counters & gift stacks
    const bayKeys: SiteKey[] = ['player', 'vixen', 'snowglobe'];
    for (const key of bayKeys) {
      const x = BAYS[key];
      const counter = new THREE.Group();
      yard.add(counter);
      f.box(counter, [x, -40.45, 0.44], [3.3, 0.80, 0.80], 'wood_dark', { tex: 'wood', repeat: [2, 1] });
      f.box(counter, [x, -40.45, 0.87], [3.5, 0.95, 0.12], 'wood_light', { tex: 'wood', repeat: [2, 1] });
      mergeStaticGroup(counter);

      const pl = new THREE.Group();
      pl.position.set(x + 1.05, -40.76, 1.06);
      setHpr(pl, 0, -22, 0);
      yard.add(pl);
      f.box(pl, [0, 0, 0], [1.26, 0.08, 0.38], 'wood_dark');
      f.box(pl, [0, -0.045, 0], [1.16, 0.02, 0.30], 'pine_dark');
      const dispName = key === 'player' ? workshopName : SITES[key].name;
      const nameLbl = f.textPlane(pl, dispName, [0, -0.06, 0.065], 1.10, 0.14, 'cream', null, 34);
      const countLbl = f.textPlane(pl, tr('world.bayToys', { n: 0 }), [0, -0.06, -0.075], 1.10, 0.16, 'gold', null, 40);
      this.bayLabels.set(key, { name: nameLbl, count: countLbl });

      const stack = new THREE.Group();
      stack.position.set(x - 1.35, -40.45, 0.93);
      yard.add(stack);
      this.bayStacks.set(key, stack);

      const bayPick = new THREE.Mesh(cachedBoxGeom(3.5, 1.1, 1.2), new THREE.MeshBasicMaterial({ visible: false }));
      bayPick.position.set(x, -40.45, 0.6);
      yard.add(bayPick);
      registerGlobal(bayPick, { siteKey: 'santa', kind: 'season', data: `bay_${key}`, help: `Santa’s receiving counter for ${dispName}` });
    }

    // Carved timber & snow-capped Christmas Countdown Board (sits directly behind the draped garland in santa_yard_decor!)
    const calBoard = new THREE.Group();
    yard.add(calBoard);
    f.box(calBoard, [0, -30.28, 2.7], [17.5, 0.28, 2.24], 'wood_dark', { tex: 'wood', repeat: [6, 1.5] });
    f.box(calBoard, [0, -30.36, 2.7], [16.8, 0.16, 1.94], 'pine_dark', { tex: 'enamel' });
    f.box(calBoard, [0, -30.28, 3.88], [17.8, 0.42, 0.20], 'snow', { tex: 'snow', repeat: [6, 1] });
    for (const px of [-7.5, 7.5]) {
      f.rod(calBoard, [px, -30.3, 0], [px, -30.3, 3.82], 0.10, 'wood_dark', { metal: false });
    }
    mergeStaticGroup(calBoard);
    this.calendarTitle = f.textPlane(yard, tr('units.daysUntilChristmas', { n: 90 }), [0, -30.47, 3.05], 15.6, 0.82, 'gold', null, 68);
    this.calendarScore = f.textPlane(yard, '', [0, -30.47, 2.35], 15.6, 0.44, 'cream', null, 40);
    const calPick = new THREE.Mesh(cachedBoxGeom(17.5, 0.6, 2.6), new THREE.MeshBasicMaterial({ visible: false }));
    calPick.position.set(0, -30.3, 2.7);
    yard.add(calPick);
    registerGlobal(calPick, { siteKey: 'santa', kind: 'season', data: 'calendar', help: 'Christmas calendar and all three factory scores' });
  }

  private buildRoadsAndLandscape(workshopName: string): void {
    const f = this.f;
    const land = new THREE.Group();
    this.scene.add(land);

    // Union-tessellated cobblestone roads
    const rects: [number, number, number, number][] = [];
    for (const key of ['player', 'vixen', 'snowglobe'] as const) {
      const [ox, oy] = SITES[key].offset;
      const pts = courierRoute(key).map(([x, y]) => [x + ox, y + oy] as const);
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, ay] = pts[i];
        const [bx, by] = pts[i + 1];
        rects.push([Math.min(ax, bx) - 1.1, Math.min(ay, by) - 1.1, Math.max(ax, bx) + 1.1, Math.max(ay, by) + 1.1]);
      }
    }
    const xs = Array.from(new Set(rects.flatMap((r) => [Math.round(r[0] * 1e5) / 1e5, Math.round(r[2] * 1e5) / 1e5]))).sort((a, b) => a - b);
    const ys = Array.from(new Set(rects.flatMap((r) => [Math.round(r[1] * 1e5) / 1e5, Math.round(r[3] * 1e5) / 1e5]))).sort((a, b) => a - b);

    const pos: number[] = [];
    const norm: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    let vc = 0;
    for (let i = 0; i < xs.length - 1; i++) {
      for (let j = 0; j < ys.length - 1; j++) {
        const cx = (xs[i] + xs[i + 1]) * 0.5;
        const cy = (ys[j] + ys[j + 1]) * 0.5;
        if (!rects.some(([x0, y0, x1, y1]) => cx > x0 && cx < x1 && cy > y0 && cy < y1)) continue;
        const quad: [number, number][] = [
          [xs[i], ys[j]],
          [xs[i + 1], ys[j]],
          [xs[i + 1], ys[j + 1]],
          [xs[i], ys[j + 1]],
        ];
        for (const [qx, qy] of quad) {
          // Road sits at -0.015 (cleanly below walkways z=0.00 & yard cobble +0.01, above snow -0.225 -> zero z-fighting!)
          pos.push(qx, qy, -0.015);
          norm.push(0, 0, 1);
          uvs.push(qx / 3.2, qy / 3.2);
        }
        idx.push(vc, vc + 1, vc + 2, vc, vc + 2, vc + 3);
        vc += 4;
      }
    }
    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    roadGeo.setIndex(idx);
    const roadMesh = new THREE.Mesh(roadGeo, getStorybookMaterial({ color: '#c2cec8', tex: 'cobble' }));
    roadMesh.receiveShadow = true;
    land.add(roadMesh);

    // 3 Letter dispatch post huts
    for (const key of ['player', 'vixen', 'snowglobe'] as const) {
      const [ox, oy] = SITES[key].offset;
      const hut = new THREE.Group();
      hut.position.set(ox - 45, oy - 3.1, 0);
      land.add(hut);
      f.box(hut, [0, 0, 0.8], [2.8, 2.1, 1.6], 'pine', { tex: 'wood_plank', repeat: [2, 1.5] });
      f.box(hut, [1.415, 0, 0.68], [0.04, 0.80, 1.35], 'wood_dark', { tex: 'wood' });
      f.box(hut, [0, 0, 1.7], [3.1, 2.4, 0.20], 'red', { tex: 'enamel' });
      f.box(hut, [0, 0, 1.82], [3.16, 2.46, 0.10], 'snow', { tex: 'snow', repeat: [2, 2] });
      f.box(hut, [-0.7, -1.1, 0.45], [0.52, 0.3, 0.65], 'copper', { metal: true });
      f.sphere(hut, [1.58, -0.56, 1.26], 0.075, 'gold', { glow: true, small: true });
      mergeStaticGroup(hut);
      const hutLbl = f.textPlane(hut, tr('world.lettersHut'), [0, -1.08, 1.08], 1.8, 0.30, 'gold', null, 40);
      this.worldLocaleUpdaters.push(() => hutLbl.setText(tr('world.lettersHut')));
    }

    // Courier road lanterns (merged into minimal draw calls!)
    const lanterns = new THREE.Group();
    land.add(lanterns);
    for (const key of ['player', 'vixen', 'snowglobe'] as const) {
      const [ox, oy] = SITES[key].offset;
      const pts = courierRoute(key).map(([x, y, z]) => [x + ox, y + oy, z] as const);
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const steps = Math.floor(dist / 13);
        const nx = Math.abs(b[0] - a[0]) > 0.1 ? 0 : 1.55;
        const ny = Math.abs(b[0] - a[0]) > 0.1 ? 1.55 : 0;
        for (let j = 1; j <= steps; j++) {
          const q = (j * 13) / Math.max(0.01, dist);
          const lx = a[0] + (b[0] - a[0]) * q + nx;
          const ly = a[1] + (b[1] - a[1]) * q + ny;
          f.cylinder(lanterns, [lx, ly, 0.09], 0.13, 0.14, 'iron', { tex: 'iron', metal: true, segs: 8, castShadow: false });
          f.cylinder(lanterns, [lx, ly, 1.12], 0.045, 2.0, 'pine_dark', { segs: 6, castShadow: false });
          f.sphere(lanterns, [lx, ly, 2.18], [0.14, 0.14, 0.20], 'gold', { glow: true, small: true, castShadow: false });
          f.lathe(lanterns, [lx, ly, 2.36], [[0.23, 0], [0.02, 0.16], [0, 0.17]], 'red', { segs: 8, castShadow: false });
        }
      }
    }
    mergeStaticGroup(lanterns);

    // GPU-Instanced snow-covered village fir trees (ALL ~80 trees in just 3 draw calls!)
    const treePlacements: Array<[number, number, number, number]> = [];
    const rng1 = mulberry32(1225);
    const clusters: [number, number][] = [
      [-72, 6], [-12, 26], [29, -8], [-96, -14], [-68, -14],
      [58, -18], [-22, -28], [24, -27], [76, 12],
    ];
    for (const [cx, cy] of clusters) {
      for (let k = 0; k < 4; k++) {
        const tx = cx + (rng1() * 6 - 3);
        const ty = cy + (rng1() * 6 - 3);
        if (isClearForTree(tx, ty)) treePlacements.push([tx, ty, -0.15, 0.7 + rng1() * 0.75]);
      }
    }
    for (const key of ['player', 'vixen', 'snowglobe'] as const) {
      const [ox, oy] = SITES[key].offset;
      for (let i = 0; i < 24; i++) {
        const r = mulberry32(i + 100);
        const lx = r() * 62 - 31;
        const ly = (r() < 0.5 ? -23 : 21) + (r() * 4 - 2);
        if (isClearForTree(lx + ox, ly + oy)) treePlacements.push([lx + ox, ly + oy, -0.20, 0.8 + r() * 1.0]);
      }
    }

    const nTrees = treePlacements.length;
    const trunkInst = new THREE.InstancedMesh(cachedCylinderGeom(0.10, 0.6, 8), getStorybookMaterial({ color: 'wood_dark', tex: 'wood' }), nTrees);
    const pineInst = new THREE.InstancedMesh(
      cachedLatheGeom([[0, 0], [0.72, 0], [0.52, 0.35], [0.58, 0.45], [0.36, 0.85], [0.42, 0.95], [0, 1.65]], 12),
      getStorybookMaterial({ color: 'pine_dark', tex: 'foliage', repeat: [2, 2] }),
      nTrees,
    );
    const snowCapInst = new THREE.InstancedMesh(
      cachedLatheGeom([[0, 0.14], [0.54, 0.14], [0.38, 0.52], [0.40, 0.62], [0.24, 1.02], [0, 1.72]], 12),
      getStorybookMaterial({ color: 'snow', tex: 'snow' }),
      nTrees,
    );
    pineInst.castShadow = true;
    pineInst.receiveShadow = true;
    const td = new THREE.Object3D();
    for (let i = 0; i < nTrees; i++) {
      const [tx, ty, tz, sc] = treePlacements[i];
      td.position.set(tx, ty, tz + 0.3 * sc);
      td.scale.setScalar(sc);
      td.updateMatrix();
      trunkInst.setMatrixAt(i, td.matrix);
      td.position.set(tx, ty, tz + 0.35 * sc);
      td.updateMatrix();
      pineInst.setMatrixAt(i, td.matrix);
      snowCapInst.setMatrixAt(i, td.matrix);
    }
    this.scene.add(trunkInst, pineInst, snowCapInst);

    // Distant Village Map banners (visible only when zoomed out to Village Map!)
    for (const key of ['player', 'vixen', 'snowglobe'] as const) {
      const [ox, oy] = SITES[key].offset;
      const b = new THREE.Group();
      b.position.set(ox - 3, oy + 3, 12.0);
      b.visible = false;
      this.scene.add(b);
      f.box(b, [0, 0.08, 0], [37.0, 0.18, 5.2], 'wood_dark', { castShadow: false });
      f.box(b, [0, 0.03, 0], [35.8, 0.12, 4.6], 'gold', { metal: true, castShadow: false });
      f.box(b, [0, 0, 0], [35.0, 0.10, 4.15], 'pine_dark', { castShadow: false });
      const titleStr = (key === 'player' ? workshopName : SITES[key].name).toUpperCase();
      const tLbl = f.textPlane(b, titleStr, [0, -0.14, 0.65], 32.5, 2.25, 'cream', null, 88);
      const subKey =
        key === 'player' ? 'world.marqueeSubPlayer' : key === 'vixen' ? 'world.bannerSubVixen' : 'world.bannerSubSnowglobe';
      const sLbl = f.textPlane(b, tr(subKey), [0, -0.14, -1.15], 28.5, 1.25, 'gold', null, 52);
      if (key === 'player') {
        this.playerBannerTitle = tLbl;
      } else {
        this.worldLocaleUpdaters.push(() => tLbl.setText(SITES[key].name.toUpperCase()));
      }
      this.worldLocaleUpdaters.push(() => sLbl.setText(tr(subKey)));
      this.mapBanners.push(b);
    }
  }

  private buildSnow(): void {
    const count = 64;
    this.snowMesh = new THREE.InstancedMesh(
      cachedSphereGeom(6, 5),
      new THREE.MeshBasicMaterial({ color: 0xeaf4f6 }),
      count,
    );
    this.snowMesh.frustumCulled = false;
    this.snowMesh.castShadow = false;
    this.scene.add(this.snowMesh);
    const rng = mulberry32(1224);
    for (let i = 0; i < count; i++) {
      this.snowData.push({
        ox: rng() * 2 - 1,
        oy: rng() * 2 - 1,
        oz: rng(),
        speed: 0.75 + rng() * 0.6,
        phase: rng() * Math.PI * 2,
      });
    }
  }

  setPlayerName(name: string): void {
    this.lastPlayerName = name;
    this.sites.player.marqueeTitle.setText(name.toUpperCase());
    this.bayLabels.get('player')?.name.setText(name);
    this.playerBannerTitle?.setText(name.toUpperCase());
    this.lastCalendarSig = '';
  }

  refreshLocale(playerName: string): void {
    this.lastPlayerName = playerName;
    if (!this.sites) return;
    this.sites.player.refreshLocale(playerName);
    this.sites.vixen.refreshLocale(SITES.vixen.name);
    this.sites.snowglobe.refreshLocale(SITES.snowglobe.name);
    this.bayLabels.get('player')?.name.setText(playerName);
    this.bayLabels.get('vixen')?.name.setText(SITES.vixen.name);
    this.bayLabels.get('snowglobe')?.name.setText(SITES.snowglobe.name);
    this.bayCounts = { player: -1, vixen: -1, snowglobe: -1 };
    this.playerBannerTitle?.setText(playerName.toUpperCase());
    for (const fn of this.worldLocaleUpdaters) fn();
    this.lastCalendarSig = '';
  }

  resolvePickHelp(act: PickAction): string {
    const base = (() => {
      switch (act.kind) {
        case 'stoke':
          return String(act.data ?? '').startsWith('hearth_') ? tr('tooltips.hearth') : tr('tooltips.brazier');
        case 'season': {
          const d = String(act.data ?? '');
          if (d === 'sleigh') return tr('tooltips.santaSleigh');
          if (d === 'calendar') return tr('tooltips.calendar');
          if (d.startsWith('bay_')) {
            const sk = d.slice(4) as SiteKey;
            const nm = sk === 'player' ? this.lastPlayerName || glossary.getWorkshopName() : SITES[sk].name;
            return tr('tooltips.santaCounter', { name: nm });
          }
          return tr('tooltips.calendar');
        }
        case 'charts':
          return act.data === 'marquee' ? tr('tooltips.marquee') : tr('tooltips.office');
        case 'master':
          return tr('tooltips.pedestal', { name: glossary.modelName(act.data as ModelKey) });
        case 'deploy':
          return tr('tooltips.layoutBoard');
        case 'research':
          return act.data === 'jig' ? tr('tooltips.testJig') : tr('tooltips.researchBoard');
        case 'buy_cutter':
          return tr('tooltips.addCutter');
        case 'cutter':
          return tr('tooltips.cutter');
        case 'router':
          return tr('tooltips.router');
        case 'wrapping':
          return tr('tooltips.wrapper');
        case 'build':
          return tr('tooltips.emptyRoom', { r: Number(act.data ?? 0) + 1 });
        case 'press':
          return tr('tooltips.press', { r: Number(act.data ?? 0) + 1 });
        case 'tile': {
          const idx = Array.isArray(act.data) ? Number(act.data[1] ?? 0) : 0;
          return tr('tooltips.tile', { slot: idx + 1 });
        }
        case 'tray':
          return tr('tooltips.tray');
        case 'disk':
          return tr('tooltips.disk');
        case 'inspect':
          return tr('tooltips.copyDock');
        case 'customer':
          return tr('tooltips.customer');
        default:
          return act.help;
      }
    })();
    if (act.siteKey === 'vixen' || act.siteKey === 'snowglobe') {
      return `${SITES[act.siteKey].name} · ${base}`;
    }
    return base;
  }

  stokeFire(fireId: string): void {
    const now = this.lastNowSec;
    if (fireId.startsWith('hearth_')) {
      const k = fireId.slice('hearth_'.length) as SiteKey;
      this.sites[k]?.stokeHearth(now);
      return;
    }
    const bz = this.yardBraziers.find((b) => b.id === fireId);
    if (bz) bz.stokeUntil = now + 3.5;
  }

  update(
    season: NorthPoleSeason,
    focusWorld: THREE.Vector3,
    film: number,
    headingDeg: number,
    camera: THREE.OrthographicCamera,
    wallMode: WallMode,
    stormMood: number,
    underground: boolean,
    qualityLow: boolean,
    dt: number,
    nowSec: number,
  ): void {
    this.elves.beginFrame(film, qualityLow);

    // Update all 3 factories
    for (const key of ['player', 'vixen', 'snowglobe'] as const) {
      this.sites[key].update(season, this.elves, focusWorld, film, headingDeg, wallMode, stormMood, underground, dt, nowSec);
    }

    // Cull Santa's Receiving Yard (sleigh, reindeer, yard decor) ONLY when well outside orthographic viewport bounds
    const yardNear = film > 105 || focusWorld.distanceTo(new THREE.Vector3(0, -39, 0)) < Math.max(48, film * 1.35 + 18);
    if (this.santaYardGroup) this.santaYardGroup.visible = yardNear;

    // Animate Santa & receiving yard elves + counters + countdown board + live interactive braziers (only when yard visible!)
    this.lastNowSec = nowSec;
    const t = season.player.now;
    if (yardNear) {
      for (const bz of this.yardBraziers) {
        const boost = bz.stokeUntil > nowSec ? 1 + 0.62 * Math.sin(Math.min(1, (bz.stokeUntil - nowSec) / 3.5) * Math.PI) : 1.0;
        const spdMul = boost > 1.05 ? 1.4 : 1.0;
        for (const fl of bz.flames) {
          const f1 = Math.sin(nowSec * fl.speed * spdMul + fl.phase);
          const f2 = Math.cos(nowSec * fl.speed * 1.33 * spdMul + fl.phase * 1.7);
          const xyMul = 1 + (boost - 1) * 0.45;
          fl.mesh.scale.set(
            fl.sx * (1 + 0.13 * f2) * xyMul,
            fl.sx * (1 + 0.13 * f1) * xyMul,
            fl.sz * (1 + 0.25 * f1 + 0.10 * f2) * boost,
          );
          fl.mesh.rotation.x = 0.12 * f2;
          fl.mesh.rotation.y = 0.12 * f1;
          fl.mesh.position.set(fl.bx + 0.016 * f2, fl.by + 0.016 * f1, 0);
        }
      }
      const outcomes = season.player.outcomes.slice(-12);
      const bad = outcomes.filter((o) => !o.success).length;
      const excited = season.player.log.some((l) => (l.kind === 'milestone' || l.kind === 'victory') && t - l.at < 12);
      const bob = excited ? Math.sin(t * 2.2) * 2.4 : Math.sin(t * 1.4) * 1.2;
      if (this.santaBody) setHpr(this.santaBody, 0, bob, 0);
      if (this.santaHead) setHpr(this.santaHead, Math.sin(t * 0.95) * 6.5, excited ? -3.5 + Math.sin(t * 2) * 2.8 : 2.5 + Math.sin(t * 1.3) * 2.0, 0);
      if (this.santaArmL) setHpr(this.santaArmL, 0, excited ? Math.sin(t * 2.8 + 1) * 2.2 : Math.sin(t * 1.5 + 0.5) * 1.0, 0);
      if (this.santaArmR) setHpr(this.santaArmR, 0, excited ? Math.sin(t * 2.8 - 1) * 2.2 : Math.sin(t * 1.5 - 0.5) * 1.0, 0);

      const bayKeys: SiteKey[] = ['player', 'vixen', 'snowglobe'];
      const recElves: ElfArchetypeKey[] = ['barnaby', 'pip', 'tink'];
      for (let i = 0; i < 3; i++) {
        const k = bayKeys[i];
        const s = season.factories[k];
        const st = season.stats(k);
        // Receiving-bay collector elf animation (matching game/village.py:423-428!):
        // Turns from arriving courier toward the receiving table holding a wrapped gift whenever a delivery arrives!
        const last = s.shipping_log.length > 0 ? s.shipping_log[s.shipping_log.length - 1] : null;
        const recent = Boolean(last && s.now - last.at < 2.0);
        const q = recent ? Math.max(0, Math.min(1, (s.now - last!.at) / 2.0)) : 0;
        const ex = BAYS[k] - 0.45;
        const ey = -41.4 + q * 0.20;
        const eHdg = recent ? q * 180 : 0;
        const eClip: ElfClipName = recent ? 'receive' : bad > 3 ? 'worried' : 'idle';
        this.elves.pushElf(recElves[i], ex, ey, 0, eHdg, 1.0, eClip, t, 29 + i);

        let held = this.bayHeldGifts.get(k);
        if (!held && this.santaYardGroup) {
          held = this.f.wrappedGift(this.santaYardGroup, 4, i);
          held.scale.setScalar(0.82);
          held.visible = false;
          this.bayHeldGifts.set(k, held);
        }
        if (held) {
          const showHeld = recent && q < 0.72;
          held.visible = showHeld;
          if (showHeld) {
            const hRad = (eHdg * Math.PI) / 180;
            // Position held gift cleanly in front of elf's outstretched hands (local y = -0.26, z = 0.66)
            held.position.set(ex + Math.sin(hRad) * 0.26, ey - Math.cos(hRad) * 0.26, 0.66 + Math.sin(q * Math.PI) * 0.06);
            setHpr(held, eHdg);
          }
        }
        if (this.bayCounts[k] !== st.delivered) {
          this.bayCounts[k] = st.delivered;
          this.bayLabels.get(k)?.count.setText(tr('world.bayToys', { n: fmtNum(st.delivered) }));
          const stack = this.bayStacks.get(k);
          if (stack) {
            while (stack.children.length > 0) stack.remove(stack.children[0]);
            const shown = Math.min(18, Math.ceil(st.delivered / 4));
            for (let g = 0; g < shown; g++) {
              const wg = this.f.wrappedGift(stack, (g % 5) + 2, g % 4);
              wg.position.set((g % 6) * 0.34, ((Math.floor(g / 6) % 2) - 0.5) * 0.32, Math.floor(g / 12) * 0.24);
            }
          }
        }
      }

      const calTitle =
        season.days_left <= 0
          ? tr('world.calendarOvertime')
          : tr('units.daysUntilChristmas', { n: Math.ceil(season.days_left) });
      const sp = season.stats('player').delivered;
      const sv = season.stats('vixen').delivered;
      const ss = season.stats('snowglobe').delivered;
      const pDisp = (this.lastPlayerName || glossary.getWorkshopName()).toUpperCase();
      const calScore = `${pDisp} ${fmtNum(sp)}  ·  ${SITES.vixen.name.toUpperCase()} ${fmtNum(sv)}  ·  ${SITES.snowglobe.name.toUpperCase()} ${fmtNum(ss)}`;
      const calSig = `${getLanguage()}|${calTitle}|${calScore}`;
      if (calSig !== this.lastCalendarSig) {
        this.lastCalendarSig = calSig;
        this.calendarTitle?.setText(calTitle);
        this.calendarScore?.setText(calScore);
      }
    }

    this.elves.endFrame();

    // Distant map banners billboard toward camera when zoomed out
    // (textPlane front faces -Y, so rotateX(-PI/2) aligns local -Y with camera +Z!)
    const showBanners = film > 105;
    for (const b of this.mapBanners) {
      b.visible = showBanners;
      if (showBanners) {
        b.quaternion.copy(camera.quaternion);
        b.rotateX(-Math.PI / 2);
      }
    }

    // Update GPU-instanced snowfall
    const span = Math.max(14, Math.min(130, film * 0.66));
    const height = Math.max(8, Math.min(26, film * 0.32));
    const sc = Math.max(0.024, Math.min(0.14, film * 0.0017)) * (1 + 0.38 * stormMood);
    const activeN = qualityLow ? Math.floor(14 + 18 * stormMood) : Math.floor(26 + 38 * stormMood);
    const vx = stormMood * 4.8;
    const vz = 1.25 + stormMood * 2.9;
    const cutawayOpen = film <= 105;
    let visCount = 0;

    for (let i = 0; i < activeN; i++) {
      const fl = this.snowData[i];
      const z = (((fl.oz * height - nowSec * vz * fl.speed) % height) + height) % height + 0.4;
      const x = focusWorld.x + ((((fl.ox + 0.5) * span + nowSec * vx * fl.speed + Math.sin(nowSec * 1.3 + fl.phase) * 0.7) % span + span) % span) - span * 0.5;
      const y = focusWorld.y + ((((fl.oy + 0.5) * span + Math.cos(nowSec * 0.9 + fl.phase) * 0.5) % span + span) % span) - span * 0.5;
      if (cutawayOpen) {
        let indoor = false;
        for (const key of ['player', 'vixen', 'snowglobe'] as const) {
          const [ox, oy] = SITES[key].offset;
          if (x - ox >= -23.4 && x - ox <= 23.4 && y - oy >= -16.4 && y - oy <= 9.4) {
            indoor = true;
            break;
          }
        }
        if (indoor) continue;
      }
      this.snowDummy.position.set(x, y, z);
      this.snowDummy.scale.setScalar(sc);
      this.snowDummy.updateMatrix();
      this.snowMesh.setMatrixAt(visCount++, this.snowDummy.matrix);
    }
    this.snowMesh.count = visCount;
    this.snowMesh.instanceMatrix.needsUpdate = true;
  }

  resetViews(): void {
    for (const key of ['player', 'vixen', 'snowglobe'] as const) {
      this.sites[key].resetViews();
      this.bayCounts[key] = -1;
    }
  }
}
