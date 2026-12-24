/**
 * Shared architectural walls, wooden plank floors, corridor runners, cutaway modes,
 * and swinging doors. Ported directly from `game/building.py`.
 */
import * as THREE from 'three';
import * as L from '../sim/layout';
import type { SiteKey } from '../sim/types';
import { Factory, mergeStaticGroup, setHpr } from './geometry';

export const WALL_MODES = ['Cutaway', 'Rooms', 'Low', 'Full'] as const;
export type WallMode = (typeof WALL_MODES)[number];

export const ROOMS: Record<string, [number, number, number, number]> = {
  'Santa’s office': [-14, 4, -2, 8.6],
  'Master moulds': [-2, 4, 10.8, 8.6],
  Engineering: [10.8, 4, 22.7, 8.6],
  'Reception & sleds': [-22.7, -15.6, -14, -1.7],
  'Letter cutters': [-12, -3, 0, 1],
  Dispatch: [-12, -8, 0, -3],
  'Wrapping & return': [-12, -15.6, 0, -11],
};

for (let i = 0; i < 8; i++) {
  const x = i < 4 ? 0 : 12;
  const y = 1 - (i % 4) * 4;
  ROOMS[`Press room ${i + 1}`] = [x, i % 4 === 3 ? -15.6 : y - 4, i < 4 ? 10 : 22.7, y];
}

interface WallRequest {
  name: string;
  side: string;
  axis: 'x' | 'y';
  plane: number;
  lo: number;
  hi: number;
  normal: [number, number];
  openings: [number, number][];
  exterior: boolean;
}

export interface WallInfo {
  node: THREE.Group;
  normal: [number, number];
  amount: number;
  axis: 'x' | 'y';
  plane: number;
  lo: number;
  hi: number;
  exterior: boolean;
}

function seededRand(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return (h >>> 0) / 4294967296;
  };
}

export class CutawayBuilding {
  static readonly BASE = 0.20;
  root: THREE.Group;
  walls: WallInfo[] = [];
  doors: Array<{ node: THREE.Group; kind: 'entry' | 'exit'; heading: number }> = [];
  mounts = new Map<string, WallInfo>();
  private requests: WallRequest[] = [];
  private f: Factory;
  private siteKey: SiteKey;

  constructor(f: Factory, parent: THREE.Object3D, siteKey: SiteKey) {
    this.f = f;
    this.siteKey = siteKey;
    this.root = new THREE.Group();
    parent.add(this.root);
    this.buildShell();
  }

  wallFor(name: string, side: string): WallInfo | undefined {
    return this.mounts.get(`${name}|${side}`);
  }

  private addWall(
    name: string,
    side: string,
    axis: 'x' | 'y',
    plane: number,
    lo: number,
    hi: number,
    normal: [number, number],
    openings: [number, number][] = [],
    exterior = false,
  ): void {
    this.requests.push({ name, side, axis, plane, lo, hi, normal, openings: openings.slice(), exterior });
  }

  private buildFloorsAndCorridors(): void {
    const f = this.f;
    const floorGroup = new THREE.Group();

    // Continuous corridor floors & green runners with brass edging
    const corridors: [number, number, number, number][] = [
      [-14, 1, 22.7, 4],
      [10, -15.6, 12, 1],
      [-14, -15.6, -12, 1],
      [-12, -11, 0, -8],
    ];
    for (const [x0, y0, x1, y1] of corridors) {
      const w = x1 - x0;
      const d = y1 - y0;
      const cx = (x0 + x1) * 0.5;
      const cy = (y0 + y1) * 0.5;
      f.box(floorGroup, [cx, cy, 0.020], [w - 0.04, d - 0.04, 0.045], 'wood', {
        tex: 'wood',
        repeat: [Math.max(1, w / 3), Math.max(1, d / 3)],
        castShadow: false,
      });
      const rugW = w >= d ? w - 0.3 : w * 0.38;
      const rugD = w >= d ? d * 0.38 : d - 0.3;
      f.box(floorGroup, [cx, cy, 0.060], [rugW, rugD, 0.018], '#527366', { tex: 'rug', castShadow: false });
      for (const sign of [-1, 1]) {
        const pt: [number, number, number] =
          w >= d ? [cx, cy + sign * rugD * 0.5, 0.068] : [cx + sign * rugW * 0.5, cy, 0.068];
        const sz: [number, number, number] = w >= d ? [rugW, 0.028, 0.005] : [0.028, rugD, 0.005];
        f.box(floorGroup, pt, sz, 'gold', { tex: 'metal', metal: true, castShadow: false });
      }
    }

    // Room plank floors
    const plankColors = ['#906840', '#a17347', '#966b43', '#89623f'];
    for (const [name, [x0, y0, x1, y1]] of Object.entries(ROOMS)) {
      const rng = seededRand(name);
      const n = Math.ceil((x1 - x0) / 0.42);
      const width = (x1 - x0 - 0.08) / n;
      for (let i = 0; i < n; i++) {
        const x = x0 + 0.04 + width * (i + 0.5);
        const col = plankColors[Math.floor(rng() * plankColors.length)];
        f.box(floorGroup, [x, (y0 + y1) * 0.5, 0.006], [width - 0.012, y1 - y0 - 0.08, 0.07], col, {
          tex: 'wood',
          castShadow: false,
        });
      }
    }

    // Exterior walkways and courtyard cobble apron
    const apron = new THREE.Group();
    f.box(apron, [(-45 - 22.7) * 0.5, -3.1, -0.06], [22.3, 1.6, 0.12], '#b7c2bc', {
      tex: 'cobble',
      repeat: [12, 1.2],
      castShadow: false,
    });
    for (const sign of [-1, 1]) {
      f.box(apron, [(-45 - 22.7) * 0.5, -3.1 + sign * 0.82, 0.01], [22.3, 0.15, 0.12], 'snow', {
        tex: 'snow',
        repeat: [10, 1],
        castShadow: false,
      });
    }
    f.box(apron, [(-42.4 - 22.7) * 0.5, -14.15, -0.06], [19.7, 1.6, 0.12], '#b7c2bc', {
      tex: 'cobble',
      repeat: [10, 1.2],
      castShadow: false,
    });
    for (const sign of [-1, 1]) {
      f.box(apron, [(-42.4 - 22.7) * 0.5, -14.15 + sign * 0.82, 0.01], [19.7, 0.15, 0.12], 'snow', {
        tex: 'snow',
        repeat: [9, 1],
        castShadow: false,
      });
    }
    // Courtyard cobble plaza sits at top=-0.04 (cleanly below lamppost base tops at -0.02 -> zero z-fighting!)
    f.box(apron, [-27.9, -8.62, -0.09], [8.1, 9.35, 0.10], '#c2cbc5', {
      tex: 'cobble',
      repeat: [5, 5.5],
      castShadow: false,
    });
    floorGroup.add(apron);

    // Building foundations & front/back snow trim
    f.box(floorGroup, [4.5, -3.5, -0.18], [37, 25, 0.30], 'wood_dark', { tex: 'wood', castShadow: false });
    f.box(floorGroup, [-18.4, -8.75, -0.18], [9.2, 14.5, 0.30], 'wood_dark', { tex: 'wood', castShadow: false });
    for (const [cx, yy, width] of [
      [0, -15.8, 46.3],
      [4.5, 8.8, 37.3],
    ] as const) {
      f.box(floorGroup, [cx, yy, -0.12], [width, 0.20, 0.40], 'pine_dark', {
        tex: 'enamel',
        repeat: [18, 1],
        castShadow: false,
      });
      f.box(floorGroup, [cx, yy, 0.10], [width, 0.24, 0.10], 'snow', {
        tex: 'snow',
        repeat: [18, 1],
        castShadow: false,
      });
    }

    this.root.add(floorGroup);
    mergeStaticGroup(floorGroup);
  }

  private panel(
    parent: THREE.Object3D,
    axis: 'x' | 'y',
    plane: number,
    lo: number,
    hi: number,
    z: number,
    height: number,
    color: string,
    tex: string | null = null,
    metal = false,
    thickness = 0.14,
  ): void {
    if (hi - lo < 0.015 || height < 0.01) return;
    const pos: [number, number, number] =
      axis === 'x' ? [(lo + hi) * 0.5, plane, z + height * 0.5] : [plane, (lo + hi) * 0.5, z + height * 0.5];
    const size: [number, number, number] = axis === 'x' ? [hi - lo, thickness, height] : [thickness, hi - lo, height];
    this.f.box(parent, pos, size, color, {
      tex,
      repeat: [Math.max(1, (hi - lo) / 2.2), Math.max(1, height / 1.8)],
      metal,
      castShadow: false,
    });
  }

  private buildPhysicalWall(axis: 'x' | 'y', plane: number, lo: number, hi: number, owners: WallRequest[]): void {
    const f = this.f;
    const exterior = owners.some((o) => o.exterior);
    const bridge = axis === 'y' && (plane === -12 || plane === -14) && lo < -12.6 && -12.6 < hi;
    const height = bridge ? 3.05 : exterior ? 3.3 : 2.5;
    const BASE = CutawayBuilding.BASE;

    // Axis-priority offsets eliminate coplanar Z-fighting at EVERY perpendicular corner & T-junction!
    const isX = axis === 'x';
    const panelThk = isX ? 0.144 : 0.136;
    const postThk = isX ? 0.212 : 0.202;
    const postZ0 = isX ? 0.0 : 0.004;
    const postH = Math.max(0.05, height - BASE - (isX ? 0.003 : 0.009));
    const railThk = isX ? 0.194 : 0.186;
    const railH = isX ? 0.076 : 0.072;
    const baseThk = isX ? 0.148 : 0.138;
    const baseZ0 = isX ? 0.0 : 0.003;
    const baseH = isX ? 0.184 : 0.177;
    const capThk = isX ? 0.156 : 0.144;
    const capZ0 = height - BASE + (isX ? 0.0 : 0.003);
    const capH = isX ? 0.082 : 0.076;

    const wallRoot = new THREE.Group();
    this.root.add(wallRoot);
    const upper = new THREE.Group();
    upper.position.z = BASE;
    wallRoot.add(upper);
    const lower = new THREE.Group();
    wallRoot.add(lower);

    const intervals: [number, number][] = [];
    for (const o of owners) {
      for (const [center, width] of o.openings) {
        const a = Math.max(lo, center - width * 0.5);
        const b = Math.min(hi, center + width * 0.5);
        if (b > a) intervals.push([a, b]);
      }
    }
    intervals.sort((u, v) => u[0] - v[0]);
    const merged: [number, number][] = [];
    for (const [a, b] of intervals) {
      if (merged.length > 0 && a <= merged[merged.length - 1][1] + 0.01) {
        merged[merged.length - 1][1] = Math.max(b, merged[merged.length - 1][1]);
      } else {
        merged.push([a, b]);
      }
    }

    const solids: [number, number][] = [];
    let cursor = lo;
    for (const [a, b] of merged) {
      if (a > cursor) solids.push([cursor, a]);
      const lintel = bridge && a < -12.6 && -12.6 < b ? 2.73 : 1.72;
      // Bury lintel ends cleanly inside flanking 0.09-wide jamb posts so doorway sides NEVER z-fight!
      const lintelLo = a > lo + 0.02 ? a - 0.042 : a + 0.004;
      const lintelHi = b < hi - 0.02 ? b + 0.042 : b - 0.004;
      const lintelH = Math.max(0.01, height - lintel - 0.004);
      this.panel(upper, axis, plane, lintelLo, lintelHi, lintel - BASE, lintelH, 'pine', 'plaster', false, panelThk);
      if (lintel > 2 && plane === -12) {
        this.panel(lower, axis, plane, lintelLo, lintelHi, baseZ0, baseH, 'wood_dark', 'wood', false, baseThk);
        this.panel(upper, axis, plane, lintelLo, lintelHi, 0.002, 0.518, '#7a5438', 'wainscot', false, panelThk);
        this.panel(upper, axis, plane, lintelLo, lintelHi, 0.524, 1.076, 'pine', 'plaster', false, panelThk);
      }
      cursor = b;
    }
    if (cursor < hi) solids.push([cursor, hi]);

    for (const [a, b] of solids) {
      const span = b - a;
      this.panel(lower, axis, plane, a, b, baseZ0, baseH, 'wood_dark', 'wood', false, baseThk);
      if (span <= 0.185) {
        // Narrow solid pier: single full-span timber post (avoids overlapping twin posts!)
        const pt: [number, number, number] =
          axis === 'x' ? [(a + b) * 0.5, plane, postZ0 + postH * 0.5] : [plane, (a + b) * 0.5, postZ0 + postH * 0.5];
        const sz: [number, number, number] = axis === 'x' ? [span, postThk, postH] : [postThk, span, postH];
        f.box(upper, pt, sz, 'wood_dark', { tex: 'wood', castShadow: false });
      } else {
        // Inset wainscot, plaster, and chair rail cleanly inside the 0.09-wide end posts:
        // zero coplanar faces at doorway jambs, wall ends, or corners, and zero hairline gaps!
        const fillLo = a + 0.045;
        const fillHi = b - 0.045;
        this.panel(upper, axis, plane, fillLo, fillHi, 0.002, 0.518, '#7a5438', 'wainscot', false, panelThk);
        this.panel(upper, axis, plane, fillLo, fillHi, 0.524, Math.max(0.01, height - BASE - 0.528), 'pine', 'plaster', false, panelThk);
        for (const pPos of [a + 0.045, b - 0.045]) {
          const pt: [number, number, number] =
            axis === 'x' ? [pPos, plane, postZ0 + postH * 0.5] : [plane, pPos, postZ0 + postH * 0.5];
          const sz: [number, number, number] = axis === 'x' ? [0.09, postThk, postH] : [postThk, 0.09, postH];
          f.box(upper, pt, sz, 'wood_dark', { tex: 'wood', castShadow: false });
        }
        const railPt: [number, number, number] =
          axis === 'x' ? [(fillLo + fillHi) * 0.5, plane, 0.52] : [plane, (fillLo + fillHi) * 0.5, 0.52];
        const railSz: [number, number, number] = axis === 'x' ? [fillHi - fillLo, railThk, railH] : [railThk, fillHi - fillLo, railH];
        f.box(upper, railPt, railSz, 'gold', { tex: 'metal', metal: true, castShadow: false });
      }
    }
    this.panel(upper, axis, plane, lo, hi, capZ0, capH, 'wood_light', 'wood', false, capThk);

    // Exterior snow windows with shutters & warm window candle
    if (exterior && !(axis === 'x' && (plane === 8.6 || plane === -1.7))) {
      const count = Math.max(0, Math.floor((hi - lo) / 3.8));
      for (let i = 0; i < count; i++) {
        const center = lo + 1.7 + i * 3.8;
        if (merged.some(([a, b]) => a - 0.8 < center && center < b + 0.8)) continue;
        const w = new THREE.Group();
        w.position.set(axis === 'x' ? center : plane, axis === 'x' ? plane : center, 1.94 - BASE);
        if (axis === 'y') setHpr(w, plane < 0 ? 90 : -90);
        else if (plane < 0) setHpr(w, 180);
        upper.add(w);
        f.box(w, [0, -0.105, 0], [1.34, 0.08, 1.08], 'wood_dark', { tex: 'wood', castShadow: false });
        f.box(w, [0, -0.155, 0], [1.14, 0.025, 0.90], '#ffffff', { tex: 'frosted_glass', castShadow: false });
        f.box(w, [0, -0.180, 0], [0.048, 0.025, 0.90], 'cream', { castShadow: false });
        f.box(w, [0, -0.177, 0], [1.14, 0.021, 0.048], 'cream', { castShadow: false });
        f.box(w, [0, -0.19, -0.48], [1.44, 0.22, 0.095], 'snow', { tex: 'snow', castShadow: false });
        f.box(w, [0, -0.14, 0.55], [1.44, 0.14, 0.10], 'wood_light', { tex: 'wood', castShadow: false });
        for (const sign of [-1, 1]) {
          f.box(w, [sign * 0.78, -0.11, 0], [0.22, 0.06, 1.04], 'berry', { tex: 'wainscot', castShadow: false });
        }
        f.box(w, [0.34, -0.23, -0.35], [0.11, 0.09, 0.20], 'red', { tex: 'enamel', castShadow: false });
        f.sphere(w, [0.34, -0.23, -0.21], [0.040, 0.032, 0.058], '#ffd275', { glow: true, small: true, castShadow: false });
      }
    }

    mergeStaticGroup(lower);
    const extOwner = owners.find((o) => o.exterior);
    const wall: WallInfo = {
      node: upper,
      normal: extOwner ? extOwner.normal : owners[0].normal,
      amount: 1.0,
      axis,
      plane,
      lo,
      hi,
      exterior,
    };
    this.walls.push(wall);
    for (const o of owners) {
      const key = `${o.name}|${o.side}`;
      if (!this.mounts.has(key)) this.mounts.set(key, wall);
    }
  }

  private buildShell(): void {
    this.buildFloorsAndCorridors();
    for (const [name, [x0, y0, x1, y1]] of Object.entries(ROOMS)) {
      const gaps: Record<string, [number, number][]> = { north: [], south: [], west: [], east: [] };
      if (name === 'Santa’s office' || name === 'Master moulds' || name === 'Engineering') {
        gaps.south = [[Math.min(x1 - 0.95, 21.05), 1.2]];
      } else if (name.startsWith('Press room')) {
        gaps[x0 === 0 ? 'east' : 'west'] = [[y0 + 0.85, 1.15]];
      } else if (name === 'Reception & sleds') {
        gaps.west = [
          [-3.1, 1.6],
          [-14.15, 1.6],
        ];
        gaps.east = [
          [-3.5, 1.2],
          [-13.18, 4.66],
        ];
      } else if (name === 'Letter cutters') {
        gaps.west = [
          [0.35, 0.95],
          [-2.25, 0.95],
        ];
        gaps.north = [[-1.0, 1.15]];
      } else if (name === 'Dispatch') {
        gaps.west = [
          [-4.55, 0.95],
          [-7.0, 1.15],
        ];
        gaps.east = [[-5.4, 1.2]];
      } else if (name === 'Wrapping & return') {
        gaps.west = [[-12.6, 0.9]];
        gaps.east = [[-12.6, 1.4]];
        gaps.north = [[-1.0, 1.15]];
      }
      if (name === 'Engineering') gaps.south = [[20.5, 1.3]];
      this.addWall(name, 'north', 'x', y1, x0, x1, [0, 1], gaps.north);
      this.addWall(name, 'south', 'x', y0, x0, x1, [0, -1], gaps.south);
      this.addWall(name, 'west', 'y', x0, y0, y1, [-1, 0], gaps.west);
      this.addWall(name, 'east', 'y', x1, y0, y1, [1, 0], gaps.east);
    }

    const extDefs: Array<[string, 'x' | 'y', number, number, number, [number, number], [number, number][]]> = [
      ['rear', 'x', 8.6, -14, 22.7, [0, 1], []],
      ['west upper', 'y', -14, -1.7, 8.6, [-1, 0], []],
      ['foyer rear', 'x', -1.7, -22.7, -14, [0, 1], []],
      ['front', 'x', -15.6, -22.7, 22.7, [0, -1], []],
      ['east', 'y', 22.7, -15.6, 8.6, [1, 0], []],
      ['west', 'y', -22.7, -15.6, -1.7, [-1, 0], [[-3.1, 1.6], [-14.15, 1.6]]],
    ];
    for (const [side, axis, plane, lo, hi, normal, openings] of extDefs) {
      this.addWall('building', side, axis, plane, lo, hi, normal, openings, true);
    }

    const grouped = new Map<string, WallRequest[]>();
    for (const r of this.requests) {
      const k = `${r.axis}|${r.plane}`;
      if (!grouped.has(k)) grouped.set(k, []);
      grouped.get(k)!.push(r);
    }
    for (const reqs of grouped.values()) {
      const pts = Array.from(new Set(reqs.flatMap((r) => [r.lo, r.hi]))).sort((a, b) => a - b);
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const owners = reqs.filter((r) => r.lo <= a + 0.001 && r.hi >= b - 0.001);
        if (owners.length > 0) this.buildPhysicalWall(reqs[0].axis, reqs[0].plane, a, b, owners);
      }
    }

    // Wall pennants & warm brass sconces along room north walls
    const f = this.f;
    const cloth = this.siteKey === 'player' ? 'berry' : this.siteKey === 'vixen' ? 'copper' : 'blue';
    for (const [name, [x0, , x1, y1]] of Object.entries(ROOMS)) {
      const wall = this.wallFor(name, 'north');
      if (!wall) continue;
      const trim = new THREE.Group();
      wall.node.add(trim);
      const places =
        name === 'Santa’s office'
          ? [x0 + 0.58, x1 - 0.58]
          : name === 'Reception & sleds'
            ? [-21.97, -15.05]
            : name === 'Master moulds'
              ? [x0 + 1.4, x1 - 0.66]
              : name === 'Engineering'
                ? [12.3, 22.2]
                : name.startsWith('Press')
                  ? [x0 + 1.4, x1 - 1.4]
                  : [x0 + 2.1, (x0 + x1) * 0.5, x1 - 2.35];

      for (let j = 0; j < places.length; j++) {
        const px = places[j];
        const emb = new THREE.Group();
        emb.position.set(px, y1 - 0.17, 1.55 - CutawayBuilding.BASE);
        trim.add(emb);
        f.box(emb, [0, 0, 0], [0.59, 0.07, 0.88], cloth, { tex: 'fabric', castShadow: false });
        f.rod(emb, [-0.38, 0, 0.47], [0.38, 0, 0.47], 0.032, 'gold', { castShadow: false });
        for (const z of [-0.38, 0.38]) f.box(emb, [0, -0.04, z], [0.55, 0.025, 0.024], 'gold', { metal: true, castShadow: false });
        f.wishPiece(emb, (j + name.length) % 4, [0, -0.08, 0], 0.14, 'gold');
      }
      for (const sx of [x0 + 0.5, x1 - 0.5]) {
        // Victorian brass & frosted-glass wall sconce (stepped backplate, angled swan-neck arm, brass tulip crown & smooth glowing globe)
        f.box(trim, [sx, y1 - 0.082, 2.24], [0.14, 0.036, 0.24], 'iron', { metal: true, castShadow: false });
        f.box(trim, [sx, y1 - 0.100, 2.24], [0.095, 0.022, 0.17], 'gold', { metal: true, castShadow: false });
        f.rod(trim, [sx, y1 - 0.105, 2.24], [sx, y1 - 0.24, 2.28], 0.017, 'gold', { castShadow: false });
        f.rod(trim, [sx, y1 - 0.24, 2.28], [sx, y1 - 0.29, 2.22], 0.015, 'gold', { castShadow: false });
        f.lathe(
          trim,
          [sx, y1 - 0.29, 2.155],
          [
            [0.092, 0.0],
            [0.068, 0.035],
            [0.032, 0.062],
            [0.020, 0.075],
            [0.0, 0.078],
          ],
          'gold',
          { metal: true, segs: 14, castShadow: false },
        );
        f.sphere(trim, [sx, y1 - 0.29, 2.095], [0.076, 0.076, 0.098], '#ffe094', {
          glow: true,
          small: false,
          castShadow: false,
        });
        f.sphere(trim, [sx, y1 - 0.29, 1.992], 0.018, 'gold', { metal: true, small: true, castShadow: false });
      }
    }

    // Merge each wall's upper geometry into a single minimal-draw-call group!
    for (const wall of this.walls) {
      mergeStaticGroup(wall.node);
    }

    // Entry & Exit hinged doors (with pine wreath + crimson bow centered on entry window!)
    for (const [kind, pt] of [
      ['entry', L.ENTRY],
      ['exit', L.EXIT],
    ] as const) {
      const door = new THREE.Group();
      door.position.set(pt[0] - 0.02, pt[1] - 0.75, 0);
      this.root.add(door);
      const doorCol = kind === 'entry' ? 'red' : 'pine';
      const panelCol = kind === 'entry' ? '#8c2228' : '#1b473a';
      f.box(door, [0, 0.72, 0.83], [0.10, 1.43, 1.66], doorCol, { tex: 'wainscot' });
      // Crisp Victorian moulded frame border, lower recessed panels (both sides!), double-sided window trim & brass hardware!
      for (const sx of [-0.054, 0.054]) {
        // Outer stiles, rails & lower twin recessed decorative panels
        f.box(door, [sx, 0.08, 0.83], [0.018, 0.12, 1.64], doorCol, { tex: 'wood', castShadow: false });
        f.box(door, [sx, 1.36, 0.83], [0.018, 0.12, 1.64], doorCol, { tex: 'wood', castShadow: false });
        f.box(door, [sx, 0.72, 0.10], [0.018, 1.42, 0.16], doorCol, { tex: 'wood', castShadow: false });
        f.box(door, [sx, 0.72, 0.80], [0.018, 1.42, 0.12], doorCol, { tex: 'wood', castShadow: false });
        f.box(door, [sx, 0.72, 1.56], [0.018, 1.42, 0.16], doorCol, { tex: 'wood', castShadow: false });
        for (const py of [0.43, 1.01]) {
          f.box(door, [sx, py, 0.45], [0.012, 0.42, 0.46], panelCol, { tex: 'wainscot', castShadow: false });
          f.box(door, [sx + (sx > 0 ? 0.005 : -0.005), py, 0.45], [0.008, 0.36, 0.40], 'gold', {
            metal: true,
            castShadow: false,
          });
          f.box(door, [sx + (sx > 0 ? 0.009 : -0.009), py, 0.45], [0.006, 0.32, 0.36], doorCol, {
            tex: 'wainscot',
            castShadow: false,
          });
        }
        // Brass kickplate along bottom edge
        f.box(door, [sx + (sx > 0 ? 0.006 : -0.006), 0.72, 0.09], [0.010, 1.26, 0.11], 'gold', {
          metal: true,
          castShadow: false,
        });
        // Frosted upper window pane + brass frame + cream cross-mullions (both sides!)
        f.box(door, [sx, 0.72, 1.17], [0.022, 0.76, 0.54], 'wood_dark', { tex: 'wood', castShadow: false });
        f.box(door, [sx + (sx > 0 ? 0.010 : -0.010), 0.72, 1.17], [0.014, 0.68, 0.46], '#ffffff', {
          tex: 'frosted_glass',
          castShadow: false,
        });
        f.box(door, [sx + (sx > 0 ? 0.018 : -0.018), 0.72, 1.17], [0.010, 0.032, 0.46], 'cream', { castShadow: false });
        f.box(door, [sx + (sx > 0 ? 0.017 : -0.017), 0.72, 1.17], [0.008, 0.68, 0.032], 'cream', { castShadow: false });
        // Brass escutcheon backplate & handle knob on both door faces
        f.box(door, [sx + (sx > 0 ? 0.008 : -0.008), 1.24, 0.74], [0.012, 0.075, 0.22], 'gold', {
          metal: true,
          castShadow: false,
        });
        f.rod(door, [sx, 1.24, 0.76], [sx + (sx > 0 ? 0.055 : -0.055), 1.24, 0.76], 0.014, 'gold', { castShadow: false });
        f.sphere(door, [sx + (sx > 0 ? 0.062 : -0.062), 1.24, 0.76], 0.038, 'gold', { metal: true, small: true });
      }
      if (kind === 'entry') {
        for (const sx of [-0.105, 0.092]) {
          const outSign = sx > 0 ? 1 : -1;
          const wr = new THREE.Group();
          wr.position.set(sx, 0.72, 1.15);
          door.add(wr);
          // Twisted dark-pine inner wreath ring
          const core = f.ring(wr, [0, 0, 0], 0.195, 0.032, 'pine_dark', { tex: 'foliage', castShadow: false });
          setHpr(core, 0, 0, 90);
          // 14 overlapping angled evergreen pine bough tufts for a lush leafy wreath silhouette!
          for (let bi = 0; bi < 14; bi++) {
            const ang = (bi * Math.PI * 2) / 14;
            const by = Math.cos(ang) * 0.195;
            const bz = Math.sin(ang) * 0.195;
            const tuft = f.sphere(
              wr,
              [outSign * (0.012 + (bi % 2) * 0.010), by, bz],
              [0.026, 0.068, 0.044],
              bi % 2 === 0 ? 'pine' : 'green',
              { tex: 'foliage', small: true, castShadow: false },
            );
            tuft.rotation.x = ang + (bi % 2 === 0 ? 0.35 : -0.35);
          }
          // 4 clusters of bright crimson holly berries + 4 warm golden baubles around the wreath
          for (let hi = 0; hi < 4; hi++) {
            const ba = hi * (Math.PI * 0.5) + Math.PI * 0.25;
            const cy = Math.cos(ba) * 0.195;
            const cz = Math.sin(ba) * 0.195;
            for (const [dy, dz] of [[0, 0.016], [-0.015, -0.011], [0.015, -0.011]] as const) {
              f.sphere(wr, [outSign * 0.038, cy + dy, cz + dz], 0.014, 'red', { small: true, castShadow: false });
            }
            const ga = hi * (Math.PI * 0.5);
            if (hi !== 1) {
              // Skip top (hi=1 -> sin=1 -> +Z) where the velvet bow sits
              f.sphere(wr, [outSign * 0.038, Math.cos(ga) * 0.195, Math.sin(ga) * 0.195], 0.022, 'gold', {
                metal: true,
                glow: true,
                small: true,
                castShadow: false,
              });
            }
          }
          // Sculpted double-loop crimson velvet bow at the top with center knot & twin angled ribbon tails
          const bx = outSign * 0.042;
          f.sphere(wr, [bx, 0, 0.205], [0.022, 0.030, 0.028], 'red', { tex: 'fabric', small: true, castShadow: false });
          for (const side of [-1, 1]) {
            const loop = f.ring(wr, [bx, side * 0.056, 0.222], 0.046, 0.014, 'red', { tex: 'fabric', castShadow: false });
            loop.rotation.set(side * 0.32, Math.PI * 0.5, 0);
            loop.scale.set(0.62, 1.0, 0.72);
            const tail = f.box(wr, [bx - outSign * 0.004, side * 0.042, 0.135], [0.012, 0.034, 0.115], 'red', {
              tex: 'fabric',
              castShadow: false,
            });
            tail.rotation.x = -side * 0.34;
          }
        }
      }
      mergeStaticGroup(door);
      this.doors.push({ node: door, kind, heading: 0 });
    }
  }

  update(headingDeg: number, focusLocal: THREE.Vector3, mode: WallMode, activeDoors: Set<string>, dt: number): void {
    const rad = (headingDeg * Math.PI) / 180;
    const dirX = Math.sin(rad);
    const dirY = -Math.cos(rad);
    const blend = 1 - Math.exp(-dt * 12);

    for (const wall of this.walls) {
      let target: number;
      if (mode === 'Low' || mode === 'Full') {
        target = mode === 'Full' ? 1 : 0;
      } else if (wall.exterior) {
        target = wall.normal[0] * dirX + wall.normal[1] * dirY > 0.12 ? 0 : 1;
      } else if (mode === 'Cutaway') {
        target = 0;
      } else {
        const axisIdx = wall.axis === 'x' ? 1 : 0;
        const focusCoord = axisIdx === 1 ? focusLocal.y : focusLocal.x;
        const dirCoord = axisIdx === 1 ? dirY : dirX;
        const front = (wall.plane - focusCoord) * dirCoord;
        target = front > -0.15 && Math.abs(dirCoord) > 0.12 ? 0 : 1;
      }
      if (target !== wall.amount) {
        wall.amount += (target - wall.amount) * blend;
        if (Math.abs(target - wall.amount) < 0.012) wall.amount = target;
        wall.node.scale.z = Math.max(0.001, wall.amount);
        wall.node.visible = wall.amount >= 0.015;
      }
    }

    for (const door of this.doors) {
      const targetH = activeDoors.has(door.kind) ? -95 : 0;
      door.heading += (targetH - door.heading) * blend;
      setHpr(door.node, door.heading);
    }
  }
}
