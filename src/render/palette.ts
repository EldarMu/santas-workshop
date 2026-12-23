import * as THREE from 'three';

export const PALETTE: Record<string, string> = {
  pine: '#285e52',
  pine_light: '#4a8270',
  pine_dark: '#173b34',
  red: '#ad4e43',
  berry: '#833b3b',
  cream: '#f0ddac',
  gold: '#d5ab5f',
  copper: '#b87549',
  iron: '#354841',
  wood: '#8c603a',
  wood_light: '#bd8b52',
  wood_dark: '#573a28',
  ceramic: '#dfcda5',
  clay: '#bb7657',
  skin: '#eac19c',
  snow: '#dfebea',
  night: '#182d3a',
  ink: '#233e38',
  blue: '#60858e',
  green: '#78985c',
  paper: '#f2e5c2',
  black: '#262e2a',
  ribbon: '#dcbd79',
};

export function resolveHex(color: string): string {
  return PALETTE[color] ?? color;
}

export function hexToRgb(color: string | undefined | null): [number, number, number] {
  const h = resolveHex(color || '#ffffff').replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
  ];
}

export function makeColor(color: string | [number, number, number, number?]): THREE.Color {
  if (Array.isArray(color)) {
    return new THREE.Color(color[0], color[1], color[2]);
  }
  const [r, g, b] = hexToRgb(color);
  return new THREE.Color(r, g, b);
}

const texLoader = new THREE.TextureLoader();
const texCache = new Map<string, THREE.Texture>();

export function getTexture(kind: string, repeatX = 1, repeatY = 1): THREE.Texture {
  const baseKey = kind;
  let base = texCache.get(baseKey);
  if (!base) {
    base = texLoader.load(`./assets/textures/${kind}.webp`);
    base.wrapS = THREE.RepeatWrapping;
    base.wrapT = kind === 'belt_slat' ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    base.minFilter = THREE.LinearMipmapLinearFilter;
    base.magFilter = THREE.LinearFilter;
    base.colorSpace = THREE.NoColorSpace; // Match Panda3D raw sRGB shader pipeline (no double gamma!)
    texCache.set(baseKey, base);
  }
  if (repeatX === 1 && repeatY === 1) return base;
  const rKey = `${kind}|${repeatX.toFixed(2)}|${repeatY.toFixed(2)}`;
  let cloned = texCache.get(rKey);
  if (!cloned) {
    cloned = base.clone();
    cloned.needsUpdate = true;
    cloned.repeat.set(repeatX, repeatY);
    texCache.set(rKey, cloned);
  }
  return cloned;
}
