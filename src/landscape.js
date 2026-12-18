// 自然景观：地形、雪峰、湖泊、峡谷、天空、云与日光

import * as THREE from 'three';
import { ROUTE, ROAD_HALF } from './route.js';
import { STOPS } from './data.js';
import { clamp, lerp, smoothstep, fbm2, noise2, mulberry32, TAU } from './util.js';
import { makeCloudTexture } from './textures.js';

export const LAKES = [
  { name: '洱海', cx: -45, cz: -65, rx: 135, rz: 86, level: 25.0, seed: 1.7, flow: 0.025, ripple: 0.11, foam: 0.0 },
  { name: '纳帕海', cx: 775, cz: 550, rx: 165, rz: 105, level: 87.0, seed: 4.3, flow: 0.02, ripple: 0.1, foam: 0.0 },
];

export const PEAKS = [
  // 玉龙雪山
  { x: 1060, z: -720, h: 470, r: 235, snow: 0.4, seed: 11 },
  { x: 1225, z: -815, h: 390, r: 200, snow: 0.43, seed: 12 },
  { x: 945, z: -835, h: 350, r: 190, snow: 0.45, seed: 13 },
  { x: 1310, z: -625, h: 295, r: 170, snow: 0.48, seed: 14 },
  { x: 925, z: -645, h: 270, r: 165, snow: 0.5, seed: 15 },
  // 梅里雪山
  { x: -430, z: -115, h: 505, r: 262, snow: 0.37, seed: 21 },
  { x: -585, z: -25, h: 432, r: 225, snow: 0.4, seed: 22 },
  { x: -300, z: -215, h: 392, r: 205, snow: 0.42, seed: 23 },
  { x: -665, z: -215, h: 360, r: 200, snow: 0.44, seed: 24 },
  { x: -490, z: -290, h: 350, r: 190, snow: 0.45, seed: 25 },
  // 白马雪山
  { x: 110, z: 665, h: 400, r: 225, snow: 0.47, seed: 31 },
  { x: 260, z: 735, h: 325, r: 190, snow: 0.5, seed: 32 },
  { x: -40, z: 715, h: 305, r: 180, snow: 0.52, seed: 33 },
  // 虎跳峡两侧
  { x: 1470, z: -290, h: 300, r: 200, snow: 0.64, seed: 41 },
  { x: 1500, z: -70, h: 250, r: 180, snow: 0.7, seed: 42 },
  // 远景雪岭
  { x: 1560, z: -900, h: 460, r: 310, snow: 0.46, seed: 51 },
  { x: -1250, z: 760, h: 410, r: 290, snow: 0.5, seed: 52 },
  { x: 420, z: -1240, h: 390, r: 300, snow: 0.48, seed: 53 },
  { x: 1350, z: 960, h: 380, r: 290, snow: 0.52, seed: 54 },
  { x: -780, z: -760, h: 420, r: 300, snow: 0.46, seed: 55 },
];

// 虎跳峡金沙江
export const RIVER_POINTS = [
  [1094, 36.9, -390],
  [1082, 36.5, -335],
  [1098, 36.1, -275],
  [1088, 35.8, -205],
  [1096, 36.1, -150],
  [1078, 36.4, -100],
  [1088, 36.8, -55],
  [1068, 37.3, -5],
  [1082, 37.7, 45],
];

const ROCK_DARK = new THREE.Color('#56607a');
const ROCK_WARM = new THREE.Color('#7c7166');
const ROCK_LIGHT = new THREE.Color('#9c9388');
const SNOW_BRIGHT = new THREE.Color('#f4f7ff');
const SNOW_BLUE = new THREE.Color('#b8c9e2');
const GROUND_COLORS = STOPS.map((s) => new THREE.Color(s.ground));

function lakeShape(l, theta) {
  return 1 + 0.1 * Math.sin(3 * theta + l.seed) + 0.055 * Math.sin(5 * theta - l.seed * 2.1) + 0.03 * Math.sin(2 * theta + 1.3);
}

function lakeRho(l, x, z) {
  const dx = x - l.cx;
  const dz = z - l.cz;
  const th = Math.atan2(dz, dx);
  return Math.sqrt((dx / l.rx) ** 2 + (dz / l.rz) ** 2) / lakeShape(l, th);
}

// ---------------------------------------------------------------------------
// 天空着色器
// ---------------------------------------------------------------------------
const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uGlow;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform vec3 uCloudLight;
uniform vec3 uCloudShadow;
uniform float uTime;
uniform float uStars;
uniform float uCloudCover;
uniform float uSunDisc;
varying vec3 vDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) {
    v += a * vnoise(p);
    p = m * p + vec2(3.1, 1.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 sd3 = normalize(uSunDir);
  float sd = max(dot(d, sd3), 0.0);

  // 基础天空渐变
  vec3 col = mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.52));
  // 太阳一侧的地平线暖光
  col = mix(col, uGlow, pow(sd, 2.6) * 0.26 * (1.0 - clamp(h, 0.0, 1.0) * 0.72));
  col += uSunColor * pow(1.0 - clamp(abs(h), 0.0, 1.0), 9.0) * 0.1;

  // 太阳 / 月亮
  float disc = smoothstep(0.99935, 0.99972, sd);
  col += uSunColor * disc * 2.8 * uSunDisc;
  col += uSunColor * pow(sd, 72.0) * 0.42;
  col += uSunColor * pow(sd, 9.0) * 0.08;

  // 云
  vec2 sp = d.xz / max(h + 0.16, 0.06) * 1.1;
  vec2 cp = sp + vec2(uTime * 0.0038, uTime * 0.0014);
  float f1 = fbm(cp * 0.8);
  float f2 = fbm(cp * 2.4 + 4.7);
  float f = f1 * 0.8 + f2 * 0.24;
  float cover = smoothstep(1.0 - uCloudCover * 0.95, 1.03 - uCloudCover * 0.38, f);
  float band = smoothstep(0.015, 0.14, h) * (1.0 - 0.42 * smoothstep(0.5, 0.95, h));
  float cl = cover * band;
  float lit = clamp(0.25 + 0.7 * smoothstep(0.3, 0.85, f) + 0.3 * pow(sd, 2.0), 0.0, 1.0);
  vec3 ccol = mix(uCloudShadow, uCloudLight, lit);
  col = mix(col, ccol, cl * 0.84);

  // 地平线以下收暗
  col = mix(uHorizon * 0.72, col, smoothstep(-0.08, 0.05, h));

  // 星空
  if (uStars > 0.01) {
    float lon = atan(d.z, d.x);
    float lat = asin(clamp(d.y, -1.0, 1.0));
    vec2 sph = vec2(lon, lat) * 57.2958;
    vec2 gp = sph * 0.62;
    vec2 id = floor(gp);
    vec2 gv = fract(gp) - 0.5;
    float rnd = hash21(id + 2.7);
    vec2 off = (vec2(hash21(id + 11.3), hash21(id + 23.9)) - 0.5) * 0.62;
    float star = smoothstep(0.075, 0.0, length(gv - off));
    float twinkle = 0.6 + 0.4 * sin(uTime * 1.6 + rnd * 43.0 + lon * 5.0);
    star *= step(0.84, rnd) * twinkle;
    float vis = smoothstep(0.02, 0.2, h) * (1.0 - cl * 0.9);
    col += vec3(0.82, 0.9, 1.0) * star * uStars * vis * (0.55 + 1.9 * fract(rnd * 37.0));
    // 银河带
    float mw = exp(-pow((sph.y - 26.0 - 10.0 * sin(sph.x * 0.032)) / 12.0, 2.0));
    col += vec3(0.22, 0.32, 0.58) * mw * 0.14 * uStars * vis * (0.45 + 0.55 * fbm(sph * 0.33));
  }

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ---------------------------------------------------------------------------
// 水面着色器
// ---------------------------------------------------------------------------
const WATER_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WATER_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform float uTime;
uniform float uFlow;
uniform float uRipple;
uniform float uFoam;
uniform float uWaterY;
varying vec3 vWorld;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * vnoise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}
float waveH(vec2 p) {
  vec2 q = p * uRipple + vec2(uTime * uFlow, uTime * uFlow * 0.42);
  return fbm(q + fbm(q * 1.7 + 3.2) * 0.9);
}
void main() {
  vec3 V = normalize(cameraPosition - vWorld);
  vec2 p = vWorld.xz;
  float e = 0.35;
  float h0 = waveH(p);
  float hx = waveH(p + vec2(e, 0.0));
  float hz = waveH(p + vec2(0.0, e));
  vec3 N = normalize(vec3(-(hx - h0) * 2.6, 1.0, -(hz - h0) * 2.6));
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  vec3 base = mix(uDeep, uShallow, clamp(0.3 + 0.5 * h0, 0.0, 1.0));
  vec3 sky = mix(uHorizon, uTop, 0.52);
  vec3 col = mix(base, sky, clamp(fres * 0.88 + 0.06, 0.0, 0.92));
  vec3 sd3 = normalize(uSunDir);
  float spec = pow(max(dot(reflect(-sd3, N), V), 0.0), 190.0);
  col += uSunColor * spec * 2.2;
  if (uFoam > 0.01) {
    float streak = fbm(vec2(p.x * 0.55, p.y * 0.16 - uTime * 0.85 + fbm(p * 0.3) * 1.3));
    float foam = smoothstep(0.58, 0.78, streak + 0.18 * h0);
    col = mix(col, vec3(0.9, 0.95, 0.96), foam * 0.62 * uFoam);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createLandscape(scene, renderer) {
  const coarse = ROUTE.coarse;
  const coarseLight = coarse.filter((_, i) => i % 3 === 0);
  const rnd = mulberry32(20241216);

  // 金沙江曲线
  const riverCurve = new THREE.CatmullRomCurve3(RIVER_POINTS.map((p) => new THREE.Vector3(p[0], p[1], p[2])), false, 'centripetal');
  const riverSamples = [];
  const RS = 90;
  for (let i = 0; i <= RS; i++) {
    const p = riverCurve.getPointAt(i / RS);
    riverSamples.push({ x: p.x, y: p.y, z: p.z });
  }

  function riverNearest(x, z) {
    let bd = 1e18;
    let bi = 0;
    let by = 37;
    for (let i = 0; i < riverSamples.length; i++) {
      const p = riverSamples[i];
      const dx = x - p.x;
      const dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) {
        bd = d2;
        bi = i;
        by = p.y;
      }
    }
    return { d: Math.sqrt(bd), y: by, i: bi };
  }

  function nearestRoute(x, z) {
    let best = 1e18;
    let by = 0;
    let bs = 0;
    let btx = 0;
    let btz = 1;
    for (let i = 0; i < coarse.length; i++) {
      const c = coarse[i];
      const dx = x - c.x;
      const dz = z - c.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < best) {
        best = d2;
        by = c.y;
        bs = c.s;
        btx = c.tx;
        btz = c.tz;
      }
    }
    return { d: Math.sqrt(best), y: by, s: bs, tx: btx, tz: btz };
  }

  // 用来判断是否落在道路附近（布置植被、建筑时用）
  function distanceToRoad(x, z) {
    return nearestRoute(x, z).d;
  }

  // -------------------------------------------------------------------------
  // 地形高度场
  // -------------------------------------------------------------------------
  function heightAt(x, z) {
    const nr = nearestRoute(x, z);
    // 平滑的基底高度（避免内侧出现明显的 Voronoi 折线）
    let sw = 0;
    let sy = 0;
    for (let i = 0; i < coarseLight.length; i++) {
      const c = coarseLight[i];
      const dx = x - c.x;
      const dz = z - c.z;
      const w = 1 / (dx * dx + dz * dz + 90000);
      sw += w;
      sy += w * c.y;
    }
    const base = sy / sw;
    let h = lerp(nr.y, base, smoothstep(30, 240, nr.d));

    // 丘陵起伏随离路距离增加
    const rough = smoothstep(16, 150, nr.d);
    h += (fbm2(x * 0.0045 + 3.1, z * 0.0045 - 1.7, 4) * 21 + fbm2(x * 0.013, z * 0.013, 2) * 4.2) * rough;
    h += fbm2(x * 0.0014 - 8.2, z * 0.0014 + 2.4, 3) * 26 * smoothstep(130, 460, nr.d);

    // 湖盆
    for (const l of LAKES) {
      const rho = lakeRho(l, x, z);
      if (rho < 1.24) {
        const depth = smoothstep(1.22, 0.62, rho);
        const w = Math.min(1, (1.24 - rho) / 0.22);
        h = lerp(h, l.level - 0.18 - depth * 5.6, w);
      }
    }

    // 虎跳峡河道
    const rv = riverNearest(x, z);
    if (rv.d < 46) {
      const target = rv.y + Math.pow(rv.d / 46, 2) * 21 - 1.8;
      h = Math.min(h, target);
    }

    // 道路走廊压平
    const flat = 1 - smoothstep(12, 66, nr.d);
    return lerp(h, nr.y - 0.5, flat);
  }

  // -------------------------------------------------------------------------
  // 天空
  // -------------------------------------------------------------------------
  const skyUniforms = {
    uTop: { value: new THREE.Color('#263e7c') },
    uHorizon: { value: new THREE.Color('#ffb17a') },
    uGlow: { value: new THREE.Color('#ffd0a0') },
    uSunColor: { value: new THREE.Color('#ffad6d') },
    uSunDir: { value: new THREE.Vector3(-0.62, 0.2, -0.58).normalize() },
    uCloudLight: { value: new THREE.Color('#ffd0ad') },
    uCloudShadow: { value: new THREE.Color('#8d6783') },
    uTime: { value: 0 },
    uStars: { value: 0 },
    uCloudCover: { value: 0.36 },
    uSunDisc: { value: 1 },
  };
  const skyMaterial = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
  const skyGeo = new THREE.SphereGeometry(7600, 48, 28);
  const sky = new THREE.Mesh(skyGeo, skyMaterial);
  sky.position.set(200, 0, 80);
  sky.renderOrder = -20;
  sky.frustumCulled = false;
  scene.add(sky);

  // 环境反射用的微型天空场景
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(new THREE.SphereGeometry(60, 24, 16), skyMaterial);
  envSky.frustumCulled = false;
  envScene.add(envSky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT = null;
  function refreshEnvMap() {
    try {
      const rt = pmrem.fromScene(envScene, 0, 0.1, 200);
      if (envRT) envRT.dispose();
      envRT = rt;
      scene.environment = rt.texture;
      scene.environmentIntensity = 0.46;
    } catch (err) {
      console.warn('环境反射生成失败', err);
    }
  }

  // 灯光
  const hemi = new THREE.HemisphereLight(0xb4d2f2, 0x6c6953, 1.0);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d2, 2.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -92;
  sun.shadow.camera.right = 92;
  sun.shadow.camera.top = 92;
  sun.shadow.camera.bottom = -92;
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 720;
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.45;
  scene.add(sun);
  scene.add(sun.target);
  const fill = new THREE.DirectionalLight(0xa9c4ff, 0.0); // 夜间随车补光
  scene.add(fill);
  scene.add(fill.target);

  scene.fog = new THREE.FogExp2(0xe2aa93, 0.00044);

  // -------------------------------------------------------------------------
  // 地形网格
  // -------------------------------------------------------------------------
  const TERRAIN = { cx: 200, cz: 80, width: 3900, depth: 3700, segX: 216, segZ: 206 };
  const terrainGeo = new THREE.PlaneGeometry(TERRAIN.width, TERRAIN.depth, TERRAIN.segX, TERRAIN.segZ);
  terrainGeo.rotateX(-Math.PI / 2);
  terrainGeo.translate(TERRAIN.cx, 0, TERRAIN.cz);
  const tPos = terrainGeo.attributes.position;
  const tCount = tPos.count;
  const vCountX = TERRAIN.segX + 1;
  const heights = new Float32Array(tCount);
  for (let i = 0; i < tCount; i++) {
    const x = tPos.getX(i);
    const z = tPos.getZ(i);
    const h = heightAt(x, z);
    heights[i] = h;
    tPos.setY(i, h);
  }
  // 道路走廊“削平”修正：地形网格是约 18m 一格的三角面，在弯道、变坡和港湾旁
  // 插值后可能比路面/路肩高出一点。这里沿环线采样，把越界的三角形顶点压低，
  // 保证地形不会从路面、路肩或停车港湾里冒出来。
  {
    const ROAD_LIFT = 0.24;
    const x0 = TERRAIN.cx - TERRAIN.width / 2;
    const z0 = TERRAIN.cz - TERRAIN.depth / 2;
    const cw = TERRAIN.width / TERRAIN.segX;
    const cd = TERRAIN.depth / TERRAIN.segZ;
    const shrink = 1.04;
    function clampPoint(x, z, limit) {
      const fx = (x - x0) / cw;
      const fz = (z - z0) / cd;
      const ix = Math.floor(fx);
      const iz = Math.floor(fz);
      if (ix < 0 || iz < 0 || ix >= TERRAIN.segX || iz >= TERRAIN.segZ) return 0;
      const tx = fx - ix;
      const tz = fz - iz;
      const i00 = iz * vCountX + ix;
      const i10 = i00 + 1;
      const i01 = i00 + vCountX;
      const i11 = i01 + 1;
      let h;
      let tri;
      if (tx + tz <= 1) {
        h = heights[i00] + (heights[i01] - heights[i00]) * tz + (heights[i10] - heights[i00]) * tx;
        tri = [i00, i01, i10];
      } else {
        h = heights[i11] + (heights[i01] - heights[i11]) * (1 - tx) + (heights[i10] - heights[i11]) * (1 - tz);
        tri = [i01, i11, i10];
      }
      const over = h - limit;
      if (over > 0.004) {
        const cut = over * shrink + 0.004;
        heights[tri[0]] -= cut;
        heights[tri[1]] -= cut;
        heights[tri[2]] -= cut;
        return over * shrink + 0.004;
      }
      return 0;
    }
    const tmpC = new THREE.Vector3();
    const tmpR = new THREE.Vector3();
    const shoulderIn = ROAD_HALF - 0.05;
    const shoulderOut = 7.7;
    let worst = 0;
    for (let pass = 0; pass < 8; pass++) {
      worst = 0;
      let s = 0;
      while (s < ROUTE.L) {
        const c = ROUTE.posAt(s, 0, 0);
        const r = ROUTE.rightAt(s);
        tmpC.copy(c);
        tmpR.copy(r);
        for (let lat = -12.2; lat <= 12.2001; lat += 0.45) {
          const al = Math.abs(lat);
          let limit;
          if (al <= shoulderIn) limit = c.y + ROAD_LIFT - 0.42;
          else if (al <= shoulderOut) {
            const t = (al - shoulderIn) / (shoulderOut - shoulderIn);
            limit = lerp(c.y + ROAD_LIFT - 0.015, c.y - 0.44, t) - 0.1;
          } else limit = c.y - 0.52;
          worst = Math.max(worst, clampPoint(tmpC.x + tmpR.x * lat, tmpC.z + tmpR.z * lat, limit));
        }
        // 停车港湾（圆弧收窄，按最宽范围保守削平）
        for (const st of ROUTE.stops) {
          if (s < st.s - 17 || s > st.s + 17) continue;
          for (let la = 4.9; la <= 12.35; la += 0.45) {
            const lat = st.side * la;
            worst = Math.max(worst, clampPoint(tmpC.x + tmpR.x * lat, tmpC.z + tmpR.z * lat, c.y + ROAD_LIFT + 0.016 - 0.42));
          }
        }
        s += 1.4;
      }
      if (worst < 0.006) break;
    }
    for (let i = 0; i < tCount; i++) tPos.setY(i, heights[i]);
  }
  const colors = new Float32Array(tCount * 3);
  const rockTmp = new THREE.Color();
  const cTmp = new THREE.Color();
  const cellW = TERRAIN.width / TERRAIN.segX;
  const cellD = TERRAIN.depth / TERRAIN.segZ;
  for (let iz = 0; iz <= TERRAIN.segZ; iz++) {
    for (let ix = 0; ix <= TERRAIN.segX; ix++) {
      const i = iz * vCountX + ix;
      const x = tPos.getX(i);
      const z = tPos.getZ(i);
      const h = heights[i];
      // 区域固有色混合
      let r = 0;
      let g = 0;
      let b = 0;
      let sw = 0;
      for (let k = 0; k < STOPS.length; k++) {
        const dx = x - ROUTE.stops[k].pos.x;
        const dz = z - ROUTE.stops[k].pos.z;
        const w = 1 / ((dx * dx + dz * dz + 140 * 140) ** 1.5);
        const gc = GROUND_COLORS[k];
        r += gc.r * w;
        g += gc.g * w;
        b += gc.b * w;
        sw += w;
      }
      cTmp.setRGB(r / sw, g / sw, b / sw);
      // 色相与明度扰动
      const n = fbm2(x * 0.007 + 5.1, z * 0.007 - 2.4, 3);
      const n2 = fbm2(x * 0.021 - 1.3, z * 0.021 + 6.2, 2);
      cTmp.offsetHSL(n * 0.022 + n2 * 0.012, n * 0.06, n * 0.075 + n2 * 0.035);
      // 坡度 → 岩石
      const hL = heights[iz * vCountX + Math.max(0, ix - 1)];
      const hR = heights[iz * vCountX + Math.min(TERRAIN.segX, ix + 1)];
      const hU = heights[Math.max(0, iz - 1) * vCountX + ix];
      const hD = heights[Math.min(TERRAIN.segZ, iz + 1) * vCountX + ix];
      const slope = Math.sqrt(((hR - hL) / (2 * cellW)) ** 2 + ((hD - hU) / (2 * cellD)) ** 2);
      const steep = smoothstep(0.42, 1.05, slope + n2 * 0.15);
      // 雪峰山脚 → 岩石
      let peakRock = 0;
      for (const pk of PEAKS) {
        const d = Math.hypot(x - pk.x, z - pk.z);
        const f = 1 - smoothstep(pk.r * 0.62, pk.r * 1.22, d);
        if (f > peakRock) peakRock = f;
      }
      rockTmp.copy(ROCK_DARK).lerp(ROCK_WARM, clamp(0.5 + 0.5 * n + 0.2 * n2, 0, 1));
      const rockMix = clamp(steep * 0.85 + peakRock * 0.72, 0, 1);
      cTmp.lerp(rockTmp, rockMix);
      // 高海拔草甸偏灰绿
      const high = smoothstep(120, 230, h);
      cTmp.lerp(new THREE.Color('#7d7c6f'), high * 0.35);
      colors[i * 3] = cTmp.r;
      colors[i * 3 + 1] = cTmp.g;
      colors[i * 3 + 2] = cTmp.b;
    }
  }
  // 与可见地形网格一致的插值高度（步道等贴地物体使用，避免陷进网格）
  function meshHeightAt(x, z) {
    const fx = (x - (TERRAIN.cx - TERRAIN.width / 2)) / cellW;
    const fz = (z - (TERRAIN.cz - TERRAIN.depth / 2)) / cellD;
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    if (ix < 0 || iz < 0 || ix >= TERRAIN.segX || iz >= TERRAIN.segZ) return heightAt(x, z);
    const tx = fx - ix;
    const tz = fz - iz;
    const i00 = iz * vCountX + ix;
    const i10 = i00 + 1;
    const i01 = i00 + vCountX;
    const i11 = i01 + 1;
    const ha = heights[i00];
    const hb = heights[i01];
    const hc = heights[i11];
    const hd = heights[i10];
    // 与 PlaneGeometry 的三角剖分一致（对角线 (0,1)-(1,0)），返回真实网格表面高度
    if (tx + tz <= 1) return ha + (hb - ha) * tz + (hd - ha) * tx;
    return hc + (hb - hc) * (1 - tx) + (hd - hc) * (1 - tz);
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.98,
    metalness: 0.0,
    envMapIntensity: 0.35,
  });
  // 积雪覆盖：按坡面朝向（越平越容易积雪）与噪声斑块把地表混向雪白
  const snowUniforms = { value: 0 };
  terrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowCover = snowUniforms;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vSnowPos;
        varying vec3 vSnowNrm;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSnowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vSnowNrm = normalize(mat3(modelMatrix) * objectNormal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vSnowPos;
        varying vec3 vSnowNrm;
        uniform float uSnowCover;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (uSnowCover > 0.001) {
          float amt = clamp(uSnowCover, 0.0, 1.0);
          float ny = clamp(vSnowNrm.y, 0.0, 1.0);
          float flatness = smoothstep(0.46, 0.82, ny);
          float drift = 0.5 + 0.5 * sin(vSnowPos.x * 0.085 + sin(vSnowPos.z * 0.061) * 1.9) * sin(vSnowPos.z * 0.097 - vSnowPos.x * 0.041);
          float mask = smoothstep(0.2, 0.78, flatness * 0.86 + drift * 0.24 + amt * 0.22);
          vec3 snowCol = vec3(0.84, 0.885, 0.94);
          diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, mask * amt);
        }`);
  };
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.receiveShadow = true;
  scene.add(terrain);

  // -------------------------------------------------------------------------
  // 雪峰
  // -------------------------------------------------------------------------
  function makePeakGeometry(pk) {
    const rings = 15;
    const segs = 46;
    const pos = [];
    const col = [];
    const idx = [];
    const addVertex = (x, y, z, c) => {
      pos.push(x, y, z);
      col.push(c.r, c.g, c.b);
    };
    const center = new THREE.Color();
    center.copy(ROCK_DARK).lerp(SNOW_BRIGHT, 0.95);
    addVertex(0, pk.h * 0.94, 0, center);
    const ringColor = new THREE.Color();
    const snowC = new THREE.Color();
    const rockC = new THREE.Color();
    for (let r = 1; r <= rings; r++) {
      const rn = (r / rings) * 1.27;
      for (let j = 0; j < segs; j++) {
        const ang = (j / segs) * TAU;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const nA = fbm2(ca * 1.55 + pk.seed * 7.1, sa * 1.55 + pk.seed * 3.7, 3);
        const nB = fbm2(ca * 3.8 + pk.seed * 2.3, sa * 3.8 - pk.seed * 1.3, 2);
        const ridge = 0.82 + 0.22 * nA + 0.1 * nB;
        const radial = rn * (1 + 0.1 * Math.sin(ang * 3 + pk.seed) + 0.06 * Math.sin(ang * 7 + pk.seed * 1.9)) * (0.82 + 0.26 * (nA * 0.5 + 0.5));
        const core = Math.max(0, 1 - rn);
        const raw = pk.h * Math.pow(core, 1.32) * (0.7 + 0.38 * ridge) + pk.h * 0.034 * Math.sin(ang * 5 + pk.seed * 3.1) * core;
        const skirt = rn > 0.98 ? (rn - 0.98) * pk.h * 1.55 * (0.55 + 0.45 * (nB * 0.5 + 0.5)) : 0;
        const y = raw - skirt;
        const x = ca * pk.r * radial;
        const z = sa * pk.r * radial;
        const hf = raw / pk.h;
        const snowAmt = smoothstep(pk.snow - 0.06, pk.snow + 0.075, hf + nB * 0.085 + 0.03 * Math.sin(ang * 9 + pk.seed));
        rockC.copy(ROCK_DARK).lerp(ROCK_WARM, clamp(0.45 + 0.5 * nA + 0.25 * nB, 0, 1));
        rockC.lerp(ROCK_LIGHT, clamp(core * 0.55 + nB * 0.15, 0, 0.55));
        snowC.copy(SNOW_BLUE).lerp(SNOW_BRIGHT, clamp(0.55 + 0.5 * nB + 0.25 * nA, 0, 1));
        ringColor.copy(rockC).lerp(snowC, snowAmt);
        addVertex(x, y, z, ringColor);
      }
    }
    // 中心点（0 号）与第一圈连接
    for (let j = 0; j < segs; j++) {
      idx.push(0, 1 + ((j + 1) % segs), 1 + j);
    }
    for (let r = 1; r < rings; r++) {
      const a0 = 1 + (r - 1) * segs;
      const b0 = 1 + r * segs;
      for (let j = 0; j < segs; j++) {
        const jn = (j + 1) % segs;
        idx.push(a0 + j, a0 + jn, b0 + j);
        idx.push(a0 + jn, b0 + jn, b0 + j);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  const peakMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.55,
    emissive: new THREE.Color('#2a3140'),
    emissiveIntensity: 0.5,
  });
  const peaksGroup = new THREE.Group();
  for (const pk of PEAKS) {
    const geo = makePeakGeometry(pk);
    const m = new THREE.Mesh(geo, peakMat);
    m.position.set(pk.x, heightAt(pk.x, pk.z) - pk.h * 0.03 - 6, pk.z);
    peaksGroup.add(m);
  }
  scene.add(peaksGroup);

  // -------------------------------------------------------------------------
  // 湖泊
  // -------------------------------------------------------------------------
  const waterMaterials = [];
  for (const l of LAKES) {
    const seg = 104;
    const pos = [l.cx, 0, l.cz];
    for (let i = 0; i < seg; i++) {
      const th = (i / seg) * TAU;
      const b = lakeShape(l, th);
      pos.push(l.cx + Math.cos(th) * l.rx * b * 1.015, 0, l.cz + Math.sin(th) * l.rz * b * 1.015);
    }
    const idx = [];
    for (let i = 0; i < seg; i++) idx.push(0, 1 + i, 1 + ((i + 1) % seg));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTop: skyUniforms.uTop,
        uHorizon: skyUniforms.uHorizon,
        uSunColor: skyUniforms.uSunColor,
        uSunDir: skyUniforms.uSunDir,
        uShallow: { value: new THREE.Color('#c89685') },
        uDeep: { value: new THREE.Color('#3c4d75') },
        uTime: { value: 0 },
        uFlow: { value: l.flow },
        uRipple: { value: l.ripple },
        uFoam: { value: l.foam },
        uWaterY: { value: l.level },
      },
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      fog: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = l.level;
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    scene.add(mesh);
    waterMaterials.push({ mat, lake: true, index: LAKES.indexOf(l) });
  }

  // 金沙江
  {
    const pos = [];
    const idx = [];
    const S = 150;
    for (let i = 0; i <= S; i++) {
      const u = (i / S) * (riverSamples.length - 1);
      const i0 = Math.floor(u);
      const i1 = Math.min(riverSamples.length - 1, i0 + 1);
      const f = u - i0;
      const px = lerp(riverSamples[i0].x, riverSamples[i1].x, f);
      const pz = lerp(riverSamples[i0].z, riverSamples[i1].z, f);
      const py = lerp(riverSamples[i0].y, riverSamples[i1].y, f);
      const a = riverSamples[Math.max(0, i0 - 1)];
      const b = riverSamples[Math.min(riverSamples.length - 1, i0 + 1)];
      let tx = b.x - a.x;
      let tz = b.z - a.z;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      const rx = -tz;
      const rz = tx;
      const w = 9.5 + 3.6 * Math.sin(i * 0.23) + 2.2 * Math.sin(i * 0.71 + 1.2);
      pos.push(px + rx * w, py + 0.34, pz + rz * w, px - rx * w, py + 0.34, pz - rz * w);
      if (i < S) {
        const k = i * 2;
        idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTop: skyUniforms.uTop,
        uHorizon: skyUniforms.uHorizon,
        uSunColor: skyUniforms.uSunColor,
        uSunDir: skyUniforms.uSunDir,
        uShallow: { value: new THREE.Color('#78a9a4') },
        uDeep: { value: new THREE.Color('#274c55') },
        uTime: { value: 0 },
        uFlow: { value: 0.42 },
        uRipple: { value: 0.3 },
        uFoam: { value: 0.95 },
        uWaterY: { value: 42 },
      },
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      fog: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    scene.add(mesh);
    waterMaterials.push({ mat, lake: false, index: -1 });
  }

  // -------------------------------------------------------------------------
  // 云
  // -------------------------------------------------------------------------
  const cloudTex = [makeCloudTexture(1), makeCloudTexture(2), makeCloudTexture(3)];
  const cloudMat = new THREE.SpriteMaterial({
    map: cloudTex[0],
    color: 0xffffff,
    transparent: true,
    opacity: 0.7,
    depthWrite: false,
    fog: true,
  });
  const cloudSpecs = [
    // x, y, z, sx, sy, speed, texture
    [930, 430, -800, 620, 180, 1.2, 0],
    [360, 470, -1050, 760, 200, 0.8, 1],
    [1330, 500, -480, 520, 150, 1.0, 2],
    [-280, 430, -220, 560, 165, 0.9, 1],
    [-760, 300, 60, 480, 130, 1.1, 0],
    [1180, 360, 400, 600, 170, 0.7, 2],
    [460, 470, 980, 640, 175, 0.8, 0],
    [-120, 250, 280, 360, 85, 0.6, 2],
    [820, 330, 120, 460, 120, 0.7, 1],
    [1850, 460, 300, 640, 180, 0.6, 1],
    [-1000, 440, -600, 620, 180, 0.9, 2],
    [200, 560, 1400, 720, 200, 0.6, 0],
    [1050, 280, -330, 340, 88, 0.8, 2],
    [-500, 220, 480, 420, 105, 0.7, 0],
  ];
  const clouds = [];
  for (const c of cloudSpecs) {
    const mat = cloudMat.clone();
    mat.map = cloudTex[c[6]];
    mat.opacity = 0.6;
    const sp = new THREE.Sprite(mat);
    sp.position.set(c[0], c[1], c[2]);
    sp.scale.set(c[3], c[4], 1);
    sp.userData = { x0: c[0], y: c[1], z: c[2], sx: c[3], sy: c[4], speed: c[5], phase: rnd() * 10 };
    scene.add(sp);
    clouds.push(sp);
  }
  const cloudMats = clouds.map((c) => c.material);
  const cloudState = { color: new THREE.Color('#ffd0ad'), opacity: 0.7 };

  // -------------------------------------------------------------------------
  // 环境应用
  // -------------------------------------------------------------------------
  let timeAcc = 0;
  function applyEnv(env) {
    skyUniforms.uTop.value.copy(env.skyTop);
    skyUniforms.uHorizon.value.copy(env.skyHorizon);
    skyUniforms.uGlow.value.copy(env.skyGlow);
    skyUniforms.uSunColor.value.copy(env.sunColor);
    skyUniforms.uCloudLight.value.copy(env.cloudLight);
    skyUniforms.uCloudShadow.value.copy(env.cloudShadow);
    skyUniforms.uSunDir.value.copy(env.sunDir);
    skyUniforms.uStars.value = env.stars;
    skyUniforms.uCloudCover.value = env.cloudCover;
    skyUniforms.uSunDisc.value = env.sunDisc;

    hemi.color.copy(env.hemiSky);
    hemi.groundColor.copy(env.hemiGround);
    hemi.intensity = env.hemiIntensity;
    sun.color.copy(env.sunColor);
    sun.intensity = env.sunIntensity;
    fill.color.copy(env.sunColor);
    fill.intensity = env.carLight > 0.05 ? 0.0 : 0.0;

    // 雪峰背光面补一点天空环境色，避免阴面变成死黑
    peakMat.emissive.copy(env.hemiSky).multiplyScalar(0.55).lerp(env.fogColor, 0.25);
    peakMat.emissiveIntensity = 0.55 + 0.25 * Math.max(0, env.stars);
    scene.fog.color.copy(env.fogColor);
    scene.fog.density = env.fogDensity;
    snowUniforms.value = env.snowCover || 0;
    renderer.toneMappingExposure = env.exposure;
    scene.background = env.skyHorizon.clone().multiplyScalar(0.72);

    cloudState.color.copy(env.cloudLight);
    cloudState.opacity = env.cloudOpacity;
    for (const m of cloudMats) {
      m.color.copy(env.cloudLight);
      m.opacity = env.cloudOpacity;
    }
    for (const w of waterMaterials) {
      const u = w.mat.uniforms;
      if (w.lake) {
        u.uShallow.value.copy(env.waterShallow);
        u.uDeep.value.copy(env.waterDeep);
      } else {
        u.uShallow.value.copy(env.waterShallow).lerp(new THREE.Color('#9bc2b9'), 0.45);
        u.uDeep.value.copy(env.waterDeep).lerp(new THREE.Color('#2e5760'), 0.4);
      }
    }
  }

  function update(dt, time, env, focus) {
    timeAcc += dt;
    skyUniforms.uTime.value = time;
    for (const w of waterMaterials) w.mat.uniforms.uTime.value = time;
    // 云缓慢漂移
    for (const c of clouds) {
      const d = c.userData;
      c.position.x = d.x0 + Math.sin(time * 0.018 * d.speed + d.phase) * 55 + ((time * d.speed * 1.6) % 220) - 110;
      c.position.y = d.y + Math.sin(time * 0.05 + d.phase) * 3.5;
    }
    // 太阳与阴影跟随焦点
    if (focus) {
      sun.position.copy(focus).addScaledVector(env.sunDir, 330);
      sun.target.position.copy(focus);
      sun.target.updateMatrixWorld();
      // 夜间或车灯开启时给车周一点柔和冷色补光
      fill.position.copy(focus).add(new THREE.Vector3(-env.sunDir.x * 30, 26, -env.sunDir.z * 30));
      fill.target.position.copy(focus);
      fill.target.updateMatrixWorld();
      fill.intensity = 0.32 * env.carLight;
    }
    sky.position.x = 200;
  }

  return {
    heightAt,
    meshHeightAt,
    distanceToRoad,
    nearestRoute,
    riverNearest,
    lakeRho,
    applyEnv,
    refreshEnvMap,
    update,
    sky,
    sun,
    hemi,
    terrain,
    waterMaterials,
    peaks: PEAKS,
    lakes: LAKES,
  };
}
