// 越野车：纯几何拼装，支持车漆、灯光、转向、车轮滚动与车身姿态

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { makePlateTexture } from './textures.js';
import { clamp, damp } from './util.js';

export function createCar() {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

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
  const tanMat = new THREE.MeshStandardMaterial({ color: '#b68757', roughness: 0.85 });
  const oliveMat = new THREE.MeshStandardMaterial({ color: '#3f4d39', roughness: 0.8 });
  const rustMat = new THREE.MeshStandardMaterial({ color: '#c16435', roughness: 0.8 });
  const strapMat = new THREE.MeshStandardMaterial({ color: '#2c2e2f', roughness: 0.85 });
  const orangeMat = new THREE.MeshStandardMaterial({ color: '#e07a2e', roughness: 0.45, metalness: 0.2, emissive: '#4a1d00', emissiveIntensity: 0.3 });

  function add(geo, mat, x, y, z, parent = bodyGroup, rx = 0, ry = 0, rz = 0) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  const rbox = (w, h, d, r = 0.08, seg = 3) => new RoundedBoxGeometry(w, h, d, seg, r);

  // ---------------- 车身 ----------------
  add(rbox(2.06, 0.8, 4.64, 0.16, 4), paint, 0, 1.0, 0); // 主车身
  add(rbox(1.94, 0.2, 1.5, 0.09, 3), paint, 0, 1.41, 1.52); // 引擎盖
  add(rbox(2.1, 0.25, 4.72, 0.09, 3), trim, 0, 0.68, 0); // 下包围
  const cabinGlass = add(rbox(1.78, 0.72, 2.72, 0.12, 3), glass, 0, 1.66, -0.32); // 座舱玻璃
  cabinGlass.castShadow = false;
  // 车顶、上沿与行李架单独成组：前挡驾驶视线下暂时隐藏，避免镜头看到大片车顶内壁
  const roof = new THREE.Group();
  bodyGroup.add(roof);
  add(rbox(1.96, 0.13, 2.9, 0.06, 3), paint, 0, 2.04, -0.32, roof); // 车顶
  add(rbox(2.12, 0.26, 0.34, 0.08, 2), trim, 0, 0.78, 2.34); // 前保险杠
  add(rbox(2.12, 0.28, 0.34, 0.08, 2), trim, 0, 0.78, -2.34); // 后保险杠
  add(rbox(1.5, 0.09, 0.12, 0.04, 2), chrome, 0, 0.6, 2.43); // 前护板
  add(rbox(1.3, 0.09, 0.1, 0.04, 2), chrome, 0, 0.59, -2.43); // 后护板

  // 轮眉与侧踏板
  for (const sx of [-1, 1]) {
    for (const zz of [1.5, -1.42]) {
      add(rbox(0.2, 0.13, 1.2, 0.05, 2), trim, sx * 1.04, 1.16, zz);
    }
    add(rbox(0.15, 0.08, 2.65, 0.03, 2), darkSteel, sx * 1.08, 0.5, 0.02);
  }

  // 车窗立柱与腰线
  for (const sx of [-1, 1]) {
    add(rbox(0.09, 0.74, 0.12, 0.03, 2), paint, sx * 0.94, 1.68, 0.96, bodyGroup, -0.24); // A 柱
    add(rbox(0.1, 0.72, 0.12, 0.03, 2), trim, sx * 0.955, 1.67, 0.16); // B 柱
    add(rbox(0.1, 0.72, 0.11, 0.03, 2), trim, sx * 0.955, 1.67, -0.72); // C 柱
    add(rbox(0.11, 0.72, 0.15, 0.03, 2), paint, sx * 0.95, 1.67, -1.5); // D 柱
    add(rbox(0.05, 0.07, 2.95, 0.02, 2), chrome, sx * 0.96, 2.0, -0.32, roof); // 车顶饰条
    add(rbox(0.04, 0.1, 2.5, 0.02, 2), trim, sx * 1.015, 1.34, -0.3); // 防擦条
    // 门把手
    add(rbox(0.06, 0.05, 0.24, 0.025, 2), chrome, sx * 1.035, 1.36, 0.42);
    add(rbox(0.06, 0.05, 0.24, 0.025, 2), chrome, sx * 1.035, 1.36, -0.5);
    // 后视镜
    add(rbox(0.24, 0.17, 0.12, 0.04, 2), paint, sx * 1.13, 1.58, 0.83);
    add(rbox(0.03, 0.13, 0.1, 0.02, 2), glass, sx * 1.26, 1.58, 0.82);
    add(rbox(0.14, 0.05, 0.06, 0.02, 2), trim, sx * 1.04, 1.55, 0.84);
  }
  // 前挡风上沿 / 后窗上沿（扰流）
  add(rbox(1.82, 0.09, 0.28, 0.04, 2), paint, 0, 2.03, 0.95, roof);
  add(rbox(1.86, 0.1, 0.22, 0.04, 2), paint, 0, 2.05, -1.68, roof);

  // 前脸：格栅、圆灯
  add(rbox(1.12, 0.26, 0.08, 0.04, 2), trim, 0, 1.18, 2.325);
  for (let k = -1; k <= 1; k++) add(rbox(0.98, 0.035, 0.03, 0.01, 1), chrome, 0, 1.18 + k * 0.075, 2.37);
  for (const sx of [-1, 1]) {
    add(new THREE.CylinderGeometry(0.235, 0.235, 0.05, 20), chrome, sx * 0.72, 1.2, 2.345, bodyGroup, Math.PI / 2, 0, 0);
    add(new THREE.CylinderGeometry(0.175, 0.175, 0.055, 20), headMat, sx * 0.72, 1.2, 2.365, bodyGroup, Math.PI / 2, 0, 0);
    add(rbox(0.18, 0.07, 0.05, 0.03, 2), amberMat, sx * 0.83, 0.9, 2.39);
  }
  // 车标（小圆徽）
  add(new THREE.CylinderGeometry(0.1, 0.1, 0.03, 16), chrome, 0, 1.42, 2.3, bodyGroup, Math.PI / 2, 0, 0);
  // 雨刮
  add(rbox(0.9, 0.025, 0.03, 0.01, 1), trim, -0.3, 1.55, 1.06, bodyGroup, 0, 0, 0.28);
  add(rbox(0.8, 0.025, 0.03, 0.01, 1), trim, 0.36, 1.55, 1.06, bodyGroup, 0, 0, 0.24);

  // 车尾：尾灯、备胎、爬梯、车牌
  for (const sx of [-1, 1]) {
    add(rbox(0.24, 0.46, 0.06, 0.035, 2), brakeMat, sx * 0.84, 1.3, -2.345);
    add(rbox(0.16, 0.1, 0.055, 0.03, 2), amberMat, sx * 0.84, 1.62, -2.345);
  }
  // 高位刹车灯
  add(rbox(0.55, 0.05, 0.05, 0.02, 2), brakeMat, 0, 2.13, -1.78, roof);
  // 备胎
  {
    const spare = new THREE.Group();
    spare.position.set(0.12, 1.32, -2.5);
    add(new THREE.CylinderGeometry(0.49, 0.49, 0.25, 24), rubber, 0, 0, 0, spare, Math.PI / 2, 0, 0);
    add(new THREE.CylinderGeometry(0.3, 0.3, 0.265, 18), rimMat, 0, 0, 0, spare, Math.PI / 2, 0, 0);
    add(new THREE.CylinderGeometry(0.11, 0.11, 0.275, 12), darkSteel, 0, 0, 0, spare, Math.PI / 2, 0, 0);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      add(new THREE.BoxGeometry(0.07, 0.16, 0.02), chrome, Math.cos(a) * 0.2, Math.sin(a) * 0.2, -0.135, spare, 0, 0, a);
    }
    bodyGroup.add(spare);
  }
  // 爬梯
  {
    const lx = -0.93;
    for (const dz of [-2.37, -2.47]) {
      add(new THREE.CylinderGeometry(0.028, 0.028, 1.28, 8), darkSteel, lx + (dz === -2.47 ? 0 : 0.06), 1.38, dz);
    }
    for (let k = 0; k < 5; k++) {
      add(new THREE.CylinderGeometry(0.024, 0.024, 0.12, 6), darkSteel, lx + 0.03, 0.86 + k * 0.25, -2.42, bodyGroup, 0, 0, Math.PI / 2);
    }
  }
  // 后车牌
  {
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.2), plateMat);
    plate.position.set(-0.56, 0.9, -2.505);
    plate.rotation.y = Math.PI;
    bodyGroup.add(plate);
    const fr = add(rbox(0.7, 0.27, 0.04, 0.02, 1), trim, -0.56, 0.9, -2.49);
    fr.castShadow = false;
  }

  // ---------------- 车顶行李架（挂在 roof 组里，随前挡视线隐藏） ----------------
  {
    const radd = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => add(geo, mat, x, y, z, roof, rx, ry, rz);
    const railY = 2.15;
    for (const sx of [-1, 1]) {
      radd(rbox(0.055, 0.055, 2.65, 0.02, 1), darkSteel, sx * 0.86, railY + 0.05, -0.34);
      for (const zz of [-1.5, 0.82]) {
        radd(rbox(0.055, 0.16, 0.055, 0.02, 1), darkSteel, sx * 0.86, railY - 0.04, zz);
      }
    }
    for (const zz of [-1.42, -0.62, 0.18, 0.86]) {
      radd(rbox(1.78, 0.045, 0.055, 0.02, 1), darkSteel, 0, railY + 0.06, zz);
    }
    // 行李
    radd(rbox(1.02, 0.36, 0.74, 0.09, 3), tanMat, -0.34, 2.32, -0.92);
    radd(rbox(1.05, 0.05, 0.1, 0.02, 1), strapMat, -0.34, 2.52, -1.08);
    radd(rbox(1.05, 0.05, 0.1, 0.02, 1), strapMat, -0.34, 2.52, -0.76);
    radd(rbox(0.84, 0.32, 0.62, 0.08, 3), oliveMat, 0.42, 2.3, 0.02);
    radd(rbox(0.86, 0.04, 0.09, 0.02, 1), strapMat, 0.42, 2.48, -0.12);
    radd(rbox(0.86, 0.04, 0.09, 0.02, 1), strapMat, 0.42, 2.48, 0.16);
    // 卷起来的帐篷 / 防潮垫
    radd(new THREE.CylinderGeometry(0.17, 0.17, 1.3, 14), rustMat, 0.02, 2.4, -1.48, 0, 0, Math.PI / 2);
    radd(new THREE.CylinderGeometry(0.172, 0.172, 0.09, 14), strapMat, -0.34, 2.4, -1.48, 0, 0, Math.PI / 2);
    radd(new THREE.CylinderGeometry(0.172, 0.172, 0.09, 14), strapMat, 0.34, 2.4, -1.48, 0, 0, Math.PI / 2);
    // 侧边脱困板
    radd(rbox(0.06, 0.28, 1.2, 0.03, 2), orangeMat, 0.94, 2.03, 0.3, 0, 0, 0.12);
  }

  // ---------------- 车轮 ----------------
  const wheelRadius = 0.49;
  function makeWheel() {
    const pivot = new THREE.Group();
    const spin = new THREE.Group();
    pivot.add(spin);
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.36, 26), rubber);
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    tire.receiveShadow = true;
    spin.add(tire);
    // 胎纹（两圈细环）
    for (const sx of [-0.12, 0.12]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(wheelRadius - 0.01, 0.025, 6, 26), rubber);
      ring.rotation.y = Math.PI / 2;
      ring.position.x = sx;
      spin.add(ring);
    }
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.375, 20), rimMat);
    rim.rotation.z = Math.PI / 2;
    rim.castShadow = true;
    spin.add(rim);
    for (const side of [-1, 1]) {
      const face = new THREE.Group();
      face.position.x = side * 0.19;
      face.rotation.x = side * 0.0;
      const dark = new THREE.Mesh(new THREE.CylinderGeometry(0.235, 0.235, 0.01, 14), trim);
      dark.rotation.z = Math.PI / 2;
      face.add(dark);
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.115, 0.14), rimMat);
        spoke.position.set(side * 0.005, Math.cos(a) * 0.17, Math.sin(a) * 0.17);
        spoke.rotation.x = a;
        face.add(spoke);
      }
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.088, 0.04, 12), chrome);
      hub.rotation.z = Math.PI / 2;
      hub.position.x = side * 0.016;
      face.add(hub);
      spin.add(face);
    }
    return { pivot, spin };
  }
  const wheels = {
    FL: makeWheel(), FR: makeWheel(), RL: makeWheel(), RR: makeWheel(),
  };
  const wheelPos = {
    FL: [-0.96, wheelRadius, 1.52], FR: [0.96, wheelRadius, 1.52],
    RL: [-0.96, wheelRadius, -1.43], RR: [0.96, wheelRadius, -1.43],
  };
  for (const key of Object.keys(wheels)) {
    wheels[key].pivot.position.set(...wheelPos[key]);
    root.add(wheels[key].pivot);
  }
  // 挡泥板
  for (const sx of [-1, 1]) {
    for (const zz of [1.52, -1.43]) {
      add(rbox(0.3, 0.28, 0.08, 0.03, 2), trim, sx * 0.97, 0.62, zz + 0.56);
    }
  }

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
  const bodyState = { roll: 0, pitch: 0, bounce: 0 };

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
    const show = !on;
    if (cabinGlass.visible === show) return;
    cabinGlass.visible = show;
    roof.visible = show;
  }

  function updateVisual(dt, { speed = 0, steer = 0, accel = 0, latVel = 0, braking = 0, onRoad = true } = {}) {
    wheelSpin += (speed / wheelRadius) * dt;
    for (const key of Object.keys(wheels)) {
      wheels[key].spin.rotation.x = wheelSpin;
    }
    wheels.FL.pivot.rotation.y = steer * 0.42;
    wheels.FR.pivot.rotation.y = steer * 0.42;
    // 车身姿态：转弯侧倾 + 加速抬头 / 刹车点头
    const targetRoll = clamp(steer * 0.045 + latVel * 0.022, -0.08, 0.08);
    const targetPitch = clamp(-accel * 0.0045 + braking * 0.035, -0.045, 0.055);
    bodyState.roll = damp(bodyState.roll, targetRoll, 7, dt);
    bodyState.pitch = damp(bodyState.pitch, targetPitch, 7, dt);
    bodyGroup.rotation.z = bodyState.roll;
    bodyGroup.rotation.x = bodyState.pitch;
    bodyGroup.position.y = Math.sin(wheelSpin * 0.7) * 0.006 * clamp(Math.abs(speed) / 10, 0, 1);
    setBrake(Math.max(braking, Math.abs(brakeLevel - braking) > 0.01 ? braking : brakeLevel));
  }

  // 初始把第一盏灯与刹车状态对齐
  setLights(0);
  setBrake(0);

  return {
    root, bodyGroup, wheels, paint, spot, beams,
    updateVisual, setLights, setFlash, setBrake, setPaint, setCockpitView,
    wheelRadius,
  };
}
