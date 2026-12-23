/**
 * Physically grounded 3D Orthographic Macro DOF / Tilt-Shift post-process.
 * 1:1 faithful port of `game/tilt_shift.py` locked Natural preset:
 *  - Active at 30° & 42° tabletop angles; smoothly eases out above 46° and turns OFF at 58° (>= 54°).
 *  - Uses exact quadratic soft CoC rolloff `(t*t)/(0.35 + t*t)`, 32-tap golden-angle spiral,
 *    critical foreground/background depth-bleed guards (`fg_guard` / `bg_guard`),
 *    close-up & village zoom adaptation, and crisp NearestFilter single-sample depth readback.
 */
import * as THREE from 'three';

const VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAG = `
precision highp float;
uniform sampler2D tColor;
uniform sampler2D tDepth;
// uOpt0 = (enabled, max_blur_px, focus_depth_frac, rolloff_frac)
// uOpt1 = (near_blur_ratio, focus_shift_frac, lens_tilt_rad, tilt_roll_rad)
// uOpt2 = (bokeh_boost, saturation, vignette, zoom_strength)
// uCam  = (near_z, far_z, focus_dist_world, aspect_ratio)
// uFilm = (film_w, film_h, width_px, height_px)
uniform vec4 uOpt0;
uniform vec4 uOpt1;
uniform vec4 uOpt2;
uniform vec4 uCam;
uniform vec4 uFilm;

varying vec2 vUv;

const float GOLDEN_ANGLE = 2.39996323;
const int TAPS = 32;

float linearDepthWorld(vec2 uv) {
  float d = texture2D(tDepth, uv).r;
  return mix(uCam.x, uCam.y, d);
}

vec3 camSpacePos(vec2 uv, float worldZ) {
  return vec3(
    (uv.x - 0.5) * uFilm.x,
    (uv.y - 0.5) * uFilm.y,
    worldZ - uCam.z
  );
}

float signedFocalDist(vec2 uv, float worldZ) {
  vec3 p = camSpacePos(uv, worldZ);
  float alpha = uOpt1.z;
  float beta  = uOpt1.w;
  float sa = sin(alpha);
  vec3 nPlane = vec3(sin(beta) * sa, cos(beta) * sa, cos(alpha));
  float shiftM = uOpt1.y * uFilm.y;
  return dot(p - vec3(0.0, 0.0, shiftM), nPlane);
}

float computeCoc(float dSigned) {
  float filmH = max(2.0, uFilm.y);
  float deadzoneM = uOpt0.z * filmH;
  float rolloffM  = max(0.5, uOpt0.w * filmH);
  float excess = max(0.0, abs(dSigned) - deadzoneM);
  float t = excess / rolloffM;
  float coc = (t * t) / (0.35 + t * t);
  float sideScale = (dSigned < 0.0) ? uOpt1.x : 1.0;
  return clamp(coc * sideScale * uOpt2.w, 0.0, 1.0);
}

void main() {
  vec3 centerCol = texture2D(tColor, vUv).rgb;
  if (uOpt0.x < 0.5) {
    gl_FragColor = vec4(centerCol, 1.0);
    return;
  }

  vec2 texSize = max(uFilm.zw, vec2(1.0));
  vec2 pxStep = 1.0 / texSize;
  float scaleH = texSize.y / 900.0;

  float centerZ = linearDepthWorld(vUv);
  float centerD = signedFocalDist(vUv, centerZ);
  float centerCoc = computeCoc(centerD);
  float maxR = uOpt0.y * scaleH;
  float radius = centerCoc * maxR;

  vec3 outCol = centerCol;

  if (radius > 0.30) {
    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float jitter = ign * 6.2831853;
    vec3 acc = centerCol * 0.45;
    float wSum = 0.45;

    for (int i = 0; i < TAPS; ++i) {
      float frac = (float(i) + 0.5) / float(TAPS);
      float r = sqrt(frac) * radius;
      float ang = float(i) * GOLDEN_ANGLE + jitter;
      vec2 off = vec2(cos(ang), sin(ang)) * r * pxStep;
      vec2 suv = clamp(vUv + off, vec2(0.001), vec2(0.999));

      vec3 scol = texture2D(tColor, suv).rgb;
      float sz = linearDepthWorld(suv);
      float sd = signedFocalDist(suv, sz);
      float scoc = computeCoc(sd);

      // Sharp foreground must NEVER bleed onto blurred background,
      // and blurred far background must NEVER bleed onto sharp foreground!
      float fgGuard = (sz < centerZ - 0.20) ? smoothstep(0.04, 0.30, scoc) : 1.0;
      float bgGuard = (sz > centerZ + 0.20) ? smoothstep(0.04, 0.30, centerCoc) : 1.0;
      float sampleW = mix(0.25, 1.0, max(scoc, centerCoc)) * fgGuard * bgGuard;

      float lum = dot(scol, vec3(0.299, 0.587, 0.114));
      float hi = smoothstep(0.86, 1.15, lum);
      float bokehW = 1.0 + hi * hi * uOpt2.x * centerCoc * 2.2;

      float w = sampleW * bokehW;
      acc += scol * w;
      wSum += w;
    }
    outCol = acc / max(wSum, 0.0001);
  }

  float luma = dot(outCol, vec3(0.299, 0.587, 0.114));
  outCol = mix(vec3(luma), outCol, uOpt2.y);

  vec2 vigD = (vUv - vec2(0.5)) * vec2(1.12, 1.24);
  float vig = 1.0 - smoothstep(0.35, 0.98, length(vigD)) * uOpt2.z;
  outCol *= vig;

  gl_FragColor = vec4(clamp(outCol, 0.0, 1.0), 1.0);
}
`;

export class TiltShiftPipeline {
  enabled = true;
  lastSceneDraws = 0;
  lastSceneTris = 0;
  private target: THREE.WebGLRenderTarget;
  private quadScene: THREE.Scene;
  private quadCam: THREE.OrthographicCamera;
  private mat: THREE.ShaderMaterial;
  private width = 1;
  private height = 1;

  constructor(width: number, height: number, _samples = 0) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);

    // CRITICAL: Single-sample render target + NearestFilter depth texture guarantees exact
    // pixel-accurate depth readback in WebGL2 (combining MSAA + DepthTexture corrupts depth!).
    const depthTex = new THREE.DepthTexture(this.width, this.height);
    depthTex.type = THREE.FloatType;
    depthTex.format = THREE.DepthFormat;
    depthTex.minFilter = THREE.NearestFilter;
    depthTex.magFilter = THREE.NearestFilter;

    this.target = new THREE.WebGLRenderTarget(this.width, this.height, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: true,
      depthTexture: depthTex,
      samples: 0,
    });

    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tColor: { value: this.target.texture },
        tDepth: { value: depthTex },
        uOpt0: { value: new THREE.Vector4(1, 9.0, 0.20, 0.56) },
        uOpt1: { value: new THREE.Vector4(0.55, 0.0, 0.0, 0.0) },
        uOpt2: { value: new THREE.Vector4(0.85, 1.10, 0.10, 1.0) },
        uCam: { value: new THREE.Vector4(8, 440, 180, 1.6) },
        uFilm: { value: new THREE.Vector4(21, 13, this.width, this.height) },
      },
    });

    this.quadScene = new THREE.Scene();
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.quadScene.add(quad);
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.target.setSize(w, h);
    this.mat.uniforms.uFilm.value.z = w;
    this.mat.uniforms.uFilm.value.w = h;
  }

  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.OrthographicCamera,
    film: number,
    elevationDeg: number,
    aspect: number,
    allowPost: boolean,
  ): void {
    // Exact 1:1 ramp from game/tilt_shift.py:248-268:
    // Active at 30° & 42°; smoothly ramps out above 46° and turns completely OFF at 58° (>= 54°).
    let elevBlend = 0.0;
    if (this.enabled && allowPost && elevationDeg < 54.0) {
      elevBlend = elevationDeg <= 46.0 ? 1.0 : (54.0 - elevationDeg) / 8.0;
    }

    if (elevBlend <= 0.005) {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
      this.lastSceneDraws = renderer.info.render.calls;
      this.lastSceneTris = renderer.info.render.triangles;
      return;
    }

    // Exact zoom adaptation from game/tilt_shift.py:260-264
    let zoomStrength = elevBlend;
    if (film > 100.0) {
      zoomStrength *= Math.max(0.12, 1.0 - (film - 100.0) / 90.0);
    } else if (film < 12.0) {
      // Gently ease macro blur when zoomed in closely on press cabinets & elves so foreground stays razor-sharp!
      zoomStrength *= 0.45 + 0.55 * Math.max(0, (film - 3.4) / 8.6);
    }

    const satEff = 1.0 + (1.10 - 1.0) * elevBlend;
    const vigEff = 0.10 * elevBlend;
    const filmW = Math.max(3.4, film);
    const filmH = filmW / Math.max(0.5, aspect);

    this.mat.uniforms.uOpt0.value.set(1.0, 9.0, 0.22, 0.58);
    this.mat.uniforms.uOpt1.value.set(0.50, 0.0, 0.0, 0.0);
    this.mat.uniforms.uOpt2.value.set(0.85, satEff, vigEff, zoomStrength);
    this.mat.uniforms.uCam.value.set(camera.near, camera.far, 180.0, aspect);
    this.mat.uniforms.uFilm.value.set(filmW, filmH, this.width, this.height);

    renderer.setRenderTarget(this.target);
    renderer.render(scene, camera);
    this.lastSceneDraws = renderer.info.render.calls;
    this.lastSceneTris = renderer.info.render.triangles;
    renderer.setRenderTarget(null);
    renderer.render(this.quadScene, this.quadCam);
  }

  dispose(): void {
    this.target.dispose();
    this.mat.dispose();
  }
}
