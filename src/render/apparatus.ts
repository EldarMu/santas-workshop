/**
 * Articulated production assemblies (`Belt`, `Hatch`, `Press`, `Cutter`, `Wrapper`).
 * Uses InstancedMesh for cabinet slots, latches, safety catches, and active heat glow
 * so an 8-press workshop renders full dynamic KV-cache cabinets in ~32 draw calls!
 */
import * as THREE from 'three';
import { t } from '../i18n';
import * as glossary from '../sim/glossary';
import { C, groupWeightWorkspace, moeSizes, type Simulation } from '../sim/simulation';
import type { GpuRecord, HardwareKey } from '../sim/types';
import {
  cachedBevelBoxGeom,
  cachedBoxGeom,
  cachedModelEmblemGeom,
  cachedWishSymbolGeom,
  Factory,
  mergeStaticGroup,
  setHpr,
} from './geometry';
import { getStorybookMaterial, patchStorybookMaterial } from './lighting';
import { getTexture, makeColor } from './palette';

export type RegisterPickFn = (
  obj: THREE.Object3D,
  kind: string,
  data: any,
  help: string,
  solid?: [number, number, number, number, number, number],
) => void;

function clamp(x: number, a = 0, b = 1): number {
  return Math.max(a, Math.min(b, x));
}
function smooth(t: number): number {
  const c = clamp(t);
  return c * c * (3 - 2 * c);
}
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class Belt {
  root: THREE.Group;
  private beltTex: THREE.Texture;
  private phase = 0;
  private lastT: number | null = null;

  constructor(
    f: Factory,
    parent: THREE.Object3D,
    pos: readonly [number, number, number],
    length = 2,
    width = 0.48,
    height = 0.65,
  ) {
    this.root = new THREE.Group();
    this.root.position.set(pos[0], pos[1], pos[2]);
    parent.add(this.root);

    const frame = new THREE.Group();
    this.root.add(frame);
    f.box(frame, [length * 0.5, 0, height - 0.09], [length + 0.15, width + 0.14, 0.16], 'pine_dark', { tex: 'enamel' });
    for (const x of [0, length]) {
      for (const sign of [-1, 1]) {
        f.cylinder(frame, [x, sign * width * 0.48, height * 0.5], 0.035, height, 'iron', { tex: 'iron', metal: true, segs: 8 });
      }
      const roller = f.cylinder(frame, [x, 0, height - 0.015], 0.10, width + 0.08, 'gold', { tex: 'metal', metal: true, segs: 12 });
      setHpr(roller, 0, 90, 0);
    }
    for (const sign of [-1, 1]) {
      f.rod(frame, [-0.06, sign * (width * 0.5 + 0.035), height + 0.035], [length + 0.06, sign * (width * 0.5 + 0.035), height + 0.035], 0.018, 'gold');
    }
    mergeStaticGroup(frame);

    this.beltTex = getTexture('belt_slat').clone();
    this.beltTex.needsUpdate = true;
    this.beltTex.repeat.set(Math.max(1, length / 0.15), 1);
    const mat = patchStorybookMaterial(new THREE.MeshPhongMaterial({ color: 0xffffff, map: this.beltTex, shininess: 10 }));
    const top = new THREE.Mesh(cachedBoxGeom(length, width, 0.042), mat);
    top.position.set(length * 0.5, 0, height - 0.008);
    top.receiveShadow = true;
    this.root.add(top);
  }

  update(t: number, speed = 0.45): void {
    if (this.lastT !== null && speed) {
      const dt = Math.max(0, t - this.lastT);
      this.phase = (this.phase + (dt * speed) / 0.15) % 1.0;
      this.beltTex.offset.x = -this.phase;
    }
    this.lastT = t;
  }
}

export class Hatch {
  root: THREE.Group;
  platform: THREE.Mesh;
  lid: THREE.Group;

  constructor(f: Factory, parent: THREE.Object3D, pos: readonly [number, number, number], color = 'pine') {
    this.root = new THREE.Group();
    this.root.position.set(pos[0], pos[1], pos[2]);
    parent.add(this.root);

    const frame = new THREE.Group();
    this.root.add(frame);
    f.box(frame, [0, 0, 0.07], [0.72, 0.67, 0.14], 'wood_dark', { tex: 'wood' });
    for (const sign of [-1, 1]) {
      f.box(frame, [sign * 0.35, 0, 0.16], [0.08, 0.72, 0.11], 'gold', { tex: 'metal', metal: true });
    }
    f.rod(frame, [-0.35, 0.34, 0.15], [0.35, 0.34, 0.15], 0.033, 'gold');
    mergeStaticGroup(frame);

    this.platform = f.box(this.root, [0, 0, 0.12], [0.58, 0.55, 0.06], color, { tex: 'enamel' });
    this.lid = new THREE.Group();
    this.lid.position.set(0, 0.34, 0.15);
    this.root.add(this.lid);
    f.box(this.lid, [0, -0.33, 0], [0.63, 0.66, 0.045], color, { tex: 'enamel' });
  }

  update(_t: number, opening = 0): void {
    const s = smooth(opening);
    setHpr(this.lid, 0, -s * 95, 0);
    this.platform.position.z = 0.12 - 0.45 * s;
  }
}

export class Press {
  gpuId: number;
  hardware: HardwareKey;
  capacity: number;
  rows: number;
  top: number;
  railZ: number;
  root: THREE.Group;
  operatorPos: [number, number, number];
  operatorClip: 'idle' | 'work' | 'worried' = 'idle';

  private tilePositions: THREE.Vector3[] = [];
  private ceramicInst: THREE.InstancedMesh;
  private latchInst: THREE.InstancedMesh;
  private safetyInst: THREE.InstancedMesh;
  private heatInst: THREE.InstancedMesh;
  private tagInst: THREE.InstancedMesh;
  private tag2Inst: THREE.InstancedMesh;
  private stampMeshes: Record<string, THREE.InstancedMesh> = {};
  private numberPlate: THREE.Mesh;
  private cubbyCloseGroup: THREE.Group;
  private tileColors: string[] = [];
  private lastDetailClose: boolean | null = null;
  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private fingers: THREE.Mesh[] = [];

  private intake: Belt;
  private output: Belt;
  inHatch: Hatch;
  outHatch: Hatch;
  private trayGate: THREE.Group;
  private gatePitch = -76;
  private feedWheel: THREE.Group;
  private flywheel: THREE.Group;
  private crankPin: THREE.Group;
  private crankRod: THREE.Mesh;
  private clutch: THREE.Group;
  private crosshead: THREE.Mesh;
  private ram: THREE.Group;
  private readyCam: THREE.Mesh;
  private outputGate: THREE.Mesh;
  private carriage: THREE.Group;
  private drop: THREE.Group;
  private rodSlide: THREE.Mesh;
  private tool: THREE.Group;
  private disk: THREE.Mesh;
  private socketClip: THREE.Mesh;
  private modeLamp: THREE.Mesh;
  private modeLampState: string | null = null;
  private puffs: Array<{ mesh: THREE.Mesh; born: number; dx: number }> = [];
  private puffIdx = 0;
  private lastPuffT = -99;
  private seenPresAt = -1;
  private preemptAt = -99;
  private fragAt = -99;
  private ejectStrip: THREE.Group;
  private dockCassettes: THREE.Group[] = [];
  private dockLamp: THREE.Mesh;
  private dockMoeTokens: THREE.Group[] = [];
  private beacon: THREE.Group;
  private beaconRing: THREE.Mesh;
  private beaconCore: THREE.Mesh;
  private beaconBar: THREE.Mesh;
  private beaconMode: string | null = null;
  private stripsGroup: THREE.Group;
  private stripSig = '';
  private nameplate: { setText: (s: string) => void };
  private f: Factory;
  private slotTarget = 0;
  private lastTime: number | null = null;
  private angle = 0;

  constructor(
    f: Factory,
    parent: THREE.Object3D,
    gpu: GpuRecord,
    pos: readonly [number, number, number],
    onPick: RegisterPickFn,
  ) {
    this.f = f;
    this.gpuId = gpu.id;
    this.hardware = gpu.hardware;
    this.capacity = C.hardware[this.hardware].capacity;
    this.rows = Math.floor(this.capacity / 8);
    this.top = 1.58 + this.rows * 0.30;
    this.railZ = this.top + 0.30;
    this.operatorPos = [pos[0] - 2.35, pos[1] - 1.46, 0];

    this.root = new THREE.Group();
    this.root.position.set(pos[0], pos[1], pos[2]);
    parent.add(this.root);

    const frame = new THREE.Group();
    this.root.add(frame);

    // Base feet, plinth, uprights, top crown, cabinet housing & copper backplane
    for (const x of [-1.9, 1.9]) {
      for (const y of [-0.8, 0.6]) {
        f.box(frame, [x, y, 0.12], [0.50, 0.55, 0.22], 'iron', { tex: 'iron', metal: true });
        f.cylinder(frame, [x, y, 0.25], 0.15, 0.18, 'gold', { tex: 'metal', metal: true, segs: 12 });
      }
    }
    f.box(frame, [0, -0.1, 0.32], [4.65, 2.2, 0.25], 'wood_dark', { tex: 'wood' });
    f.box(frame, [0, -0.1, 0.48], [4.47, 2.05, 0.13], 'pine', { tex: 'enamel' });
    f.box(frame, [0, -1.13, 0.46], [4.20, 0.04, 0.05], 'gold', { tex: 'metal', metal: true });
    for (const rx of [-2.05, -1.20, 0, 1.20, 2.05]) {
      f.sphere(frame, [rx, -1.15, 0.46], 0.022, 'gold', { metal: true, small: true, castShadow: false });
    }
    for (const x of [-1.88, 1.88]) {
      f.box(frame, [x, 0.43, (this.top + 0.52) * 0.5], [0.26, 0.35, this.top - 0.52], 'pine', { tex: 'enamel' });
      f.box(frame, [x, -0.3, 0.7], [0.30, 1.25, 0.25], 'pine', { tex: 'enamel' });
      f.box(frame, [x, -0.94, 0.70], [0.26, 0.04, 0.07], 'gold', { tex: 'metal', metal: true });
      for (const mz of [0.60, this.top - 0.14]) {
        const med = f.cylinder(frame, [x, 0.227, mz], 0.052, 0.045, 'gold', { tex: 'metal', metal: true, segs: 12, castShadow: false });
        setHpr(med, 0, 90, 0);
      }
    }
    f.box(frame, [0, 0.44, this.top], [4.35, 0.52, 0.32], 'pine', { tex: 'enamel' });
    f.box(frame, [0, 0.145, this.top + 0.02], [3.76, 0.025, 0.10], 'gold', { tex: 'metal', metal: true });
    f.box(frame, [0, 0.132, this.top - 0.015], [3.44, 0.024, 0.21], 'pine_dark', { tex: 'enamel', castShadow: false });
    for (const bx of [-2.02, 2.02]) {
      f.sphere(frame, [bx, 0.175, this.top + 0.01], 0.036, 'gold', { metal: true, small: true, castShadow: false });
    }

    // Cabinet backing, copper backplane, recessed dark-wood cubby frames (merged into frame!) & brass dividers
    f.box(frame, [0, 0.5, 1.53 + this.rows * 0.15], [3.6, 0.30, this.rows * 0.30 + 0.18], 'wood_dark', { tex: 'wood' });
    f.box(frame, [0, 0.31, 1.53 + this.rows * 0.15], [3.48, 0.045, this.rows * 0.30 + 0.10], 'copper', { tex: 'metal', metal: true });
    for (let i = 0; i < this.capacity; i++) {
      const cx = -1.47 + (i % 8) * 0.42;
      const cz = 1.67 + (this.rows - 1 - Math.floor(i / 8)) * 0.30;
      f.box(frame, [cx, 0.245, cz], [0.374, 0.13, 0.26], 'wood_dark', { castShadow: false });
    }
    f.pipe(frame, [[-1.74, 0.36, 0.58], [-1.74, 0.36, this.top - 0.26], [-1.55, 0.36, this.top - 0.26]], 0.045);
    for (let row = 0; row < this.rows; row++) {
      const z = 1.67 + row * 0.30;
      f.pipe(frame, [[-1.75, 0.30, z], [1.73, 0.30, z]], 0.023);
      f.box(frame, [0, 0.125, z - 0.12], [3.34, 0.024, 0.024], 'gold', { metal: true, castShadow: false });
    }
    // Gantry rails
    for (const z of [this.railZ, this.railZ + 0.13]) {
      f.rod(frame, [-2.12, -0.05, z], [2.62, -0.05, z], 0.035, 'iron');
    }
    f.box(frame, [2.45, 0.30, this.railZ - 0.05], [0.16, 0.8, 0.16], 'pine', { metal: true });

    // Intake feed deck, gearbox + brass steam-vent bell nozzle, press bed, works-disk socket plate, tray knob housing, copy dock
    f.box(frame, [-1.58, -0.58, 0.72], [0.44, 0.60, 0.08], 'wood_light', { tex: 'wood' });
    f.box(frame, [-1.58, -0.58, 0.60], [0.38, 0.50, 0.18], 'pine_dark', { tex: 'enamel' });
    f.box(frame, [-1.82, -0.24, 0.76], [0.10, 0.10, 0.26], 'iron', { tex: 'iron', metal: true });
    f.box(frame, [-1.58, -0.18, 0.78], [0.14, 0.10, 0.42], 'iron', { tex: 'iron', metal: true });
    f.box(frame, [-0.90, -0.10, 0.78], [0.64, 0.48, 0.48], 'pine', { tex: 'enamel' });
    f.cylinder(frame, [-0.90, -0.10, 1.18], 0.052, 0.32, 'iron', { tex: 'iron', metal: true, segs: 10 });
    f.lathe(frame, [-0.90, -0.10, 1.32], [[0.052, 0], [0.082, 0.07], [0.068, 0.10], [0.040, 0.08], [0, 0.04]], 'gold', { tex: 'metal', metal: true, segs: 12 });
    f.cylinder(frame, [-0.66, -0.24, 1.02], 0.072, 0.05, 'gold', { tex: 'metal', metal: true, segs: 10 });
    const fwAxle = f.cylinder(frame, [-0.90, -0.39, 0.95], 0.065, 0.18, 'gold', { tex: 'metal', metal: true, segs: 10 });
    setHpr(fwAxle, 0, 90, 0);
    f.box(frame, [-1.60, -0.99, 0.58], [0.24, 0.14, 0.14], 'iron', { tex: 'iron', metal: true });
    f.box(frame, [-0.22, -0.53, 0.88], [0.16, 0.14, 0.46], 'iron', { tex: 'iron', metal: true });
    f.box(frame, [0.72, -0.72, 0.69], [1.15, 0.78, 0.25], 'pine', { tex: 'enamel' });
    f.box(frame, [0.72, -0.72, 0.82], [1.17, 0.81, 0.08], 'gold', { tex: 'metal', metal: true });
    for (const x of [0.22, 1.20]) f.rod(frame, [x, -0.43, 0.84], [x, -0.43, 1.52], 0.035, 'iron');
    // Iron axle bracket & brass collar mounting the ready-cam cleanly onto the right upright (zero floating!)
    f.rod(frame, [1.20, -0.43, 1.25], [1.38, -0.43, 1.25], 0.024, 'iron');
    const camCollar = f.cylinder(frame, [1.23, -0.43, 1.25], 0.044, 0.045, 'iron', { metal: true, segs: 10 });
    setHpr(camCollar, 0, 0, 90);
    f.box(frame, [0.72, -0.43, 1.57], [1.18, 0.27, 0.16], 'pine', { tex: 'enamel' });
    f.box(frame, [-2.02, -0.83, 0.79], [0.35, 0.8, 0.13], 'pine_dark');
    f.box(frame, [-2.02, -1.14, 0.90], [0.35, 0.12, 0.45], 'pine_dark');
    const diskHub = f.cylinder(frame, [-2.02, -1.265, 0.90], 0.04, 0.025, 'iron', { metal: true, segs: 10 });
    setHpr(diskHub, 0, 90, 0);
    f.box(frame, [-2.34, -1.02, 0.75], [0.16, 0.43, 0.13], 'pine_dark');
    // Side copy-dock tray: iron side rails seated strictly ON TOP of gold deck (zero coplanar z-fighting!) + diagonal support brackets to upright!
    f.box(frame, [2.40, 0.28, 0.87], [0.62, 0.70, 0.12], 'gold', { metal: true });
    for (const sign of [-1, 1]) {
      f.box(frame, [2.40 + sign * 0.282, 0.28, 0.962], [0.036, 0.66, 0.062], 'iron', { metal: true });
      f.rod(frame, [1.94, 0.28 + sign * 0.22, 0.56], [2.44, 0.28 + sign * 0.22, 0.82], 0.024, 'iron');
    }
    const copyDock = new THREE.Object3D();
    copyDock.position.set(2.40, 0.28, 0.87);
    this.root.add(copyDock);

    mergeStaticGroup(frame);

    // Hardware nameplate text sitting crisply in front of the dark enamel nameplate backing
    this.nameplate = f.textPlane(this.root, glossary.hwName(this.hardware).toUpperCase(), [0, 0.112, this.top - 0.015], 3.32, 0.19, 'cream', null, 58);

    // GPU-Instanced Cabinet Slots matching game/apparatus.py 1:1!
    // Beveled ceramic tiles, properly hinged latches & safety catches, subtle warm heat glow,
    // paper ownership tags (tag & tag2), engraved cubby numbers, and 3D impressed stamps/emblems!
    const whiteMat = getStorybookMaterial({ color: '#ffffff' });
    const latchMat = getStorybookMaterial({ color: 'gold', metal: true });
    const safetyMat = getStorybookMaterial({ color: 'iron', metal: true });
    const heatMat = getStorybookMaterial({ color: '#d49b4e', glow: true, alpha: 0.48 });
    const tagMat = getStorybookMaterial({ color: '#ffffff' });
    const tag2Mat = getStorybookMaterial({ color: 'blue' });

    const tileGeo = cachedBevelBoxGeom(0.325, 0.07, 0.225, 0.022);
    // CRITICAL: Pivot latch at its LEFT hinge (-0.18) and safety at its TOP hinge (+0.10)!
    const latchGeo = new THREE.BoxGeometry(0.37, 0.032, 0.024);
    latchGeo.translate(0.18, 0, 0);
    const safetyGeo = new THREE.BoxGeometry(0.025, 0.038, 0.14);
    safetyGeo.translate(0, 0, -0.065);

    this.ceramicInst = new THREE.InstancedMesh(tileGeo, whiteMat, this.capacity);
    this.latchInst = new THREE.InstancedMesh(latchGeo, latchMat, this.capacity);
    this.safetyInst = new THREE.InstancedMesh(safetyGeo, safetyMat, this.capacity);
    this.heatInst = new THREE.InstancedMesh(cachedBoxGeom(0.28, 0.008, 0.185), heatMat, this.capacity);
    this.tagInst = new THREE.InstancedMesh(cachedBoxGeom(0.09, 0.018, 0.067), tagMat, this.capacity);
    this.tag2Inst = new THREE.InstancedMesh(cachedBoxGeom(0.065, 0.018, 0.067), tag2Mat, this.capacity);

    for (const im of [this.ceramicInst, this.latchInst, this.safetyInst, this.heatInst, this.tagInst, this.tag2Inst]) {
      im.castShadow = false;
      im.receiveShadow = false;
      im.frustumCulled = false;
    }
    this.tagInst.setColorAt(0, makeColor('paper'));
    if (this.tagInst.instanceColor) this.tagInst.instanceColor.needsUpdate = true;

    this.cubbyCloseGroup = new THREE.Group();
    this.root.add(this.cubbyCloseGroup);

    // Single transparent CanvasTexture sheet for ALL engraved cubby numbers (1..capacity) in 1 draw call!
    const numW = 3.50;
    const numH = this.rows * 0.30 + 0.10;
    const numCanvas = document.createElement('canvas');
    numCanvas.width = 1024;
    numCanvas.height = Math.max(256, this.rows * 96);
    const nctx = numCanvas.getContext('2d')!;
    nctx.fillStyle = '#3b2416';
    nctx.font = '700 22px Georgia, serif';
    nctx.textAlign = 'right';
    nctx.textBaseline = 'top';
    const centerZ = 1.67 + (this.rows - 1) * 0.15;
    for (let i = 0; i < this.capacity; i++) {
      const cx = -1.47 + (i % 8) * 0.42 + 0.15;
      const cz = 1.67 + (this.rows - 1 - Math.floor(i / 8)) * 0.30 + 0.095;
      const px = ((cx + numW * 0.5) / numW) * numCanvas.width;
      const py = (1 - (cz - (centerZ - numH * 0.5)) / numH) * numCanvas.height;
      nctx.fillText(String(i + 1), px, py);
    }
    const numTex = new THREE.CanvasTexture(numCanvas);
    numTex.minFilter = THREE.LinearMipmapLinearFilter;
    numTex.magFilter = THREE.LinearFilter;
    numTex.colorSpace = THREE.NoColorSpace;
    const numGeo = new THREE.PlaneGeometry(numW, numH);
    numGeo.rotateX(Math.PI / 2);
    this.numberPlate = new THREE.Mesh(
      numGeo,
      new THREE.MeshBasicMaterial({ map: numTex, transparent: true, depthWrite: false }),
    );
    this.numberPlate.position.set(0, 0.108, centerZ);
    this.numberPlate.renderOrder = 2;
    this.cubbyCloseGroup.add(this.numberPlate);

    // 3D Impressed wish-symbol & model-emblem InstancedMeshes (close-up cabinet stamps!)
    const stampSpecs: Array<[string, THREE.BufferGeometry, number]> = [
      ['wish0', cachedWishSymbolGeom(0), this.capacity * 2],
      ['wish1', cachedWishSymbolGeom(1), this.capacity * 2],
      ['wish2', cachedWishSymbolGeom(2), this.capacity * 2],
      ['wish3', cachedWishSymbolGeom(3), this.capacity * 2],
      ['small', cachedModelEmblemGeom('small'), this.capacity],
      ['medium', cachedModelEmblemGeom('medium'), this.capacity],
      ['large', cachedModelEmblemGeom('large'), this.capacity],
      ['workspace', cachedModelEmblemGeom('workspace'), this.capacity],
    ];
    for (const [k, sgeo, maxN] of stampSpecs) {
      const sm = new THREE.InstancedMesh(sgeo, whiteMat, maxN);
      sm.castShadow = false;
      sm.receiveShadow = false;
      sm.frustumCulled = false;
      // Pre-allocate instanceColor buffer before first WebGL draw so dynamic count 0 -> N always renders!
      sm.setColorAt(0, makeColor('cream'));
      if (sm.instanceColor) sm.instanceColor.needsUpdate = true;
      sm.count = 0;
      this.stampMeshes[k] = sm;
      this.cubbyCloseGroup.add(sm);
    }

    for (let i = 0; i < this.capacity; i++) {
      const x = -1.47 + (i % 8) * 0.42;
      const z = 1.67 + (this.rows - 1 - Math.floor(i / 8)) * 0.30;
      this.tilePositions.push(new THREE.Vector3(x, -0.03, z));
      this.tileColors.push('');

      this.dummy.position.set(x, 0.17, z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.ceramicInst.setMatrixAt(i, this.dummy.matrix);
      this.ceramicInst.setColorAt(i, makeColor('ceramic'));

      // Invisible lightweight tile pick target
      const pickDummy = new THREE.Object3D();
      pickDummy.position.set(x, 0.17, z);
      this.root.add(pickDummy);
      onPick(pickDummy, 'tile', [this.gpuId, i], `Cabinet position ${i + 1}`, [0, -0.02, 0, 0.18, 0.13, 0.13]);
    }
    this.ceramicInst.instanceMatrix.needsUpdate = true;
    if (this.ceramicInst.instanceColor) this.ceramicInst.instanceColor.needsUpdate = true;
    this.root.add(this.ceramicInst, this.heatInst);
    this.cubbyCloseGroup.add(this.latchInst, this.safetyInst, this.tagInst, this.tag2Inst);

    // Gantry carriage (with iron wheels) + vertical elevator + tool punch + twin gripper fingers
    this.carriage = new THREE.Group();
    this.carriage.position.set(-1.4, -0.18, this.railZ);
    this.root.add(this.carriage);
    f.box(this.carriage, [0, 0, 0], [0.35, 0.30, 0.27], 'gold', { metal: true });
    for (const wx of [-0.10, 0.10]) {
      const wh = f.cylinder(this.carriage, [wx, 0.10, 0.07], 0.07, 0.045, 'iron', { metal: true, segs: 12 });
      setHpr(wh, 0, 90, 0);
    }
    this.drop = new THREE.Group();
    this.carriage.add(this.drop);
    this.rodSlide = f.cylinder(this.drop, [0, 0, -0.4], 0.035, 0.8, 'iron', { metal: true, segs: 8 });
    this.tool = new THREE.Group();
    this.drop.add(this.tool);
    f.box(this.tool, [0, -0.04, 0], [0.24, 0.23, 0.18], 'pine_light', { tex: 'enamel' });
    const punch = f.cylinder(this.tool, [0, 0.10, 0], 0.055, 0.19, 'gold', { metal: true, segs: 10 });
    setHpr(punch, 0, 90, 0);
    mergeStaticGroup(this.tool);
    for (const sign of [-1, 1]) {
      this.fingers.push(f.box(this.tool, [sign * 0.12, 0.12, -0.015], [0.035, 0.20, 0.055], 'iron', { metal: true, castShadow: false }));
    }

    // Belts & hatches
    this.intake = new Belt(f, this.root, [-3.05, -0.58, 0], 1.25, 0.56, 0.72);
    this.output = new Belt(f, this.root, [1.35, -0.72, 0], 1.4, 0.58, 0.82);
    this.inHatch = new Hatch(f, this.root, [-3.4, 1.1, 0], 'pine');
    this.outHatch = new Hatch(f, this.root, [2.96, -0.72, 0], 'copper');

    // Wave gate, eject strip, feed wheel, flywheel, crank, clutch, crosshead, ram
    this.trayGate = new THREE.Group();
    this.trayGate.position.set(-1.82, -0.24, 0.88);
    this.root.add(this.trayGate);
    f.box(this.trayGate, [0, -0.33, 0], [0.055, 0.66, 0.065], '#ffffff', { tex: 'wrap_crimson', repeat: [1, 3] });
    f.box(this.trayGate, [0, -0.67, 0], [0.070, 0.055, 0.082], 'gold', { metal: true });
    mergeStaticGroup(this.trayGate);
    setHpr(this.trayGate, 0, -76, 0);

    this.ejectStrip = new THREE.Group();
    this.ejectStrip.visible = false;
    this.root.add(this.ejectStrip);
    f.box(this.ejectStrip, [0, 0, 0], [0.54, 0.16, 0.024], 'paper', { tex: 'paper', castShadow: false });

    this.feedWheel = new THREE.Group();
    this.feedWheel.position.set(-1.58, -0.30, 0.95);
    this.root.add(this.feedWheel);
    this.makeWheel(this.feedWheel, 0.12);

    this.flywheel = new THREE.Group();
    this.flywheel.position.set(-0.90, -0.47, 0.95);
    this.root.add(this.flywheel);
    this.makeWheel(this.flywheel, 0.31);
    this.crankPin = new THREE.Group();
    this.crankPin.position.set(0.20, -0.06, 0);
    this.flywheel.add(this.crankPin);
    const pinMesh = f.cylinder(this.crankPin, [0, 0, 0], 0.04, 0.10, 'gold', { metal: true, segs: 8 });
    setHpr(pinMesh, 0, 90, 0);
    this.crankRod = f.cylinder(this.root, [0, 0, 0], 0.03, 1, 'copper', { metal: true, segs: 8 });

    this.clutch = new THREE.Group();
    this.clutch.position.set(-1.60, -0.99, 0.62);
    this.root.add(this.clutch);
    f.rod(this.clutch, [0, 0, 0], [0, 0, 0.36], 0.03, 'gold');
    f.sphere(this.clutch, [0, 0, 0.39], 0.068, 'red', { tex: 'enamel', small: true });
    mergeStaticGroup(this.clutch);

    this.crosshead = f.box(this.root, [-0.22, -0.53, 0.95], [0.12, 0.16, 0.12], 'gold', { metal: true });

    this.ram = new THREE.Group();
    this.ram.position.set(0.72, -0.72, 1.32);
    this.root.add(this.ram);
    f.cylinder(this.ram, [0, 0, 0.18], 0.07, 0.45, 'iron', { metal: true, segs: 10 });
    f.box(this.ram, [0, 0, 0], [0.67, 0.57, 0.17], 'pine_light', { tex: 'enamel' });
    f.box(this.ram, [0, 0, -0.10], [0.55, 0.45, 0.07], 'gold', { metal: true });
    mergeStaticGroup(this.ram);

    this.readyCam = f.cylinder(this.root, [1.38, -0.43, 1.25], 0.095, 0.052, 'gold', { metal: true, segs: 14 });
    setHpr(this.readyCam, 0, 0, 90);
    this.outputGate = f.box(this.root, [1.3, -0.72, 0.99], [0.04, 0.63, 0.32], 'pine_dark', { metal: true });

    // Mode jewel lamp + 3 steam puffs
    this.modeLamp = f.sphere(this.root, [-0.66, -0.24, 1.07], 0.058, 'iron', { small: true });
    for (let i = 0; i < 3; i++) {
      const pn = f.sphere(this.root, [-0.90, -0.10, 1.44], 0.06, 'cream', { small: true, castShadow: false });
      pn.visible = false;
      this.puffs.push({ mesh: pn, born: -99, dx: 0 });
    }

    // Side-dock backpressure cassettes & MoE waiting tokens
    for (let ci = 0; ci < 3; ci++) {
      const cn = new THREE.Group();
      cn.position.set(2.40, 0.28, 0.99 + ci * 0.145);
      f.box(cn, [0, 0, 0], [0.36, 0.28, 0.12], 'copper', { metal: true });
      f.box(cn, [0, -0.145, 0], [0.24, 0.02, 0.075], 'paper', { castShadow: false });
      cn.visible = false;
      this.root.add(cn);
      this.dockCassettes.push(cn);
    }
    this.dockLamp = f.sphere(this.root, [2.40, -0.09, 0.95], 0.052, '#f2a838', { glow: true, small: true });
    this.dockLamp.visible = false;

    const exCols = ['gold', 'green', 'copper', 'red'];
    for (let mi = 0; mi < 4; mi++) {
      const mn = new THREE.Group();
      mn.position.set(2.40, 0.06 + mi * 0.15, 1.01);
      f.box(mn, [0, 0, -0.03], [0.26, 0.11, 0.05], 'wood_dark', { castShadow: false });
      f.wishPiece(mn, mi, [0, 0, 0.045], 0.06, exCols[mi]);
      mn.visible = false;
      this.root.add(mn);
      this.dockMoeTokens.push(mn);
    }

    // Works disk & tray knob
    this.disk = f.cylinder(this.root, [-2.02, -1.23, 0.90], 0.14, 0.05, 'copper', { metal: true, segs: 14 });
    setHpr(this.disk, 0, 90, 0);
    this.socketClip = f.box(this.root, [-2.02, -1.30, 1.08], [0.25, 0.04, 0.05], 'gold', { metal: true });
    const knob = f.cylinder(this.root, [-2.34, -1.22, 0.81], 0.09, 0.07, 'gold', { metal: true, segs: 12 });
    setHpr(knob, 0, 90, 0);

    // Overhead status beacon
    this.beacon = new THREE.Group();
    this.beacon.position.set(0, 0.44, this.top + 0.16);
    this.beacon.visible = false;
    this.root.add(this.beacon);
    f.cylinder(this.beacon, [0, 0, 0.16], 0.055, 0.32, 'gold', { metal: true, segs: 10 });
    f.cylinder(this.beacon, [0, 0, 0.32], 0.15, 0.06, 'pine_dark', { metal: true, segs: 12 });
    this.beaconRing = f.ring(this.beacon, [0, 0, 0.44], 0.20, 0.032, 'gold', { metal: true });
    this.beaconCore = f.sphere(this.beacon, [0, 0, 0.44], 0.14, 'gold', { metal: true, glow: true, small: true });
    this.beaconBar = f.box(this.beacon, [0, 0, 0.44], [0.34, 0.06, 0.06], 'cream', { metal: true });

    this.stripsGroup = new THREE.Group();
    this.root.add(this.stripsGroup);

    // Interactive pick targets (knobs/disk/dock take priority over coarse press box)
    onPick(knob, 'tray', this.gpuId, 'Tray gate: click to adjust admitted orders', [0, 0, 0, 0.15, 0.15, 0.15]);
    onPick(this.disk, 'disk', this.gpuId, 'Works-disk socket: inspect installed mechanisms', [0, 0, 0, 0.18, 0.12, 0.18]);
    onPick(copyDock, 'inspect', this.gpuId, 'State-copy cradle and topology', [0, 0, 0, 0.36, 0.40, 0.18]);
    onPick(this.root, 'press', this.gpuId, `Inspect Press Room ${this.gpuId + 1} and its physical cabinet`, [0, 0, 1.4, 2.5, 1.0, 1.7]);

    // Skip shadow-map pass for tiny animated press sub-parts (keep crisp shadows from merged main frame!)
    for (const part of [
      this.carriage,
      this.trayGate,
      this.feedWheel,
      this.flywheel,
      this.crankRod,
      this.clutch,
      this.crosshead,
      this.ram,
      this.readyCam,
      this.outputGate,
      this.modeLamp,
      this.disk,
      this.socketClip,
      knob,
      this.beacon,
      this.intake.root,
      this.output.root,
      this.inHatch.root,
      this.outHatch.root,
    ]) {
      part.traverse((o) => {
        if (o instanceof THREE.Mesh) o.castShadow = false;
      });
    }
  }

  private makeWheel(parent: THREE.Object3D, radius: number): void {
    const f = this.f;
    const ring = f.ring(parent, [0, 0, 0], radius, 0.04, 'copper', { metal: true });
    setHpr(ring, 0, 90, 0);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI * 2) / 8;
      f.rod(parent, [0, 0, 0], [Math.sin(a) * radius, 0, Math.cos(a) * radius], 0.022, 'gold');
    }
    const hub = f.cylinder(parent, [0, 0, 0], 0.075, 0.12, 'gold', { metal: true, segs: 10 });
    setHpr(hub, 0, 90, 0);
    mergeStaticGroup(parent);
  }

  private moveRod(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const delta = new THREE.Vector3().subVectors(b, a);
    const len = Math.max(0.01, delta.length());
    mesh.position.copy(mid);
    mesh.scale.set(1, 1, len);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), delta.normalize());
  }

  update(sim: Simulation, detailClose: boolean): void {
    const gpu = sim.gpus[this.gpuId];
    if (!gpu || gpu.status === 'EMPTY') return;
    const g = sim.groups[gpu.group];
    if (!g) return;
    const job = g.busy ? sim.jobs[g.busy] : undefined;
    const t = sim.now;
    const elapsed = Math.max(0, t - (this.lastTime ?? t));
    this.lastTime = t;
    const busy = Boolean(job && t < job.numeric_end);
    const phase = job ? job.phase : 'IDLE';
    const T = g.members.length;
    const [W, WS] = groupWeightWorkspace(g.model, g.precision, g.role, T, g.experts ?? [], this.capacity);

    // Flywheel, crank & crosshead
    const driveTime = sim.driveTime(g);
    const baseAngle = driveTime * (this.hardware === 'A100' ? 125 : 210);
    this.angle = baseAngle + (busy && phase === 'PREFILL' ? 8.0 * Math.sin(baseAngle * 0.14) : 0);
    setHpr(this.flywheel, 0, 0, this.angle);
    setHpr(this.feedWheel, 0, 0, this.angle * 0.7);
    const rad = (this.angle * Math.PI) / 180;
    const crank = new THREE.Vector3(-0.90 + Math.cos(rad) * 0.20, -0.53, 0.95 - Math.sin(rad) * 0.20);
    const cz = 0.95 + Math.sin(rad) * 0.14;
    this.crosshead.position.z = cz;
    this.moveRod(this.crankRod, crank, new THREE.Vector3(-0.22, -0.53, cz));

    setHpr(this.clutch, 0, 0, busy ? -18 : 12);
    setHpr(this.readyCam, 0, 90, phase === 'READY_FIRST_STAMP' ? 45 : 0);

    // Wave gate
    const gateClosed = g.settings.mode === 'STATIC' && g.wave;
    this.gatePitch = lerp(this.gatePitch, gateClosed ? 0 : -76, Math.min(1, elapsed * 14 + 0.18));
    setHpr(this.trayGate, 0, this.gatePitch, 0);
    this.outputGate.position.z = g.role === 'prefill' || g.role === 'moe_expert' ? 1.25 : 0.55;
    this.intake.update(t, busy ? 0.45 : 0);
    this.output.update(t, 0.7);

    // Consume rate-limited presentation cues
    for (const ev of sim.presentation) {
      const eat = ev.at ?? -1;
      if (eat <= this.seenPresAt) continue;
      if (ev.kind === 'decode_stamp' && ev.gpu === this.gpuId && t - this.lastPuffT >= 0.35) {
        this.lastPuffT = t;
        const pf = this.puffs[this.puffIdx++ % this.puffs.length];
        pf.born = t;
        pf.dx = ((this.puffIdx % 3) - 1) * 0.035;
      } else if (ev.kind === 'preempt' && ev.group === g.id && t - this.preemptAt >= 1.2) {
        this.preemptAt = t;
      } else if (ev.kind === 'frag_bonk' && ev.group === g.id && t - this.fragAt >= 1.5) {
        this.fragAt = t;
      }
    }
    if (sim.presentation.length > 0) {
      this.seenPresAt = Math.max(this.seenPresAt, sim.presentation[sim.presentation.length - 1].at ?? this.seenPresAt);
    }

    // Mode heartbeat lamp
    const lstate =
      busy && phase === 'PREFILL'
        ? 'prefill'
        : busy && (phase === 'DECODE' || phase === 'READY_FIRST_STAMP')
          ? 'decode'
          : busy && phase === 'EXPERT'
            ? 'expert'
            : 'idle';
    if (lstate !== this.modeLampState) {
      this.modeLampState = lstate;
      const col = { prefill: '#f09436', decode: '#4fd482', expert: '#e8be4a', idle: 'iron' }[lstate]!;
      this.modeLamp.material = getStorybookMaterial({ color: col, glow: lstate !== 'idle' });
    }

    // Steam puffs
    for (const pf of this.puffs) {
      const age = t - pf.born;
      if (age >= 0 && age < 0.85) {
        const u = age / 0.85;
        pf.mesh.visible = true;
        pf.mesh.position.set(-0.90 + pf.dx * u, -0.10 + 0.04 * Math.sin(u * 4), 1.42 + u * 0.62);
        const sc = 0.055 + 0.105 * Math.sin(Math.min(1, u * 1.15) * Math.PI * 0.75) * (1 - 0.45 * u);
        pf.mesh.scale.setScalar(Math.max(0.015, sc));
      } else {
        pf.mesh.visible = false;
      }
    }

    // Preemption eject strip
    const preAge = t - this.preemptAt;
    if (preAge >= 0 && preAge < 0.65) {
      const u = preAge / 0.65;
      this.ejectStrip.visible = true;
      this.ejectStrip.position.set(lerp(-1.68, -2.78, u), -0.58, 0.81 + 0.24 * Math.sin(u * Math.PI));
      setHpr(this.ejectStrip, u * 28, 0, 26 * Math.sin(u * Math.PI));
    } else {
      this.ejectStrip.visible = false;
    }

    // Side-dock P/D backpressure cassettes & MoE tokens
    let pdWait = 0;
    for (const eid of g.executions) if (sim.executions[eid]?.phase === 'WAIT_DECODE_CAPACITY') pdWait++;
    for (let ci = 0; ci < this.dockCassettes.length; ci++) {
      const show = ci < Math.min(3, pdWait);
      this.dockCassettes[ci].visible = show;
      if (show) this.dockCassettes[ci].position.z = 0.99 + ci * 0.145 + 0.016 * Math.sin(t * 5 + ci * 1.1);
    }
    this.dockLamp.visible = pdWait > 0;
    if (pdWait > 0) this.dockLamp.scale.setScalar(0.052 * (1 + 0.18 * Math.sin(t * 7.5)));

    const exQ = g.expert_queue ?? [];
    for (let mi = 0; mi < this.dockMoeTokens.length; mi++) {
      const show = pdWait === 0 && mi < Math.min(4, exQ.length);
      this.dockMoeTokens[mi].visible = show;
      if (show) this.dockMoeTokens[mi].position.z = 1.01 + 0.014 * Math.sin(t * 6 + mi * 0.9);
    }

    // Frag-bonk shudder & admitted wish strips
    const fragAge = t - this.fragAt;
    const fragFlash = fragAge >= 0 && fragAge < 0.65;
    this.stripsGroup.position.x = fragFlash ? Math.sin(fragAge * 28) * 0.045 : 0;
    const sig = g.executions.join(',');
    if (sig !== this.stripSig) {
      this.stripSig = sig;
      while (this.stripsGroup.children.length > 0) this.stripsGroup.remove(this.stripsGroup.children[0]);
      const symCols = ['gold', 'pine', 'copper', 'red'] as const;
      for (let j = 0; j < Math.min(8, g.executions.length); j++) {
        const eid = g.executions[j];
        const ordId = sim.executions[eid]?.order;
        const syms = (ordId ? sim.orders[ordId]?.symbols : undefined)?.slice(0, 4) ?? [0, 1, 2];
        const sy = -0.65 + j * 0.09;
        const sz = 0.77 + j * 0.015;
        this.f.box(this.stripsGroup, [-2.62, sy, sz], [0.58, 0.075, 0.018], 'paper', {
          tex: 'paper',
          castShadow: false,
        });
        const step = 0.44 / Math.max(1, syms.length);
        const startX = -2.84 + step * 0.5;
        for (let si = 0; si < syms.length; si++) {
          const sym = syms[si] % 4;
          const piece = this.f.wishPiece(this.stripsGroup, sym, [startX + si * step, sy, sz + 0.013], 0.032, symCols[sym]);
          setHpr(piece, 0, -90, 0);
        }
      }
    }

    // Update GPU-instanced cabinet tiles matching game/apparatus.py close-up vs overview modes!
    const moeRole = g.role === 'moe_main' || g.role === 'moe_dual' || g.role === 'moe_expert';
    const [sSz, eSz] = g.model === 'large' ? moeSizes(g.precision) : [0, 0];
    const shTiles = g.role === 'moe_main' || g.role === 'moe_dual' ? sSz : 0;
    const exList = g.experts ?? [];
    const activeExperts = new Set<number>(job && phase === 'EXPERT' ? (job.experts ?? []) : []);
    const tagPalette = ['red', 'gold', 'blue', 'pine_light'];
    const exCols = ['gold', 'green', 'copper', 'red'];
    const paged = g.features.includes('paging');

    let colorDirty = this.lastDetailClose !== detailClose;
    this.lastDetailClose = detailClose;
    this.cubbyCloseGroup.visible = detailClose;
    this.heatInst.visible = detailClose;

    const stampCounts: Record<string, number> = {
      wish0: 0, wish1: 0, wish2: 0, wish3: 0, small: 0, medium: 0, large: 0, workspace: 0,
    };
    const pushStamp = (key: string, x: number, y: number, z: number, sc: number, colName: string) => {
      const sm = this.stampMeshes[key];
      const idx = stampCounts[key];
      if (!sm || idx >= sm.instanceMatrix.count) return;
      stampCounts[key] = idx + 1;
      this.dummy.position.set(x, y, z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(sc, sc * 1.65, sc);
      this.dummy.updateMatrix();
      sm.setMatrixAt(idx, this.dummy.matrix);
      this.tmpColor.copy(makeColor(colName));
      sm.setColorAt(idx, this.tmpColor);
    };

    for (let i = 0; i < this.capacity; i++) {
      const weight = i < W;
      const workspace = i >= W && i < W + WS;
      const kvI = i - W - WS;
      const page = kvI >= 0 && kvI * T < g.pages.length ? g.pages[kvI * T] : null;
      const kind = weight ? 'WEIGHT' : workspace ? 'WORKSPACE' : page ? page.kind : 'FREE';
      const owners = weight || workspace ? 1 : page ? page.owners.length : 0;
      const pins = weight || workspace ? (busy ? 1 : 0) : page ? page.pins : 0;
      let accessed = pins > 0 && phase !== 'READY_FIRST_STAMP';

      let tileExpert: number | null = null;
      if (weight && moeRole && i >= shTiles && eSz > 0) {
        const idx = Math.floor((i - shTiles) / eSz);
        if (idx < exList.length) tileExpert = exList[idx];
      }
      if (job && phase === 'EXPERT') {
        accessed = busy && (workspace || (weight && tileExpert !== null && activeExperts.has(tileExpert)));
      } else if (weight && moeRole && job) {
        accessed = busy && i < shTiles;
      } else if (workspace && job) {
        accessed = false;
      }

      let tint: string;
      if (detailClose) {
        // Warm, rich storybook ceramic palette matching game/apparatus.py:411!
        if (weight) tint = 'wood_light';
        else if (workspace) tint = 'copper';
        else if (kind === 'FREE' && fragFlash) tint = '#f0c050';
        else if (kind === 'FREE' || kind === 'RESERVED_KV') tint = 'ceramic';
        else if (kind === 'LIVE_KV') tint = 'clay';
        else tint = 'green';
      } else {
        // High-contrast overview palette matching game/apparatus.py:394-401!
        if (weight) {
          const hot =
            job && phase === 'EXPERT'
              ? busy && tileExpert !== null && activeExperts.has(tileExpert)
              : moeRole && job
                ? busy && i < shTiles
                : accessed && !moeRole;
          tint = hot ? '#f0a846' : '#9b673c';
        } else if (workspace) {
          tint = accessed && phase === 'EXPERT' ? '#f5b44c' : '#b86f38';
        } else if (kind === 'LIVE_KV') {
          tint = accessed ? '#f5b44c' : '#d65e36';
        } else if (kind === 'IDLE_PREFIX') {
          tint = '#2f9658';
        } else if (kind === 'RESERVED_KV') {
          tint = '#e8b638';
        } else {
          tint = fragFlash ? '#f0c050' : '#f2ede0';
        }
      }

      if (this.tileColors[i] !== tint) {
        this.tileColors[i] = tint;
        this.tmpColor.copy(makeColor(tint));
        this.ceramicInst.setColorAt(i, this.tmpColor);
        colorDirty = true;
      }

      const tp = this.tilePositions[i];
      if (detailClose) {
        // Properly hinged left-pivot gold ownership latch (swings down around Y from left hinge x-0.18!)
        this.dummy.position.set(tp.x - 0.18, 0.105, tp.z - 0.07);
        this.dummy.rotation.set(0, owners ? 0 : (-62 * Math.PI) / 180, 0, 'ZXY');
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.latchInst.setMatrixAt(i, this.dummy.matrix);

        // Properly hinged top-pivot iron safety catch (swings outward around Y from top hinge z+0.10!)
        this.dummy.position.set(tp.x + 0.183, 0.105, tp.z + 0.10);
        this.dummy.rotation.set(0, pins ? 0 : (-85 * Math.PI) / 180, 0, 'ZXY');
        this.dummy.updateMatrix();
        this.safetyInst.setMatrixAt(i, this.dummy.matrix);

        // Subtle warm translucent amber heat plate on active tiles (never blinding!)
        this.dummy.position.set(tp.x, 0.131, tp.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(accessed ? 1 : 0.0001);
        this.dummy.updateMatrix();
        this.heatInst.setMatrixAt(i, this.dummy.matrix);

        // Color-coded paper ownership tags (tag & shared-prefix tag2)
        const showTag = owners > 0 && !weight && !workspace;
        this.dummy.position.set(tp.x - 0.12, 0.075, tp.z - 0.10);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(showTag ? 1 : 0.0001);
        this.dummy.updateMatrix();
        this.tagInst.setMatrixAt(i, this.dummy.matrix);
        if (showTag) {
          const ownId = page?.owners[0] ?? 'x0';
          const num = parseInt(ownId.slice(1), 10) || 0;
          const tcol = paged ? tagPalette[num % 4] : 'paper';
          this.tmpColor.copy(makeColor(tcol));
          this.tagInst.setColorAt(i, this.tmpColor);
        }

        this.dummy.position.set(tp.x - 0.04, 0.070, tp.z - 0.10);
        this.dummy.scale.setScalar(owners > 1 && !weight && !workspace ? 1 : 0.0001);
        this.dummy.updateMatrix();
        this.tag2Inst.setMatrixAt(i, this.dummy.matrix);

        // 3D Impressed emblems (weights / workspace) & warm handcrafted wish symbols (KV pages)!
        if (weight) {
          if (tileExpert !== null) {
            pushStamp(`wish${tileExpert % 4}`, tp.x - 0.024, 0.121, tp.z + 0.010, 0.062, exCols[tileExpert % 4]);
          } else {
            pushStamp(g.model, tp.x - 0.024, 0.121, tp.z + 0.010, 0.062, 'wood_dark');
          }
        } else if (workspace) {
          pushStamp('workspace', tp.x - 0.024, 0.121, tp.z + 0.010, 0.056, 'gold');
        } else if (page && page.values && page.values.length > 0) {
          const vals = page.values;
          const sc = vals.length === 1 ? 0.062 : 0.048;
          const baseShift = vals.length === 1 ? -0.032 : -0.016;
          const stampCol =
            kind === 'IDLE_PREFIX'
              ? '#c49c5a'
              : kind === 'LIVE_KV'
                ? '#6a3624'
                : 'wood_dark';
          for (let j = 0; j < vals.length; j++) {
            const ox = baseShift + (j - (vals.length - 1) * 0.5) * 0.125;
            pushStamp(`wish${((vals[j] % 4) + 4) % 4}`, tp.x + ox, 0.121, tp.z + 0.008, sc, stampCol);
          }
        }
      }
    }

    if (colorDirty && this.ceramicInst.instanceColor) this.ceramicInst.instanceColor.needsUpdate = true;
    if (detailClose) {
      this.latchInst.instanceMatrix.needsUpdate = true;
      this.safetyInst.instanceMatrix.needsUpdate = true;
      this.heatInst.instanceMatrix.needsUpdate = true;
      this.tagInst.instanceMatrix.needsUpdate = true;
      if (this.tagInst.instanceColor) this.tagInst.instanceColor.needsUpdate = true;
      this.tag2Inst.instanceMatrix.needsUpdate = true;
      for (const [k, sm] of Object.entries(this.stampMeshes)) {
        sm.count = stampCounts[k];
        sm.instanceMatrix.needsUpdate = true;
        if (sm.instanceColor) sm.instanceColor.needsUpdate = true;
      }
    }

    // Gantry & output ram motion
    if (job) {
      const progress = clamp((t - job.start) / Math.max(0.001, job.numeric_end - job.start));
      if (phase === 'READY_FIRST_STAMP') {
        this.ram.position.z = 1.32 - Math.sin(Math.PI * progress) * 0.28;
      } else if (phase === 'EXPERT') {
        this.ram.position.z = 1.32;
        const physical = Math.min(this.capacity - 1, W + Math.floor(progress * Math.max(1, WS)));
        const prev = this.tilePositions[this.slotTarget];
        const targ = this.tilePositions[physical];
        const here = prev.clone().lerp(targ, smooth(progress / 0.35));
        this.carriage.position.x = here.x;
        this.drop.position.z = here.z - this.railZ;
        this.rodSlide.position.z = (this.railZ - here.z) * 0.5;
        this.rodSlide.scale.z = Math.max(0.08, this.railZ - here.z) / 0.8;
        this.tool.position.y = -0.20 + 0.33 * Math.sin(Math.PI * progress);
        if (progress > 0.85) this.slotTarget = physical;
      } else {
        const finalStroke = phase === 'DECODE' ? Math.sin(Math.PI * clamp((progress - 0.75) / 0.25)) : 0;
        this.ram.position.z = 1.32 - 0.28 * finalStroke;
        let n = 0;
        for (const a of job.actions) n += a.n;
        n = Math.max(1, n);
        const step = Math.min(n - 1, Math.floor(progress * n));
        const within = progress * n - step;
        let rem = step;
        let act = job.actions[0];
        for (const a of job.actions) {
          if (rem < a.n) {
            act = a;
            break;
          }
          rem -= a.n;
        }
        const x = sim.executions[act.execution];
        const logical = x ? Math.min(x.pages.length - 1, Math.floor((act.c + rem) / sim.packing(g))) : 0;
        const physical = Math.min(this.capacity - 1, W + WS + (x && logical >= 0 && x.pages.length > 0 ? Math.floor(x.pages[logical] / T) : 0));
        const prev = this.tilePositions[this.slotTarget];
        const targ = this.tilePositions[physical];
        const here = prev.clone().lerp(targ, smooth(within / 0.28));
        this.carriage.position.x = here.x;
        this.drop.position.z = here.z - this.railZ;
        this.rodSlide.position.z = (this.railZ - here.z) * 0.5;
        this.rodSlide.scale.z = Math.max(0.08, this.railZ - here.z) / 0.8;
        const contact = smooth((within - 0.28) / 0.14) * (1 - smooth((within - 0.62) / 0.16));
        this.tool.position.y = -0.20 + 0.33 * contact;
        if (this.fingers.length === 2) {
          this.fingers[0].position.x = -(0.12 - 0.025 * contact);
          this.fingers[1].position.x = 0.12 - 0.025 * contact;
        }
        if (within > 0.85) this.slotTarget = physical;
      }
    } else {
      this.ram.position.z = 1.32;
      this.tool.position.y = -0.20;
    }

    // Operator animation state
    this.operatorClip = preAge >= 0 && preAge < 0.65 ? 'worried' : busy ? 'work' : 'idle';

    // Overhead status beacon
    const soaking = Object.values(sim.probes).some((pr) => pr.status === 'SOAKING' && pr.gpu === this.gpuId);
    const hotEx = (g.expert_queue?.length ?? 0) >= 2;
    const bmode =
      gpu.status === 'REPAIRING'
        ? 'repair'
        : gpu.status === 'INSTALLING'
          ? 'install'
          : soaking
            ? 'canary'
            : hotEx
              ? 'hot'
              : null;
    if (bmode) {
      this.beacon.visible = true;
      if (bmode !== this.beaconMode) {
        this.beaconMode = bmode;
        const pal = {
          repair: ['red', 'gold'],
          install: ['gold', 'cream'],
          canary: ['#4bc7b8', 'gold'],
          hot: ['copper', 'gold'],
        }[bmode]!;
        this.beaconRing.material = getStorybookMaterial({ color: pal[0], metal: true });
        this.beaconCore.material = getStorybookMaterial({ color: pal[1], metal: true, glow: true });
        this.beaconBar.visible = bmode === 'repair';
      }
      setHpr(this.beaconRing, (t * 95) % 360);
      setHpr(this.beaconBar, (t * 95) % 360);
    } else {
      this.beacon.visible = false;
      this.beaconMode = null;
    }

    // Works disk animation during install/repair
    const installing = gpu.status === 'INSTALLING' || gpu.status === 'REPAIRING';
    if (installing) {
      const frac = clamp((t - gpu.install_start) / Math.max(0.01, gpu.install_end - gpu.install_start));
      this.disk.position.y = -1.23 - 0.10 * Math.sin(frac * Math.PI);
      this.socketClip.position.z = 1.08 + 0.10 * Math.sin(frac * Math.PI);
    } else {
      this.disk.position.y = -1.23;
      this.socketClip.position.z = 1.08;
    }

    // In/Out hatches
    const port = C.ports[this.gpuId];
    let hasIn = false;
    let hasOut = false;
    for (const tr of Object.values(sim.transfers)) {
      if (tr.kind === 'letter' && tr.to[0] === port[0] && tr.to[1] === port[1] && tr.start <= t && t < tr.arrival) hasIn = true;
      if (tr.kind === 'gift' && tr.from[0] === port[0] && tr.from[1] === port[1] && tr.ready <= t && t < tr.arrival) hasOut = true;
    }
    this.inHatch.update(t, hasIn ? 1 : 0);
    this.outHatch.update(t, hasOut ? 1 : 0);
  }

  refreshLocale(): void {
    this.nameplate.setText(glossary.hwName(this.hardware).toUpperCase());
  }
}

export class Cutter {
  root: THREE.Group;
  index: number;
  private belt: Belt;
  private rollers: THREE.Mesh[] = [];
  private head: THREE.Mesh;
  private letter: THREE.Mesh;
  private wishes: THREE.Object3D[] = [];
  private nameplate: { setText: (s: string) => void };

  constructor(
    f: Factory,
    parent: THREE.Object3D,
    pos: readonly [number, number, number],
    index: number,
    onPick: RegisterPickFn,
  ) {
    this.index = index;
    this.root = new THREE.Group();
    this.root.position.set(pos[0], pos[1], pos[2]);
    parent.add(this.root);

    const frame = new THREE.Group();
    this.root.add(frame);
    f.box(frame, [0, 0, 0.51], [1.70, 0.79, 0.12], 'wood_light', { tex: 'wood' });
    for (const x of [-0.61, 0.61]) {
      for (const y of [-0.29, 0.29]) f.box(frame, [x, y, 0.255], [0.12, 0.12, 0.51], 'wood_dark', { tex: 'wood' });
      f.rod(frame, [x, -0.29, 0.25], [x, 0.29, 0.25], 0.035, 'wood_dark', { metal: false });
    }
    for (const x of [-0.48, 0.48]) f.box(frame, [x, 0, 0.61], [0.12, 0.65, 0.88], 'pine', { tex: 'enamel' });
    f.box(frame, [0, 0, 1.12], [1.16, 0.68, 0.16], 'pine', { tex: 'enamel' });
    f.box(frame, [0, -0.345, 1.06], [1.08, 0.025, 0.035], 'gold', { tex: 'metal', metal: true });
    mergeStaticGroup(frame);

    this.belt = new Belt(f, this.root, [-0.9, 0, 0], 1.8, 0.42, 0.64);
    for (const x of [-0.30, 0.30]) {
      const r = f.cylinder(this.root, [x, 0, 0.79], 0.11, 0.48, 'gold', { tex: 'metal', metal: true, segs: 12 });
      setHpr(r, 0, 90, 0);
      this.rollers.push(r);
    }
    this.head = f.box(this.root, [0, 0.01, 0.92], [0.48, 0.51, 0.09], 'iron', { tex: 'iron', metal: true });
    this.nameplate = f.textPlane(this.root, t('world.cutterPlaque', { n: index + 1 }), [0, -0.355, 1.13], 1.05, 0.13, 'cream', null, 34);
    this.letter = f.box(this.root, [0, 0, 0.68], [0.50, 0.30, 0.015], 'paper', { castShadow: false });
    this.letter.visible = false;
    const cols = ['gold', 'pine', 'copper', 'red'] as const;
    for (let i = 0; i < 4; i++) {
      const w = f.wishPiece(this.root, i, [0.35 + i * 0.10, 0, 0.715], 0.044, cols[i]);
      setHpr(w, 0, -90, 0);
      w.visible = false;
      this.wishes.push(w);
    }
    onPick(this.root, 'cutter', index, 'Letter cutter and installation socket', [0, 0, 0.6, 0.75, 0.6, 0.6]);
  }

  refreshLocale(): void {
    this.nameplate.setText(t('world.cutterPlaque', { n: this.index + 1 }));
  }

  update(sim: Simulation): void {
    if (this.index >= sim.tokenizers.length) {
      this.root.visible = false;
      return;
    }
    this.root.visible = true;
    const t = sim.now;
    const ord = sim
      .renderRecords()
      .orders.find((o) => o.tokenizer === this.index && (o.token_start ?? 1e99) <= t && t < (o.token_end ?? -1));
    this.belt.update(t, ord ? 0.5 : 0);
    if (ord) {
      const p = clamp((t - ord.token_start!) / Math.max(0.001, ord.token_end! - ord.token_start!));
      this.letter.visible = true;
      this.letter.position.x = lerp(-0.65, 0.1, p);
      this.head.position.z = 0.92 - 0.15 * Math.sin(p * Math.PI) ** 2;
      for (const r of this.rollers) setHpr(r, t * 200, 90, 0);
      for (let i = 0; i < this.wishes.length; i++) {
        this.wishes[i].visible = i < ord.symbols.length && p > 0.55;
      }
    } else {
      this.letter.visible = false;
      this.head.position.z = 0.92;
      for (const w of this.wishes) w.visible = false;
    }
  }
}

export class Wrapper {
  root: THREE.Group;
  elfBusy = false;
  private inBelt: Belt;
  private outBelt: Belt;
  private paperRoll: THREE.Mesh;
  private paddles: THREE.Group[] = [];
  private toyHolder: THREE.Group;
  private currentId: string | null = null;
  private wrappedShown = false;
  private f: Factory;

  constructor(f: Factory, parent: THREE.Object3D, pos: readonly [number, number, number], onPick: RegisterPickFn) {
    this.f = f;
    this.root = new THREE.Group();
    this.root.position.set(pos[0], pos[1], pos[2]);
    setHpr(this.root, 180);
    parent.add(this.root);

    const frame = new THREE.Group();
    this.root.add(frame);
    for (const x of [-0.65, 0.65]) {
      for (const y of [-0.35, 0.35]) f.box(frame, [x, y, 0.3], [0.10, 0.10, 0.6], 'wood_dark', { tex: 'wood' });
    }
    f.box(frame, [0, 0, 0.64], [1.6, 1.0, 0.12], 'wood_light', { tex: 'wood' });
    f.rod(frame, [-0.55, 0.45, 0.72], [-0.55, 0.45, 1.4], 0.035, 'gold');
    f.rod(frame, [0.55, 0.45, 0.72], [0.55, 0.45, 1.4], 0.035, 'gold');
    f.rod(frame, [-0.55, 0.45, 1.38], [0.55, 0.45, 1.38], 0.035, 'gold');
    f.box(frame, [0, 0.12, 0.72], [0.65, 0.55, 0.012], '#ffffff', { tex: 'wrap_crimson', castShadow: false });
    f.box(frame, [0, 0.40, 1.05], [0.70, 0.035, 0.12], 'iron', { tex: 'iron', metal: true });
    f.rod(frame, [0.55, 0.45, 1.08], [0.79, 0.45, 1.08], 0.022, 'gold');
    const ribCap = f.cylinder(frame, [0.79, 0.45, 1.08], 0.045, 0.02, 'gold', { metal: true, segs: 12 });
    setHpr(ribCap, 0, 0, 90);
    const rib = f.cylinder(frame, [0.68, 0.45, 1.08], 0.095, 0.12, 'gold', { segs: 12 });
    setHpr(rib, 0, 0, 90);
    const ribFlange = f.cylinder(frame, [0.68, 0.45, 1.08], 0.11, 0.02, 'wood_dark', { segs: 12 });
    setHpr(ribFlange, 0, 0, 90);
    mergeStaticGroup(frame);

    this.inBelt = new Belt(f, this.root, [-2.05, 0, 0], 1.2, 0.48, 0.70);
    this.outBelt = new Belt(f, this.root, [0.82, 0, 0], 1.8, 0.48, 0.70);

    const axle = new THREE.Group();
    axle.position.set(0, 0.45, 1.38);
    setHpr(axle, 0, 0, 90);
    this.root.add(axle);
    this.paperRoll = f.cylinder(axle, [0, 0, 0], 0.17, 1.0, '#ffffff', { tex: 'wrap_crimson', repeat: [2, 2], segs: 14 });

    for (const sign of [-1, 1]) {
      const piv = new THREE.Group();
      piv.position.set(sign * 0.36, 0, 0.74);
      f.box(piv, [-sign * 0.15, 0, 0], [0.30, 0.45, 0.018], 'gold', { metal: true });
      this.root.add(piv);
      this.paddles.push(piv);
    }

    this.toyHolder = new THREE.Group();
    this.root.add(this.toyHolder);
    onPick(this.root, 'wrapping', null, 'Wrapping expresses the order quality; it does not reroll it.', [0, 0, 0.65, 1.1, 0.6, 0.6]);
  }

  update(sim: Simulation): void {
    const t = sim.now;
    this.inBelt.update(t);
    this.outBelt.update(t);
    const gift = sim.renderRecords().gifts.find((g) => (g.wrap_start ?? 1e99) <= t && t < (g.delivery_at ?? -1));
    this.elfBusy = Boolean(gift);
    if (gift) {
      const p = clamp((t - gift.wrap_start!) / 0.25);
      if (this.currentId !== gift.id || (p > 0.5 && !this.wrappedShown)) {
        while (this.toyHolder.children.length > 0) this.toyHolder.remove(this.toyHolder.children[0]);
        const node = p < 0.5 ? this.f.toy(this.toyHolder, gift.symbol) : this.f.wrappedGift(this.toyHolder, gift.quality, gift.symbol);
        node.position.z = 0.73;
        this.currentId = gift.id;
        this.wrappedShown = p >= 0.5;
      }
      setHpr(this.paperRoll, p * 180);
      setHpr(this.paddles[0], 0, 0, -Math.sin(p * Math.PI) * 85);
      setHpr(this.paddles[1], 0, 0, Math.sin(p * Math.PI) * 85);
    } else {
      if (this.currentId !== null) {
        while (this.toyHolder.children.length > 0) this.toyHolder.remove(this.toyHolder.children[0]);
        this.currentId = null;
        this.wrappedShown = false;
      }
      setHpr(this.paddles[0], 0, 0, 0);
      setHpr(this.paddles[1], 0, 0, 0);
    }
  }
}
