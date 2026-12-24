/**
 * Connected surface conveyor network, curved circular-arc swept elbows,
 * Gilt Arch Bridge with glowing lights, brass-roller T-junction decks,
 * copper lift landing shelves, grounded branch diverters, and live animated payloads.
 * Uses the exact exported `logistics_static.glb` from `game/logistics.py`!
 */
import * as THREE from 'three';
import * as L from '../sim/layout';
import { C, type Simulation } from '../sim/simulation';
import { type Hatch, type Press } from './apparatus';
import { Factory, mergeStaticGroup, setHpr } from './geometry';
import { patchStorybookMaterial } from './lighting';
import { getTexture } from './palette';

export class SurfaceLogistics {
  root: THREE.Group;
  private f: Factory;
  private beltTex: THREE.Texture;
  private beltMat: THREE.MeshPhongMaterial;
  private payloads = new Map<string, THREE.Object3D>();
  private copyLinks: THREE.Group | null = null;
  private copySignature = '';
  private copyCarriers = new Map<string, THREE.Group>();
  private feedFrames: Array<THREE.Object3D | null> = [];
  private feedBelts: Array<THREE.Object3D | null> = [];
  private branchGates: THREE.Group[] = [];

  constructor(f: Factory, parent: THREE.Object3D, logisticsGlb: THREE.Group) {
    this.f = f;
    this.root = new THREE.Group();
    parent.add(this.root);

    // Single shared UV-scrolling wooden-slat material applied to ALL straight & curved belts!
    this.beltTex = getTexture('belt_slat').clone();
    this.beltTex.needsUpdate = true;
    this.beltTex.wrapS = THREE.RepeatWrapping;
    this.beltTex.wrapT = THREE.RepeatWrapping;
    this.beltMat = patchStorybookMaterial(
      new THREE.MeshPhongMaterial({ color: 0xffffff, map: this.beltTex, shininess: 10 }),
    );

    const applyBeltMat = (node: THREE.Object3D | null) => {
      if (!node) return;
      node.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.material = this.beltMat;
          o.castShadow = false;
          o.receiveShadow = true;
        }
      });
    };

    const clone = logisticsGlb.clone(true);
    this.root.add(clone);

    applyBeltMat(clone.getObjectByName('logistics_belts') ?? null);
    for (let i = 0; i < 8; i++) {
      const ff = clone.getObjectByName(`feed_frame_${i}`) ?? null;
      const fb = clone.getObjectByName(`feed_belt_${i}`) ?? null;
      applyBeltMat(fb);
      if (ff) ff.visible = false;
      if (fb) fb.visible = false;
      this.feedFrames.push(ff);
      this.feedBelts.push(fb);
    }

    // Animated copper branch diverter arms atop the grounded turrets at Cutters 1 & 2
    for (let i = 0; i < 2; i++) {
      const x = -9.9 + i * 3.0 - 1.25;
      const gate = new THREE.Group();
      gate.position.set(x, 0.65, 0.78);
      f.box(gate, [0, -0.18, 0], [0.035, 0.34, 0.045], 'copper', { metal: true, castShadow: false });
      this.root.add(gate);
      this.branchGates.push(gate);
    }
  }

  update(
    sim: Simulation,
    routerHatch?: Hatch,
    returnReceiver?: Hatch,
    presses?: Map<number, Press>,
  ): void {
    const t = sim.now;
    this.beltTex.offset.x = -((t * (0.60 / 0.16)) % 1.0);

    // Show press-room curved feed conveyors & copper landing shelves for built rooms
    for (let i = 0; i < 8; i++) {
      const built = i < sim.gpus.length && sim.gpus[i].status !== 'EMPTY';
      const ff = this.feedFrames[i];
      const fb = this.feedBelts[i];
      if (ff) ff.visible = built;
      if (fb) fb.visible = built;
    }

    const rec = sim.renderRecords();

    // Animate Cutter 1 & 2 copper diverter arms
    const diverterActive = new Set<number>();
    for (const o of rec.orders) {
      if (o.status === 'WAITING' && (o.letter_depart ?? 1e99) <= t && t < (o.token_start ?? -1)) {
        diverterActive.add(o.tokenizer ?? 0);
      }
    }
    for (let i = 0; i < this.branchGates.length; i++) {
      setHpr(this.branchGates[i], diverterActive.has(i) ? 35 : 0);
    }

    const visible = new Set<string>();
    const SYM_COLS = ['gold', 'pine', 'copper', 'red'] as const;
    const place = (
      id: string,
      kind: 'letter' | 'strip' | 'toy' | 'gift',
      pos: L.Vec3Tuple,
      dir: L.Vec3Tuple,
      arg1 = 0,
      arg2 = 0,
      symbols?: readonly number[],
    ) => {
      visible.add(id);
      let node = this.payloads.get(id);
      if (!node) {
        if (kind === 'letter') {
          // Folded cream Christmas envelope with V-flap crease lines, flat embossed red wax seal + gold emblem & corner stamp!
          const grp = new THREE.Group();
          this.f.box(grp, [0, 0, 0], [0.34, 0.23, 0.014], 'paper', { tex: 'paper', castShadow: false });
          // Subtle inner envelope frame & classic triangular flap folds meeting at center seal
          this.f.rod(grp, [-0.155, 0.102, 0.008], [0, -0.008, 0.008], 0.0045, '#cbb998', { metal: false, castShadow: false });
          this.f.rod(grp, [0.155, 0.102, 0.008], [0, -0.008, 0.008], 0.0045, '#cbb998', { metal: false, castShadow: false });
          this.f.rod(grp, [-0.155, -0.102, 0.008], [-0.045, -0.024, 0.008], 0.0038, '#d6c5a7', { metal: false, castShadow: false });
          this.f.rod(grp, [0.155, -0.102, 0.008], [0.045, -0.024, 0.008], 0.0038, '#d6c5a7', { metal: false, castShadow: false });
          // Flat embossed crimson wax seal with tiny gold North Pole crest dot
          this.f.cylinder(grp, [0, -0.006, 0.011], 0.030, 0.007, 'red', { segs: 14, castShadow: false });
          this.f.cylinder(grp, [0, -0.006, 0.0155], 0.014, 0.003, 'gold', { metal: true, segs: 10, castShadow: false });
          // Tiny festive evergreen postage stamp on top-right corner
          this.f.box(grp, [0.118, 0.068, 0.0085], [0.042, 0.046, 0.003], 'pine', { castShadow: false });
          this.f.box(grp, [0.118, 0.068, 0.0105], [0.022, 0.026, 0.002], 'gold', { metal: true, castShadow: false });
          this.root.add(grp);
          node = grp;
        } else if (kind === 'strip') {
          const grp = new THREE.Group();
          this.f.box(grp, [0, 0, 0], [0.46, 0.14, 0.016], 'paper', { tex: 'paper', castShadow: false });
          const syms = symbols && symbols.length > 0 ? symbols.slice(0, 4) : [0, 1, 2];
          const step = 0.34 / Math.max(1, syms.length);
          const startX = -0.17 + step * 0.5;
          for (let si = 0; si < syms.length; si++) {
            const sym = syms[si] % 4;
            const piece = this.f.wishPiece(grp, sym, [startX + si * step, 0, 0.012], 0.044, SYM_COLS[sym]);
            setHpr(piece, 0, -90, 0);
          }
          this.root.add(grp);
          node = grp;
        } else if (kind === 'toy') {
          node = this.f.toy(this.root, arg1, 0.85);
        } else {
          node = this.f.wrappedGift(this.root, arg1, arg2);
        }
        this.payloads.set(id, node);
      }
      node.position.set(pos[0], pos[1], pos[2] + (kind === 'letter' || kind === 'strip' ? 0.014 : 0.008));
      const hdg = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI;
      const slope = (-Math.atan2(dir[2], Math.hypot(dir[0], dir[1])) * 180) / Math.PI;
      setHpr(node, hdg, 0, slope);
    };

    // 1) Letters riding to cutters & strips riding to dispatch router (with 3D wish symbols!)
    for (const o of rec.orders) {
      if (o.letter_depart !== undefined && o.letter_arrive !== undefined && o.letter_depart <= t && t < o.letter_arrive) {
        const p = (t - o.letter_depart) / Math.max(0.001, o.letter_arrive - o.letter_depart);
        const [pos, dir] = L.sample(L.letterPath(o.tokenizer ?? 0), p);
        place(`ltr_${o.id}`, 'letter', pos, dir);
      }
      if (o.strip_depart !== undefined && o.strip_arrive !== undefined && o.strip_depart <= t && t < o.strip_arrive) {
        const p = (t - o.strip_depart) / Math.max(0.001, o.strip_arrive - o.strip_depart);
        const [pos, dir] = L.sample(L.stripPath(o.tokenizer ?? 0), p);
        place(`str_${o.id}`, 'strip', pos, dir, 0, 0, o.symbols);
      }
    }

    // 2) Dispatch belt strips + router hatch drop animation (matches game/logistics.py:420-442)
    const dispDur = L.length(L.dispatchPath()) / L.BELT_SPEED;
    let hatchLid = 0;
    let hatchZ = 0.12;
    let hatchBusy = false;
    for (const [tid, tr] of Object.entries(sim.transfers)) {
      if (tr.kind === 'letter' && tr.order) {
        const syms = sim.orders[tr.order]?.symbols;
        const tDep = tr.ready - dispDur;
        const tRdy = tr.ready;
        const tDrop = Math.min(tr.arrival, tRdy + 0.34);
        const tClose = tDrop + 0.22;
        if (tDep <= t && t < tRdy) {
          const p = (t - tDep) / Math.max(0.001, tRdy - tDep);
          const [pos, dir] = L.sample(L.dispatchPath(), p);
          place(`disp_${tid}`, 'strip', pos, dir, 0, 0, syms);
          if (t >= tRdy - 0.28) {
            const u = Math.max(0, Math.min(1, (t - (tRdy - 0.28)) / 0.28));
            hatchLid = Math.max(hatchLid, u);
            if (!hatchBusy) hatchZ = Math.max(hatchZ, 0.12 + u * 0.58);
          }
        } else if (tRdy <= t && t < tDrop) {
          const u = Math.max(0, Math.min(1, (t - tRdy) / Math.max(0.01, tDrop - tRdy)));
          const pz = 0.70 - u * 0.88;
          hatchLid = 1;
          hatchZ = pz;
          hatchBusy = true;
          place(`ddrop_${tid}`, 'strip', [-2.0, -4.0, pz + 0.03], [1, 0, 0], 0, 0, syms);
        } else if (tDrop <= t && t < tClose) {
          const u = 1 - Math.max(0, Math.min(1, (t - tDrop) / 0.22));
          hatchLid = Math.max(hatchLid, u);
          if (!hatchBusy) hatchZ = Math.min(hatchZ, -0.18 + (1 - u) * 0.30);
        }
      }
    }
    if (routerHatch) {
      setHpr(routerHatch.lid, 0, -hatchLid * 95, 0);
      routerHatch.platform.position.z = hatchLid > 0 ? hatchZ : 0.12;
    }

    // 3) Inbound press-feed strips rising out of press input hatches & riding to press
    for (const x of rec.executions) {
      if (x.cancelled || x.phase !== 'INBOUND' || !(x.group in sim.groups)) continue;
      const roomIdx = sim.groups[x.group].members[0];
      const press = presses?.get(roomIdx);
      const syms = sim.orders[x.order]?.symbols;
      const lift = x.inbound_lift ?? 1e99;
      const ready = x.inbound_ready ?? -1;
      if (lift <= t && t < lift + 0.4) {
        const p = (t - lift) / 0.4;
        const pz = -0.20 + p * 0.92;
        if (press) {
          setHpr(press.inHatch.lid, 0, -95, 0);
          press.inHatch.platform.position.z = pz;
        }
        const feed0 = L.pressFeedPath(roomIdx, null, false)[0];
        place(`inlift_${x.id}`, 'strip', [feed0[0], feed0[1], pz + 0.03], [1, 0, 0], 0, 0, syms);
      } else if (lift + 0.4 <= t && t < ready) {
        const p = (t - (lift + 0.4)) / Math.max(0.001, ready - (lift + 0.4));
        const [pos, dir] = L.sample(L.pressFeedPath(roomIdx), p);
        place(`infeed_${x.id}`, 'strip', pos, dir, 0, 0, syms);
        if (press) {
          setHpr(press.inHatch.lid, 0, -95, 0);
          press.inHatch.platform.position.z = 0.72;
        }
      }
    }

    // 4) Finished toys leaving press -> return lift -> wrapper -> Gilt Arch Bridge -> collection shelf!
    let retActive = false;
    for (const g of rec.gifts) {
      if (g.status === 'DISCARDED' || g.status === 'DELIVERED') continue;
      const press = presses?.get(g.gpu);
      const tr = g.transfer ? sim.transfers[g.transfer] : undefined;
      if (press && tr && g.computed <= t && t < tr.start) {
        const bx = press.root.position.x;
        const by = press.root.position.y;
        const path: L.Vec3Tuple[] = [
          [bx + 0.72, by - 0.72, 0.86],
          [bx + 2.96, by - 0.72, 0.86],
          [bx + 2.96, by - 0.72, -0.16],
        ];
        const p = Math.max(0, Math.min(1, (t - g.computed) / Math.max(0.001, tr.ready - g.computed)));
        const [pos, dir] = L.sample(path, p);
        place(`out_${g.id}`, 'toy', pos, dir, g.symbol);
        setHpr(press.outHatch.lid, 0, -95, 0);
        press.outHatch.platform.position.z = p < 0.68 ? 0.82 : 0.82 - ((p - 0.68) / 0.32) * 0.98;
      }

      const rise = g.rise_start ?? 1e99;
      const feed = g.belt_in_start ?? 1e99;
      if (rise <= t && t < feed) {
        const p = (t - rise) / Math.max(0.001, feed - rise);
        const pz = -0.20 + p * 0.94;
        if (returnReceiver) {
          setHpr(returnReceiver.lid, 0, -95, 0);
          returnReceiver.platform.position.z = pz;
          retActive = true;
        }
        place(`retlift_${g.id}`, 'toy', [L.RISE[0], L.RISE[1], pz + 0.03], [-1, 0, 0], g.symbol);
      } else if (g.wrap_start !== undefined && feed <= t && t < g.wrap_start) {
        const p = (t - feed) / Math.max(0.001, g.wrap_start - feed);
        const [pos, dir] = L.sample(L.wrappingInPath(), p);
        place(`win_${g.id}`, 'toy', pos, dir, g.symbol);
        if (returnReceiver) {
          setHpr(returnReceiver.lid, 0, -95, 0);
          returnReceiver.platform.position.z = 0.74;
          retActive = true;
        }
      } else if (
        g.collection_path &&
        g.shelf_at !== undefined &&
        (g.wrap_end ?? g.delivery_at ?? 1e99) <= t &&
        t < g.shelf_at
      ) {
        const wEnd = g.wrap_end ?? g.delivery_at!;
        const p = (t - wEnd) / Math.max(0.001, g.shelf_at - wEnd);
        const [pos, dir] = L.sample(g.collection_path, p);
        place(`wout_${g.id}`, 'gift', pos, dir, g.quality, g.symbol);
      } else if (g.status === 'ON_SHELF' && g.collection_path && g.collection_path.length > 0) {
        const endPt = g.collection_path[g.collection_path.length - 1];
        place(`shelf_${g.id}`, 'gift', endPt, [-1, 0, 0], g.quality, g.symbol);
      }
    }
    if (returnReceiver && !retActive) {
      setHpr(returnReceiver.lid, 0, 0, 0);
      returnReceiver.platform.position.z = 0.12;
    }

    for (const [id, node] of this.payloads.entries()) {
      if (!visible.has(id)) {
        this.root.remove(node);
        this.payloads.delete(id);
      }
    }

    this.updateCopies(sim);
  }

  /** Exact 1:1 port of game/logistics.py:473-550 — overhead brass/copper railway for MoE expert hops, PD KV copies & Canary probes! */
  private updateCopies(sim: Simulation): void {
    const active: Array<[number, string, number[]]> = [];
    for (const g of Object.values(sim.groups)) {
      if (
        g.role === 'prefill' ||
        g.role === 'decode' ||
        g.role === 'moe_main' ||
        g.role === 'moe_dual' ||
        g.role === 'moe_expert'
      ) {
        const ex = (g.experts ?? []).slice();
        for (const i of g.members) active.push([i, g.role, ex]);
      }
    }
    active.sort((a, b) => a[0] - b[0]);
    const ids = active.map((a) => a[0]);
    const docks: Record<number, L.Vec3Tuple> = {};
    for (const i of ids) {
      const [px, py] = C.ports[i];
      docks[i] = [px + 7.4, -py - 0.72, 0.98];
    }

    const sig = active.map(([i, r, ex]) => `${i}:${r}:${ex.join(',')}`).join('|');
    if (sig !== this.copySignature) {
      if (this.copyLinks) {
        this.root.remove(this.copyLinks);
        this.copyLinks = null;
      }
      this.copySignature = sig;
      if (ids.length > 0) {
        const grp = new THREE.Group();
        const staticPipeGrp = new THREE.Group();
        grp.add(staticPipeGrp);
        const top = 3.75;
        const ys = ids.map((i) => docks[i][1]);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        const hasMoe = active.some(([, r]) => r.startsWith('moe_'));

        if (maxY - minY > 0.05) {
          this.f.pipe(
            staticPipeGrp,
            [
              [11, minY, top],
              [11, maxY, top],
            ],
            hasMoe ? 0.04 : 0.035,
            hasMoe ? 'gold' : 'copper',
          );
        }
        // Seat support columns flush against the press corridor west edge (x=10.14) with overhead cantilever brackets
        const uniqueYs = Array.from(new Set(ys)).sort((a, b) => a - b);
        for (const y of uniqueYs) {
          this.f.rod(staticPipeGrp, [10.14, y, 0.08], [10.14, y, top], 0.042, 'pine_dark', { metal: false });
          this.f.box(staticPipeGrp, [10.14, y, 0.07], [0.26, 0.26, 0.11], 'gold', { metal: true });
          this.f.pipe(
            staticPipeGrp,
            [
              [10.14, y, top],
              [11, y, top],
            ],
            0.032,
            'gold',
          );
          this.f.rod(staticPipeGrp, [10.14, y, top - 0.42], [10.62, y, top], 0.022, 'iron');
        }

        const exCols = ['gold', 'green', 'copper', 'red'];
        for (const [i, role, ex] of active) {
          const p = docks[i];
          this.f.pipe(
            staticPipeGrp,
            [p, [p[0], p[1], top], [11, p[1], top]],
            0.028,
            'gold',
          );
          if (role.startsWith('moe_')) {
            const tag = role === 'moe_main' ? 'MAIN' : `EXP ${ex.map((e) => e + 1).join(',')}`;
            this.f.textPlane(grp, tag, [p[0], p[1] - 0.25, 1.16], 0.56, 0.13, 'gold', null, 30);
            for (let j = 0; j < ex.length; j++) {
              const eid = ex[j] % 4;
              this.f.wishPiece(staticPipeGrp, eid, [p[0] - 0.14 + j * 0.18, p[1] - 0.25, 1.36], 0.072, exCols[eid]);
            }
          } else {
            this.f.textPlane(grp, 'COPY', [p[0], p[1] - 0.25, 1.14], 0.46, 0.13, 'gold', null, 30);
          }
        }
        mergeStaticGroup(staticPipeGrp);
        this.root.add(grp);
        this.copyLinks = grp;
      }
    }

    const live = new Set<string>();
    const exCols = ['gold', 'green', 'copper', 'red'];
    const t = sim.now;

    // Live zipping MoE specialist tokens & PD KV impression cassettes along the overhead bus!
    for (const [tid, tr] of Object.entries(sim.transfers)) {
      if ((tr.kind !== 'impressions' && tr.kind !== 'expert') || !(tr.ready <= t && t < tr.arrival)) continue;
      const src = ids.find((i) => C.ports[i][0] === tr.from[0] && C.ports[i][1] === tr.from[1]);
      const dst = ids.find((i) => C.ports[i][0] === tr.to[0] && C.ports[i][1] === tr.to[1]);
      if (src === undefined || dst === undefined) continue;
      const a = docks[src];
      const b = docks[dst];
      const top = 3.75;
      const path: L.Vec3Tuple[] = [a, [a[0], a[1], top], [11, a[1], top], [11, b[1], top], [b[0], b[1], top], b];
      const prog = Math.max(0, Math.min(1, (t - tr.ready) / Math.max(0.001, tr.arrival - tr.ready)));
      const [pos] = L.sample(path, prog);
      let node = this.copyCarriers.get(tid);
      if (!node) {
        node = new THREE.Group();
        if (tr.kind === 'expert') {
          const eid = (tr.expert_id ?? 0) % 4;
          this.f.box(node, [0, 0, 0], [0.30, 0.24, 0.16], exCols[eid], { metal: true, castShadow: false });
          const wp = this.f.wishPiece(node, eid, [0, 0, 0.14], 0.085, 'cream');
          setHpr(wp, 0, -90, 0);
        } else {
          this.f.box(node, [0, 0, 0], [0.32, 0.25, 0.18], 'copper', { metal: true, castShadow: false });
          this.f.box(node, [0, -0.13, 0], [0.24, 0.025, 0.11], 'paper', { castShadow: false });
        }
        this.root.add(node);
        this.copyCarriers.set(tid, node);
      }
      node.position.set(pos[0], pos[1], pos[2]);
      live.add(tid);
    }

    for (const [tid, node] of this.copyCarriers.entries()) {
      if (!live.has(tid)) {
        this.root.remove(node);
        this.copyCarriers.delete(tid);
      }
    }
  }

  clear(): void {
    for (const node of this.payloads.values()) this.root.remove(node);
    this.payloads.clear();
    for (const node of this.copyCarriers.values()) this.root.remove(node);
    this.copyCarriers.clear();
    if (this.copyLinks) {
      this.root.remove(this.copyLinks);
      this.copyLinks = null;
      this.copySignature = '';
    }
  }
}
