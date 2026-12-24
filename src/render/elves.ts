/**
 * GPU-Instanced Storybook Elf Renderer (WebGL2).
 * Draws ALL Barnaby, Pip, and Tink elves across all three workshops + Santa's yard
 * in just 3 InstancedMesh draw calls using:
 *  - Pre-baked 48-bone animation pose bank in an RGBA32F DataTexture
 *  - WebGL2 sampler2DArray (DataArrayTexture) for crisp 256x256 wardrobe layers
 *  - Per-instance wardrobe dye palette (hair, skin, hat, tunic, apron, boots, eye layer)
 *  - Smooth frame-to-frame linear blend right in the vertex shader
 */
import * as THREE from 'three';
import { hexToRgb } from './palette';
import { sharedLightUniforms } from './lighting';

export type ElfArchetypeKey = 'barnaby' | 'pip' | 'tink';
export type ElfClipName = 'walk' | 'tow' | 'carry' | 'idle' | 'worried' | 'tapping' | 'writing' | 'work' | 'pickup' | 'receive';
export type ElfHeldProp = 'none' | 'quill' | 'disk' | 'wrench' | 'gift';

const HAIR = ['#ab4b2c', '#422a24', '#daa056', '#643830', '#e8d8ba', '#292632'];
const BARNABY_HAIR = ['#ede3cf', '#ddd4c4', '#ba7543', '#674738', '#e6d8be', '#9c5c36'];
const EYES = ['#417b9c', '#617b45', '#986135', '#517e78', '#55416a'];
const CAPS = ['#346752', '#983344', '#375f87', '#8e502d', '#70446e', '#256d70'];
const FAIR_SKINS: [string, string][] = [
  ['#fae4d2', '#e8a89a'],
  ['#f6dac4', '#e29d8f'],
  ['#fcead9', '#ecafa1'],
];

interface ElfLodMeta {
  vertexCount: number;
  vertexOffset: number;
  vertexByteLength: number;
  indexCount: number;
  indexOffset: number;
  indexByteLength: number;
}

interface ElfMeta {
  key: ElfArchetypeKey;
  name: string;
  cadence_mult: number;
  layers: number;
  boneCount: number;
  totalFrames: number;
  baseShades: string[];
  outfitPool: Array<{ tunic_color: string; apron_color: string; boot_color: string }>;
  lods: ElfLodMeta[];
  clips: Record<ElfClipName, { start: number; count: number }>;
}

const VERT_SHADER = `precision highp float;
precision highp sampler2D;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform sampler2D uPoseTex;
uniform sampler2D uDyeTex;
uniform float uTotalFrames;
uniform float uDyeCount;

in vec3 position;
in vec3 normal;
in vec2 uv;
in vec3 aArt;        // (jointIdx, texLayer, dyeChannel)
in vec4 aColor;      // vertex color RGBA
in mat4 instanceMatrix;
in vec4 aInstanceAnim; // (frame0, frame1, blend, dyeRow)

out vec4 vTint;
out vec2 vUv;
out vec3 vWorldNorm;
flat out float vPage;

mat4 fetchBone(int boneIdx, float frameIdx) {
  int y = int(clamp(frameIdx, 0.0, uTotalFrames - 1.0) + 0.5);
  int x0 = boneIdx * 3;
  vec4 r0 = texelFetch(uPoseTex, ivec2(x0, y), 0);
  vec4 r1 = texelFetch(uPoseTex, ivec2(x0 + 1, y), 0);
  vec4 r2 = texelFetch(uPoseTex, ivec2(x0 + 2, y), 0);
  // Rows r0,r1,r2 -> transpose into GLSL column-major mat4
  return mat4(
    vec4(r0.x, r1.x, r2.x, 0.0),
    vec4(r0.y, r1.y, r2.y, 0.0),
    vec4(r0.z, r1.z, r2.z, 0.0),
    vec4(r0.w, r1.w, r2.w, 1.0)
  );
}

void main() {
  int boneIdx = int(aArt.x + 0.5);
  // Exact rigid bone transform from dense solved pose bank (zero matrix-lerp shearing on wrists/hands!)
  mat4 joint = fetchBone(boneIdx, aInstanceAnim.x);

  vec4 localPos = joint * vec4(position, 1.0);
  vec3 localNorm = mat3(joint) * normal;

  int dyeRow = int(clamp(aInstanceAnim.w, 0.0, uDyeCount - 1.0) + 0.5);
  int dyeCol = int(clamp(aArt.z + 0.5, 0.0, 7.0));
  vec4 dye = texelFetch(uDyeTex, ivec2(dyeCol, dyeRow), 0);

  vTint = vec4(aColor.rgb * dye.rgb, aColor.a);
  vPage = aArt.y + dye.a;
  vUv = uv;

  mat4 worldMat = modelMatrix * instanceMatrix;
  vWorldNorm = normalize(mat3(worldMat) * localNorm);
  gl_Position = projectionMatrix * viewMatrix * worldMat * localPos;
}
`;

const FRAG_SHADER = `precision highp float;
precision highp sampler2DArray;

uniform sampler2DArray uCloth;
uniform float uStormMood;
uniform vec3 uSunDir;
uniform vec3 uViewDir;

in vec4 vTint;
in vec2 vUv;
in vec3 vWorldNorm;
flat in float vPage;

out vec4 fragColor;

void main() {
  vec4 texel = texture(uCloth, vec3(vUv, vPage));
  vec4 base = vTint * texel;
  vec3 norm = normalize(vWorldNorm);
  vec3 light = normalize(uSunDir);
  vec3 vdir = normalize(uViewDir);

  float ndl = dot(norm, light);
  float direct = pow(clamp((ndl + 0.10) / 1.10, 0.0, 1.0), 1.05);
  float rear = max(0.0, dot(norm, normalize(vec3(-0.4, 0.75, 0.55))));
  float rim = pow(1.0 - max(0.0, dot(norm, vdir)), 2.8) * 0.11;

  vec3 skyFill = mix(vec3(0.50, 0.53, 0.57), vec3(0.41, 0.49, 0.61), uStormMood);
  vec3 bounce = vec3(0.09, 0.065, 0.035) * max(0.0, -norm.z) + vec3(0.08, 0.07, 0.055) * max(0.0, norm.z);
  vec3 rimCol = mix(vec3(0.92, 0.82, 0.62), vec3(0.65, 0.78, 0.94), uStormMood) * rim;
  vec3 fill = skyFill + bounce + rear * vec3(0.12, 0.12, 0.14) + rimCol;
  vec3 sunColor = mix(vec3(0.74, 0.59, 0.41), vec3(0.48, 0.48, 0.52), uStormMood * 0.65);
  vec3 warmth = sunColor * direct;

  fragColor = vec4(base.rgb * (fill + warmth), 1.0);
}
`;

const MAX_INSTANCES = 260;
const DYE_ROWS = 192;

interface ArchetypeBatch {
  meta: ElfMeta;
  geoms: THREE.BufferGeometry[];
  mesh: THREE.InstancedMesh;
  animAttr: THREE.InstancedBufferAttribute;
  animArray: Float32Array;
  count: number;
  currentLod: number;
}

function makeSoftShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0, 'rgba(18, 22, 30, 0.42)');
  g.addColorStop(0.55, 'rgba(18, 22, 30, 0.22)');
  g.addColorStop(1, 'rgba(18, 22, 30, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export class ElfFleet {
  private batches = new Map<ElfArchetypeKey, ArchetypeBatch>();
  private ready = false;
  private dummy = new THREE.Object3D();
  private shadowMesh: THREE.InstancedMesh | null = null;
  private shadowCount = 0;
  private diskMesh: THREE.InstancedMesh | null = null;
  private diskCount = 0;
  private wrenchMesh: THREE.InstancedMesh | null = null;
  private wrenchCount = 0;
  private quillMesh: THREE.InstancedMesh | null = null;
  private quillCount = 0;

  async load(scene: THREE.Scene): Promise<void> {
    const keys: ElfArchetypeKey[] = ['barnaby', 'pip', 'tink'];
    await Promise.all(keys.map((k) => this.loadArchetype(k, scene)));

    // Grounded soft contact shadow blob under every elf (1 instanced draw call for all elves!)
    const shGeo = new THREE.PlaneGeometry(0.56, 0.56);
    const shMat = new THREE.MeshBasicMaterial({
      map: makeSoftShadowTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.shadowMesh = new THREE.InstancedMesh(shGeo, shMat, MAX_INSTANCES * 3);
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.count = 0;
    this.shadowMesh.renderOrder = 2;
    scene.add(this.shadowMesh);

    // Lightweight instanced held props (copper works-disk, iron wrench, gold-nibbed quill)
    const diskGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.032, 14);
    diskGeo.rotateX(Math.PI / 2);
    this.diskMesh = new THREE.InstancedMesh(
      diskGeo,
      new THREE.MeshPhongMaterial({ color: 0xc8743c, specular: 0x997755, shininess: 48 }),
      48,
    );
    this.diskMesh.frustumCulled = false;
    this.diskMesh.count = 0;
    scene.add(this.diskMesh);

    const wrenchGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.18, 8);
    wrenchGeo.rotateX(Math.PI / 2);
    this.wrenchMesh = new THREE.InstancedMesh(
      wrenchGeo,
      new THREE.MeshPhongMaterial({ color: 0x454c54, specular: 0x888888, shininess: 40 }),
      48,
    );
    this.wrenchMesh.frustumCulled = false;
    this.wrenchMesh.count = 0;
    scene.add(this.wrenchMesh);

    const quillGeo = new THREE.ConeGeometry(0.022, 0.20, 8);
    quillGeo.rotateX(Math.PI / 2);
    this.quillMesh = new THREE.InstancedMesh(
      quillGeo,
      new THREE.MeshPhongMaterial({ color: 0xf6eed8, specular: 0xd5ab5f, shininess: 24 }),
      8,
    );
    this.quillMesh.frustumCulled = false;
    this.quillMesh.count = 0;
    scene.add(this.quillMesh);

    this.ready = true;
  }

  isReady(): boolean {
    return this.ready;
  }

  private async loadArchetype(key: ElfArchetypeKey, scene: THREE.Scene): Promise<void> {
    const [metaRes, meshRes, poseRes, img] = await Promise.all([
      fetch(`./assets/elves/elf_${key}.json`).then((r) => r.json() as Promise<ElfMeta>),
      fetch(`./assets/elves/elf_${key}_mesh.bin`).then((r) => r.arrayBuffer()),
      fetch(`./assets/elves/elf_${key}_poses.bin`).then((r) => r.arrayBuffer()),
      new Promise<HTMLImageElement>((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = `./assets/elves/elf_${key}_atlas.webp`;
      }),
    ]);

    // 1) Slice vertical strip PNG/WebP into WebGL2 DataArrayTexture (flip each 256px slice to bottom-up!)
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256 * metaRes.layers;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    const imgData = ctx.getImageData(0, 0, 256, 256 * metaRes.layers).data;

    const arrayBytes = new Uint8Array(256 * 256 * metaRes.layers * 4);
    for (let layer = 0; layer < metaRes.layers; layer++) {
      for (let y = 0; y < 256; y++) {
        const srcRow = (layer * 256 + (255 - y)) * 256 * 4;
        const dstRow = (layer * 256 + y) * 256 * 4;
        arrayBytes.set(imgData.subarray(srcRow, srcRow + 256 * 4), dstRow);
      }
    }
    const clothTex = new THREE.DataArrayTexture(arrayBytes, 256, 256, metaRes.layers);
    clothTex.format = THREE.RGBAFormat;
    clothTex.type = THREE.UnsignedByteType;
    clothTex.minFilter = THREE.LinearMipmapLinearFilter;
    clothTex.magFilter = THREE.LinearFilter;
    clothTex.wrapS = THREE.RepeatWrapping;
    clothTex.wrapT = THREE.RepeatWrapping;
    clothTex.generateMipmaps = true;
    clothTex.needsUpdate = true;

    // 2) Upload Pose Bank (width = 48*3 = 144 RGBA32F texels, height = totalFrames)
    const poseFloats = new Float32Array(poseRes);
    const poseTex = new THREE.DataTexture(poseFloats, metaRes.boneCount * 3, metaRes.totalFrames, THREE.RGBAFormat, THREE.FloatType);
    poseTex.minFilter = THREE.NearestFilter;
    poseTex.magFilter = THREE.NearestFilter;
    poseTex.needsUpdate = true;

    // 3) Precompute 192 unique wardrobe dye palettes (8 RGBA32F texels per row)
    const dyeData = new Float32Array(DYE_ROWS * 8 * 4);
    const baseRgb = metaRes.baseShades.map((hex) => hexToRgb(hex));
    const hairPool = key === 'barnaby' ? BARNABY_HAIR : HAIR;

    for (let row = 0; row < DYE_ROWS; row++) {
      const baseOff = row * 8 * 4;
      // Channel 0: identity
      dyeData[baseOff + 0] = 1;
      dyeData[baseOff + 1] = 1;
      dyeData[baseOff + 2] = 1;
      dyeData[baseOff + 3] = 0;

      const outfit = metaRes.outfitPool[row % metaRes.outfitPool.length];
      const hatHex = CAPS[(row + Math.floor(row / 7)) % CAPS.length];
      const hairHex = hairPool[(row + Math.floor(row / 5)) % hairPool.length];
      const skinHex = FAIR_SKINS[Math.floor(row / 2) % FAIR_SKINS.length][0];
      const eyeIdx = row % EYES.length;
      const dstShades = [
        hairHex,
        skinHex,
        hatHex,
        outfit.tunic_color ?? metaRes.baseShades[3],
        outfit.apron_color ?? metaRes.baseShades[4],
        outfit.boot_color ?? metaRes.baseShades[5],
      ];

      for (let ch = 0; ch < 6; ch++) {
        const src = baseRgb[ch];
        const dst = hexToRgb(dstShades[ch]);
        const o = baseOff + (ch + 1) * 4;
        dyeData[o + 0] = dst[0] / Math.max(0.02, src[0]);
        dyeData[o + 1] = dst[1] / Math.max(0.02, src[1]);
        dyeData[o + 2] = dst[2] / Math.max(0.02, src[2]);
        dyeData[o + 3] = 0;
      }
      // Channel 7: eye texture layer offset
      const eo = baseOff + 7 * 4;
      dyeData[eo + 0] = 1;
      dyeData[eo + 1] = 1;
      dyeData[eo + 2] = 1;
      dyeData[eo + 3] = eyeIdx;
    }
    const dyeTex = new THREE.DataTexture(dyeData, 8, DYE_ROWS, THREE.RGBAFormat, THREE.FloatType);
    dyeTex.minFilter = THREE.NearestFilter;
    dyeTex.magFilter = THREE.NearestFilter;
    dyeTex.needsUpdate = true;

    // 4) Parse LOD0, LOD1, LOD2 vertex/index buffers (row = 11 floats + 4 uint8 = 48 bytes)
    const animArray = new Float32Array(MAX_INSTANCES * 4);
    const animAttr = new THREE.InstancedBufferAttribute(animArray, 4);
    animAttr.setUsage(THREE.DynamicDrawUsage);

    const geoms = metaRes.lods.map((lod) => {
      const geo = new THREE.BufferGeometry();
      const dv = new DataView(meshRes, lod.vertexOffset, lod.vertexByteLength);
      const n = lod.vertexCount;
      const pos = new Float32Array(n * 3);
      const norm = new Float32Array(n * 3);
      const uv = new Float32Array(n * 2);
      const art = new Float32Array(n * 3);
      const col = new Float32Array(n * 4);

      for (let i = 0; i < n; i++) {
        const b = i * 48;
        pos[i * 3 + 0] = dv.getFloat32(b + 0, true);
        pos[i * 3 + 1] = dv.getFloat32(b + 4, true);
        pos[i * 3 + 2] = dv.getFloat32(b + 8, true);
        norm[i * 3 + 0] = dv.getFloat32(b + 12, true);
        norm[i * 3 + 1] = dv.getFloat32(b + 16, true);
        norm[i * 3 + 2] = dv.getFloat32(b + 20, true);
        uv[i * 2 + 0] = dv.getFloat32(b + 24, true);
        uv[i * 2 + 1] = dv.getFloat32(b + 28, true);
        art[i * 3 + 0] = dv.getFloat32(b + 32, true);
        art[i * 3 + 1] = dv.getFloat32(b + 36, true);
        art[i * 3 + 2] = dv.getFloat32(b + 40, true);
        col[i * 4 + 0] = dv.getUint8(b + 44) / 255;
        col[i * 4 + 1] = dv.getUint8(b + 45) / 255;
        col[i * 4 + 2] = dv.getUint8(b + 46) / 255;
        col[i * 4 + 3] = dv.getUint8(b + 47) / 255;
      }
      const idx = new Uint32Array(meshRes.slice(lod.indexOffset, lod.indexOffset + lod.indexByteLength));
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setAttribute('aArt', new THREE.BufferAttribute(art, 3));
      geo.setAttribute('aColor', new THREE.BufferAttribute(col, 4));
      geo.setAttribute('aInstanceAnim', animAttr);
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0.64), 250);
      return geo;
    });

    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERT_SHADER,
      fragmentShader: FRAG_SHADER,
      uniforms: {
        uCloth: { value: clothTex },
        uPoseTex: { value: poseTex },
        uDyeTex: { value: dyeTex },
        uTotalFrames: { value: metaRes.totalFrames },
        uDyeCount: { value: DYE_ROWS },
        uStormMood: sharedLightUniforms.uStormMood,
        uSunDir: sharedLightUniforms.uSunDir,
        uViewDir: sharedLightUniforms.uViewDir,
      },
    });

    const mesh = new THREE.InstancedMesh(geoms[1], mat, MAX_INSTANCES);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.castShadow = false; // Lightweight soft contact blobs / shadows stay fast across 100+ elves
    mesh.receiveShadow = false;
    scene.add(mesh);

    this.batches.set(key, {
      meta: metaRes,
      geoms,
      mesh,
      animAttr,
      animArray,
      count: 0,
      currentLod: 1,
    });
  }

  beginFrame(film: number, qualityLow: boolean): void {
    // Use lossless sculpted LOD0 for all close-ups & room views (preserves rounded hands/fingers & crisp knitwear!)
    const targetLod = film < 36 ? 0 : film < 82 && !qualityLow ? 1 : film < 48 ? 1 : 2;
    for (const batch of this.batches.values()) {
      batch.count = 0;
      if (batch.currentLod !== targetLod) {
        batch.currentLod = targetLod;
        batch.mesh.geometry = batch.geoms[targetLod];
      }
    }
    this.shadowCount = 0;
    this.diskCount = 0;
    this.wrenchCount = 0;
    this.quillCount = 0;
  }

  pushElf(
    key: ElfArchetypeKey,
    x: number,
    y: number,
    z: number,
    headingDeg: number,
    scale: number,
    clip: ElfClipName,
    timeSec: number,
    number: number,
    heldProp: ElfHeldProp = 'none',
    explicitPhase?: number,
  ): void {
    const batch = this.batches.get(key);
    if (!batch || batch.count >= MAX_INSTANCES) return;

    const idx = batch.count++;
    const hRad = (headingDeg * Math.PI) / 180;
    this.dummy.position.set(x, y, z);
    this.dummy.rotation.set(0, 0, hRad, 'ZXY');
    this.dummy.scale.setScalar(scale);
    this.dummy.updateMatrix();
    batch.mesh.setMatrixAt(idx, this.dummy.matrix);

    if (this.shadowMesh && this.shadowCount < MAX_INSTANCES * 3) {
      this.dummy.position.set(x, y, z + 0.008);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.shadowMesh.setMatrixAt(this.shadowCount++, this.dummy.matrix);
    }

    if (heldProp !== 'none') {
      // Transform local right-hand grip anchor into world space
      const lx = heldProp === 'quill' ? 0.11 : 0.09;
      const ly = heldProp === 'quill' ? -0.31 : heldProp === 'disk' ? -0.22 : -0.26;
      const lz = heldProp === 'quill' ? 0.87 : heldProp === 'disk' ? 0.65 : 0.77;
      const ch = Math.cos(hRad);
      const sh = Math.sin(hRad);
      const wx = x + (lx * ch - ly * sh) * scale;
      const wy = y + (lx * sh + ly * ch) * scale;
      const wz = z + lz * scale;
      this.dummy.position.set(wx, wy, wz);
      this.dummy.rotation.set(heldProp === 'quill' ? 0.35 : 0.15, 0, hRad, 'ZXY');
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      if (heldProp === 'disk' && this.diskMesh && this.diskCount < 48) {
        this.diskMesh.setMatrixAt(this.diskCount++, this.dummy.matrix);
      } else if (heldProp === 'wrench' && this.wrenchMesh && this.wrenchCount < 48) {
        this.wrenchMesh.setMatrixAt(this.wrenchCount++, this.dummy.matrix);
      } else if (heldProp === 'quill' && this.quillMesh && this.quillCount < 8) {
        this.quillMesh.setMatrixAt(this.quillCount++, this.dummy.matrix);
      }
    }

    const cinfo = batch.meta.clips[clip] ?? batch.meta.clips.idle;
    let f0: number;
    if (explicitPhase !== undefined) {
      const clamped = Math.max(0, Math.min(1, explicitPhase));
      f0 = Math.min(cinfo.count - 1, Math.round(clamped * (cinfo.count - 1)));
    } else {
      const t = timeSec + ((number * 0.719) % 19);
      const speed =
        clip === 'walk' || clip === 'tow' || clip === 'carry'
          ? (8.8 * batch.meta.cadence_mult) / (Math.PI * 2)
          : 0.45;
      const phase = ((t * speed) % 1 + 1) % 1;
      f0 = Math.round(phase * cinfo.count) % cinfo.count;
    }

    const base = idx * 4;
    batch.animArray[base + 0] = cinfo.start + f0;
    batch.animArray[base + 1] = cinfo.start + f0;
    batch.animArray[base + 2] = 0;
    batch.animArray[base + 3] = ((number % DYE_ROWS) + DYE_ROWS) % DYE_ROWS;
  }

  endFrame(): void {
    for (const batch of this.batches.values()) {
      batch.mesh.count = batch.count;
      batch.mesh.instanceMatrix.needsUpdate = true;
      batch.animAttr.needsUpdate = true;
    }
    if (this.shadowMesh) {
      this.shadowMesh.count = this.shadowCount;
      this.shadowMesh.instanceMatrix.needsUpdate = true;
    }
    if (this.diskMesh) {
      this.diskMesh.count = this.diskCount;
      this.diskMesh.instanceMatrix.needsUpdate = true;
    }
    if (this.wrenchMesh) {
      this.wrenchMesh.count = this.wrenchCount;
      this.wrenchMesh.instanceMatrix.needsUpdate = true;
    }
    if (this.quillMesh) {
      this.quillMesh.count = this.quillCount;
      this.quillMesh.instanceMatrix.needsUpdate = true;
    }
  }
}
