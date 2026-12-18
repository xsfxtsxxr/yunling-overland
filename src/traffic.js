// 对向来车：程序化低多边形车辆 + 对向车道车流管理
// 车辆始终靠自身右侧行驶（即玩家视角的左侧车道），从前方远处驶来、交会后在玩家身后悄悄回收到前方

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ROUTE, LANE_CENTER } from './route.js';
import { makePlateTexture } from './textures.js';
import { clamp, damp, smoothstep, TAU, mulberry32 } from './util.js';

const ROAD_LIFT = 0.24;
const OPP_LAT = -LANE_CENTER - 0.15; // 行驶时对向车道的横向位置（玩家左侧）
const HOME_LAT = -3.35; // 首页展示时本车停在路中，来车再往左让一点

// 车队：白色 SUV、米色面包车、蓝色皮卡、赭红小车、白绿中巴
const SPECS = [
  {
    kind: 'suv', paint: '#dedfd7', len: 4.5, wid: 1.94, sill: 0.42, belt: 1.16,
    wheelR: 0.42, wF: 1.42, wR: -1.4, cabin: [1.74, 0.66, 2.5, -0.3], cruise: 11.4,
  },
  {
    kind: 'van', paint: '#c9b590', len: 4.4, wid: 1.84, sill: 0.38, belt: 1.04,
    wheelR: 0.37, wF: 1.36, wR: -1.36, cabin: [1.72, 0.8, 3.46, 0.02], cruise: 10.4,
  },
  {
    kind: 'pickup', paint: '#4f6f8a', len: 4.95, wid: 1.9, sill: 0.48, belt: 1.14,
    wheelR: 0.43, wF: 1.6, wR: -1.44, cabin: [1.72, 0.64, 1.72, 0.52], cruise: 11.0,
  },
  {
    kind: 'hatch', paint: '#b5563f', len: 3.85, wid: 1.76, sill: 0.32, belt: 0.98,
    wheelR: 0.34, wF: 1.24, wR: -1.22, cabin: [1.58, 0.62, 1.95, -0.24], cruise: 12.2,
  },
  {
    kind: 'bus', paint: '#e9e5d8', len: 6.3, wid: 2.14, sill: 0.5, belt: 1.16,
    wheelR: 0.46, wF: 2.0, wR: -1.86, cabin: [2.06, 0.8, 5.2, 0], cruise: 9.4,
  },
];

// 车头光晕贴图
function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,250,236,1)');
  grad.addColorStop(0.16, 'rgba(255,240,206,0.78)');
  grad.addColorStop(0.42, 'rgba(255,222,166,0.26)');
  grad.addColorStop(0.74, 'rgba(255,206,142,0.06)');
  grad.addColorStop(1, 'rgba(255,200,130,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// 车灯投在路面上的光斑：近车头亮而宽，远处收束淡出
function makePoolTexture() {
  const W = 128, H = 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const v = 1 - (y + 0.5) / H; // 1 = 车头一侧（贴图上沿），0 = 远端
    const spread = 0.2 + 0.66 * v;
    const fade = Math.pow(clamp(v, 0, 1), 0.8) * (1 - smoothstep(0.9, 1.0, v));
    for (let x = 0; x < W; x++) {
      const u = ((x + 0.5) / W) * 2 - 1;
      const ax = u / spread;
      const cross = Math.exp(-ax * ax * 2.1);
      const a = cross * fade;
      const i = (y * W + x) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 233;
      img.data[i + 2] = 196;
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

function makeShared() {
  const plate = makePlateTexture();
  return {
    tire: new THREE.MeshStandardMaterial({ color: '#15171a', roughness: 0.95 }),
    rim: new THREE.MeshStandardMaterial({ color: '#c4c9cc', roughness: 0.35, metalness: 0.8, envMapIntensity: 1.2 }),
    trim: new THREE.MeshStandardMaterial({ color: '#202427', roughness: 0.65, metalness: 0.2, envMapIntensity: 0.8 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: '#0e1a20', roughness: 0.1, metalness: 0.55, clearcoat: 1.0, clearcoatRoughness: 0.08, envMapIntensity: 1.45,
    }),
    darkSteel: new THREE.MeshStandardMaterial({ color: '#3a3e42', roughness: 0.45, metalness: 0.7 }),
    stripe: new THREE.MeshStandardMaterial({ color: '#3c7b68', roughness: 0.5, metalness: 0.2 }),
    luggage: new THREE.MeshStandardMaterial({ color: '#b68757', roughness: 0.85 }),
    crate: new THREE.MeshStandardMaterial({ color: '#8a6a48', roughness: 0.9 }),
    tarp: new THREE.MeshStandardMaterial({ color: '#3f4d39', roughness: 0.85 }),
    plate: new THREE.MeshStandardMaterial({ map: plate, roughness: 0.6, metalness: 0.1 }),
    headMat: new THREE.MeshStandardMaterial({ color: '#fff6e2', emissive: '#ffe0a8', emissiveIntensity: 0.22, roughness: 0.2, metalness: 0.1 }),
    tailMat: new THREE.MeshStandardMaterial({ color: '#8a1612', emissive: '#ff2c1c', emissiveIntensity: 0.55, roughness: 0.35, metalness: 0.1 }),
    glowMat: new THREE.SpriteMaterial({
      map: makeGlowTexture(), color: 0xfff0d2, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    }),
    poolMat: new THREE.MeshBasicMaterial({
      map: makePoolTexture(), color: 0xffe9c4, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }),
  };
}

// 单车拼装：车头朝 +z，原点在脚下地面（与玩家车一致）
function buildVehicle(spec, shared) {
  const { kind, len, wid, sill, belt, wheelR } = spec;
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: spec.paint, metalness: 0.38, roughness: 0.4, clearcoat: 0.72, clearcoatRoughness: 0.18, envMapIntensity: 1.0,
  });
  const rbox = (w, h, d, r = 0.07, seg = 2) => new RoundedBoxGeometry(w, h, d, seg, Math.min(r, Math.min(w, h, d) * 0.42));
  const put = (geo, mat, x, y, z, cast = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = cast;
    body.add(m);
    return m;
  };

  // ---- 下车身 ----
  const bodyH = belt - sill;
  put(rbox(wid, bodyH, len, 0.14, 3), paintMat, 0, sill + bodyH / 2, 0);
  put(rbox(wid + 0.03, 0.16, len - 1.15, 0.05, 2), shared.trim, 0, sill + 0.03, 0, false); // 侧裙/下护板
  put(rbox(wid + 0.03, 0.26, 0.28, 0.08, 2), shared.trim, 0, sill + 0.1, len / 2 - 0.09); // 前保险杠
  put(rbox(wid + 0.03, 0.26, 0.28, 0.08, 2), shared.trim, 0, sill + 0.1, -len / 2 + 0.09); // 后保险杠
  put(rbox(wid * 0.44, Math.min(0.2, bodyH * 0.28), 0.08, 0.03, 1), shared.trim, 0, belt - 0.2, len / 2 - 0.012, false); // 格栅

  // ---- 灯具 ----
  for (const sx of [-1, 1]) {
    put(rbox(0.36, 0.15, 0.1, 0.035, 1), shared.headMat, sx * (wid / 2 - 0.33), belt - 0.19, len / 2 - 0.02, false); // 前灯
    put(rbox(0.3, 0.2, 0.08, 0.03, 1), shared.tailMat, sx * (wid / 2 - 0.27), belt - 0.21, -len / 2 + 0.015, false); // 尾灯
  }

  // ---- 车牌 ----
  const plateGeo = new THREE.BoxGeometry(0.46, 0.15, 0.025);
  put(plateGeo, shared.plate, 0, sill + 0.1, len / 2 + 0.06, false);
  put(plateGeo, shared.plate, 0, sill + 0.1, -len / 2 - 0.06, false).rotation.y = Math.PI;

  // ---- 上半车身 ----
  const [cw, ch, cd, cz] = spec.cabin;
  if (kind === 'suv' || kind === 'hatch') {
    const roofY = belt + ch;
    put(rbox(cw, ch, cd, 0.1, 3), shared.glass, 0, belt + ch / 2, cz);
    put(rbox(cw + 0.08, 0.1, cd * 0.92, 0.04, 2), paintMat, 0, roofY + 0.03, cz - 0.03);
    for (const sx of [-1, 1]) {
      // 窗柱
      put(rbox(0.05, ch, 0.1, 0.02, 1), paintMat, sx * (cw / 2 + 0.004), belt + ch / 2, cz + cd / 2 - 0.04, false);
      put(rbox(0.05, ch, 0.1, 0.02, 1), shared.trim, sx * (cw / 2 + 0.006), belt + ch / 2, cz - cd * 0.08, false);
      put(rbox(0.05, ch, 0.13, 0.02, 1), paintMat, sx * (cw / 2 + 0.004), belt + ch / 2, cz - cd / 2 + 0.07, false);
      // 后视镜
      put(rbox(0.16, 0.11, 0.1, 0.035, 1), paintMat, sx * (cw / 2 + 0.11), belt + 0.2, cz + cd / 2 - 0.08, false);
    }
    if (kind === 'suv') {
      // 车顶行李架 + 行李
      const top = roofY + 0.08;
      for (const sx of [-1, 1]) {
        put(rbox(0.055, 0.055, cd * 0.78, 0.02, 1), shared.darkSteel, sx * (cw / 2 - 0.12), top + 0.1, cz - 0.04, false);
        for (const zz of [cz + cd * 0.28, cz - cd * 0.34]) {
          put(rbox(0.05, 0.1, 0.06, 0.015, 1), shared.darkSteel, sx * (cw / 2 - 0.12), top + 0.045, zz, false);
        }
      }
      put(rbox(1.0, 0.28, 0.7, 0.07, 2), shared.luggage, -0.26, top + 0.22, cz - 0.28);
      put(rbox(0.8, 0.24, 0.58, 0.07, 2), shared.tarp, 0.38, top + 0.2, cz + 0.02);
      const mat = put(new THREE.CylinderGeometry(0.14, 0.14, 1.15, 12), shared.crate, 0.06, top + 0.19, cz - cd * 0.36);
      mat.rotation.z = Math.PI / 2;
    } else {
      // 小车尾翼
      put(rbox(cw * 0.9, 0.05, 0.2, 0.02, 1), paintMat, 0, roofY + 0.085, cz - cd / 2 + 0.02, false);
    }
  } else if (kind === 'van') {
    // 面包车：长窗带 + 窗柱分格 + 车顶捆行李
    const roofY = belt + ch;
    put(rbox(cw, ch, cd, 0.09, 3), shared.glass, 0, belt + ch / 2 + 0.01, cz);
    put(rbox(cw + 0.08, 0.12, cd + 0.06, 0.05, 2), paintMat, 0, roofY + 0.06, cz);
    for (const sx of [-1, 1]) {
      for (const zz of [cz + cd / 2 - 0.05, cz + 0.65, cz - 0.35, cz - 1.25, cz - cd / 2 + 0.05]) {
        put(rbox(0.05, ch + 0.02, 0.13, 0.02, 1), paintMat, sx * (cw / 2 + 0.006), belt + ch / 2 + 0.01, zz, false);
      }
      put(rbox(0.17, 0.12, 0.1, 0.035, 1), shared.trim, sx * (cw / 2 + 0.11), belt + 0.2, cz + cd / 2 - 0.12, false);
    }
    const top = roofY + 0.12;
    put(rbox(1.15, 0.3, 0.95, 0.08, 2), shared.luggage, -0.08, top + 0.17, cz - 0.72);
    put(rbox(0.9, 0.22, 0.7, 0.07, 2), shared.tarp, 0.05, top + 0.15, cz + 0.42);
  } else if (kind === 'pickup') {
    // 皮卡：驾驶室 + 开放式货斗
    const roofY = belt + ch;
    put(rbox(cw, ch, cd, 0.1, 3), shared.glass, 0, belt + ch / 2, cz);
    put(rbox(cw + 0.08, 0.1, cd * 0.94, 0.04, 2), paintMat, 0, roofY + 0.03, cz - 0.02);
    for (const sx of [-1, 1]) {
      put(rbox(0.05, ch, 0.1, 0.02, 1), shared.trim, sx * (cw / 2 + 0.006), belt + ch / 2, cz - 0.08, false);
      put(rbox(0.05, ch, 0.13, 0.02, 1), paintMat, sx * (cw / 2 + 0.004), belt + ch / 2, cz - cd / 2 + 0.06, false);
      put(rbox(0.17, 0.12, 0.1, 0.035, 1), shared.trim, sx * (cw / 2 + 0.11), belt + 0.2, cz + cd / 2 - 0.08, false);
    }
    const cabBack = cz - cd / 2;
    const bedRear = -len / 2 + 0.26;
    const bedD = Math.max(0.8, cabBack - bedRear);
    const bedZ = (cabBack + bedRear) / 2;
    for (const sx of [-1, 1]) {
      put(rbox(0.1, 0.44, bedD, 0.03, 2), paintMat, sx * (wid / 2 - 0.07), belt + 0.21, bedZ);
    }
    put(rbox(wid - 0.14, 0.42, 0.09, 0.03, 2), paintMat, 0, belt + 0.2, bedRear - 0.045);
    // 货斗里的木箱与绳带
    put(rbox(0.86, 0.5, 0.82, 0.06, 2), shared.crate, 0.14, belt + 0.25, bedZ - 0.12);
    put(rbox(0.9, 0.05, 0.1, 0.015, 1), shared.tarp, 0.14, belt + 0.5, bedZ - 0.12, false);
    const roll = put(new THREE.CylinderGeometry(0.16, 0.16, 1.15, 12), shared.tarp, 0.04, belt + 0.17, bedZ + 0.5);
    roll.rotation.z = Math.PI / 2;
  } else if (kind === 'bus') {
    // 中巴：侧窗带 + 窗柱 + 车顶行李
    const winH = ch;
    const roofY = belt + winH;
    for (const sx of [-1, 1]) {
      put(rbox(0.05, winH, len - 0.3, 0.015, 1), shared.glass, sx * (wid / 2 - 0.012), belt + winH / 2, 0, false);
      const z0 = -(len / 2 - 0.85), z1 = len / 2 - 0.95;
      const step = (z1 - z0) / 5;
      for (let k = 0; k <= 5; k++) {
        put(rbox(0.065, winH + 0.04, 0.13, 0.02, 1), paintMat, sx * (wid / 2 - 0.006), belt + winH / 2, z0 + step * k, false);
      }
      for (const sz of [-1, 1]) {
        put(rbox(0.1, winH + 0.04, 0.17, 0.03, 1), paintMat, sx * (wid / 2 - 0.03), belt + winH / 2, sz * (len / 2 - 0.08), false);
      }
      put(rbox(0.18, 0.2, 0.12, 0.04, 1), shared.trim, sx * (wid / 2 + 0.12), belt + 0.26, len / 2 - 0.55, false);
      put(rbox(0.03, 0.15, len - 0.5, 0.01, 1), shared.stripe, sx * (wid / 2 + 0.004), belt - 0.26, 0, false);
    }
    put(rbox(wid - 0.06, winH, 0.07, 0.03, 1), shared.glass, 0, belt + winH / 2, len / 2 - 0.065, false);
    put(rbox(wid - 0.06, winH, 0.07, 0.03, 1), shared.glass, 0, belt + winH / 2, -len / 2 + 0.065, false);
    put(rbox(wid + 0.02, 0.17, len + 0.02, 0.08, 2), paintMat, 0, roofY + 0.075, 0);
    const top = roofY + 0.16;
    for (const sx of [-1, 1]) {
      put(rbox(0.05, 0.05, len - 1.8, 0.02, 1), shared.darkSteel, sx * (wid / 2 - 0.2), top + 0.1, -0.2, false);
    }
    put(rbox(1.4, 0.32, 0.95, 0.08, 2), shared.tarp, -0.08, top + 0.17, -1.35);
    put(rbox(1.25, 0.26, 0.85, 0.08, 2), shared.luggage, 0.05, top + 0.15, -0.1);
    put(rbox(1.0, 0.22, 0.7, 0.07, 2), shared.crate, -0.1, top + 0.13, 0.95);
  }

  // ---- 车轮 ----
  const tireGeo = new THREE.CylinderGeometry(wheelR, wheelR, 0.28, 16);
  const rimGeo = new THREE.CylinderGeometry(wheelR * 0.58, wheelR * 0.58, 0.3, 10);
  const wheels = [];
  for (const sx of [-1, 1]) {
    for (const zz of [spec.wF, spec.wR]) {
      const pivot = new THREE.Group();
      pivot.position.set(sx * (wid / 2 - 0.1), wheelR, zz);
      const spin = new THREE.Group();
      pivot.add(spin);
      const tire = new THREE.Mesh(tireGeo, shared.tire);
      tire.rotation.z = Math.PI / 2;
      tire.castShadow = true;
      spin.add(tire);
      const rim = new THREE.Mesh(rimGeo, shared.rim);
      rim.rotation.z = Math.PI / 2;
      spin.add(rim);
      root.add(pivot);
      wheels.push(spin);
    }
  }

  // ---- 夜间车灯光晕 ----
  const glows = [];
  for (const sx of [-1, 1]) {
    const sp = new THREE.Sprite(shared.glowMat);
    sp.position.set(sx * (wid / 2 - 0.33), belt - 0.19, len / 2 + 0.3);
    sp.scale.set(2.4, 2.4, 1);
    sp.visible = false;
    sp.renderOrder = 6;
    root.add(sp);
    glows.push(sp);
  }

  return { root, body, wheels, glows, wheelR };
}

export function createTraffic(scene) {
  const rnd = mulberry32(90417);
  const shared = makeShared();
  const poolGeo = new THREE.PlaneGeometry(9.4, 14.5);
  const cars = SPECS.map((spec, index) => {
    const v = buildVehicle(spec, shared);
    scene.add(v.root);
    const pool = new THREE.Mesh(poolGeo, shared.poolMat);
    pool.rotation.order = 'YXZ';
    pool.visible = false;
    pool.renderOrder = 3;
    pool.frustumCulled = false;
    scene.add(pool);
    return {
      ...v, spec, index, pool,
      s: 0, lat: OPP_LAT, cruise: spec.cruise, speed: spec.cruise, spin: rnd() * TAU, bob: rnd() * TAU,
    };
  });

  let lightLevel = 0;
  let laneLat = OPP_LAT;

  const AXLE = 1.45;
  function place(car) {
    const p = ROUTE.posAt(car.s, laneLat, ROAD_LIFT);
    // 对向车朝 -s 方向行驶：车头在 s - AXLE、车尾在 s + AXLE，按两处路面高度俯仰
    const yF = ROUTE.posAt(car.s - AXLE, laneLat, ROAD_LIFT).y;
    const yR = ROUTE.posAt(car.s + AXLE, laneLat, ROAD_LIFT).y;
    const slope = (yF - yR) / (2 * AXLE);
    car.root.position.copy(p);
    car.root.position.y = 0.5 * (yF + yR);
    car.root.rotation.order = 'YXZ';
    car.root.rotation.set(-Math.atan(slope), ROUTE.yawAt(car.s) + Math.PI, 0);
    if (car.pool.visible) {
      // 光斑贴在车头前方的路面上，顺着纵坡倾斜
      const ps = ROUTE.normS(car.s - 7.0);
      const pp = ROUTE.posAt(ps, laneLat, ROAD_LIFT + 0.08);
      car.pool.position.copy(pp);
      car.pool.rotation.set(-Math.PI / 2 + Math.atan(ROUTE.gradeAt(ps)), car.root.rotation.y, 0);
    }
  }

  // 把车队重新布置到参考点前方不同距离（进入首页、开始旅程、传送后调用）
  function resetAround(refS, opts = {}) {
    laneLat = opts.home ? HOME_LAT : OPP_LAT;
    const gaps = opts.home ? [85, 215, 350, 500, 680] : [130, 330, 560, 820, 1120];
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      c.lat = laneLat;
      c.s = ROUTE.normS(refS + gaps[i % gaps.length] + rnd() * 34);
      c.speed = c.cruise * 0.9;
      c.pool.visible = lightLevel > 0.03;
      place(c);
    }
  }

  // 在参考点前方挑一个不与其它来车挨太近的位置
  function pickSpawn(refS, self, minAhead, maxAhead) {
    let sNew = refS + minAhead + rnd() * (maxAhead - minAhead);
    for (let k = 0; k < 10; k++) {
      let ok = true;
      for (const o of cars) {
        if (o === self) continue;
        if (Math.abs(ROUTE.signedDistance(sNew, o.s)) < 78) { ok = false; break; }
      }
      if (ok) return ROUTE.normS(sNew);
      sNew += 92;
    }
    return ROUTE.normS(sNew);
  }

  // player: { s, lat } 或 null（首页只做展示）
  function update(dt, time, env, refS, player = null) {
    const want = env.carLight >= 0.45 ? 1 : 0;
    lightLevel = damp(lightLevel, want, 4.5, dt);
    shared.headMat.emissiveIntensity = 0.22 + lightLevel * 3.2;
    shared.glowMat.opacity = 0.88 * lightLevel;
    shared.poolMat.opacity = 0.4 * lightLevel;
    const showGlow = lightLevel > 0.03;
    let anyBrake = false;

    for (const c of cars) {
      // 入弯前减速
      const kAhead = ROUTE.maxCurvatureAhead(ROUTE.normS(c.s - 28), 2, 28);
      let target = c.cruise;
      if (kAhead > 0.0008) target = Math.min(target, Math.sqrt(3.3 / kAhead));
      target = clamp(target, 6.0, c.cruise);
      // 本车压在它前方车道上时，来车减速礼让
      if (player) {
        const gap = ROUTE.signedDistance(player.s, c.s);
        const dl = Math.abs(player.lat - laneLat);
        if (gap > 0 && gap < 34 && dl < 2.2) target = Math.min(target, clamp((gap - 5.2) * 0.85, 0, c.cruise));
      }
      const braking = target < c.speed - 0.35;
      anyBrake = anyBrake || braking;
      c.speed = damp(c.speed, target, braking ? 3.4 : 1.3, dt);
      c.s = ROUTE.normS(c.s - c.speed * dt);

      c.pool.visible = showGlow;
      place(c);

      c.spin += (c.speed / c.wheelR) * dt;
      for (const w of c.wheels) w.rotation.x = c.spin;
      // 轻微起伏，避免像贴图一样死板
      c.body.position.y = Math.sin(time * 5.4 + c.bob) * 0.011 * clamp(c.speed / 7, 0, 1);
      c.body.rotation.z = Math.sin(time * 1.15 + c.bob) * 0.007;
      for (const sp of c.glows) sp.visible = showGlow;

      // 已经驶过参考点很远：回收到前方，再过一会儿从远处驶来
      if (ROUTE.signedDistance(refS, c.s) < -145) {
        c.s = laneLat === HOME_LAT ? pickSpawn(refS, c, 240, 820) : pickSpawn(refS, c, 480, 1700);
        c.speed = c.cruise * 0.86;
        place(c);
      }
    }
    shared.tailMat.emissiveIntensity = 0.55 + lightLevel * 1.5 + (anyBrake ? 1.1 : 0);
  }

  return { cars, resetAround, update, get light() { return lightLevel; } };
}
