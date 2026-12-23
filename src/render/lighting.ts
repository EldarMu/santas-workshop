/**
 * Orthographic village lighting & custom storybook wrap-diffuse shader hook.
 * Ports `game/lighting.py` into Three.js WebGL2 so procedural meshes,
 * InstancedMeshes, and baked GLB hero models share one cohesive warm-diorama look.
 */
import * as THREE from 'three';
import { makeColor, getTexture } from './palette';

export const SUN_SOURCE = new THREE.Vector3(18, -24, 48).normalize();

export const sharedLightUniforms = {
  uStormMood: { value: 0.0 },
  uShadowStrength: { value: 1.0 },
  uSunDir: { value: SUN_SOURCE.clone() },
  uViewDir: { value: new THREE.Vector3(0.4, -0.6, 0.67).normalize() },
};

const materialCache = new Map<string, THREE.MeshPhongMaterial>();

export function patchStorybookMaterial(mat: THREE.MeshPhongMaterial, isGlow = false): THREE.MeshPhongMaterial {
  mat.customProgramCacheKey = () => (isGlow ? 'storybook_glow_v1' : 'storybook_lit_v1');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uStormMood = sharedLightUniforms.uStormMood;
    shader.uniforms.uShadowStrength = sharedLightUniforms.uShadowStrength;
    shader.uniforms.uSunDir = sharedLightUniforms.uSunDir;
    shader.uniforms.uViewDir = sharedLightUniforms.uViewDir;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWorldNorm;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec3 objNorm = objectNormal;
#ifdef USE_INSTANCING
  mat3 instMat3 = mat3(instanceMatrix);
  objNorm = instMat3 * objNorm;
#endif
vWorldNorm = normalize(mat3(modelMatrix) * objNorm);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uStormMood;
uniform float uShadowStrength;
uniform vec3 uSunDir;
uniform vec3 uViewDir;
varying vec3 vWorldNorm;`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{
  vec3 wNorm = normalize(vWorldNorm);
  vec3 lDir = normalize(uSunDir);
  vec3 vDir = normalize(uViewDir);
  float ndl = dot(wNorm, lDir);
  float direct = pow(clamp((ndl + 0.10) / 1.10, 0.0, 1.0), 1.05);
  float rear = max(0.0, dot(wNorm, normalize(vec3(-0.4, 0.75, 0.55))));
  float rim = pow(1.0 - max(0.0, dot(wNorm, vDir)), 2.8) * 0.11;

  float shadowVis = 1.0;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    if (uShadowStrength > 0.001) {
      DirectionalLightShadow dShadow = directionalLightShadows[0];
      float rawS = getShadow(directionalShadowMap[0], dShadow.shadowMapSize, dShadow.shadowIntensity, dShadow.shadowBias, dShadow.shadowRadius, vDirectionalShadowCoord[0]);
      shadowVis = mix(1.0, rawS, uShadowStrength);
    }
  #endif

  vec3 skyFill = mix(vec3(0.50, 0.53, 0.57), vec3(0.41, 0.49, 0.61), uStormMood);
  vec3 bounce = vec3(0.09, 0.065, 0.035) * max(0.0, -wNorm.z) + vec3(0.08, 0.07, 0.055) * max(0.0, wNorm.z);
  vec3 rimCol = mix(vec3(0.92, 0.82, 0.62), vec3(0.65, 0.78, 0.94), uStormMood) * rim;
  vec3 fill = skyFill + bounce + rear * vec3(0.12, 0.12, 0.14) + rimCol;
  vec3 shadowTint = mix(vec3(0.28, 0.32, 0.41), vec3(1.0), shadowVis);
  vec3 sunColor = mix(vec3(0.74, 0.59, 0.41), vec3(0.48, 0.48, 0.52), uStormMood * 0.65);
  vec3 warmth = sunColor * direct * shadowTint;

  float specPow = pow(max(0.0, dot(wNorm, normalize(lDir + vDir))), max(8.0, shininess)) * shadowVis;
  reflectedLight.directDiffuse = diffuseColor.rgb * warmth;
  reflectedLight.indirectDiffuse = diffuseColor.rgb * fill;
  reflectedLight.directSpecular = specPow * 0.32 * specular;
  reflectedLight.indirectSpecular = vec3(0.0);
}`,
      );
  };
  return mat;
}

export interface MaterialOptions {
  color?: string | [number, number, number, number?];
  metal?: boolean;
  glow?: boolean;
  tex?: string | null;
  repeat?: [number, number];
  alpha?: number;
  vertexColors?: boolean;
  side?: THREE.Side;
}

export function getStorybookMaterial(opts: MaterialOptions = {}): THREE.MeshPhongMaterial {
  const {
    color = '#ffffff',
    metal = false,
    glow = false,
    tex = null,
    repeat = [1, 1],
    alpha = 1.0,
    vertexColors = false,
    side = THREE.FrontSide,
  } = opts;

  const colKey = Array.isArray(color) ? color.map((v) => (v ?? 1).toFixed(3)).join(',') : color;
  const key = `${colKey}|${metal ? 1 : 0}|${glow ? 1 : 0}|${tex ?? ''}|${repeat[0].toFixed(2)},${repeat[1].toFixed(2)}|${alpha.toFixed(2)}|${vertexColors ? 1 : 0}|${side}`;
  const cached = materialCache.get(key);
  if (cached) return cached;

  const col = makeColor(color);
  const effAlpha = Array.isArray(color) && color.length >= 4 && color[3] !== undefined ? color[3] : alpha;
  const mat = new THREE.MeshPhongMaterial({
    color: col,
    specular: metal ? new THREE.Color(0.60, 0.52, 0.35) : new THREE.Color(0.07, 0.065, 0.055),
    shininess: metal ? 50 : 10,
    emissive: glow ? col.clone().multiplyScalar(0.55) : new THREE.Color(0, 0, 0),
    map: tex ? getTexture(tex, repeat[0], repeat[1]) : null,
    transparent: effAlpha < 0.99,
    opacity: effAlpha,
    depthWrite: effAlpha >= 0.99,
    vertexColors,
    side,
  });
  patchStorybookMaterial(mat, glow);
  materialCache.set(key, mat);
  return mat;
}

/** Upgrade every mesh inside a loaded GLB to our cohesive storybook shader (preserving textures & vertex colors). */
export function upgradeGltfMaterials(root: THREE.Object3D, castShadow = true, receiveShadow = true): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = castShadow;
    obj.receiveShadow = receiveShadow;
    const old = obj.material;
    const convertOne = (m: THREE.Material): THREE.Material => {
      if (m instanceof THREE.MeshStandardMaterial) {
        if (m.map) m.map.colorSpace = THREE.NoColorSpace;
        const extras = (m.userData ?? {}) as { shininess?: number; specular?: number[] };
        const shin = extras.shininess ?? (m.metalness > 0.3 ? 45 : 12);
        const specArr = extras.specular ?? (m.metalness > 0.3 ? [0.58, 0.50, 0.34] : [0.07, 0.065, 0.055]);
        const hasVertCol = Boolean(obj.geometry.getAttribute('color'));
        const pm = new THREE.MeshPhongMaterial({
          color: m.color.clone(),
          map: m.map,
          emissive: m.emissive ? m.emissive.clone() : new THREE.Color(0, 0, 0),
          emissiveIntensity: m.emissiveIntensity ?? 1,
          specular: new THREE.Color(specArr[0], specArr[1], specArr[2]),
          shininess: shin,
          transparent: m.transparent || m.opacity < 0.99,
          opacity: m.opacity,
          depthWrite: !(m.transparent || m.opacity < 0.99),
          vertexColors: hasVertCol,
          side: m.side,
        });
        patchStorybookMaterial(pm, pm.emissive.r + pm.emissive.g + pm.emissive.b > 0.05);
        return pm;
      }
      return m;
    };
    if (Array.isArray(old)) {
      obj.material = old.map(convertOne);
    } else if (old) {
      obj.material = convertOne(old);
    }
  });
}

export class SunRig {
  light: THREE.DirectionalLight;
  target: THREE.Object3D;
  shadowResolution = 2048;
  shadowSize = 0;
  shadowsEnabled = true;
  private axes: [THREE.Vector3, THREE.Vector3];

  constructor(scene: THREE.Scene) {
    this.light = new THREE.DirectionalLight(0xffffff, 1.0);
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(this.shadowResolution, this.shadowResolution);
    this.light.shadow.camera.near = 1;
    this.light.shadow.camera.far = 420;
    this.light.shadow.bias = -0.00025;
    this.light.shadow.normalBias = 0.02;
    this.light.shadow.radius = 2.2;

    this.target = new THREE.Object3D();
    scene.add(this.target);
    this.light.target = this.target;
    scene.add(this.light);

    // Compute world-space right & up basis perpendicular to SUN_SOURCE
    const worldUp = new THREE.Vector3(0, 0, 1);
    const right = new THREE.Vector3().crossVectors(worldUp, SUN_SOURCE).normalize();
    const up = new THREE.Vector3().crossVectors(SUN_SOURCE, right).normalize();
    this.axes = [right, up];
  }

  setShadowQuality(resolution: number): void {
    if (resolution <= 0) {
      this.light.castShadow = false;
      this.shadowsEnabled = false;
      sharedLightUniforms.uShadowStrength.value = 0.0;
      return;
    }
    if (this.shadowResolution !== resolution) {
      this.shadowResolution = resolution;
      this.light.shadow.mapSize.set(resolution, resolution);
      if (this.light.shadow.map) {
        this.light.shadow.map.dispose();
        this.light.shadow.map = null;
      }
    }
    this.shadowsEnabled = true;
    this.light.castShadow = true;
  }

  aim(
    focus: THREE.Vector3,
    film: number,
    elevationDeg: number,
    aspect: number,
    viewDir: THREE.Vector3,
    stormMood: number,
    allowShadows: boolean,
  ): void {
    sharedLightUniforms.uViewDir.value.copy(viewDir);
    sharedLightUniforms.uStormMood.value = stormMood;

    const strength = allowShadows ? Math.max(0, Math.min(1, (125 - film) / 30)) : 0;
    sharedLightUniforms.uShadowStrength.value = strength;
    const enabled = strength > 0.001;
    if (enabled !== this.light.castShadow) {
      this.light.castShadow = enabled;
    }
    if (!enabled) return;

    const elevSin = Math.max(0.45, Math.sin((elevationDeg * Math.PI) / 180));
    const needed = film * Math.hypot(1.06, 1.06 / (aspect * elevSin)) + 6;
    let size = this.shadowSize;
    if (!size || needed > size || needed < size * 0.46) {
      size = Math.max(24, 24 * Math.pow(2, Math.ceil(Math.log2(Math.max(1, needed / 24)))));
      this.shadowSize = size;
      const half = size * 0.5;
      const cam = this.light.shadow.camera;
      cam.left = -half;
      cam.right = half;
      cam.top = half;
      cam.bottom = -half;
      cam.updateProjectionMatrix();
    }

    // Texel-snap in world light space to prevent shadow shimmer while panning
    const step = size / this.shadowResolution;
    const [rx, ry] = this.axes;
    const sx = Math.round(focus.dot(rx) / step) * step;
    const sy = Math.round(focus.dot(ry) / step) * step;
    const snapped = new THREE.Vector3()
      .addScaledVector(rx, sx)
      .addScaledVector(ry, sy);

    this.target.position.copy(snapped);
    this.light.position.copy(snapped).addScaledVector(SUN_SOURCE, 201);
    this.target.updateMatrixWorld();
  }
}
