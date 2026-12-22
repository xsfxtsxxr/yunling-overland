// 多车型车库：纯几何拼装，支持车漆、灯光、转向、车轮滚动与车身姿态
// 六款车型共用一套材质与灯光骨架，setModel(id) 时只重建车身与车轮。

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { makePlateTexture } from './textures.js';
import { clamp, damp, TAU } from './util.js';
import { carModel, DEFAULT_CAR_ID } from './carmodels.js';

const WHEEL_KEYS = ['FL', 'FR', 'RL', 'RR'];

export function createCar(initialModel = DEFAULT_CAR_ID) {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  // ---------------- 共用材质 ----------------
  const paint = new THREE.MeshPhysicalMaterial({
    color: '#e8e2d5',
    metalness: 0.5,
    roughness: 0.32,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14,
    envMapIntensity: 1.15,
  });
  const trim = new THREE.MeshStandardMaterial({ color: '#1c1f21', roughness: 0.62, metalness: 0.25, envMapIntensity: 0.8 });
  const rubber = new THREE.MeshStandardMaterial({ color: '#121415', roughness: 0.95, metalness: 0.0 });
  const chrome = new THREE.MeshStandardMaterial({ color: '#c9cdd0', roughness: 0.22, metalness: 0.9, envMapIntensity: 1.4 });
  const darkSteel = new THREE.MeshStandardMaterial({ color: '#3a3e42', roughness: 0.45, metalness: 0.7, envMapIntensity: 1.0 });
  const glass = new THREE.MeshPhysicalMaterial({
    color: '#0d191e', roughness: 0.08, metalness: 0.55, clearcoat: 1.0, clearcoatRoughness: 0.06, envMapIntensity: 1.5,
  });
  const headMat = new THREE.MeshStandardMaterial({ color: '#fff6e2', emissive: '#ffe2ad', emissiveIntensity: 0.25, roughness: 0.2, metalness: 0.1 });
  const brakeMat = new THREE.MeshStandardMaterial({ color: '#8a1612', emissive: '#ff2c1c', emissiveIntensity: 0.55, roughness: 0.35, metalness: 0.1 });
  const amberMat = new THREE.MeshStandardMaterial({ color: '#ffb24a', emissive: '#ff9b32', emissiveIntensity: 0.45, roughness: 0.35 });
  const plateMat = new THREE.MeshStandardMaterial({ map: makePlateTexture(), roughness: 0.6, metalness: 0.1 });
  const rimMat = new THREE.MeshStandardMaterial({ color: '#c3c7ca', roughness: 0.3, metalness: 0.85, envMapIntensity: 1.3 });
  const rimDark = new THREE.MeshStandardMaterial({ color: '#2b2f33', roughness: 0.32, metalness: 0.85, envMapIntensity: 1.2 });
  const roofBlack = new THREE.MeshPhysicalMaterial({
    color: '#0e1113', roughness: 0.2, metalness: 0.45, clearcoat: 0.9, clearcoatRoughness: 0.1, envMapIntensity: 1.2,
  });
  const carbon = new THREE.MeshStandardMaterial({ color: '#17191b', roughness: 0.4, metalness: 0.5, envMapIntensity: 0.9 });
  const goldMat = new THREE.MeshStandardMaterial({ color: '#c9a25a', roughness: 0.28, metalness: 0.9, envMapIntensity: 1.3 });

  // ---------------- 拼装小工具 ----------------
  function add(geo, mat, x, y, z, parent, rx = 0, ry = 0, rz = 0) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  const rbox = (w, h, d, r = 0.08, seg = 3) => new RoundedBoxGeometry(w, h, d, seg, r);
  const cyl = (rt, rb, h, seg = 16) => new THREE.CylinderGeometry(rt, rb, h, seg);

  // 由 (z 前后, y 高度) 侧视轮廓沿车宽挤出，带圆角
  function extrudeProfile(pts, width, bevel = 0.05, bevelSeg = 2) {
    const shape = new THREE.Shape();
    pts.forEach(([z, y], i) => (i === 0 ? shape.moveTo(z, y) : shape.lineTo(z, y)));
    shape.closePath();
    const depth = Math.max(0.04, width - bevel * 2);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth, steps: 1, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: bevelSeg, curveSegments: 4,
    });
    geo.translate(0, 0, -depth / 2);
    geo.rotateY(-Math.PI / 2);
    return geo;
  }

  // 轮拱：套在车轮上半圈的半圆环
  function addArch(geo, x, y, z, parent, mat = trim) {
    const m = add(geo, mat, x, y, z, parent, 0, Math.PI / 2, 0);
    m.receiveShadow = false;
    return m;
  }
  const archGeo = (r, tube = 0.05) => new THREE.TorusGeometry(r, tube, 7, 24, Math.PI);

  function addPlate(g, x, y, z, facing, w = 0.46, h = 0.145) {
    const fr = add(rbox(w + 0.06, h + 0.05, 0.03, 0.02, 1), trim, x, y, z, g);
    fr.castShadow = false;
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(w, h), plateMat);
    plate.position.set(x, y, z + facing * 0.019);
    plate.rotation.y = facing < 0 ? Math.PI : 0;
    g.add(plate);
  }

  // ---------------- 车轮 ----------------
  function makeWheel(w) {
    const { radius, width, rimRadius, spokes = 5, style = 'star', rimMaterial = rimMat } = w;
    const pivot = new THREE.Group();
    const spin = new THREE.Group();
    pivot.add(spin);
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 30), rubber);
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    tire.receiveShadow = true;
    spin.add(tire);
    // 胎肩细环
    for (const sx of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(radius - 0.016, 0.022, 6, 28), rubber);
      ring.rotation.y = Math.PI / 2;
      ring.position.x = sx * width * 0.32;
      spin.add(ring);
    }
    // 轮辋略宽于轮胎，端面才能露在轮胎端盖外面
    const barrelW = width + 0.016;
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(rimRadius, rimRadius, barrelW, 24), rimMaterial);
    barrel.rotation.z = Math.PI / 2;
    barrel.castShadow = true;
    spin.add(barrel);
    const faceX = barrelW / 2 + 0.003;
    const spokeW = Math.max(0.03, rimRadius * (style === 'multi' ? 0.1 : 0.16));
    for (const side of [-1, 1]) {
      const face = new THREE.Group();
      face.position.x = side * faceX;
      // 深色刹车盘底
      const backing = new THREE.Mesh(new THREE.CylinderGeometry(rimRadius * 0.86, rimRadius * 0.86, 0.012, 20), trim);
      backing.rotation.z = Math.PI / 2;
      backing.position.x = -side * 0.006;
      face.add(backing);
      const addSpoke = (a, r0, r1, wid) => {
        const s = new THREE.Mesh(new THREE.BoxGeometry(0.024, r1 - r0, wid), rimMaterial);
        const rm = (r0 + r1) / 2;
        s.position.set(side * 0.007, Math.cos(a) * rm, Math.sin(a) * rm);
        s.rotation.x = a;
        face.add(s);
      };
      if (style === 'y') {
        for (let k = 0; k < spokes; k++) {
          const a = (k / spokes) * TAU;
          addSpoke(a, rimRadius * 0.15, rimRadius * 0.55, spokeW * 0.8);
          addSpoke(a - 0.24, rimRadius * 0.5, rimRadius * 0.97, spokeW * 0.66);
          addSpoke(a + 0.24, rimRadius * 0.5, rimRadius * 0.97, spokeW * 0.66);
        }
      } else if (style === 'split') {
        for (let k = 0; k < spokes; k++) {
          const a = (k / spokes) * TAU;
          addSpoke(a - 0.1, rimRadius * 0.15, rimRadius * 0.97, spokeW * 0.58);
          addSpoke(a + 0.1, rimRadius * 0.15, rimRadius * 0.97, spokeW * 0.58);
        }
      } else if (style === 'disc') {
        for (let k = 0; k < spokes; k++) {
          const a = (k / spokes) * TAU;
          addSpoke(a, rimRadius * 0.15, rimRadius * 0.97, spokeW * 1.5);
        }
      } else {
        for (let k = 0; k < spokes; k++) {
          const a = (k / spokes) * TAU;
          addSpoke(a, rimRadius * 0.15, rimRadius * 0.97, spokeW);
        }
      }
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(rimRadius * 0.27, rimRadius * 0.27, 0.04, 14), chrome);
      hub.rotation.z = Math.PI / 2;
      hub.position.x = side * 0.022;
      face.add(hub);
      spin.add(face);
    }
    return { pivot, spin };
  }

  function placeWheels(spec, wheelDef) {
    const w = {
      FL: [-spec.track, spec.wheelRadius, spec.axleF],
      FR: [spec.track, spec.wheelRadius, spec.axleF],
      RL: [-spec.track, spec.wheelRadius, spec.axleR],
      RR: [spec.track, spec.wheelRadius, spec.axleR],
    };
    const made = {};
    for (const key of WHEEL_KEYS) {
      made[key] = makeWheel(wheelDef);
      made[key].pivot.position.set(...w[key]);
      root.add(made[key].pivot);
    }
    return made;
  }

  // =====================================================================
  // 车型一：奔驰大G（默认座驾，方盒子硬派越野）
  // =====================================================================
  function buildOverland(spec) {
    const g = new THREE.Group();
    const R = spec.wheelRadius;
    // 车身
    add(rbox(2.06, 0.8, 4.64, 0.12, 4), paint, 0, 1.0, 0, g); // 主车身（方盒子）
    // 引擎盖比车身窄一截，两侧留出翼子板台面（大G 标志性的高翼子板 + 翼子板转向灯）
    add(rbox(1.62, 0.18, 1.44, 0.07, 3), paint, 0, 1.43, 1.52, g); // 引擎盖
    for (const sx of [-1, 1]) {
      add(rbox(0.05, 0.02, 1.26, 0.008, 1), paint, sx * 0.46, 1.525, 1.5, g); // 机盖筋线
      add(rbox(0.14, 0.05, 0.2, 0.02, 2), paint, sx * 0.925, 1.42, 1.98, g); // 翼子板转向灯座
      add(rbox(0.1, 0.055, 0.15, 0.02, 2), amberMat, sx * 0.925, 1.452, 1.98, g); // 翼子板转向灯
    }
    add(rbox(2.1, 0.25, 4.72, 0.07, 3), trim, 0, 0.66, 0, g); // 下包围
    const cabinGlass = add(rbox(1.78, 0.72, 2.72, 0.12, 3), glass, 0, 1.66, -0.32, g); // 座舱玻璃
    cabinGlass.castShadow = false;
    // 车顶与上沿单独成组：前挡驾驶视线下暂时隐藏
    const roof = new THREE.Group();
    g.add(roof);
    add(rbox(1.96, 0.13, 2.9, 0.06, 3), paint, 0, 2.04, -0.32, roof); // 车顶
    add(rbox(2.12, 0.26, 0.34, 0.08, 2), trim, 0, 0.78, 2.34, g); // 前保险杠
    add(rbox(2.12, 0.28, 0.34, 0.08, 2), trim, 0, 0.78, -2.34, g); // 后保险杠
    add(rbox(1.5, 0.09, 0.12, 0.04, 2), chrome, 0, 0.6, 2.43, g); // 前护板
    add(rbox(1.3, 0.09, 0.1, 0.04, 2), chrome, 0, 0.59, -2.43, g); // 后护板

    // 黑色轮拱（大G 外扩轮眉）与侧踏板
    const archG = archGeo(R + 0.07, 0.062);
    for (const sx of [-1, 1]) {
      addArch(archG, sx * 1.04, R, spec.axleF, g, trim);
      addArch(archG, sx * 1.04, R, spec.axleR, g, trim);
      add(rbox(0.2, 0.07, 2.6, 0.03, 2), darkSteel, sx * 1.1, 0.5, 0.02, g); // 侧踏板
    }

    // 车窗立柱与腰线
    for (const sx of [-1, 1]) {
      add(rbox(0.09, 0.74, 0.12, 0.03, 2), paint, sx * 0.94, 1.68, 0.96, g, -0.24); // A 柱
      add(rbox(0.1, 0.72, 0.12, 0.03, 2), trim, sx * 0.955, 1.67, 0.16, g); // B 柱
      add(rbox(0.1, 0.72, 0.11, 0.03, 2), trim, sx * 0.955, 1.67, -0.72, g); // C 柱
      add(rbox(0.11, 0.72, 0.15, 0.03, 2), paint, sx * 0.95, 1.67, -1.5, g); // D 柱
      add(rbox(0.05, 0.07, 2.95, 0.02, 2), chrome, sx * 0.96, 2.0, -0.32, roof); // 车顶饰条
      add(rbox(0.04, 0.1, 2.5, 0.02, 2), trim, sx * 1.015, 1.34, -0.3, g); // 防擦条
      // 门把手
      add(rbox(0.06, 0.05, 0.24, 0.025, 2), chrome, sx * 1.035, 1.36, 0.42, g);
      add(rbox(0.06, 0.05, 0.24, 0.025, 2), chrome, sx * 1.035, 1.36, -0.5, g);
      // 外露车门铰链（大G 方正车门的细节）
      for (const hz of [0.64, -0.24]) {
        for (const hy of [1.08, 1.6]) add(rbox(0.05, 0.085, 0.1, 0.015, 1), darkSteel, sx * 1.045, hy, hz, g);
      }
      // 后视镜
      add(rbox(0.24, 0.17, 0.12, 0.04, 2), paint, sx * 1.13, 1.58, 0.83, g);
      add(rbox(0.03, 0.13, 0.1, 0.02, 2), glass, sx * 1.26, 1.58, 0.82, g);
      add(rbox(0.14, 0.05, 0.06, 0.02, 2), trim, sx * 1.04, 1.55, 0.84, g);
    }
    // 前挡风上沿 / 后窗上沿（扰流）
    add(rbox(1.82, 0.09, 0.28, 0.04, 2), paint, 0, 2.03, 0.95, roof);
    add(rbox(1.86, 0.1, 0.22, 0.04, 2), paint, 0, 2.05, -1.68, roof);

    // 前脸：黑色矩形格栅（三条镀铬横饰 + 三叉星徽）、圆形大灯、保险杠雾灯
    add(rbox(0.94, 0.38, 0.1, 0.05, 2), roofBlack, 0, 1.16, 2.33, g);
    for (const dy of [-0.12, 0, 0.12]) add(rbox(0.84, 0.034, 0.03, 0.01, 1), chrome, 0, 1.16 + dy, 2.385, g);
    {
      // 三叉星徽：镀铬圆环 + 三根辐条
      add(new THREE.CylinderGeometry(0.125, 0.125, 0.035, 20), chrome, 0, 1.16, 2.395, g, Math.PI / 2, 0, 0);
      add(new THREE.CylinderGeometry(0.102, 0.102, 0.04, 20), trim, 0, 1.16, 2.4, g, Math.PI / 2, 0, 0);
      for (let k = 0; k < 3; k++) {
        const a = Math.PI / 2 + (k * Math.PI * 2) / 3;
        add(new THREE.BoxGeometry(0.026, 0.2, 0.02), chrome, Math.cos(a) * 0.068, 1.16 + Math.sin(a) * 0.068, 2.412, g, 0, 0, a - Math.PI / 2);
      }
    }
    for (const sx of [-1, 1]) {
      add(new THREE.CylinderGeometry(0.225, 0.225, 0.05, 20), chrome, sx * 0.74, 1.17, 2.345, g, Math.PI / 2, 0, 0); // 圆灯镀铬圈
      add(new THREE.CylinderGeometry(0.172, 0.172, 0.055, 20), headMat, sx * 0.74, 1.17, 2.368, g, Math.PI / 2, 0, 0); // 圆形大灯
      add(new THREE.CylinderGeometry(0.082, 0.082, 0.05, 14), chrome, sx * 0.8, 0.8, 2.51, g, Math.PI / 2, 0, 0); // 雾灯镀铬圈
      add(new THREE.CylinderGeometry(0.058, 0.058, 0.055, 14), headMat, sx * 0.8, 0.8, 2.522, g, Math.PI / 2, 0, 0); // 雾灯
    }
    // 雨刮
    add(rbox(0.9, 0.025, 0.03, 0.01, 1), trim, -0.3, 1.55, 1.06, g, 0, 0, 0.28);
    add(rbox(0.8, 0.025, 0.03, 0.01, 1), trim, 0.36, 1.55, 1.06, g, 0, 0, 0.24);

    // 车尾：竖置尾灯（黑色灯壳 + 红/琥珀灯罩）、外挂备胎、车牌
    for (const sx of [-1, 1]) {
      add(rbox(0.19, 0.52, 0.05, 0.03, 2), roofBlack, sx * 0.88, 1.2, -2.345, g); // 灯壳
      add(rbox(0.13, 0.3, 0.055, 0.03, 2), brakeMat, sx * 0.88, 1.08, -2.372, g); // 红色尾灯
      add(rbox(0.13, 0.085, 0.055, 0.025, 2), amberMat, sx * 0.88, 1.305, -2.372, g); // 琥珀转向灯
      add(rbox(0.12, 0.05, 0.05, 0.02, 2), chrome, sx * 0.88, 1.385, -2.372, g); // 倒车灯
    }
    add(rbox(0.55, 0.05, 0.05, 0.02, 2), brakeMat, 0, 2.13, -1.78, roof); // 高位刹车灯
    // 备胎
    {
      const spare = new THREE.Group();
      spare.position.set(0.12, 1.32, -2.5);
      add(cyl(0.49, 0.49, 0.25, 24), rubber, 0, 0, 0, spare, Math.PI / 2, 0, 0);
      add(cyl(0.3, 0.3, 0.265, 18), rimMat, 0, 0, 0, spare, Math.PI / 2, 0, 0);
      add(cyl(0.11, 0.11, 0.275, 12), darkSteel, 0, 0, 0, spare, Math.PI / 2, 0, 0);
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        add(new THREE.BoxGeometry(0.07, 0.16, 0.02), chrome, Math.cos(a) * 0.2, Math.sin(a) * 0.2, -0.135, spare, 0, 0, a);
      }
      g.add(spare);
    }
    addPlate(g, -0.56, 0.9, -2.49, -1, 0.62, 0.2);

    // 挡泥板
    for (const sx of [-1, 1]) {
      for (const zz of [1.52, -1.43]) {
        add(rbox(0.3, 0.28, 0.08, 0.03, 2), trim, sx * 0.97, 0.62, zz + 0.56, g);
      }
    }

    return {
      group: g, glass: [cabinGlass], roof,
      lights: { spot: [1.35, 2.2], beams: [[-0.72, 1.2, 2.4], [0.72, 1.2, 2.4]] },
      wheel: { radius: spec.wheelRadius, width: 0.36, rimRadius: 0.3, spokes: 5, style: 'star', rimMaterial: rimMat },
    };
  }

  // =====================================================================
  // 车型二：保时捷 卡宴
  // =====================================================================
  function buildCayenne(spec) {
    const g = new THREE.Group();
    const R = spec.wheelRadius;
    const bodyPts = [
      [2.40, 0.36], [2.43, 0.56], [2.39, 0.80], [2.26, 0.93], [1.84, 1.02],
      [1.40, 1.06], [0.55, 1.10], [-0.65, 1.11], [-1.62, 1.09], [-2.20, 1.03],
      [-2.38, 0.93], [-2.43, 0.74], [-2.38, 0.46], [-2.2, 0.34], [2.2, 0.32],
    ];
    add(extrudeProfile(bodyPts, 1.90, 0.06, 3), paint, 0, 0, 0, g);

    // 座舱玻璃与车顶
    const glassPts = [
      [1.42, 1.05], [0.64, 1.54], [0.44, 1.60], [-0.96, 1.58], [-1.58, 1.46], [-2.12, 1.07],
    ];
    const canopy = add(extrudeProfile(glassPts, 1.64, 0.05, 3), glass, 0, 0, 0, g);
    canopy.castShadow = false;
    const roof = new THREE.Group();
    g.add(roof);
    add(rbox(1.74, 0.095, 1.78, 0.06, 3), paint, 0, 1.612, -0.22, roof, -0.045);
    for (const sx of [-1, 1]) {
      add(rbox(0.045, 0.045, 1.5, 0.02, 1), chrome, sx * 0.78, 1.715, -0.3, roof);
      add(rbox(0.045, 0.07, 0.05, 0.02, 1), chrome, sx * 0.78, 1.675, 0.3, roof);
      add(rbox(0.045, 0.07, 0.05, 0.02, 1), chrome, sx * 0.78, 1.675, -0.98, roof);
    }
    add(rbox(1.5, 0.055, 0.3, 0.03, 2), paint, 0, 1.575, -1.84, roof, 0.26);
    add(rbox(0.5, 0.028, 0.03, 0.01, 1), brakeMat, 0, 1.615, -1.96, roof, 0.26);

    // A/B/C 柱（前挡驾驶视角下隐藏，避免立柱挡住视线）
    const hide = new THREE.Group();
    g.add(hide);
    for (const sx of [-1, 1]) {
      add(rbox(0.085, 1.03, 0.11, 0.035, 2), paint, sx * 0.80, 1.31, 0.99, hide, -1.027);
      add(rbox(0.04, 0.56, 0.11, 0.02, 2), roofBlack, sx * 0.825, 1.34, -0.12, hide);
      add(rbox(0.04, 0.56, 0.11, 0.02, 2), roofBlack, sx * 0.825, 1.32, -0.84, hide);
      add(rbox(0.025, 0.022, 2.3, 0.01, 1), chrome, sx * 0.83, 1.085, -0.42, g); // 腰线饰条
    }

    // 前脸：四点式 LED、格栅、进气口
    for (const sx of [-1, 1]) {
      add(rbox(0.36, 0.14, 0.1, 0.05, 2), roofBlack, sx * 0.67, 0.93, 2.33, g, 0, sx * -0.14);
      for (const dx of [-0.072, 0.072]) {
        for (const dy of [-0.03, 0.03]) {
          add(rbox(0.062, 0.046, 0.03, 0.02, 1), headMat, sx * 0.67 + dx, 0.93 + dy, 2.405, g, 0, sx * -0.14);
        }
      }
      add(rbox(0.3, 0.2, 0.07, 0.04, 2), trim, sx * 0.74, 0.64, 2.46, g);
      add(rbox(0.07, 0.035, 0.035, 0.015, 1), amberMat, sx * 0.86, 0.78, 2.44, g);
    }
    add(rbox(1.02, 0.2, 0.08, 0.05, 2), trim, 0, 0.64, 2.47, g);
    for (const dy of [-0.055, 0, 0.055]) add(rbox(0.94, 0.022, 0.03, 0.01, 1), chrome, 0, 0.64 + dy, 2.515, g);
    add(rbox(1.75, 0.1, 0.16, 0.05, 2), trim, 0, 0.39, 2.44, g);
    add(rbox(0.9, 0.05, 0.06, 0.02, 2), chrome, 0, 0.335, 2.5, g);
    addPlate(g, 0, 0.45, 2.48, 1, 0.46, 0.14);
    add(rbox(0.16, 0.1, 0.035, 0.02, 2), goldMat, 0, 0.86, 2.4, g); // 车标
    // 引擎盖两道隆起
    for (const sx of [-1, 1]) add(rbox(0.05, 0.028, 1.05, 0.02, 1), paint, sx * 0.42, 1.1, 1.7, g, 0.09);

    // 侧面
    for (const sx of [-1, 1]) {
      add(rbox(0.06, 0.14, 2.9, 0.04, 2), trim, sx * 0.955, 0.42, 0, g);
      add(rbox(0.035, 0.04, 0.22, 0.02, 2), chrome, sx * 0.965, 1.0, 0.28, g);
      add(rbox(0.035, 0.04, 0.22, 0.02, 2), chrome, sx * 0.965, 1.0, -0.5, g);
      add(rbox(0.21, 0.1, 0.13, 0.03, 2), paint, sx * 1.01, 1.155, 0.74, g);
      add(rbox(0.12, 0.045, 0.06, 0.015, 2), trim, sx * 0.925, 1.12, 0.76, g);
      add(rbox(0.02, 0.075, 0.105, 0.01, 1), glass, sx * 1.12, 1.155, 0.732, g);
    }
    const archC = archGeo(R + 0.055, 0.045);
    for (const sx of [-1, 1]) {
      addArch(archC, sx * 0.945, R, spec.axleF, g, trim);
      addArch(archC, sx * 0.945, R, spec.axleR, g, trim);
    }

    // 车尾：贯穿式尾灯、四出排气
    add(rbox(1.74, 0.075, 0.06, 0.03, 2), brakeMat, 0, 0.985, -2.5, g);
    for (const sx of [-1, 1]) {
      add(rbox(0.11, 0.17, 0.06, 0.03, 2), brakeMat, sx * 0.84, 0.975, -2.49, g);
      add(rbox(0.07, 0.035, 0.04, 0.015, 1), amberMat, sx * 0.84, 0.86, -2.475, g);
      add(cyl(0.055, 0.055, 0.15, 14), chrome, sx * 0.52, 0.41, -2.49, g, Math.PI / 2, 0, 0);
      add(cyl(0.055, 0.055, 0.15, 14), chrome, sx * 0.64, 0.41, -2.48, g, Math.PI / 2, 0, 0);
    }
    add(rbox(1.75, 0.2, 0.12, 0.05, 2), trim, 0, 0.46, -2.45, g);
    add(rbox(1.25, 0.1, 0.1, 0.03, 2), carbon, 0, 0.37, -2.47, g);
    addPlate(g, 0, 0.68, -2.48, -1, 0.46, 0.14);

    return {
      group: g, glass: [canopy], roof, hide, hide,
      lights: { spot: [1.12, 2.34], beams: [[-0.67, 0.93, 2.42], [0.67, 0.93, 2.42]] },
      wheel: { radius: R, width: 0.31, rimRadius: 0.295, spokes: 10, style: 'multi', rimMaterial: rimMat },
    };
  }

  // =====================================================================
  // 车型三：路虎 揽胜
  // =====================================================================
  function buildRanger(spec) {
    const g = new THREE.Group();
    const R = spec.wheelRadius;
    const bodyPts = [
      [2.40, 0.42], [2.43, 0.64], [2.40, 0.90], [2.24, 1.05], [1.86, 1.13], [1.42, 1.17],
      [0.5, 1.20], [-0.7, 1.21], [-1.8, 1.20], [-2.34, 1.17], [-2.43, 1.04], [-2.45, 0.72],
      [-2.4, 0.44], [-2.2, 0.34], [2.2, 0.32],
    ];
    add(extrudeProfile(bodyPts, 1.94, 0.06, 3), paint, 0, 0, 0, g);
    add(rbox(2.0, 0.14, 4.5, 0.07, 3), trim, 0, 0.42, 0, g); // 下裙边

    // 座舱玻璃、黑色悬浮车顶
    const glassPts = [
      [1.38, 1.17], [0.82, 1.70], [0.66, 1.77], [-1.68, 1.78], [-1.84, 1.72], [-2.2, 1.18],
    ];
    const canopy = add(extrudeProfile(glassPts, 1.76, 0.05, 3), glass, 0, 0, 0, g);
    canopy.castShadow = false;
    const roof = new THREE.Group();
    g.add(roof);
    add(rbox(1.88, 0.1, 2.6, 0.06, 3), roofBlack, 0, 1.80, -0.5, roof);
    add(rbox(1.72, 0.055, 0.3, 0.03, 2), paint, 0, 1.795, -1.86, roof, 0.3);
    add(rbox(0.5, 0.028, 0.03, 0.01, 1), brakeMat, 0, 1.845, -1.98, roof, 0.3);

    const hide = new THREE.Group();
    g.add(hide);
    for (const sx of [-1, 1]) {
      add(rbox(0.085, 0.9, 0.1, 0.03, 2), roofBlack, sx * 0.86, 1.455, 1.04, hide, -0.873);
      add(rbox(0.045, 0.56, 0.11, 0.02, 2), roofBlack, sx * 0.885, 1.47, -0.05, hide);
      add(rbox(0.045, 0.56, 0.11, 0.02, 2), roofBlack, sx * 0.885, 1.47, -0.9, hide);
      add(rbox(0.06, 0.58, 0.15, 0.025, 2), roofBlack, sx * 0.885, 1.47, -1.76, hide);
      add(rbox(0.025, 0.025, 2.9, 0.01, 1), chrome, sx * 0.875, 1.225, -0.5, g); // 腰线
    }

    // 前脸：横向灯组、圆角格栅
    for (const sx of [-1, 1]) {
      add(rbox(0.44, 0.11, 0.09, 0.04, 2), roofBlack, sx * 0.62, 1.0, 2.35, g);
      add(rbox(0.34, 0.045, 0.035, 0.015, 1), headMat, sx * 0.62, 1.01, 2.41, g);
      add(rbox(0.1, 0.026, 0.03, 0.01, 1), headMat, sx * 0.52, 0.94, 2.415, g);
      add(rbox(0.08, 0.024, 0.03, 0.01, 1), headMat, sx * 0.56, 0.91, 2.42, g);
      add(rbox(0.07, 0.035, 0.035, 0.015, 1), amberMat, sx * 0.87, 0.9, 2.375, g);
    }
    add(rbox(0.94, 0.27, 0.06, 0.07, 3), chrome, 0, 0.86, 2.43, g);
    add(rbox(0.83, 0.17, 0.06, 0.04, 2), trim, 0, 0.86, 2.45, g);
    for (const dy of [-0.045, 0.045]) add(rbox(0.76, 0.024, 0.03, 0.01, 1), chrome, 0, 0.86 + dy, 2.48, g);
    add(rbox(1.85, 0.02, 0.04, 0.01, 1), trim, 0, 1.21, 1.56, g); // 蚌壳式机盖缝
    add(rbox(1.55, 0.16, 0.09, 0.05, 2), trim, 0, 0.47, 2.46, g);
    add(rbox(0.95, 0.06, 0.05, 0.02, 2), chrome, 0, 0.365, 2.495, g);
    addPlate(g, 0, 0.64, 2.49, 1, 0.44, 0.13);
    add(rbox(0.17, 0.045, 0.035, 0.015, 2), chrome, 0, 1.01, 2.35, g);

    // 侧面：三竖条饰件、隐藏式把手
    for (const sx of [-1, 1]) {
      for (const dz of [-0.07, 0, 0.07]) add(rbox(0.03, 0.26, 0.04, 0.015, 1), darkSteel, sx * 0.982, 1.0, 0.56 + dz, g);
      add(rbox(0.03, 0.035, 0.28, 0.015, 2), roofBlack, sx * 0.978, 1.06, 0.22, g);
      add(rbox(0.03, 0.035, 0.28, 0.015, 2), roofBlack, sx * 0.978, 1.06, -0.62, g);
      add(rbox(0.22, 0.11, 0.13, 0.03, 2), paint, sx * 1.05, 1.31, 0.88, g);
      add(rbox(0.13, 0.045, 0.06, 0.015, 2), trim, sx * 0.965, 1.27, 0.9, g);
      add(rbox(0.02, 0.085, 0.105, 0.01, 1), glass, sx * 1.165, 1.31, 0.872, g);
    }
    const archC = archGeo(R + 0.055, 0.045);
    for (const sx of [-1, 1]) {
      addArch(archC, sx * 0.965, R, spec.axleF, g, trim);
      addArch(archC, sx * 0.965, R, spec.axleR, g, trim);
    }

    // 车尾：竖置尾灯、黑色尾门饰板
    add(rbox(1.68, 0.22, 0.04, 0.04, 2), roofBlack, 0, 1.02, -2.505, g);
    for (const sx of [-1, 1]) {
      add(rbox(0.11, 0.5, 0.06, 0.03, 2), brakeMat, sx * 0.88, 1.02, -2.5, g);
      add(rbox(0.07, 0.05, 0.05, 0.02, 2), amberMat, sx * 0.88, 0.74, -2.5, g);
    }
    add(rbox(1.8, 0.14, 0.12, 0.05, 2), trim, 0, 0.45, -2.45, g);
    add(rbox(0.9, 0.05, 0.05, 0.02, 2), chrome, 0, 0.365, -2.5, g);
    addPlate(g, 0, 0.8, -2.52, -1, 0.46, 0.14);

    return {
      group: g, glass: [canopy], roof, hide,
      lights: { spot: [1.16, 2.38], beams: [[-0.62, 1.0, 2.4], [0.62, 1.0, 2.4]] },
      wheel: { radius: R, width: 0.32, rimRadius: 0.31, spokes: 6, style: 'split', rimMaterial: rimMat },
    };
  }

  // =====================================================================
  // 车型四：比亚迪 仰望 U8
  // =====================================================================
  function buildYangwang(spec) {
    const g = new THREE.Group();
    const R = spec.wheelRadius;
    const bodyPts = [
      [2.50, 0.46], [2.55, 0.70], [2.54, 1.02], [2.44, 1.20], [2.08, 1.30], [1.64, 1.35],
      [0.72, 1.39], [-0.8, 1.41], [-1.9, 1.40], [-2.44, 1.38], [-2.54, 1.24], [-2.57, 0.84],
      [-2.52, 0.48], [-2.32, 0.36], [2.32, 0.34],
    ];
    add(extrudeProfile(bodyPts, 2.02, 0.055, 3), paint, 0, 0, 0, g);
    add(rbox(2.06, 0.2, 4.3, 0.06, 3), trim, 0, 0.46, 0, g); // 下护板

    // 座舱玻璃与车顶
    const glassPts = [
      [1.60, 1.35], [1.06, 1.88], [0.92, 1.94], [-1.94, 1.95], [-2.06, 1.90], [-2.34, 1.38],
    ];
    const canopy = add(extrudeProfile(glassPts, 1.84, 0.05, 3), glass, 0, 0, 0, g);
    canopy.castShadow = false;
    const roof = new THREE.Group();
    g.add(roof);
    add(rbox(1.94, 0.1, 3.02, 0.06, 3), paint, 0, 1.985, -0.54, roof);
    add(rbox(0.6, 0.035, 0.035, 0.012, 1), brakeMat, 0, 2.005, -2.02, roof);
    for (const sx of [-1, 1]) {
      add(rbox(0.05, 0.05, 2.6, 0.02, 1), darkSteel, sx * 0.86, 2.075, -0.5, roof);
      for (const zz of [-1.55, 0.55]) add(rbox(0.05, 0.07, 0.05, 0.02, 1), darkSteel, sx * 0.86, 2.04, zz, roof);
    }
    // 车顶激光雷达
    add(rbox(0.36, 0.08, 0.44, 0.03, 2), roofBlack, 0, 2.065, 0.56, roof);
    add(cyl(0.1, 0.12, 0.1, 16), darkSteel, 0, 2.145, 0.56, roof);
    add(cyl(0.104, 0.104, 0.045, 16), glass, 0, 2.145, 0.56, roof);

    // 立柱（前挡驾驶视角下隐藏）
    const hide = new THREE.Group();
    g.add(hide);
    for (const sx of [-1, 1]) {
      add(rbox(0.09, 0.86, 0.11, 0.035, 2), paint, sx * 0.90, 1.635, 1.29, hide, -0.827);
      add(rbox(0.045, 0.58, 0.12, 0.02, 2), roofBlack, sx * 0.925, 1.66, 0.15, hide);
      add(rbox(0.045, 0.58, 0.12, 0.02, 2), roofBlack, sx * 0.925, 1.66, -0.78, hide);
      add(rbox(0.045, 0.58, 0.12, 0.02, 2), roofBlack, sx * 0.925, 1.66, -1.6, hide);
      add(rbox(0.055, 0.58, 0.16, 0.02, 2), roofBlack, sx * 0.925, 1.66, -2.03, hide);
      add(rbox(0.025, 0.03, 3.25, 0.01, 1), chrome, sx * 0.925, 1.4, -0.45, g);
    }

    // 前脸：点阵格栅 + 竖向灯带 + 分体大灯
    add(rbox(1.18, 0.44, 0.08, 0.06, 3), roofBlack, 0, 1.0, 2.585, g);
    for (const yy of [0.875, 0.995, 1.115]) {
      for (let k = -4; k <= 4; k++) {
        add(rbox(0.075, 0.062, 0.035, 0.02, 1), headMat, k * 0.12, yy, 2.635, g);
      }
    }
    for (const sx of [-1, 1]) {
      add(rbox(0.055, 0.5, 0.06, 0.025, 2), headMat, sx * 0.66, 1.0, 2.63, g);
      add(rbox(0.25, 0.23, 0.09, 0.05, 2), roofBlack, sx * 0.93, 1.03, 2.56, g);
      add(rbox(0.14, 0.075, 0.035, 0.02, 1), headMat, sx * 0.93, 1.08, 2.62, g);
      add(rbox(0.14, 0.075, 0.035, 0.02, 1), headMat, sx * 0.93, 0.975, 2.62, g);
      add(rbox(0.07, 0.05, 0.04, 0.02, 1), amberMat, sx * 0.86, 0.86, 2.58, g);
    }
    add(rbox(1.9, 0.2, 0.1, 0.06, 2), trim, 0, 0.56, 2.58, g);
    add(rbox(1.05, 0.1, 0.07, 0.03, 2), chrome, 0, 0.42, 2.6, g);
    addPlate(g, 0, 0.56, 2.64, 1, 0.44, 0.13);

    // 侧面
    for (const sx of [-1, 1]) {
      add(rbox(0.06, 0.22, 3.5, 0.05, 2), trim, sx * 1.0, 0.5, 0, g);
      add(rbox(0.035, 0.045, 0.26, 0.02, 2), chrome, sx * 1.02, 1.27, 0.35, g);
      add(rbox(0.035, 0.045, 0.26, 0.02, 2), chrome, sx * 1.02, 1.27, -0.5, g);
      add(rbox(0.24, 0.13, 0.14, 0.035, 2), paint, sx * 1.075, 1.44, 0.95, g);
      add(rbox(0.13, 0.05, 0.07, 0.02, 2), trim, sx * 0.99, 1.4, 0.97, g);
      add(rbox(0.024, 0.095, 0.115, 0.01, 1), glass, sx * 1.2, 1.44, 0.942, g);
    }
    const archU = archGeo(R + 0.055, 0.055);
    for (const sx of [-1, 1]) {
      addArch(archU, sx * 1.0, R, spec.axleF, g, trim);
      addArch(archU, sx * 1.0, R, spec.axleR, g, trim);
    }

    // 车尾：竖置尾灯、外挂备胎、侧开门把手
    for (const sx of [-1, 1]) {
      add(rbox(0.1, 0.42, 0.06, 0.03, 2), brakeMat, sx * 0.87, 1.14, -2.56, g);
      add(rbox(0.07, 0.06, 0.05, 0.02, 2), amberMat, sx * 0.87, 0.88, -2.56, g);
    }
    add(rbox(1.6, 0.05, 0.05, 0.02, 2), roofBlack, 0, 1.37, -2.61, g);
    {
      const spare = new THREE.Group();
      spare.position.set(0.12, 1.2, -2.74);
      add(cyl(0.45, 0.45, 0.2, 8), paint, 0, 0, 0, spare, Math.PI / 2, Math.PI / 8, 0);
      add(cyl(0.27, 0.27, 0.215, 20), rimDark, 0, 0, 0, spare, Math.PI / 2, 0, 0);
      add(cyl(0.1, 0.1, 0.23, 12), chrome, 0, 0, 0, spare, Math.PI / 2, 0, 0);
      g.add(spare);
    }
    add(rbox(1.92, 0.2, 0.12, 0.06, 2), trim, 0, 0.52, -2.57, g);
    add(rbox(1.0, 0.08, 0.06, 0.03, 2), chrome, 0, 0.4, -2.61, g);
    addPlate(g, -0.62, 0.84, -2.64, -1, 0.4, 0.13);

    return {
      group: g, glass: [canopy], roof, hide,
      lights: { spot: [1.3, 2.5], beams: [[-0.93, 1.03, 2.58], [0.93, 1.03, 2.58]] },
      wheel: { radius: R, width: 0.34, rimRadius: 0.305, spokes: 8, style: 'multi', rimMaterial: rimMat },
    };
  }

  // =====================================================================
  // 车型五：兰博基尼 Urus
  // =====================================================================
  function buildUrus(spec) {
    const g = new THREE.Group();
    const R = spec.wheelRadius;
    const bodyPts = [
      [2.46, 0.34], [2.51, 0.52], [2.48, 0.68], [2.32, 0.82], [1.94, 0.95], [1.46, 1.03],
      [0.76, 1.09], [-0.25, 1.12], [-1.3, 1.12], [-2.02, 1.06], [-2.40, 0.97], [-2.50, 0.83],
      [-2.48, 0.56], [-2.34, 0.34], [-2.2, 0.28], [2.2, 0.28],
    ];
    add(extrudeProfile(bodyPts, 1.96, 0.05, 2), paint, 0, 0, 0, g);

    const glassPts = [
      [1.48, 1.03], [0.64, 1.49], [0.44, 1.54], [-0.62, 1.53], [-1.28, 1.45], [-2.0, 1.06],
    ];
    const canopy = add(extrudeProfile(glassPts, 1.62, 0.045, 2), glass, 0, 0, 0, g);
    canopy.castShadow = false;
    const roof = new THREE.Group();
    g.add(roof);
    add(rbox(1.68, 0.08, 1.42, 0.05, 3), paint, 0, 1.562, -0.1, roof, -0.02);
    add(rbox(1.6, 0.045, 0.34, 0.02, 2), carbon, 0, 1.515, -0.86, roof, 0.16);
    add(rbox(0.56, 0.026, 0.03, 0.01, 1), brakeMat, 0, 1.555, -0.99, roof, 0.16);
    const hide = new THREE.Group();
    g.add(hide);
    for (const sx of [-1, 1]) {
      add(rbox(0.08, 1.05, 0.1, 0.03, 2), paint, sx * 0.79, 1.27, 1.0, hide, -1.085);
      add(rbox(0.045, 0.5, 0.1, 0.02, 2), roofBlack, sx * 0.815, 1.3, -0.02, hide);
      add(rbox(0.045, 0.48, 0.1, 0.02, 2), roofBlack, sx * 0.815, 1.28, -0.72, hide);
      add(rbox(0.025, 0.022, 2.15, 0.01, 1), chrome, sx * 0.822, 1.075, -0.35, g);
    }

    // 前脸：Y 字日行灯、六边形大嘴
    for (const sx of [-1, 1]) {
      add(rbox(0.32, 0.15, 0.07, 0.04, 2), roofBlack, sx * 0.72, 0.78, 2.43, g, 0, sx * -0.2);
      add(rbox(0.035, 0.085, 0.03, 0.012, 1), headMat, sx * 0.72, 0.735, 2.47, g);
      add(rbox(0.115, 0.03, 0.03, 0.012, 1), headMat, sx * 0.683, 0.808, 2.465, g, 0, 0, sx * 0.58);
      add(rbox(0.115, 0.03, 0.03, 0.012, 1), headMat, sx * 0.757, 0.808, 2.465, g, 0, 0, sx * -0.58);
      add(rbox(0.36, 0.25, 0.08, 0.05, 2), trim, sx * 0.79, 0.54, 2.53, g);
      add(rbox(0.07, 0.04, 0.04, 0.015, 1), amberMat, sx * 0.9, 0.7, 2.48, g);
      // 引擎盖散热口
      add(rbox(0.3, 0.026, 0.5, 0.02, 1), trim, sx * 0.45, 1.055, 1.66, g, 0.16);
      // 侧面进气口与碳纤维侧裙
      add(rbox(0.05, 0.18, 0.46, 0.035, 2), trim, sx * 0.978, 0.84, -0.88, g);
      add(rbox(0.065, 0.05, 0.5, 0.02, 2), paint, sx * 0.985, 0.94, -0.88, g);
      add(rbox(0.06, 0.13, 2.5, 0.03, 2), carbon, sx * 0.975, 0.37, 0, g);
      add(rbox(0.03, 0.035, 0.2, 0.01, 1), trim, sx * 0.985, 1.02, 0.3, g);
      add(rbox(0.03, 0.035, 0.2, 0.01, 1), trim, sx * 0.985, 1.02, -0.4, g);
      add(rbox(0.21, 0.08, 0.13, 0.028, 2), paint, sx * 1.04, 1.14, 0.72, g);
      add(rbox(0.12, 0.04, 0.055, 0.015, 1), trim, sx * 0.955, 1.105, 0.74, g);
      add(rbox(0.02, 0.06, 0.1, 0.01, 1), glass, sx * 1.15, 1.14, 0.715, g);
      // 双边四出排气
      add(cyl(0.06, 0.06, 0.16, 14), chrome, sx * 0.55, 0.5, -2.5, g, Math.PI / 2, 0, 0);
      add(cyl(0.06, 0.06, 0.16, 14), chrome, sx * 0.7, 0.5, -2.48, g, Math.PI / 2, 0, 0);
    }
    add(rbox(1.36, 0.2, 0.08, 0.05, 2), trim, 0, 0.5, 2.56, g);
    for (const dy of [-0.04, 0.04]) add(rbox(1.24, 0.02, 0.03, 0.01, 1), chrome, 0, 0.5 + dy, 2.605, g);
    add(rbox(1.84, 0.045, 0.24, 0.02, 2), carbon, 0, 0.25, 2.42, g);
    for (const sx of [-1, 1]) add(rbox(0.18, 0.03, 0.22, 0.02, 1), carbon, sx * 0.86, 0.34, 2.44, g);
    addPlate(g, 0, 0.37, 2.57, 1, 0.44, 0.13);
    add(rbox(0.13, 0.035, 0.03, 0.012, 2), goldMat, 0, 0.72, 2.5, g);

    const archU = archGeo(R + 0.06, 0.055);
    for (const sx of [-1, 1]) {
      addArch(archU, sx * 0.955, R, spec.axleF, g, carbon);
      addArch(archU, sx * 0.955, R, spec.axleR, g, carbon);
    }

    // 车尾：Y 字尾灯、大扩散器
    add(rbox(1.34, 0.05, 0.04, 0.02, 1), trim, 0, 0.99, -2.525, g);
    for (const sx of [-1, 1]) {
      add(rbox(0.34, 0.065, 0.05, 0.025, 2), brakeMat, sx * 0.66, 0.98, -2.525, g);
      add(rbox(0.15, 0.035, 0.045, 0.015, 1), brakeMat, sx * 0.5, 0.94, -2.53, g, 0, 0, sx * -0.45);
      add(rbox(0.07, 0.04, 0.04, 0.015, 1), amberMat, sx * 0.86, 0.9, -2.5, g);
    }
    add(rbox(1.76, 0.22, 0.16, 0.04, 2), carbon, 0, 0.4, -2.46, g);
    for (const fx of [-0.5, -0.17, 0.17, 0.5]) add(rbox(0.04, 0.14, 0.2, 0.02, 1), darkSteel, fx, 0.38, -2.53, g);
    addPlate(g, 0, 0.7, -2.555, -1, 0.44, 0.13);

    return {
      group: g, glass: [canopy], roof, hide,
      lights: { spot: [1.05, 2.38], beams: [[-0.72, 0.84, 2.42], [0.72, 0.84, 2.42]] },
      wheel: { radius: R, width: 0.33, rimRadius: 0.325, spokes: 6, style: 'y', rimMaterial: rimDark },
    };
  }

  // =====================================================================
  // 车型六：法拉利 Purosangue
  // =====================================================================
  function buildFerrari(spec) {
    const g = new THREE.Group();
    const R = spec.wheelRadius;
    const bodyPts = [
      [2.38, 0.32], [2.44, 0.50], [2.42, 0.66], [2.28, 0.79], [1.90, 0.92], [1.42, 1.0],
      [0.75, 1.06], [-0.2, 1.09], [-1.2, 1.10], [-1.9, 1.06], [-2.30, 1.0], [-2.42, 0.86],
      [-2.42, 0.56], [-2.28, 0.34], [-2.08, 0.26], [2.08, 0.26],
    ];
    add(extrudeProfile(bodyPts, 1.94, 0.05, 2), paint, 0, 0, 0, g);

    const glassPts = [
      [1.48, 1.0], [0.6, 1.45], [0.36, 1.49], [-0.68, 1.48], [-1.34, 1.4], [-1.98, 1.06],
    ];
    const canopy = add(extrudeProfile(glassPts, 1.58, 0.045, 2), glass, 0, 0, 0, g);
    canopy.castShadow = false;
    const roof = new THREE.Group();
    g.add(roof);
    add(rbox(1.62, 0.075, 1.46, 0.05, 3), paint, 0, 1.508, -0.1, roof, -0.02);
    add(rbox(1.52, 0.04, 0.28, 0.02, 2), carbon, 0, 1.415, -1.46, roof, 0.34);
    add(rbox(0.5, 0.026, 0.03, 0.01, 1), brakeMat, 0, 1.44, -1.52, roof, 0.34);
    const hide = new THREE.Group();
    g.add(hide);
    for (const sx of [-1, 1]) {
      add(rbox(0.08, 1.02, 0.1, 0.03, 2), paint, sx * 0.77, 1.225, 1.03, hide, -1.107);
      add(rbox(0.045, 0.48, 0.1, 0.02, 2), roofBlack, sx * 0.795, 1.25, -0.08, hide);
      add(rbox(0.045, 0.46, 0.1, 0.02, 2), roofBlack, sx * 0.795, 1.23, -0.72, hide);
      add(rbox(0.025, 0.022, 2.05, 0.01, 1), chrome, sx * 0.802, 1.05, -0.35, g);
      // 前翼子板导流口
      add(rbox(0.045, 0.1, 0.36, 0.025, 2), trim, sx * 0.968, 0.86, 0.88, g);
      // 侧裙与把手
      add(rbox(0.06, 0.12, 2.55, 0.03, 2), carbon, sx * 0.965, 0.37, 0.02, g);
      add(rbox(0.03, 0.035, 0.2, 0.01, 1), trim, sx * 0.975, 1.0, 0.3, g);
      add(rbox(0.03, 0.035, 0.2, 0.01, 1), trim, sx * 0.975, 1.0, -0.4, g);
      add(rbox(0.21, 0.08, 0.13, 0.028, 2), paint, sx * 1.03, 1.13, 0.74, g);
      add(rbox(0.12, 0.04, 0.055, 0.015, 1), trim, sx * 0.945, 1.095, 0.76, g);
      add(rbox(0.02, 0.06, 0.1, 0.01, 1), glass, sx * 1.14, 1.13, 0.735, g);
      // 双边四出排气
      add(cyl(0.058, 0.058, 0.15, 14), chrome, sx * 0.5, 0.52, -2.5, g, Math.PI / 2, 0, 0);
      add(cyl(0.058, 0.058, 0.15, 14), chrome, sx * 0.64, 0.52, -2.48, g, Math.PI / 2, 0, 0);
    }

    // 前脸：细长日行灯、大嘴格栅
    for (const sx of [-1, 1]) {
      add(rbox(0.42, 0.1, 0.07, 0.035, 2), roofBlack, sx * 0.68, 0.79, 2.3, g, 0, sx * -0.24);
      add(rbox(0.3, 0.032, 0.035, 0.012, 1), headMat, sx * 0.64, 0.805, 2.355, g, 0, sx * -0.24, sx * 0.14);
      add(rbox(0.032, 0.09, 0.035, 0.012, 1), headMat, sx * 0.805, 0.772, 2.35, g);
      add(rbox(0.32, 0.2, 0.08, 0.05, 2), trim, sx * 0.76, 0.54, 2.465, g);
      add(rbox(0.07, 0.04, 0.04, 0.015, 1), amberMat, sx * 0.9, 0.68, 2.41, g);
      add(rbox(0.28, 0.022, 0.5, 0.02, 1), trim, sx * 0.44, 1.022, 1.62, g, 0.16);
      // 前轮前方的小导流片
      add(rbox(0.16, 0.025, 0.2, 0.02, 1), carbon, sx * 0.86, 0.34, 2.4, g, 0, 0, sx * 0.08);
    }
    add(rbox(0.94, 0.2, 0.09, 0.05, 2), roofBlack, 0, 0.52, 2.45, g);
    for (const dy of [-0.04, 0.04]) add(rbox(0.82, 0.02, 0.03, 0.01, 1), chrome, 0, 0.52 + dy, 2.505, g);
    add(rbox(1.8, 0.04, 0.22, 0.02, 2), carbon, 0, 0.235, 2.34, g);
    addPlate(g, 0, 0.4, 2.48, 1, 0.42, 0.125);
    add(rbox(0.14, 0.045, 0.03, 0.012, 2), goldMat, 0, 0.72, 2.45, g);

    const archF = archGeo(R + 0.06, 0.05);
    for (const sx of [-1, 1]) {
      addArch(archF, sx * 0.945, R, spec.axleF, g, carbon);
      addArch(archF, sx * 0.945, R, spec.axleR, g, carbon);
    }

    // 车尾：黑色尾门饰板、细尾灯、扩散器
    add(rbox(1.5, 0.28, 0.05, 0.04, 2), roofBlack, 0, 0.86, -2.46, g);
    add(rbox(1.22, 0.045, 0.04, 0.015, 1), trim, 0, 1.0, -2.47, g);
    for (const sx of [-1, 1]) {
      add(rbox(0.26, 0.055, 0.05, 0.02, 2), brakeMat, sx * 0.68, 1.0, -2.46, g);
      add(rbox(0.07, 0.04, 0.04, 0.015, 1), amberMat, sx * 0.88, 0.92, -2.45, g);
    }
    add(rbox(1.74, 0.2, 0.18, 0.04, 2), carbon, 0, 0.4, -2.42, g);
    for (const fx of [-0.46, -0.16, 0.16, 0.46]) add(rbox(0.035, 0.14, 0.2, 0.02, 1), darkSteel, fx, 0.38, -2.5, g);
    addPlate(g, 0, 0.72, -2.5, -1, 0.42, 0.125);

    return {
      group: g, glass: [canopy], roof, hide,
      lights: { spot: [1.0, 2.32], beams: [[-0.66, 0.8, 2.36], [0.66, 0.8, 2.36]] },
      wheel: { radius: R, width: 0.32, rimRadius: 0.3, spokes: 5, style: 'star', rimMaterial: rimMat },
    };
  }

  const BUILDERS = {
    overland: buildOverland,
    cayenne: buildCayenne,
    ranger: buildRanger,
    yangwang: buildYangwang,
    urus: buildUrus,
    ferrari: buildFerrari,
  };

  // ---------------- 灯光 ----------------
  const spot = new THREE.SpotLight(0xffe6c0, 0, 120, 0.52, 0.75, 1.25);
  spot.position.set(0, 1.35, 2.2);
  const spotTarget = new THREE.Object3D();
  spotTarget.position.set(0, 0.1, 34);
  bodyGroup.add(spot);
  bodyGroup.add(spotTarget);
  spot.target = spotTarget;
  // 光锥
  const beamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    uniforms: { uColor: { value: new THREE.Color(0xffe8c2) }, uStrength: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: [
      'uniform vec3 uColor; uniform float uStrength; varying vec2 vUv;',
      'void main() {',
      '  float a = vUv.y;',                       // 1 = 灯口, 0 = 光锥远端
      '  float head = 1.0 - smoothstep(0.86, 1.0, a);',
      '  float body = pow(a, 1.7);',
      '  float k = head * body * uStrength;',
      '  gl_FragColor = vec4(uColor * k, k);',
      '}',
    ].join('\n'),
  });
  const beamGeo = new THREE.ConeGeometry(2.7, 16, 18, 1, true).translate(0, -8, 0).rotateX(-Math.PI / 2);
  const beams = [];
  for (const sx of [-1, 1]) {
    const b = new THREE.Mesh(beamGeo, beamMat);
    b.position.set(sx * 0.72, 1.2, 2.4);
    b.rotation.x = 0.035;
    b.visible = false;
    bodyGroup.add(b);
    beams.push(b);
  }

  let wheelSpin = 0;
  let lightLevel = 0;
  let flashLevel = 0;
  let brakeLevel = 0;
  let cockpitOn = false;
  let cur = null;
  let wheels = null;
  const bodyState = { roll: 0, pitch: 0, bounce: 0 };

  function disposeSubtree(obj) {
    obj.traverse((o) => { if (o.isMesh && o.geometry) o.geometry.dispose(); });
  }

  // 近光灯与双闪共用同一套灯口/光锥/聚光：双闪时叠加一层瞬时增亮
  function applyLights() {
    const lv = lightLevel;
    const fl = flashLevel;
    const boost = Math.max(lv, fl);
    headMat.emissiveIntensity = 0.25 + boost * 3.2 + fl * 2.0;
    amberMat.emissiveIntensity = 0.4 + lv * 1.3 + fl * 2.8;
    spot.intensity = boost * 1300 + fl * 800;
    beamMat.uniforms.uStrength.value = 0.11 * boost + 0.15 * fl;
    for (const b of beams) b.visible = boost > 0.08;
  }

  function setLights(level) {
    lightLevel = clamp(level, 0, 1);
    applyLights();
  }

  // 双闪瞬时亮度（0~1）：不改变当前车灯模式，只在本帧叠加
  function setFlash(level) {
    flashLevel = clamp(level, 0, 1);
    applyLights();
  }

  function setBrake(level) {
    brakeLevel = clamp(level, 0, 1);
    brakeMat.emissiveIntensity = 0.55 + brakeLevel * 2.8;
  }

  function setPaint(hex) {
    paint.color.set(hex);
  }

  // 前挡驾驶视线：镜头坐进座舱，藏掉不透明的座舱玻璃和车顶组，
  // 否则既会被玻璃面糊住，又会看到车顶内壁挡住半个画面；车外视角会原样恢复。
  function setCockpitView(on) {
    cockpitOn = !!on;
    if (!cur) return;
    const show = !cockpitOn;
    for (const m of cur.glass) m.visible = show;
    for (const m of cur.roof) m.visible = show;
    for (const m of cur.hide) m.visible = show;
  }

  // 切换车型：丢掉旧车身与车轮，按新车型重新拼装，灯光/车漆/状态保持
  function setModel(id) {
    const spec = carModel(id);
    const builder = BUILDERS[spec.id] || buildOverland;
    if (cur) {
      bodyGroup.remove(cur.group);
      disposeSubtree(cur.group);
    }
    if (wheels) {
      for (const key of WHEEL_KEYS) {
        root.remove(wheels[key].pivot);
        disposeSubtree(wheels[key].spin);
      }
    }
    const built = builder(spec);
    cur = {
      spec,
      group: built.group,
      glass: built.glass || [],
      roof: built.roof ? (Array.isArray(built.roof) ? built.roof : [built.roof]) : [],
      hide: built.hide ? [built.hide] : [],
    };
    bodyGroup.add(cur.group);
    wheels = placeWheels(spec, built.wheel);
    spot.position.set(0, built.lights.spot[0], built.lights.spot[1]);
    beams[0].position.set(built.lights.beams[0][0], built.lights.beams[0][1], built.lights.beams[0][2]);
    beams[1].position.set(built.lights.beams[1][0], built.lights.beams[1][1], built.lights.beams[1][2]);
    wheelSpin = 0;
    bodyState.roll = 0;
    bodyState.pitch = 0;
    bodyGroup.rotation.set(0, 0, 0);
    bodyGroup.position.y = 0;
    for (const key of WHEEL_KEYS) wheels[key].spin.rotation.x = 0;
    applyLights();
    brakeMat.emissiveIntensity = 0.55 + brakeLevel * 2.8;
    setCockpitView(cockpitOn);
  }

  function updateVisual(dt, { speed = 0, steer = 0, accel = 0, latVel = 0, braking = 0, onRoad = true } = {}) {
    if (!cur) return;
    const spec = cur.spec;
    wheelSpin += (speed / spec.wheelRadius) * dt;
    for (const key of WHEEL_KEYS) {
      wheels[key].spin.rotation.x = wheelSpin;
    }
    wheels.FL.pivot.rotation.y = steer * spec.steerMax;
    wheels.FR.pivot.rotation.y = steer * spec.steerMax;
    // 车身姿态：转弯侧倾 + 加速抬头 / 刹车点头
    const targetRoll = clamp(steer * spec.rollK + latVel * 0.022, -0.08, 0.08);
    const targetPitch = clamp(-accel * spec.pitchK + braking * 0.035, -0.045, 0.055);
    bodyState.roll = damp(bodyState.roll, targetRoll, 7, dt);
    bodyState.pitch = damp(bodyState.pitch, targetPitch, 7, dt);
    bodyGroup.rotation.z = bodyState.roll;
    bodyGroup.rotation.x = bodyState.pitch;
    bodyGroup.position.y = Math.sin(wheelSpin * 0.7) * 0.006 * clamp(Math.abs(speed) / 10, 0, 1);
    setBrake(Math.max(braking, Math.abs(brakeLevel - braking) > 0.01 ? braking : brakeLevel));
  }

  setModel(initialModel);
  setLights(0);
  setBrake(0);

  return {
    root, bodyGroup,
    get wheels() { return wheels; },
    get paint() { return paint; },
    get spot() { return spot; },
    get beams() { return beams; },
    get wheelRadius() { return cur.spec.wheelRadius; },
    get axleF() { return cur.spec.axleF; },
    get axleR() { return cur.spec.axleR; },
    get eye() { return cur.spec.eye; },
    get anchor() { return cur.spec.anchor; },
    get lookY() { return cur.spec.lookY; },
    get photoY() { return cur.spec.photoY; },
    get modelId() { return cur.spec.id; },
    get spec() { return cur.spec; },
    updateVisual, setLights, setFlash, setBrake, setPaint, setCockpitView, setModel,
  };
}
