/**
 * Reusable procedural 3D meshes and static-batching helper in Z-up coordinates.
 * Ports `game/geometry.py` for Three.js WebGL2 with shared Geometry & Material caching.
 */
import * as THREE from 'three';
import { getStorybookMaterial, type MaterialOptions } from './lighting';
import { resolveHex } from './palette';

const geomCache = new Map<string, THREE.BufferGeometry>();

export function cachedBoxGeom(w: number, d: number, h: number): THREE.BufferGeometry {
  const key = `box|${w.toFixed(3)}|${d.toFixed(3)}|${h.toFixed(3)}`;
  let g = geomCache.get(key);
  if (!g) {
    g = new THREE.BoxGeometry(w, d, h);
    geomCache.set(key, g);
  }
  return g;
}

/** Rounded beveled box oriented cleanly in Z-up (matching Panda3D f.box(..., bevel=...)). */
export function cachedBevelBoxGeom(w: number, d: number, h: number, bevel = 0.025): THREE.BufferGeometry {
  const key = `bbox|${w.toFixed(3)}|${d.toFixed(3)}|${h.toFixed(3)}|${bevel.toFixed(3)}`;
  let g = geomCache.get(key);
  if (!g) {
    const r = Math.min(bevel, w * 0.25, h * 0.25, d * 0.35);
    const iw = Math.max(0.002, w - 2 * r);
    const ih = Math.max(0.002, h - 2 * r);
    const hw = iw * 0.5;
    const hh = ih * 0.5;
    const shape = new THREE.Shape();
    shape.moveTo(-hw, -hh - r);
    shape.lineTo(hw, -hh - r);
    shape.absarc(hw, -hh, r, -Math.PI / 2, 0, false);
    shape.lineTo(hw + r, hh);
    shape.absarc(hw, hh, r, 0, Math.PI / 2, false);
    shape.lineTo(-hw, hh + r);
    shape.absarc(-hw, hh, r, Math.PI / 2, Math.PI, false);
    shape.lineTo(-hw - r, -hh);
    shape.absarc(-hw, -hh, r, Math.PI, Math.PI * 1.5, false);

    const depth = Math.max(0.002, d - 2 * r);
    g = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelThickness: r,
      bevelSize: r * 0.45,
      bevelSegments: 2,
      curveSegments: 4,
    });
    g.center();
    // Shape is in XY, extruded along +Z -> rotateX(PI/2) puts width in X, height in Z, depth in Y!
    g.rotateX(Math.PI / 2);
    geomCache.set(key, g);
  }
  return g;
}

function extrudeXZSilhouette(key: string, pts: [number, number][]): THREE.BufferGeometry {
  let g = geomCache.get(key);
  if (g) return g;
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
  shape.closePath();
  g = new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: false, curveSegments: 8 });
  g.translate(0, 0, -0.06);
  g.rotateX(Math.PI / 2); // Silhouette lies in X/Z plane, extruded along Y!
  geomCache.set(key, g);
  return g;
}

/** Exact extruded wish symbols matching game/geometry.py:wish_mesh (0=Star, 1=Fir, 2=Bell, 3=Heart). */
export function cachedWishSymbolGeom(symbol: number): THREE.BufferGeometry {
  const s = ((symbol % 4) + 4) % 4;
  const key = `wish_sym|${s}`;
  if (s === 0) {
    const pts: [number, number][] = [];
    for (let i = 0; i < 10; i++) {
      const a = Math.PI / 2 + (i * Math.PI) / 5;
      const rad = i % 2 === 0 ? 1.0 : 0.45;
      pts.push([Math.cos(a) * rad, Math.sin(a) * rad]);
    }
    return extrudeXZSilhouette(key, pts);
  }
  if (s === 1) {
    return extrudeXZSilhouette(key, [
      [0, 1], [-0.7, 0.2], [-0.35, 0.2], [-0.9, -0.4], [-0.2, -0.4],
      [-0.2, -0.9], [0.2, -0.9], [0.2, -0.4], [0.9, -0.4], [0.35, 0.2], [0.7, 0.2],
    ]);
  }
  if (s === 2) {
    return extrudeXZSilhouette(key, [
      [0, 1], [-0.4, 0.85], [-0.6, 0.4], [-0.65, -0.25], [-0.9, -0.6],
      [-0.9, -0.8], [0.9, -0.8], [0.9, -0.6], [0.65, -0.25], [0.6, 0.4], [0.4, 0.85],
    ]);
  }
  const pts: [number, number][] = [];
  for (let i = 27; i >= 0; i--) {
    const t = (i * Math.PI * 2) / 28;
    pts.push([
      Math.pow(Math.sin(t), 3),
      (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 17,
    ]);
  }
  return extrudeXZSilhouette(key, pts);
}

/** Exact extruded model emblems matching game/geometry.py:model_emblem_mesh. */
export function cachedModelEmblemGeom(kind: 'small' | 'medium' | 'large' | 'workspace'): THREE.BufferGeometry {
  const key = `model_emblem|${kind}`;
  if (kind === 'small') {
    const pts: [number, number][] = [];
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI * 2) / 12;
      const rad = i % 2 === 0 ? 0.96 : 0.64;
      pts.push([Math.cos(a) * rad, Math.sin(a) * rad]);
    }
    return extrudeXZSilhouette(key, pts);
  }
  if (kind === 'medium') {
    return extrudeXZSilhouette(key, [
      [-0.92, -0.62], [-0.98, 0.38], [-0.48, -0.04], [0, 0.94],
      [0.48, -0.04], [0.98, 0.38], [0.92, -0.62],
    ]);
  }
  if (kind === 'large') {
    return extrudeXZSilhouette(key, [
      [0, 1], [-0.52, 0.42], [-0.92, 0], [-0.52, -0.42],
      [0, -1], [0.52, -0.42], [0.92, 0], [0.52, 0.42],
    ]);
  }
  return extrudeXZSilhouette(key, [
    [-0.88, 0.72], [0.88, 0.72], [0.42, 0], [0.88, -0.72],
    [-0.88, -0.72], [-0.42, 0],
  ]);
}

export function cachedCylinderGeom(radius: number, height: number, segs = 16): THREE.BufferGeometry {
  const key = `cyl|${radius.toFixed(3)}|${height.toFixed(3)}|${segs}`;
  let g = geomCache.get(key);
  if (!g) {
    g = new THREE.CylinderGeometry(radius, radius, height, segs);
    g.rotateX(Math.PI / 2); // Z-up cylinder
    geomCache.set(key, g);
  }
  return g;
}

export function cachedSphereGeom(segs = 14, rings = 10): THREE.BufferGeometry {
  const key = `sph|${segs}|${rings}`;
  let g = geomCache.get(key);
  if (!g) {
    g = new THREE.SphereGeometry(1, segs, rings);
    geomCache.set(key, g);
  }
  return g;
}

export function cachedTorusGeom(radius: number, tube: number, segs = 24, sides = 8): THREE.BufferGeometry {
  const key = `tor|${radius.toFixed(3)}|${tube.toFixed(3)}|${segs}|${sides}`;
  let g = geomCache.get(key);
  if (!g) {
    g = new THREE.TorusGeometry(radius, tube, sides, segs);
    geomCache.set(key, g);
  }
  return g;
}

export function cachedLatheGeom(profile: readonly [number, number][], segs = 20): THREE.BufferGeometry {
  const key = `lathe|${segs}|${profile.map(([r, z]) => `${r.toFixed(3)},${z.toFixed(3)}`).join(';')}`;
  let g = geomCache.get(key);
  if (!g) {
    const pts = profile.map(([r, z]) => new THREE.Vector2(Math.max(0.0001, r), z));
    g = new THREE.LatheGeometry(pts, segs);
    g.rotateX(Math.PI / 2); // Lathe is Y-up by default -> Z-up!
    geomCache.set(key, g);
  }
  return g;
}

export function cachedDiscGeom(radius: number, segs = 24): THREE.BufferGeometry {
  const key = `disc|${radius.toFixed(3)}|${segs}`;
  let g = geomCache.get(key);
  if (!g) {
    g = new THREE.CircleGeometry(radius, segs);
    geomCache.set(key, g);
  }
  return g;
}

/** Convert Panda3D (H, P, R) in degrees to Three.js Euler ('ZXY'). */
export function setHpr(obj: THREE.Object3D, hDeg: number, pDeg = 0, rDeg = 0): void {
  const D2R = Math.PI / 180;
  obj.rotation.set(pDeg * D2R, rDeg * D2R, hDeg * D2R, 'ZXY');
}

export class Factory {
  box(
    parent: THREE.Object3D,
    pos: readonly [number, number, number],
    size: readonly [number, number, number],
    color: string | [number, number, number, number?] = 'wood',
    opts: Partial<MaterialOptions> & { castShadow?: boolean; receiveShadow?: boolean } = {},
  ): THREE.Mesh {
    const geom = cachedBoxGeom(size[0], size[1], size[2]);
    const mat = getStorybookMaterial({ color, ...opts });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.castShadow = opts.castShadow ?? true;
    mesh.receiveShadow = opts.receiveShadow ?? true;
    parent.add(mesh);
    return mesh;
  }

  cylinder(
    parent: THREE.Object3D,
    pos: readonly [number, number, number],
    radius: number,
    height: number,
    color: string | [number, number, number, number?] = 'gold',
    opts: Partial<MaterialOptions> & { segs?: number; castShadow?: boolean; receiveShadow?: boolean } = {},
  ): THREE.Mesh {
    const geom = cachedCylinderGeom(radius, height, opts.segs ?? 16);
    const mat = getStorybookMaterial({ color, ...opts });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.castShadow = opts.castShadow ?? true;
    mesh.receiveShadow = opts.receiveShadow ?? true;
    parent.add(mesh);
    return mesh;
  }

  sphere(
    parent: THREE.Object3D,
    pos: readonly [number, number, number],
    radius: number | readonly [number, number, number],
    color: string | [number, number, number, number?] = 'gold',
    opts: Partial<MaterialOptions> & { small?: boolean; castShadow?: boolean; receiveShadow?: boolean } = {},
  ): THREE.Mesh {
    const geom = cachedSphereGeom(opts.small ? 10 : 16, opts.small ? 8 : 12);
    const mat = getStorybookMaterial({ color, ...opts });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    if (typeof radius === 'number') mesh.scale.setScalar(radius);
    else mesh.scale.set(radius[0], radius[1], radius[2]);
    mesh.castShadow = opts.castShadow ?? !opts.small;
    mesh.receiveShadow = opts.receiveShadow ?? true;
    parent.add(mesh);
    return mesh;
  }

  ring(
    parent: THREE.Object3D,
    pos: readonly [number, number, number],
    radius: number,
    tube: number,
    color: string = 'gold',
    opts: Partial<MaterialOptions> & { castShadow?: boolean } = {},
  ): THREE.Mesh {
    const geom = cachedTorusGeom(radius, tube);
    const mat = getStorybookMaterial({ color, ...opts });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.castShadow = opts.castShadow ?? true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  lathe(
    parent: THREE.Object3D,
    pos: readonly [number, number, number],
    profile: readonly [number, number][],
    color: string = 'wood',
    opts: Partial<MaterialOptions> & { segs?: number; castShadow?: boolean } = {},
  ): THREE.Mesh {
    const geom = cachedLatheGeom(profile, opts.segs ?? 18);
    const mat = getStorybookMaterial({ color, ...opts });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.castShadow = opts.castShadow ?? true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  disc(
    parent: THREE.Object3D,
    pos: readonly [number, number, number],
    radius: number,
    color: string = '#ffffff',
    opts: Partial<MaterialOptions> = {},
  ): THREE.Mesh {
    const geom = cachedDiscGeom(radius);
    const mat = getStorybookMaterial({ color, ...opts });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  rod(
    parent: THREE.Object3D,
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    radius: number,
    color: string = 'gold',
    opts: Partial<MaterialOptions> & { castShadow?: boolean } = {},
  ): THREE.Mesh {
    const va = new THREE.Vector3(a[0], a[1], a[2]);
    const vb = new THREE.Vector3(b[0], b[1], b[2]);
    const delta = new THREE.Vector3().subVectors(vb, va);
    const len = Math.max(0.001, delta.length());
    const mesh = this.cylinder(parent, [(va.x + vb.x) * 0.5, (va.y + vb.y) * 0.5, (va.z + vb.z) * 0.5], radius, len, color, {
      segs: 10,
      metal: opts.metal ?? true,
      ...opts,
    });
    const dir = delta.normalize();
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    mesh.quaternion.copy(quat);
    return mesh;
  }

  pipe(
    parent: THREE.Object3D,
    points: readonly [number, number, number][],
    radius: number,
    color: string = 'copper',
  ): THREE.Group {
    const g = new THREE.Group();
    for (let i = 0; i < points.length - 1; i++) {
      this.rod(g, points[i], points[i + 1], radius, color, { metal: true });
    }
    parent.add(g);
    return g;
  }

  /** Crisp 3D canvas-textured sign/label plane facing -Y by default (just like Panda3D f.text). */
  textPlane(
    parent: THREE.Object3D,
    text: string,
    pos: readonly [number, number, number],
    width: number,
    height: number,
    fg = 'cream',
    bg: string | null = null,
    fontPx = 42,
  ): { mesh: THREE.Mesh; setText: (next: string) => void } {
    // CRITICAL: Match canvas pixel aspect EXACTLY to quad aspect (cw/ch === width/height)
    // and scale font uniformly via measureText — NEVER stretch or squish glyphs horizontally!
    const aspect = Math.max(0.25, width / Math.max(0.05, height));
    let ch = 160;
    let cw = Math.round(ch * aspect);
    if (cw > 2048) {
      cw = 2048;
      ch = Math.max(48, Math.round(cw / aspect));
    }
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d')!;
    const tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 4;
    tex.colorSpace = THREE.NoColorSpace;

    let lastTxt = '\0';
    const setText = (next: string) => {
      if (next === lastTxt) return;
      lastTxt = next;
      ctx.clearRect(0, 0, cw, ch);
      if (bg) {
        ctx.fillStyle = resolveHex(bg);
        ctx.fillRect(0, 0, cw, ch);
      }
      const lines = next.split('\n');
      const padX = Math.max(8, Math.round(cw * 0.03));
      const maxLineW = Math.max(16, cw - padX * 2);
      // Choose uniform font size that fits BOTH height and width without horizontal compression!
      let sz = Math.min(Math.round((fontPx / 42) * ch * 0.56), Math.floor((ch * 0.80) / Math.max(1, lines.length)));
      const fontStack = 'Georgia, "Times New Roman", "Noto Serif CJK SC", "Songti SC", "PingFang SC", "Hiragino Mincho ProN", "Yu Mincho", "Malgun Gothic", "Microsoft YaHei", serif';
      ctx.font = `700 ${sz}px ${fontStack}`;
      let widest = 0;
      for (const ln of lines) widest = Math.max(widest, ctx.measureText(ln).width);
      if (widest > maxLineW && widest > 1) {
        sz = Math.max(12, Math.floor(sz * (maxLineW / widest)));
        ctx.font = `700 ${sz}px ${fontStack}`;
      }
      ctx.fillStyle = resolveHex(fg);
      ctx.shadowColor = 'rgba(0, 0, 0, 0.52)';
      ctx.shadowBlur = Math.max(2, Math.round(sz * 0.08));
      ctx.shadowOffsetY = Math.max(1, Math.round(sz * 0.04));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lh = sz * 1.18;
      const startY = ch * 0.5 - ((lines.length - 1) * lh) * 0.5;
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], cw * 0.5, startY + i * lh);
      }
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      tex.needsUpdate = true;
    };
    setText(text);

    const geom = new THREE.PlaneGeometry(width, height);
    geom.rotateX(Math.PI / 2); // Face -Y in Z-up!
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: !bg,
      depthWrite: Boolean(bg),
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    parent.add(mesh);
    return { mesh, setText };
  }

  /** Crisp extruded 3D wish symbol matching game/geometry.py:wish_piece (0=Star, 1=Fir, 2=Bell, 3=Heart). */
  wishPiece(
    parent: THREE.Object3D,
    symbol: number,
    pos: readonly [number, number, number],
    size = 0.06,
    color = 'gold',
  ): THREE.Group {
    const g = new THREE.Group();
    g.position.set(pos[0], pos[1], pos[2]);
    const s = ((symbol % 4) + 4) % 4;
    const mat = getStorybookMaterial({ color, metal: s === 0 || s === 2 });
    const mesh = new THREE.Mesh(cachedWishSymbolGeom(s), mat);
    mesh.scale.setScalar(size);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    g.add(mesh);
    parent.add(g);
    return g;
  }

  private toyProtos = new Map<number, THREE.Group>();

  /** Sculpted 1:1 miniature toy matching game/geometry.py:343-368 (0=Teddy Bear, 1=Wooden Train, 2=Toy Drum, 3=Rocking Horse). */
  toy(parent: THREE.Object3D, symbol: number, scale = 1.0): THREE.Group {
    const s = ((symbol % 4) + 4) % 4;
    let proto = this.toyProtos.get(s);
    if (!proto) {
      proto = new THREE.Group();
      if (s === 0) {
        // Teddy bear: plush body, head, twin round ears, front paws, arms, cream muzzle, black eyes/nose, red bow-tie
        this.sphere(proto, [0, 0, 0.13], [0.10, 0.075, 0.13], 'wood_light', { tex: 'fabric', repeat: [3, 3], small: true });
        this.sphere(proto, [0, 0, 0.29], 0.10, 'wood_light', { tex: 'fabric', repeat: [3, 3], small: true });
        for (const sign of [-1, 1]) {
          this.sphere(proto, [sign * 0.076, 0, 0.366], 0.040, 'wood_light', { tex: 'fabric', small: true });
          this.sphere(proto, [sign * 0.064, -0.035, 0.034], [0.048, 0.07, 0.04], 'wood_light', { tex: 'fabric', small: true });
          this.sphere(proto, [sign * 0.12, 0, 0.16], [0.042, 0.045, 0.07], 'wood_light', { tex: 'fabric', small: true });
          this.sphere(proto, [sign * 0.036, -0.089, 0.306], 0.011, 'ink', { small: true });
        }
        this.sphere(proto, [0, -0.092, 0.272], [0.045, 0.022, 0.029], 'cream', { tex: 'fabric', small: true });
        this.sphere(proto, [0, -0.112, 0.285], 0.014, 'ink', { small: true });
        this.box(proto, [0, -0.079, 0.20], [0.09, 0.018, 0.025], 'red', { tex: 'fabric' });
      } else if (s === 1) {
        // Wooden locomotive train: red chassis, horizontal pine boiler with brass bands, cab + red roof, flared smokestack, brass headlamp, 4 spoked wheels!
        this.box(proto, [0, 0, 0.09], [0.34, 0.16, 0.08], 'red', { tex: 'enamel' });
        const boiler = this.cylinder(proto, [0.05, 0, 0.17], 0.068, 0.20, 'pine', { tex: 'enamel', segs: 14 });
        setHpr(boiler, 0, 0, 90);
        for (const bx of [0.00, 0.09, 0.148]) {
          const band = this.cylinder(proto, [bx, 0, 0.17], 0.071, 0.012, 'gold', { metal: true, segs: 14, castShadow: false });
          setHpr(band, 0, 0, 90);
        }
        this.box(proto, [-0.10, 0, 0.22], [0.12, 0.16, 0.17], 'pine', { tex: 'enamel' });
        this.box(proto, [-0.10, 0, 0.32], [0.15, 0.20, 0.035], 'red', { tex: 'enamel' });
        this.cylinder(proto, [0.10, 0, 0.275], 0.024, 0.095, 'ink', { tex: 'iron', metal: true, segs: 10 });
        this.cylinder(proto, [0.10, 0, 0.325], 0.034, 0.018, 'gold', { metal: true, segs: 10 });
        // Mounted front headlamp bezel + warm glowing lens centered on front boiler nose!
        const lampHousing = this.cylinder(proto, [0.158, 0, 0.172], 0.028, 0.022, 'iron', { metal: true, segs: 10 });
        setHpr(lampHousing, 0, 0, 90);
        this.sphere(proto, [0.170, 0, 0.172], 0.020, '#ffdf78', { glow: true, small: true, castShadow: false });
        for (const x of [-0.11, 0.10]) {
          for (const sign of [-1, 1]) {
            const wh = this.cylinder(proto, [x, sign * 0.09, 0.055], 0.05, 0.025, 'ink', { tex: 'iron', metal: true, segs: 12 });
            setHpr(wh, 0, 90, 0);
            const hub = this.cylinder(proto, [x, sign * 0.103, 0.055], 0.018, 0.008, 'gold', { metal: true, segs: 10, castShadow: false });
            setHpr(hub, 0, 90, 0);
          }
        }
      } else if (s === 2) {
        // Toy drum: red enamel shell, cream parchment head, gold rim hoop, 10 crisscrossing tension laces, twin wooden drumsticks!
        this.cylinder(proto, [0, 0, 0.14], 0.13, 0.22, 'red', { tex: 'enamel', segs: 16 });
        this.cylinder(proto, [0, 0, 0.258], 0.135, 0.015, 'cream', { tex: 'paper', segs: 16 });
        this.ring(proto, [0, 0, 0.25], 0.131, 0.012, 'gold', { tex: 'metal', metal: true });
        for (let i = 0; i < 10; i++) {
          const a = (i * Math.PI * 2) / 10;
          const b = ((i + 1) * Math.PI * 2) / 10;
          this.rod(proto, [0.13 * Math.cos(a), 0.13 * Math.sin(a), 0.24], [0.13 * Math.cos(b), 0.13 * Math.sin(b), 0.05], 0.006, 'cream', { metal: false, castShadow: false });
        }
        for (const sign of [-1, 1]) {
          this.rod(proto, [-0.10, sign * 0.045, 0.28], [0.12, sign * 0.06, 0.30], 0.009, 'wood_light', { metal: false, castShadow: false });
        }
      } else {
        // Handcrafted wooden rocking horse: smooth carved barrel torso, arched neck, contoured muzzle & ears,
        // chestnut mane & tail, draped crimson saddle with gold trim, 4 splayed legs & twin curved pine rockers!
        const maple = '#d29c64';
        const maneCol = '#5c311c';
        // Smooth horizontal barrel torso (no pinched sphere poles!) + rounded chest & rump caps
        const torso = this.cylinder(proto, [0, 0, 0.215], 0.056, 0.175, maple, { segs: 14 });
        setHpr(torso, 0, 0, 90);
        this.sphere(proto, [0.088, 0, 0.218], [0.056, 0.055, 0.056], maple, { small: true });
        this.sphere(proto, [-0.088, 0, 0.215], [0.058, 0.055, 0.055], maple, { small: true });

        // Arched tapered neck (two overlapping smooth segments for graceful curve)
        this.rod(proto, [0.088, 0, 0.232], [0.142, 0, 0.348], 0.042, maple, { metal: false });
        this.sphere(proto, [0.142, 0, 0.354], [0.044, 0.039, 0.044], maple, { small: true });

        // Contoured horse head: cranium + angled tapered snout + soft cream muzzle + perky ears + glossy dark eyes
        this.rod(proto, [0.144, 0, 0.360], [0.222, 0, 0.326], 0.034, maple, { metal: false });
        this.sphere(proto, [0.228, 0, 0.322], [0.030, 0.026, 0.026], '#edd6b8', { small: true }); // soft muzzle
        for (const sign of [-1, 1]) {
          // Pointed wooden ears
          this.rod(proto, [0.125, sign * 0.024, 0.382], [0.132, sign * 0.032, 0.422], 0.013, maple, { metal: false });
          this.sphere(proto, [0.132, sign * 0.032, 0.422], 0.010, maple, { small: true });
          // Glossy dark button eyes
          this.sphere(proto, [0.172, sign * 0.033, 0.358], 0.010, '#181414', { metal: true, small: true, castShadow: false });
          // Tiny brass neck handle pegs for child rider
          this.rod(proto, [0.120, sign * 0.036, 0.338], [0.120, sign * 0.068, 0.338], 0.008, 'gold', { metal: true, castShadow: false });
          this.sphere(proto, [0.120, sign * 0.070, 0.338], 0.011, 'gold', { metal: true, small: true, castShadow: false });
        }
        // Chestnut carved flowing mane tufts along neck crest
        const manePts: [number, number, number][] = [
          [0.118, 0.386, 0.021],
          [0.098, 0.354, 0.023],
          [0.084, 0.318, 0.023],
          [0.072, 0.282, 0.022],
          [0.060, 0.252, 0.019],
        ];
        for (const [mx, mz, mr] of manePts) {
          this.sphere(proto, [mx, 0, mz], [mr * 1.15, mr * 0.65, mr * 1.1], maneCol, { small: true });
        }
        // Curved flowing chestnut tail sweeping down behind the rump
        this.rod(proto, [-0.135, 0, 0.228], [-0.184, 0, 0.194], 0.021, maneCol, { metal: false });
        this.rod(proto, [-0.184, 0, 0.194], [-0.206, 0, 0.132], 0.018, maneCol, { metal: false });
        this.sphere(proto, [-0.206, 0, 0.130], [0.018, 0.016, 0.022], maneCol, { small: true });

        // Draped crimson velvet saddle: contoured rounded cloth + front pommel + back cantle + gold trim & bridle!
        const pad = this.cylinder(proto, [-0.004, 0, 0.218], 0.062, 0.115, 'red', { tex: 'fabric', segs: 14 });
        setHpr(pad, 0, 0, 90);
        this.sphere(proto, [0.044, 0, 0.275], [0.022, 0.044, 0.020], 'red', { tex: 'fabric', small: true }); // front pommel
        this.sphere(proto, [-0.052, 0, 0.276], [0.024, 0.046, 0.022], 'red', { tex: 'fabric', small: true }); // rear cantle
        const trim = this.cylinder(proto, [-0.004, 0, 0.218], 0.0635, 0.016, 'gold', { metal: true, segs: 14, castShadow: false });
        setHpr(trim, 0, 0, 90);
        // Leather bridle strap around muzzle & reins back to pommel
        for (const sign of [-1, 1]) {
          this.rod(proto, [0.208, sign * 0.028, 0.332], [0.050, sign * 0.040, 0.275], 0.0055, 'wood_dark', { metal: false, castShadow: false });
        }

        // Four sturdy splayed wooden legs connecting torso to twin rockers
        const legPairs: [[number, number, number], [number, number, number]][] = [
          [[0.075, 0.036, 0.185], [0.132, 0.078, 0.052]],
          [[0.075, -0.036, 0.185], [0.132, -0.078, 0.052]],
          [[-0.075, 0.036, 0.185], [-0.135, 0.078, 0.052]],
          [[-0.075, -0.036, 0.185], [-0.135, -0.078, 0.052]],
        ];
        for (const [p0, p1] of legPairs) {
          this.rod(proto, p0, p1, 0.017, 'wood', { metal: false });
        }

        // Twin smooth curved forest-pine rockers with upturned rounded tips + wooden cross-bars
        const rockerZ = (x: number) => 0.026 + x * x * 1.15;
        for (const sign of [-1, 1]) {
          const ry = sign * 0.082;
          const segs = 10;
          for (let i = 0; i < segs; i++) {
            const x0 = -0.235 + (i / segs) * 0.47;
            const x1 = -0.235 + ((i + 1) / segs) * 0.47;
            this.rod(proto, [x0, ry, rockerZ(x0)], [x1, ry, rockerZ(x1)], 0.014, 'pine', { metal: false });
          }
          this.sphere(proto, [-0.235, ry, rockerZ(-0.235)], 0.015, 'pine', { small: true });
          this.sphere(proto, [0.235, ry, rockerZ(0.235)], 0.015, 'pine', { small: true });
        }
        // Front & rear rocker cross-bars joining left & right runners
        this.rod(proto, [-0.135, -0.082, rockerZ(-0.135)], [-0.135, 0.082, rockerZ(-0.135)], 0.012, 'wood_dark', { metal: false, castShadow: false });
        this.rod(proto, [0.132, -0.082, rockerZ(0.132)], [0.132, 0.082, rockerZ(0.132)], 0.012, 'wood_dark', { metal: false, castShadow: false });
      }
      mergeStaticGroup(proto);
      this.toyProtos.set(s, proto);
    }
    const g = proto.clone(true);
    g.scale.setScalar(scale);
    parent.add(g);
    return g;
  }

  private giftProtos = new Map<number, THREE.Group>();

  /** Wrapped gift box matching game/geometry.py:370-427 quality ladder 0..6 (twine, cross-ribbons on all sides, sculpted bows & star seal!). */
  wrappedGift(parent: THREE.Object3D, quality: number, _symbol = 0): THREE.Group {
    const q = Math.min(6, Math.max(0, Math.round(quality)));
    let proto = this.giftProtos.get(q);
    if (!proto) {
      proto = new THREE.Group();
      if (q <= 2) {
        // Horrible / Very bad / Bad: squat dull kraft parcel with a single crooked dark-wood twine string on top & sides
        const h = 0.165 + q * 0.014;
        this.box(proto, [0, 0, h * 0.5 + 0.01], [0.26, 0.23, h], '#d6bfa0', { tex: 'wrap_kraft', castShadow: true });
        const twTop = this.box(proto, [0, 0, h + 0.013], [0.024, 0.242, 0.008], 'wood_dark', { tex: 'burlap', castShadow: false });
        setHpr(twTop, q === 0 ? 14 : 6);
        const twSide = this.box(proto, [0, 0, h * 0.5 + 0.01], [0.024, 0.242, h + 0.004], 'wood_dark', { tex: 'burlap', castShadow: false });
        setHpr(twSide, q === 0 ? 14 : 6);
      } else if (q === 3) {
        // Average (Elf-GPT workhorse): clean matte cream parcel with crisp red cross-ribbon on top & all 4 sides
        const h = 0.215;
        this.box(proto, [0, 0, h * 0.5 + 0.01], [0.27, 0.24, h], '#f2e6ca', { tex: 'paper', castShadow: true });
        this.box(proto, [0, 0, h + 0.013], [0.028, 0.252, 0.008], 'red', { tex: 'fabric', castShadow: false });
        this.box(proto, [0, 0, h + 0.014], [0.282, 0.028, 0.008], 'red', { tex: 'fabric', castShadow: false });
        this.box(proto, [0, 0, h * 0.5 + 0.01], [0.282, 0.026, h + 0.004], 'red', { tex: 'fabric', castShadow: false });
        this.box(proto, [0, 0, h * 0.5 + 0.01], [0.026, 0.252, h + 0.004], 'red', { tex: 'fabric', castShadow: false });
      } else if (q === 4) {
        // Good: rich forest-pine dotted wrapping paper with cream satin cross-ribbon & sculpted 2-loop gold bow
        const h = 0.235;
        this.box(proto, [0, 0, h * 0.5 + 0.01], [0.28, 0.25, h], '#ffffff', { tex: 'wrap_pine', castShadow: true });
        this.box(proto, [0, 0, h + 0.014], [0.032, 0.262, 0.010], 'cream', { castShadow: false });
        this.box(proto, [0, 0, h + 0.015], [0.292, 0.032, 0.010], 'cream', { castShadow: false });
        this.box(proto, [0, 0, h * 0.5 + 0.01], [0.292, 0.030, h + 0.005], 'cream', { castShadow: false });
        this.box(proto, [0, 0, h * 0.5 + 0.01], [0.030, 0.262, h + 0.005], 'cream', { castShadow: false });
        this.sphere(proto, [0, 0, h + 0.030], 0.022, 'gold', { metal: true, small: true, castShadow: false });
        for (const sign of [-1, 1]) {
          const loop = this.ring(proto, [sign * 0.046, 0, h + 0.044], 0.042, 0.011, 'gold', { metal: true, castShadow: false });
          loop.scale.set(1, 0.52, 1);
          setHpr(loop, 0, 90, sign * 26);
        }
      } else if (q === 5) {
        // Very Good (Rudolph-70B): striped crimson wrap, metallic gold cross-ribbons on all sides & lush 4-loop double bow
        const h = 0.250;
        this.box(proto, [0, 0, h * 0.5 + 0.01], [0.29, 0.26, h], '#ffffff', { tex: 'wrap_crimson', castShadow: true });
        this.box(proto, [0, 0, h + 0.015], [0.036, 0.272, 0.011], 'gold', { tex: 'metal', metal: true, castShadow: false });
        this.box(proto, [0, 0, h + 0.016], [0.302, 0.036, 0.011], 'gold', { tex: 'metal', metal: true, castShadow: false });
        this.box(proto, [0, 0, h * 0.5 + 0.01], [0.302, 0.034, h + 0.005], 'gold', { tex: 'metal', metal: true, castShadow: false });
        this.box(proto, [0, 0, h * 0.5 + 0.01], [0.034, 0.272, h + 0.005], 'gold', { tex: 'metal', metal: true, castShadow: false });
        this.sphere(proto, [0, 0, h + 0.032], 0.025, 'gold', { tex: 'metal', metal: true, small: true, castShadow: false });
        for (const sign of [-1, 1]) {
          const l1 = this.ring(proto, [sign * 0.050, 0, h + 0.048], 0.046, 0.012, 'gold', { tex: 'metal', metal: true, castShadow: false });
          l1.scale.set(1, 0.52, 1);
          setHpr(l1, 0, 90, sign * 26);
          const l2 = this.ring(proto, [0, sign * 0.050, h + 0.048], 0.046, 0.012, 'gold', { tex: 'metal', metal: true, castShadow: false });
          l2.scale.set(1, 0.52, 1);
          setHpr(l2, 90, 90, sign * 26);
        }
      } else {
        // Masterwork (q == 6): starry royal sapphire wrap, metallic gold cross-ribbons, double bow & glowing 3D star seal!
        const h = 0.265;
        this.box(proto, [0, 0, h * 0.5 + 0.01], [0.30, 0.27, h], '#ffffff', { tex: 'wrap_sapphire', castShadow: true });
        this.box(proto, [0, 0, h + 0.015], [0.038, 0.282, 0.012], 'gold', { tex: 'metal', metal: true, castShadow: false });
        this.box(proto, [0, 0, h + 0.016], [0.312, 0.038, 0.012], 'gold', { tex: 'metal', metal: true, castShadow: false });
        this.box(proto, [0, 0, h * 0.5 + 0.01], [0.312, 0.036, h + 0.005], 'gold', { tex: 'metal', metal: true, castShadow: false });
        this.box(proto, [0, 0, h * 0.5 + 0.01], [0.036, 0.282, h + 0.005], 'gold', { tex: 'metal', metal: true, castShadow: false });
        for (const sign of [-1, 1]) {
          const l1 = this.ring(proto, [sign * 0.054, 0, h + 0.050], 0.048, 0.012, 'gold', { tex: 'metal', metal: true, castShadow: false });
          l1.scale.set(1, 0.52, 1);
          setHpr(l1, 0, 90, sign * 26);
          const l2 = this.ring(proto, [0, sign * 0.054, h + 0.050], 0.048, 0.012, 'gold', { tex: 'metal', metal: true, castShadow: false });
          l2.scale.set(1, 0.52, 1);
          setHpr(l2, 90, 90, sign * 26);
        }
        const star = new THREE.Mesh(cachedWishSymbolGeom(0), getStorybookMaterial({ color: 'gold', metal: true, glow: true }));
        star.position.set(0, 0, h + 0.092);
        star.scale.setScalar(0.052);
        star.castShadow = false;
        proto.add(star);
      }
      mergeStaticGroup(proto);
      this.giftProtos.set(q, proto);
    }
    const g = proto.clone(true);
    parent.add(g);
    return g;
  }
}

/** Merge all static child Mesh objects inside `group` by Material to drastically slash draw calls! */
export function mergeStaticGroup(group: THREE.Object3D): void {
  group.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const buckets = new Map<
    string,
    { mat: THREE.Material; castShadow: boolean; receiveShadow: boolean; meshes: THREE.Mesh[] }
  >();

  const toRemove: THREE.Mesh[] = [];
  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.InstancedMesh) return;
    if (obj.userData.keepSeparate) return;
    const mat = obj.material;
    if (Array.isArray(mat)) return;
    const key = `${mat.uuid}|${obj.castShadow ? 1 : 0}|${obj.receiveShadow ? 1 : 0}`;
    let b = buckets.get(key);
    if (!b) {
      b = { mat, castShadow: obj.castShadow, receiveShadow: obj.receiveShadow, meshes: [] };
      buckets.set(key, b);
    }
    b.meshes.push(obj);
  });

  for (const b of buckets.values()) {
    if (b.meshes.length < 2) continue;
    let totalVerts = 0;
    let totalIdx = 0;
    let hasUv = true;
    for (const m of b.meshes) {
      const geo = m.geometry;
      const pos = geo.getAttribute('position');
      if (!pos) continue;
      if (!geo.getAttribute('uv')) hasUv = false;
      totalVerts += pos.count;
      totalIdx += geo.index ? geo.index.count : pos.count;
    }
    if (totalVerts === 0) continue;

    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const uvs = hasUv ? new Float32Array(totalVerts * 2) : null;
    const indices = totalVerts > 65535 ? new Uint32Array(totalIdx) : new Uint16Array(totalIdx);

    let vOff = 0;
    let iOff = 0;
    const localMat = new THREE.Matrix4();
    const normMat = new THREE.Matrix3();
    const vTmp = new THREE.Vector3();
    const nTmp = new THREE.Vector3();

    for (const m of b.meshes) {
      const geo = m.geometry;
      const pos = geo.getAttribute('position');
      const norm = geo.getAttribute('normal');
      const uv = geo.getAttribute('uv');
      if (!pos) continue;

      localMat.multiplyMatrices(invRoot, m.matrixWorld);
      normMat.getNormalMatrix(localMat);

      for (let i = 0; i < pos.count; i++) {
        vTmp.fromBufferAttribute(pos, i).applyMatrix4(localMat);
        positions[(vOff + i) * 3] = vTmp.x;
        positions[(vOff + i) * 3 + 1] = vTmp.y;
        positions[(vOff + i) * 3 + 2] = vTmp.z;

        if (norm) {
          nTmp.fromBufferAttribute(norm, i).applyMatrix3(normMat).normalize();
          normals[(vOff + i) * 3] = nTmp.x;
          normals[(vOff + i) * 3 + 1] = nTmp.y;
          normals[(vOff + i) * 3 + 2] = nTmp.z;
        } else {
          normals[(vOff + i) * 3 + 2] = 1;
        }

        if (uvs && uv) {
          uvs[(vOff + i) * 2] = uv.getX(i);
          uvs[(vOff + i) * 2 + 1] = uv.getY(i);
        }
      }

      if (geo.index) {
        const idx = geo.index;
        for (let k = 0; k < idx.count; k++) {
          indices[iOff++] = vOff + idx.getX(k);
        }
      } else {
        for (let k = 0; k < pos.count; k++) {
          indices[iOff++] = vOff + k;
        }
      }
      vOff += pos.count;
      toRemove.push(m);
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    if (uvs) merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    merged.setIndex(new THREE.BufferAttribute(indices, 1));
    merged.computeBoundingSphere();

    const mergedMesh = new THREE.Mesh(merged, b.mat);
    mergedMesh.castShadow = b.castShadow;
    mergedMesh.receiveShadow = b.receiveShadow;
    group.add(mergedMesh);
  }

  for (const m of toRemove) {
    m.parent?.remove(m);
  }
}
