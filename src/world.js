// 人工与生态内容：公路、护栏、停车港湾、路牌、村落、寺院、白塔、经幡、
// 五条观景步道，以及沿线的云杉、阔叶林、白杨、灌丛、岩石和草甸野花。

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROUTE, ROAD_HALF, BAY_CENTER, LANE_CENTER } from './route.js';
import { STOPS } from './data.js';
import { ACTIVE_LOOP, LOOP_ID } from './loops.js';
import { clamp, lerp, smoothstep, fbm2, mulberry32, TAU } from './util.js';
import {
  makeRoadTexture, makeWoodTexture, makeStoneTexture, makeSignTexture,
  makeParkingTexture, makeTrailSignTexture, makeConcreteTexture,
} from './textures.js';
import { createLandscape, LAKES, PEAKS } from './landscape.js';

const ROAD_LIFT = 0.24;
const UP = new THREE.Vector3(0, 1, 0);

// 步道形状（相对停车港湾中心：u 沿行进方向，v 朝港湾一侧）
const TRAIL_SHAPES = ACTIVE_LOOP.trails?.shapes || {};
const TRAIL_BOARDWALK = ACTIVE_LOOP.trails?.boardwalk || [];
const TRAIL_VIEWS = ACTIVE_LOOP.trails?.views || {};
// 未单独配置形状的步道使用的通用折线（两条交替）
const DEFAULT_TRAIL_SHAPES = [
  [[0, 4.6], [3, 15], [-1, 31], [3, 48], [-2, 64], [2, 82], [0, 96]],
  [[0, 4.6], [-2, 14], [2, 30], [0, 46], [-2, 60], [2, 76], [0, 89]],
];

export function createWorld(scene, renderer) {
  const land = createLandscape(scene, renderer);
  const heightAt = land.heightAt;
  const rnd = mulberry32(20260117);
  const exclusions = []; // 防止树木长进建筑、路牌、步道
  const treeExclusions = [];

  // 共享材质
  const M = {
    earth: new THREE.MeshStandardMaterial({ color: '#665f51', roughness: 1 }),
    bay: new THREE.MeshStandardMaterial({ map: makeConcreteTexture(), roughness: 0.88, metalness: 0.02, envMapIntensity: 0.8 }),
    baySkirt: new THREE.MeshStandardMaterial({ color: '#6e6a60', roughness: 1, side: THREE.DoubleSide }),
    rail: new THREE.MeshStandardMaterial({ color: '#d6dbdd', roughness: 0.38, metalness: 0.5, envMapIntensity: 1.1 }),
    postWhite: new THREE.MeshStandardMaterial({ color: '#e9e9e4', roughness: 0.6, metalness: 0.05 }),
    postRed: new THREE.MeshStandardMaterial({ color: '#c23a2e', roughness: 0.5 }),
    wood: new THREE.MeshStandardMaterial({ color: '#5c4129', roughness: 0.92 }),
    woodLight: new THREE.MeshStandardMaterial({ color: '#8a6742', roughness: 0.9 }),
    woodTex: new THREE.MeshStandardMaterial({ map: makeWoodTexture(), roughness: 0.86, envMapIntensity: 0.5 }),
    stoneTex: new THREE.MeshStandardMaterial({ map: makeStoneTexture(), roughness: 0.94 }),
    stone: new THREE.MeshStandardMaterial({ color: '#85827a', roughness: 0.95 }),
    rock: new THREE.MeshStandardMaterial({ color: '#6b6862', roughness: 1 }),
    white: new THREE.MeshStandardMaterial({ color: '#f0eadc', roughness: 0.9 }),
    warmWhite: new THREE.MeshStandardMaterial({ color: '#d8c7aa', roughness: 0.92 }),
    ochre: new THREE.MeshStandardMaterial({ color: '#b58e59', roughness: 0.92 }),
    red: new THREE.MeshStandardMaterial({ color: '#8f3d2d', roughness: 0.86 }),
    darkWood: new THREE.MeshStandardMaterial({ color: '#3c2b20', roughness: 0.9 }),
    roof: new THREE.MeshStandardMaterial({ color: '#3f454a', roughness: 0.82, envMapIntensity: 0.6 }),
    gold: new THREE.MeshStandardMaterial({ color: '#d7a13c', roughness: 0.3, metalness: 0.78, envMapIntensity: 1.4 }),
    glassDark: new THREE.MeshStandardMaterial({ color: '#1b2a31', roughness: 0.15, metalness: 0.4 }),
    yak: new THREE.MeshStandardMaterial({ color: '#2c2420', roughness: 1 }),
    yakDark: new THREE.MeshStandardMaterial({ color: '#1d1816', roughness: 1 }),
    horn: new THREE.MeshStandardMaterial({ color: '#d9d2bd', roughness: 0.7 }),
    signBack: new THREE.MeshStandardMaterial({ color: '#37423c', roughness: 0.8 }),
    bird: new THREE.MeshBasicMaterial({ color: '#1c2830', side: THREE.DoubleSide }),
  };

  // 为重复的小物件准备的变换收集器
  const railInstances = [];
  const postInstances = [];
  const delinPostInstances = [];
  const delinCapInstances = [];
  const dummy = new THREE.Object3D();
  dummy.rotation.order = 'YXZ';

  function box(w, h, d, mat, x, y, z, parent, ry = 0, rz = 0, rx = 0) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    if (parent) parent.add(m);
    return m;
  }

  // =========================================================================
  // 1. 路面、路肩
  // =========================================================================
  const roadMat = new THREE.MeshStandardMaterial({
    map: makeRoadTexture(),
    roughness: 0.86,
    metalness: 0.02,
    envMapIntensity: 0.9,
    color: 0xffffff,
  });

  // 积雪覆盖：路面朝路肩更厚、两条车道各留出两道车辙；港湾与其他平地整体覆雪；
  // 树冠按朝上的法线挂一层薄雪（实例化网格单独取法线）
  const snowOverlay = { value: 0 };
  function addSnowOverlay(mat, mode) {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uSnowCover = snowOverlay;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          varying vec3 vSnowPos;
          varying vec3 vSnowNrm;
          ${mode === 'road' ? 'varying vec2 vSnowUv;' : ''}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          ${mode === 'inst' ? `
          #ifdef USE_INSTANCING
            vSnowPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
            vSnowNrm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
          #else
            vSnowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
            vSnowNrm = normalize(mat3(modelMatrix) * objectNormal);
          #endif` : `
          vSnowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          ${mode === 'road' ? 'vSnowUv = uv;' : ''}`}`);
      let body;
      if (mode === 'road') {
        body = `
          float lat = (vSnowUv.x - 0.5) * 9.6;
          float al = abs(lat);
          float edge = smoothstep(1.1, 4.75, al);
          float tr = 0.0;
          tr = max(tr, exp(-pow((al - 1.38) / 0.34, 2.0)));
          tr = max(tr, exp(-pow((al - 3.02) / 0.34, 2.0)));
          float mask = cover * n * clamp(edge * 0.9 + (1.0 - tr) * 0.5 + 0.05, 0.0, 1.0);
          float snowAmt = smoothstep(0.15, 0.7, mask) * 0.95;`;
      } else if (mode === 'inst') {
        body = `
          float ny = clamp(vSnowNrm.y, 0.0, 1.0);
          float frost = smoothstep(0.24, 0.78, ny);
          float fn = 0.72 + 0.28 * sin(vSnowPos.x * 0.9 + vSnowPos.z * 0.7) * sin(vSnowPos.y * 1.1 + vSnowPos.x * 0.3);
          float snowAmt = clamp(cover * (frost * 0.95 + 0.12) * fn, 0.0, 0.9);`;
      } else {
        body = `float snowAmt = clamp(cover * n * 0.93, 0.0, 0.95);`;
      }
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vSnowPos;
          varying vec3 vSnowNrm;
          ${mode === 'road' ? 'varying vec2 vSnowUv;' : ''}
          uniform float uSnowCover;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          if (uSnowCover > 0.001) {
            float cover = clamp(uSnowCover, 0.0, 1.0);
            float n = 0.74 + 0.26 * sin(vSnowPos.x * 0.43 + sin(vSnowPos.z * 0.31) * 1.5) * sin(vSnowPos.z * 0.37 - vSnowPos.x * 0.17);
            vec3 snowCol = vec3(0.82, 0.865, 0.925);
            ${body}
            diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, snowAmt);
          }`);
    };
  }
  addSnowOverlay(roadMat, 'road');
  addSnowOverlay(M.bay, 'flat');
  addSnowOverlay(M.earth, 'flat');
  {
    const SEG = Math.ceil(ROUTE.L / 2.4);
    const pos = [];
    const uv = [];
    const idx = [];
    const V_TILE = 18; // 每个贴图循环对应的世界长度
    for (let i = 0; i < SEG; i++) {
      const s = (i / SEG) * ROUTE.L;
      const c = ROUTE.posAt(s, 0, ROAD_LIFT);
      const r = ROUTE.rightAt(s);
      const hw = ROAD_HALF;
      pos.push(c.x - r.x * hw, c.y, c.z - r.z * hw, c.x + r.x * hw, c.y, c.z + r.z * hw);
      const v = s / V_TILE;
      uv.push(0, v, 1, v);
      const k = i * 2;
      const kn = ((i + 1) % SEG) * 2;
      idx.push(k, k + 1, kn, k + 1, kn + 1, kn);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const road = new THREE.Mesh(g, roadMat);
    road.receiveShadow = true;
    road.frustumCulled = false;
    scene.add(road);
  }
  // 路肩（把路面边缘和地形接起来）
  {
    const SEG = Math.ceil(ROUTE.L / 3);
    for (const side of [-1, 1]) {
      const pos = [];
      const idx = [];
      for (let i = 0; i < SEG; i++) {
        const s = (i / SEG) * ROUTE.L;
        const c = ROUTE.posAt(s, 0, 0);
        const r = ROUTE.rightAt(s);
        const a = ROAD_HALF - 0.05;
        const b = 7.7;
        pos.push(
          c.x + r.x * side * a, c.y + ROAD_LIFT - 0.015, c.z + r.z * side * a,
          c.x + r.x * side * b, c.y - 0.44, c.z + r.z * side * b
        );
        const k = i * 2;
        const kn = ((i + 1) % SEG) * 2;
        if (side === 1) idx.push(k, k + 1, kn, k + 1, kn + 1, kn);
        else idx.push(k, kn, k + 1, k + 1, kn, kn + 1);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, M.earth);
      m.receiveShadow = true;
      m.frustumCulled = false;
      scene.add(m);
    }
  }

  // =========================================================================
  // 2. 停车港湾、站牌、P 牌
  // =========================================================================
  for (let i = 0; i < ROUTE.stops.length; i++) {
    const st = ROUTE.stops[i];
    const side = st.side;
    const a = -17;
    const b = 17;
    const N = 16;
    const top = [];
    const bot = [];
    const uv = [];
    const idx = [];
    const idxS = [];
    for (let k = 0; k <= N; k++) {
      const u = k / N;
      const ds = lerp(a, b, u);
      const s = st.s + ds;
      const c = ROUTE.posAt(s, 0, ROAD_LIFT + 0.016);
      const r = ROUTE.rightAt(s);
      const taper = Math.cos(((u - 0.5) * Math.PI)) ** 0.7;
      const inner = ROAD_HALF - 0.55;
      const outer = 8.3 + 3.3 * taper;
      top.push(
        c.x + r.x * side * inner, c.y, c.z + r.z * side * inner,
        c.x + r.x * side * outer, c.y, c.z + r.z * side * outer
      );
      bot.push(
        c.x + r.x * side * outer, c.y, c.z + r.z * side * outer,
        c.x + r.x * side * (outer + 0.72), c.y - 0.86, c.z + r.z * side * (outer + 0.72)
      );
      const v = k * 2.2 / 8;
      uv.push(0, v, 1.2, v);
    }
    for (let k = 0; k < N; k++) {
      const p = k * 2;
      if (side === 1) idx.push(p, p + 1, p + 2, p + 1, p + 3, p + 2);
      else idx.push(p, p + 2, p + 1, p + 1, p + 2, p + 3);
    }
    const gt = new THREE.BufferGeometry();
    gt.setAttribute('position', new THREE.Float32BufferAttribute(top, 3));
    gt.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    gt.setIndex(idx);
    gt.computeVertexNormals();
    const bayMesh = new THREE.Mesh(gt, M.bay);
    bayMesh.receiveShadow = true;
    scene.add(bayMesh);
    // 外侧裙边
    for (let k = 0; k < N; k++) {
      const p = k * 2;
      if (side === 1) idxS.push(p, p + 1, p + 2, p + 1, p + 3, p + 2);
      else idxS.push(p, p + 2, p + 1, p + 1, p + 2, p + 3);
    }
    const gs = new THREE.BufferGeometry();
    gs.setAttribute('position', new THREE.Float32BufferAttribute(bot, 3));
    gs.setIndex(idxS);
    gs.computeVertexNormals();
    scene.add(new THREE.Mesh(gs, M.baySkirt));

    // 站牌
    {
      const sLoc = st.s - 12.5;
      const c = ROUTE.posAt(sLoc, side * (BAY_CENTER + 2.5), ROAD_LIFT + 0.01);
      const tan = ROUTE.tangentAt(sLoc);
      const r = ROUTE.rightAt(sLoc);
      const normal = new THREE.Vector3(-side * r.x - tan.x * 0.9, 0, -side * r.z - tan.z * 0.9).normalize();
      const g = new THREE.Group();
      g.position.copy(c);
      g.rotation.y = Math.atan2(normal.x, normal.z);
      const boardTex = makeSignTexture(st, ROUTE);
      const bm = new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.6, metalness: 0.1, envMapIntensity: 0.8 });
      box(0.16, 3.6, 0.16, M.darkWood, -2.1, 1.55, 0, g);
      box(0.16, 3.6, 0.16, M.darkWood, 2.1, 1.55, 0, g);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 2.1), bm);
      board.position.set(0, 3.12, 0.11);
      board.castShadow = true;
      g.add(board);
      const back = new THREE.Mesh(new THREE.PlaneGeometry(5.68, 2.18), M.signBack);
      back.position.set(0, 3.12, 0.095);
      back.rotation.y = Math.PI;
      g.add(back);
      scene.add(g);
      const p = new THREE.Vector3(c.x, 0, c.z);
      exclusions.push({ x: p.x, z: p.z, r: 4.8 });
    }
    // P 牌
    {
      const sLoc = st.s + 11.5;
      const c = ROUTE.posAt(sLoc, side * (BAY_CENTER + 2.2), ROAD_LIFT + 0.01);
      const tan = ROUTE.tangentAt(sLoc);
      const normal = new THREE.Vector3(-side * tan.x * 0.5, 0, 1).normalize();
      // P 牌朝向路口的来车方向
      const nrm = new THREE.Vector3(-side * ROUTE.rightAt(sLoc).x - tan.x * 0.4, 0, -side * ROUTE.rightAt(sLoc).z - tan.z * 0.4).normalize();
      const g = new THREE.Group();
      g.position.copy(c);
      g.rotation.y = Math.atan2(nrm.x, nrm.z);
      box(0.09, 2.9, 0.09, M.postWhite, 0, 1.42, 0, g);
      const pTex = makeParkingTexture();
      const pMat = new THREE.MeshStandardMaterial({ map: pTex, roughness: 0.55, metalness: 0.1, envMapIntensity: 0.8 });
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.55, 1.55), pMat);
      sign.position.set(0, 2.65, 0.055);
      sign.castShadow = true;
      g.add(sign);
      const back = new THREE.Mesh(new THREE.PlaneGeometry(1.62, 1.62), M.signBack);
      back.position.set(0, 2.65, 0.04);
      back.rotation.y = Math.PI;
      g.add(back);
      scene.add(g);
      exclusions.push({ x: c.x, z: c.z, r: 3.0 });
    }
  }

  // =========================================================================
  // 3. 护栏、轮廓桩
  // =========================================================================
  {
    const stops = ROUTE.stops;
    const inBayGap = (s, side) => {
      for (const st of stops) {
        if (st.side !== side) continue;
        const d = Math.abs(ROUTE.signedDistance(s, st.s));
        if (d < 20.5) return true;
      }
      return false;
    };
    const railStep = 3.0;
    const railCount = Math.round(ROUTE.L / railStep);
    for (let i = 0; i < railCount; i++) {
      const sA = i * railStep;
      const sB = sA + railStep;
      const sMid = (sA + sB) / 2;
      for (const side of [-1, 1]) {
        if (inBayGap(sMid, side)) continue;
        const a = ROUTE.posAt(sA, side * 5.42, ROAD_LIFT + 0.56);
        const b = ROUTE.posAt(sB, side * 5.42, ROAD_LIFT + 0.56);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const hLen = Math.hypot(dx, dz) || 1e-4;
        const len = Math.hypot(hLen, dy);
        dummy.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
        dummy.rotation.set(-Math.asin(clamp(dy / len, -1, 1)), Math.atan2(dx, dz), 0);
        dummy.scale.set(1, 1, (len * 1.03) / 6.0);
        dummy.updateMatrix();
        railInstances.push(dummy.matrix.clone());
      }
    }
    // 立柱
    const postStep = 8.0;
    const postCount = Math.round(ROUTE.L / postStep);
    for (let i = 0; i < postCount; i++) {
      const s = i * postStep;
      for (const side of [-1, 1]) {
        if (inBayGap(s, side)) continue;
        const p = ROUTE.posAt(s, side * 5.56, ROAD_LIFT + 0.4);
        dummy.position.copy(p);
        dummy.rotation.set(0, ROUTE.yawAt(s), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        postInstances.push(dummy.matrix.clone());
      }
    }
    // 轮廓桩（红白相间的小标柱）
    const delinStep = 31.0;
    const dCount = Math.round(ROUTE.L / delinStep);
    for (let i = 0; i < dCount; i++) {
      const s = i * delinStep + 7;
      const side = i % 2 === 0 ? 1 : -1;
      if (inBayGap(s, side)) continue;
      const p = ROUTE.posAt(s, side * 6.35, ROAD_LIFT - 0.03);
      dummy.position.copy(p);
      dummy.rotation.set(0, ROUTE.yawAt(s), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      delinPostInstances.push(dummy.matrix.clone());
      dummy.position.y += 0.88;
      dummy.updateMatrix();
      delinCapInstances.push(dummy.matrix.clone());
    }
  }

  // =========================================================================
  // 4. 建筑与人文小品
  // =========================================================================
  function placeOnStop(stopIdx, u, v) {
    const st = ROUTE.stops[stopIdx];
    const x = st.pos.x + st.tan.x * u + st.right.x * v;
    const z = st.pos.z + st.tan.z * u + st.right.z * v;
    return new THREE.Vector3(x, heightAt(x, z), z);
  }

  function makeBaiHouse(scale = 1, variant = 0) {
    const g = new THREE.Group();
    const w = 7.2 + (variant % 3) * 0.8;
    const d = 6.2 + ((variant + 1) % 2) * 1.2;
    const h = 3.4 + (variant % 2) * 0.5;
    const wallMat = variant % 3 === 0 ? M.warmWhite : M.white;
    box(w + 0.3, 0.42, d + 0.3, M.stone, 0, 0.21, 0, g);
    box(w, h, d, wallMat, 0, 0.42 + h / 2, 0, g);
    // 山墙
    const angle = 0.6;
    const hs = w / 2 + 0.42;
    const rise = hs * Math.tan(angle);
    const slabLen = hs / Math.cos(angle);
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2, 0);
    shape.lineTo(w / 2, 0);
    shape.lineTo(0, rise);
    shape.lineTo(-w / 2, 0);
    for (const zz of [-d / 2 + 0.04, d / 2 - 0.04]) {
      const gable = new THREE.Mesh(new THREE.ShapeGeometry(shape), wallMat);
      gable.position.set(0, h + 0.42, zz);
      if (zz < 0) gable.rotation.y = Math.PI;
      gable.castShadow = true;
      g.add(gable);
    }
    // 坡屋顶
    box(slabLen, 0.15, d + 0.95, M.roof, -hs / 2, h + 0.42 + rise / 2, 0, g, 0, angle, 0);
    box(slabLen, 0.15, d + 0.95, M.roof, hs / 2, h + 0.42 + rise / 2, 0, g, 0, -angle, 0);
    box(0.22, 0.16, d + 1.04, M.darkWood, 0, h + 0.42 + rise + 0.01, 0, g);
    // 门与窗
    box(1.0, 1.9, 0.1, M.darkWood, 0, 0.42 + 0.95, d / 2 + 0.04, g);
    const winMat = M.glassDark;
    for (const wx of [-w * 0.3, w * 0.3]) {
      box(0.95, 1.05, 0.08, winMat, wx, 0.42 + h * 0.58, d / 2 + 0.045, g);
      box(1.12, 0.1, 0.12, M.darkWood, wx, 0.42 + h * 0.58 + 0.6, d / 2 + 0.05, g);
      box(1.12, 0.1, 0.12, M.darkWood, wx, 0.42 + h * 0.58 - 0.6, d / 2 + 0.05, g);
    }
    // 侧面窗
    for (const sx of [-w / 2 - 0.04, w / 2 + 0.04]) {
      const wd = box(0.08, 1.0, 1.15, winMat, sx, 0.42 + h * 0.58, 0, g);
      wd.castShadow = false;
    }
    // 檐下红灯笼 / 照壁色块
    box(w * 0.55, 0.5, 0.08, new THREE.MeshStandardMaterial({ color: '#c7b9a1', roughness: 0.9 }), 0, h * 0.86, d / 2 + 0.05, g);
    g.scale.setScalar(scale);
    return g;
  }

  function makeTibetanHouse(scale = 1, variant = 0, gold = false) {
    const g = new THREE.Group();
    const w = 6.4 + (variant % 3) * 0.9;
    const d = 6.0 + ((variant + 1) % 3) * 0.7;
    const h = 4.0 + (variant % 2) * 0.8;
    const wallMat = variant % 3 === 0 ? M.warmWhite : variant % 3 === 1 ? M.white : M.ochre;
    box(w + 0.5, 0.5, d + 0.5, M.stone, 0, 0.25, 0, g);
    box(w, h, d, wallMat, 0, 0.5 + h / 2, 0, g);
    // 深色檐口
    box(w + 0.5, 0.48, d + 0.5, M.darkWood, 0, 0.5 + h + 0.18, 0, g);
    box(w + 0.2, 0.16, d + 0.2, M.stone, 0, 0.5 + h + 0.5, 0, g);
    // 白色窗框 + 深色窗
    for (let k = 0; k < 3; k++) {
      const wx = (k - 1) * w * 0.28;
      box(1.05, 1.2, 0.1, M.darkWood, wx, 0.5 + h * 0.56, d / 2 + 0.045, g);
      box(0.8, 0.86, 0.1, M.glassDark, wx, 0.5 + h * 0.56, d / 2 + 0.085, g);
      box(1.24, 0.14, 0.16, M.darkWood, wx, 0.5 + h * 0.56 + 0.7, d / 2 + 0.06, g);
    }
    box(1.05, 2.0, 0.12, M.darkWood, 0, 0.5 + 1.0, d / 2 + 0.05, g);
    box(1.25, 0.22, 0.2, M.red, 0, 0.5 + 2.08, d / 2 + 0.06, g);
    if (gold) {
      const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.66, 2.3, 4), M.gold);
      roof.rotation.y = Math.PI / 4;
      roof.scale.z = (d / w) * 1.02;
      roof.position.y = 0.5 + h + 2.0;
      roof.castShadow = true;
      g.add(roof);
      box(0.22, 0.9, 0.22, M.gold, 0, 0.5 + h + 3.6, 0, g);
    }
    g.scale.setScalar(scale);
    return g;
  }

  function addHouse(kind, stopIdx, u, v, scale, variant, faceOffset = 0, gold = false) {
    const st = ROUTE.stops[stopIdx];
    const p = placeOnStop(stopIdx, u, v);
    const house = kind === 'bai' ? makeBaiHouse(scale, variant) : makeTibetanHouse(scale, variant, gold);
    house.position.copy(p);
    const side = Math.sign(v) || 1;
    const nx = -side * st.right.x - st.tan.x * 0.35 + st.tan.x * faceOffset;
    const nz = -side * st.right.z - st.tan.z * 0.35 + st.tan.z * faceOffset;
    house.rotation.y = Math.atan2(nx, nz);
    scene.add(house);
    exclusions.push({ x: p.x, z: p.z, r: 8.2 * scale });
    return house;
  }

  const rndHouse = mulberry32(55);
  if (LOOP_ID === 'dianxi') {
  // 喜洲 · 白族院落
  for (let i = 0; i < 7; i++) {
    const u = -34 + i * 13 + (rndHouse() - 0.5) * 4;
    const v = 49 + (i % 2) * 14 + (rndHouse() - 0.5) * 5;
    addHouse('bai', 10, u, v, 0.92 + rndHouse() * 0.14, i, 0);
  }
  // 大理 · 湖边白族村落
  for (let i = 0; i < 6; i++) {
    const u = -36 + i * 14 + (rndHouse() - 0.5) * 4;
    const v = 46 + (i % 2) * 13 + (rndHouse() - 0.5) * 5;
    addHouse('bai', 9, u, v, 0.9 + rndHouse() * 0.16, i + 2, 0);
  }
  // 沙溪 · 茶马古道小村
  for (let i = 0; i < 5; i++) {
    const u = -24 + i * 14 + (rndHouse() - 0.5) * 5;
    const v = 45 + (i % 2) * 12;
    addHouse('bai', 11, u, v, 0.86 + rndHouse() * 0.15, i + 1, 0);
  }
  // 丽江 · 雪山脚下的院子
  for (let i = 0; i < 5; i++) {
    const u = -22 + i * 14;
    const v = 48 + (i % 2) * 12;
    addHouse('bai', 12, u, v, 0.9 + rndHouse() * 0.14, i + 3, 0);
  }
  // 香格里拉 · 藏式民居（寺院周围）
  for (let i = 0; i < 6; i++) {
    const u = -30 + i * 15 + (rndHouse() - 0.5) * 4;
    const v = 46 + (i % 2) * 15 + (rndHouse() - 0.5) * 4;
    addHouse('tibetan', 3, u, v, 0.9 + rndHouse() * 0.18, i, 0, i === 2);
  }
  // 纳帕海 · 湖边藏房（湖水在另一侧，房子放在右后方）
  for (let i = 0; i < 4; i++) {
    const u = -34 + i * 14;
    const v = -42 - (i % 2) * 13;
    addHouse('tibetan', 4, u, v, 0.9 + rndHouse() * 0.14, i + 1, 0, i === 0);
  }
  // 奔子栏 · 干热河谷的白墙人家
  for (let i = 0; i < 4; i++) {
    const u = -18 + i * 13;
    const v = -40 - (i % 2) * 15;
    addHouse('tibetan', 5, u, v, 0.84 + rndHouse() * 0.14, i + 2, 0, false);
  }
  // 小中甸 · 牧场小屋（木屋）
  {
    const p = placeOnStop(2, 16, -42);
    const g = new THREE.Group();
    g.position.copy(p);
    const st = ROUTE.stops[2];
    g.rotation.y = Math.atan2(-st.right.x, -st.right.z) + 0.3;
    box(4.6, 2.9, 3.6, M.woodLight, 0, 1.45, 0, g);
    box(5.1, 0.2, 4.1, M.roof, 0, 3.0, 0, g, 0, 0.22, 0);
    box(5.1, 0.2, 4.1, M.roof, 0, 3.0, 0, g, 0, -0.22, 0);
    box(0.9, 1.8, 0.1, M.darkWood, 0, 0.9, 1.84, g);
    scene.add(g);
    exclusions.push({ x: p.x, z: p.z, r: 6 });
  }
  }

  // 松赞林寺：香格里拉站右后方山坡上
  function buildMonastery(baseX, baseZ, rotY = 0.42, scale = 1, plinth = 0, baseY = null) {
    const by = baseY == null ? heightAt(baseX, baseZ) : baseY;
    const gy = by + 1.2;
    const g = new THREE.Group();
    g.position.set(baseX, gy, baseZ);
    g.rotation.y = rotY;
    box(30, 1.8 + plinth, 24, M.stone, 0, 0.3 - plinth / 2, 0, g);
    // 主殿：红墙 + 白墙基座 + 金顶
    box(13.5, 3.0, 11.5, M.white, 0, 2.7, 0, g);
    box(12.2, 6.6, 10.2, M.red, 0, 7.5, 0, g);
    box(13.0, 0.5, 11.0, M.darkWood, 0, 10.92, 0, g);
    const roof1 = new THREE.Mesh(new THREE.ConeGeometry(9.8, 3.4, 4), M.gold);
    roof1.rotation.y = Math.PI / 4;
    roof1.scale.z = 0.8;
    roof1.position.y = 12.8;
    roof1.castShadow = true;
    g.add(roof1);
    const roof2 = new THREE.Mesh(new THREE.ConeGeometry(5.2, 2.7, 4), M.gold);
    roof2.rotation.y = Math.PI / 4;
    roof2.scale.z = 0.82;
    roof2.position.y = 15.4;
    roof2.castShadow = true;
    g.add(roof2);
    box(0.3, 1.3, 0.3, M.gold, 0, 17.3, 0, g);
    // 金顶宝瓶
    const bottle = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), M.gold);
    bottle.position.y = 18.0;
    g.add(bottle);
    // 主殿正门与窗
    box(3.4, 4.6, 0.2, M.darkWood, 0, 4.6, 5.14, g);
    box(4.0, 0.4, 0.28, M.gold, 0, 7.0, 5.16, g);
    // 僧舍（白墙、平顶、窗带）
    const wings = [
      [-11.2, 0, 7.8, 6.6, 6.2], [11.2, 0, 7.8, 6.6, 6.2],
      [-9.5, -8.4, 7.2, 5.6, 5.2], [9.5, -8.4, 7.2, 5.6, 5.2],
      [0, -9.4, 8.4, 5.8, 5.4],
    ];
    wings.forEach((w, i) => {
      const [wx, wz, ww, wd, wh] = w;
      box(ww, wh, wd, i % 2 ? M.white : M.warmWhite, wx, 1.4 + wh / 2, wz, g);
      box(ww + 0.5, 0.45, wd + 0.5, M.darkWood, wx, 1.4 + wh + 0.2, wz, g);
      box(ww + 0.2, 0.18, wd + 0.2, M.stone, wx, 1.4 + wh + 0.5, wz, g);
      // 正面窗
      const rows = Math.floor(ww / 2.1);
      for (let k = 0; k < rows; k++) {
        const px = wx - ww / 2 + 1.25 + k * 2.05;
        box(0.85, 1.0, 0.14, M.glassDark, px, 1.4 + wh * 0.58, wz + wd / 2 + 0.06, g);
        box(1.05, 0.14, 0.2, M.darkWood, px, 1.4 + wh * 0.58 + 0.62, wz + wd / 2 + 0.07, g);
      }
    });
    // 金顶小亭
    const cap = new THREE.Mesh(new THREE.ConeGeometry(2.1, 2.0, 4), M.gold);
    cap.rotation.y = Math.PI / 4;
    cap.position.set(-9.5, 1.4 + 5.2 + 1.5, -8.4);
    cap.castShadow = true;
    g.add(cap);
    g.scale.setScalar(scale);
    scene.add(g);
    exclusions.push({ x: baseX, z: baseZ, r: 25 * scale });
    treeExclusions.push({ x: baseX, z: baseZ, r: 26 * scale });
    return g;
  }
  if (LOOP_ID === 'dianxi') {
    const st = ROUTE.stops[3];
    buildMonastery(st.pos.x - 66, st.pos.z - 48, 0.42, 1, 0);
  }

  // 白塔
  function makeStupa(scale = 1) {
    const g = new THREE.Group();
    const cream = M.white;
    box(3.6, 0.5, 3.6, cream, 0, 0.25, 0, g);
    box(2.9, 0.46, 2.9, cream, 0, 0.73, 0, g);
    box(2.25, 0.52, 2.25, cream, 0, 1.22, 0, g);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1.06, 16, 12), cream);
    dome.scale.set(1, 0.98, 1);
    dome.position.y = 2.02;
    dome.castShadow = true;
    g.add(dome);
    box(0.92, 0.62, 0.92, cream, 0, 3.02, 0, g);
    const spire = new THREE.Mesh(new THREE.ConeGeometry(0.34, 2.35, 8), M.gold);
    spire.position.y = 4.46;
    spire.castShadow = true;
    g.add(spire);
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), M.gold);
    top.position.y = 5.72;
    g.add(top);
    g.scale.setScalar(scale);
    return g;
  }
  function addStupa(x, z, scale = 1, yBase = null) {
    const s = makeStupa(scale);
    s.position.set(x, yBase == null ? heightAt(x, z) - 0.05 : yBase, z);
    scene.add(s);
    exclusions.push({ x, z, r: 3.4 * scale });
    treeExclusions.push({ x, z, r: 4 * scale });
    return s;
  }
  // 雾浓顶：三座白塔沿路排开
  if (LOOP_ID === 'dianxi') {
    for (let i = 0; i < 3; i++) {
      const u = -12 + i * 12;
      const p = placeOnStop(8, u, 19.5 + (i === 1 ? 1.5 : 0));
      addStupa(p.x, p.z, 1.08 + (i === 1 ? 0.14 : 0), p.y - 0.05);
    }
    // 纳帕海停车港湾外侧的白塔
    const p = placeOnStop(4, 18, -19);
    addStupa(p.x, p.z, 0.92, p.y - 0.05);
  }

  // 经幡
  const FLAG_COLORS = ['#2e6fd6', '#f1efe8', '#d6453c', '#3fa05e', '#f0c43d'].map((c) => new THREE.Color(c));
  function addPrayerFlags(p1, p2, sag = 0.8, count = 18, flagSize = 0.5, addPoles = true) {
    const g = new THREE.Group();
    const a = p1.clone();
    const b = p2.clone();
    if (addPoles) {
      const poleH = 2.2;
      for (const p of [a, b]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, poleH, 6), M.wood);
        pole.position.set(p.x, p.y + poleH / 2 - 0.15, p.z);
        pole.castShadow = true;
        g.add(pole);
      }
    }
    const N = count;
    const pos = [];
    const col = [];
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    dir.normalize();
    const side = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
    for (let i = 0; i < N; i++) {
      const t = (i + 0.5) / N;
      const c = new THREE.Vector3().lerpVectors(a, b, t);
      c.y -= sag * 4 * t * (1 - t) + (i % 2 ? 0.1 : 0);
      const w = len / N * 0.62;
      const h = flagSize * (0.85 + ((i * 37) % 5) * 0.045);
      const flutter = (i % 2 ? 1 : -1) * 0.09;
      const color = FLAG_COLORS[i % FLAG_COLORS.length];
      // 每面旗两个三角，稍微侧转，看起来像被风掀起
      const pA = c.clone().addScaledVector(side, -w / 2).addScaledVector(dir, -0.02);
      const pB = c.clone().addScaledVector(side, w / 2).addScaledVector(dir, -0.02);
      const pC = c.clone().addScaledVector(side, w / 2).addScaledVector(dir, flutter).add(new THREE.Vector3(0, -h, 0));
      const pD = c.clone().addScaledVector(side, -w / 2).addScaledVector(dir, flutter).add(new THREE.Vector3(0, -h, 0));
      for (const p of [pA, pB, pC, pA, pC, pD]) {
        pos.push(p.x, p.y, p.z);
        col.push(color.r, color.g, color.b);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85, metalness: 0.0 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = false;
    g.add(mesh);
    scene.add(g);
    return g;
  }
  // 雾浓顶白塔之间的经幡
  if (LOOP_ID === 'dianxi') {
    const a = placeOnStop(8, -12, 19.5);
    const b = placeOnStop(8, 12, 19.5);
    a.y += 8.0;
    b.y += 8.0;
    addPrayerFlags(a, b, 1.4, 40, 0.62, false);
  }

  // 牦牛
  const animals = [];
  function makeYak(scale = 1) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.62, 1.25, 5, 10), M.yak);
    body.rotation.x = Math.PI / 2;
    body.position.y = 1.28;
    body.castShadow = true;
    g.add(body);
    const fur = new THREE.Mesh(new THREE.SphereGeometry(0.7, 10, 8), M.yakDark);
    fur.scale.set(0.92, 0.78, 1.5);
    fur.position.y = 1.02;
    fur.castShadow = true;
    g.add(fur);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.4, 10, 8), M.yak);
    head.scale.set(0.9, 0.95, 1.1);
    head.position.set(0, 1.5, 1.2);
    head.castShadow = true;
    g.add(head);
    for (const sx of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.72, 6), M.horn);
      horn.position.set(sx * 0.34, 1.92, 1.2);
      horn.rotation.z = -sx * 0.85;
      g.add(horn);
      for (const sz of [-0.62, 0.62]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.075, 1.05, 6), M.yakDark);
        leg.position.set(sx * 0.38, 0.52, sz);
        leg.castShadow = true;
        g.add(leg);
      }
    }
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.1, 0.8, 5), M.yakDark);
    tail.position.set(0, 1.08, -1.35);
    tail.rotation.x = -0.5;
    g.add(tail);
    g.scale.setScalar(scale);
    return g;
  }
  if (LOOP_ID === 'dianxi') {
    const spots = [
      [2, -22, -34, 0.4, 1.15], [2, -8, -42, 1.4, 1.0], [2, 8, -37, 2.5, 1.24],
      [2, 22, -46, 0.9, 0.95], [2, 30, -28, 3.4, 1.08], [2, 5, -56, 4.2, 1.12],
      [4, -10, -36, 1.2, 1.08], [4, 14, -46, 2.6, 1.0], [4, 30, -34, 0.5, 1.12],
      [8, 34, 34, 2.0, 1.1], [8, 46, 27, 4.0, 0.98],
    ];
    for (const [stopIdx, u, v, rot, sc] of spots) {
      const p = placeOnStop(stopIdx, u, v);
      const yk = makeYak(sc);
      yk.position.copy(p);
      yk.position.y += 0.02;
      yk.rotation.y = rot;
      scene.add(yk);
      animals.push({ obj: yk, baseY: yk.position.y, phase: rnd() * 6, speed: 0.5 + rnd() * 0.5, yaw: rot });
      exclusions.push({ x: p.x, z: p.z, r: 3.5 });
    }
  } else {
    buildGenericCulture();
  }

  // 通用人文小品生成（非滇西北环线按站点的 feature / culture 字段布置）
  function bestSide(stopIdx, prefer) {
    let best = prefer;
    let bestScore = -1e9;
    for (const sgn of [prefer, -prefer]) {
      let score = 0;
      for (const [u, v] of [[0, 46], [-16, 50], [16, 50], [-28, 60], [28, 60], [0, 22]]) {
        const p = placeOnStop(stopIdx, u, sgn * v);
        for (const l of LAKES) if (land.lakeRho(l, p.x, p.z) < 1.12) score -= 60;
        if (land.riverNearest(p.x, p.z).d < 36) score -= 45;
        for (const pk of PEAKS) if (Math.hypot(p.x - pk.x, p.z - pk.z) < pk.r * 1.02) score -= 30;
      }
      if (score > bestScore) { bestScore = score; best = sgn; }
    }
    return best;
  }

  function makeTent(scale = 1, variant = 0) {
    const g = new THREE.Group();
    if (variant % 3 === 2) {
      // 人字帐篷
      const canvas = new THREE.MeshStandardMaterial({
        color: variant % 2 ? '#d9c9a4' : '#4d7a68', roughness: 0.9, side: THREE.DoubleSide,
      });
      box(3.4, 0.12, 4.0, canvas, -1.0, 1.0, 0, g, 0, 0.62, 0);
      box(3.4, 0.12, 4.0, canvas, 1.0, 1.0, 0, g, 0, -0.62, 0);
      box(2.4, 0.06, 3.6, M.darkWood, 0, 0.04, 0, g);
    } else {
      // 蒙古包 / 毡房
      const wallMat = variant % 2 ? M.warmWhite : M.white;
      const wall = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.38, 2.1, 14), wallMat);
      wall.position.y = 1.05;
      wall.castShadow = true;
      wall.receiveShadow = true;
      g.add(wall);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.78, 1.55, 14), M.white);
      roof.position.y = 2.1 + 0.775;
      roof.castShadow = true;
      g.add(roof);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(2.36, 2.4, 0.3, 14), variant % 2 ? M.red : M.ochre);
      band.position.y = 2.02;
      g.add(band);
      box(0.95, 1.55, 0.14, M.red, 0, 0.78, 2.33, g);
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), M.gold);
      knob.position.y = 3.72;
      g.add(knob);
    }
    g.scale.setScalar(scale);
    return g;
  }

  function buildGenericCulture() {
    const rng = mulberry32(20260214);
    for (let i = 0; i < STOPS.length; i++) {
      const S = STOPS[i];
      const RS = ROUTE.stops[i];
      const feats = S.feature || [];
      if (!feats.length) continue;
      const bay = RS.side;
      const buildSide = bestSide(i, -bay);
      let itemSide = S.trail ? -bay : bay;
      if (!S.trail) {
        const q = placeOnStop(i, 0, itemSide * 20);
        let blocked = land.riverNearest(q.x, q.z).d < 26;
        for (const l of LAKES) if (land.lakeRho(l, q.x, q.z) < 1.08) blocked = true;
        if (blocked) itemSide = -itemSide;
      }
      // 民居
      if (feats.includes('houses')) {
        const culture = S.culture === 'bai' ? 'bai' : 'tibetan';
        const n = 5 + ((rng() * 3) | 0);
        for (let j = 0; j < n; j++) {
          const u = -(n - 1) * 6.5 + j * 13 + (rng() - 0.5) * 4;
          const v = buildSide * (44 + (j % 2) * 12 + (rng() - 0.5) * 5);
          const gold = culture === 'tibetan' && j === (n >> 1);
          addHouse(culture, i, u, v, 0.86 + rng() * 0.16, (i + j) % 5, 0, gold);
        }
      }
      // 寺院
      if (feats.includes('monastery')) {
        const dist = feats.includes('houses') ? 78 : 66;
        const p = placeOnStop(i, -4, buildSide * dist);
        let minY = p.y;
        for (const [du, dv] of [[-14, -10], [14, -10], [-14, 10], [14, 10]]) {
          const q = placeOnStop(i, -4 + du, buildSide * dist + dv);
          minY = Math.min(minY, q.y);
        }
        const rot = Math.atan2(-buildSide * RS.right.x - RS.tan.x * 0.3, -buildSide * RS.right.z - RS.tan.z * 0.3);
        buildMonastery(p.x, p.z, rot, 0.82, 6, minY);
      }
      // 白塔
      if (feats.includes('stupa')) {
        for (let j = 0; j < 3; j++) {
          const u = -12 + j * 12;
          const p = placeOnStop(i, u, itemSide * (19.5 + (j === 1 ? 1.5 : 0)));
          addStupa(p.x, p.z, 1.0 + (j === 1 ? 0.14 : 0), p.y - 0.05);
        }
        const a = placeOnStop(i, -12, itemSide * 19.5);
        const b = placeOnStop(i, 12, itemSide * 19.5);
        a.y += 7.6;
        b.y += 7.6;
        addPrayerFlags(a, b, 1.4, 40, 0.62, false);
      } else if (feats.includes('stupa1')) {
        const p = placeOnStop(i, 16, itemSide * 19);
        addStupa(p.x, p.z, 0.92, p.y - 0.05);
      }
      // 经幡（无白塔的站点单独拉一道）
      if (feats.includes('flags') && !feats.includes('stupa')) {
        const a = placeOnStop(i, -10, itemSide * 20.5);
        const b = placeOnStop(i, 10, itemSide * 20.5);
        addPrayerFlags(a, b, 1.25, 26, 0.58, true);
      }
      // 毡房 / 帐篷
      if (feats.includes('tents')) {
        const tSide = S.trail ? -bay : bestSide(i, buildSide);
        const n = 3 + ((rng() * 3) | 0);
        for (let j = 0; j < n; j++) {
          const u = -(n - 1) * 5.5 + j * 11 + (rng() - 0.5) * 3;
          const v = tSide * (25 + (j % 2) * 8 + rng() * 3);
          const p = placeOnStop(i, u, v);
          if (isExcluded(p.x, p.z, exclusions, 2.4)) continue;
          let bad = false;
          for (const l of LAKES) if (land.lakeRho(l, p.x, p.z) < 1.06) { bad = true; break; }
          if (bad || land.riverNearest(p.x, p.z).d < 22) continue;
          const tent = makeTent(0.9 + rng() * 0.22, j + i);
          tent.position.copy(p);
          tent.rotation.y = rng() * TAU;
          scene.add(tent);
          exclusions.push({ x: p.x, z: p.z, r: 4.4 });
        }
      }
      // 牦牛
      if (feats.includes('yak')) {
        let placed = 0;
        let tries = 0;
        while (placed < 6 && tries++ < 60) {
          const sgn = S.trail ? -bay : (rng() < 0.5 ? 1 : -1);
          const u = (rng() - 0.5) * 68;
          const v = sgn * (20 + rng() * 18);
          const p = placeOnStop(i, u, v);
          if (isExcluded(p.x, p.z, exclusions, 2.4)) continue;
          let bad = false;
          for (const l of LAKES) if (land.lakeRho(l, p.x, p.z) < 1.05) { bad = true; break; }
          if (bad || land.riverNearest(p.x, p.z).d < 24) continue;
          const yk = makeYak(0.95 + rng() * 0.25);
          yk.position.copy(p);
          yk.position.y += 0.02;
          yk.rotation.y = rng() * TAU;
          scene.add(yk);
          animals.push({ obj: yk, baseY: yk.position.y, phase: rng() * 6, speed: 0.5 + rng() * 0.5, yaw: yk.rotation.y });
          exclusions.push({ x: p.x, z: p.z, r: 3.2 });
          placed++;
        }
      }
    }
  }

  // =========================================================================
  // 5. 观景步道
  // =========================================================================
  const trails = new Array(ROUTE.stops.length).fill(null);
  const trailRailPosts = [];
  const trailRailBeams = [];
  const trailObjects = new THREE.Group();
  scene.add(trailObjects);

  function frameVec(x, z, y = 0) {
    return new THREE.Vector3(x, y, z);
  }

  function buildTrail(stopIdx) {
    const st = ROUTE.stops[stopIdx];
    const side = st.side;
    const sideVec = new THREE.Vector3(st.right.x * side, 0, st.right.z * side);
    const fwdVec = st.tan.clone();
    const bay = ROUTE.posAt(st.s, side * BAY_CENTER, 0);
    const shape = TRAIL_SHAPES[stopIdx] || DEFAULT_TRAIL_SHAPES[stopIdx % DEFAULT_TRAIL_SHAPES.length];
    const ctrl = shape.map(([u, v]) => bay.clone().addScaledVector(fwdVec, u).addScaledVector(sideVec, v));
    const curve = new THREE.CatmullRomCurve3(ctrl, false, 'centripetal');
    const SN = 150;
    const rawPts = [];
    for (let i = 0; i <= SN; i++) {
      const p = curve.getPointAt(i / SN);
      let y = land.meshHeightAt(p.x, p.z) + 0.26;
      // 湖上栈道：贴到湖面以上；峡谷步道：低于河岸但不落水
      for (const l of LAKES) {
        if (land.lakeRho(l, p.x, p.z) < 1.1) y = Math.max(y, l.level + 0.58);
      }
      const rv = land.riverNearest(p.x, p.z);
      if (LOOP_ID === 'dianxi' && stopIdx === 1) {
        if (rv.d < 30) y = Math.min(y, rv.y + 0.9 + rv.d * 0.08);
      } else if (rv.d < 14) {
        y = Math.min(y, rv.y + 0.9 + rv.d * 0.08);
      }
      rawPts.push(new THREE.Vector3(p.x, y, p.z));
    }
    // 高度平滑，避免每一步都像台阶一样抖动
    const ys = rawPts.map((p) => p.y);
    for (let pass = 0; pass < 9; pass++) {
      const out = ys.slice();
      for (let i = 1; i < ys.length - 1; i++) out[i] = (ys[i - 1] + ys[i] * 2 + ys[i + 1]) / 4;
      for (let i = 0; i < ys.length; i++) ys[i] = out[i];
    }
    // 起点接到停车港湾路面
    const bayY = bay.y + ROAD_LIFT + 0.12;
    for (let i = 0; i < rawPts.length; i++) {
      rawPts[i].y = Math.max(ys[i], lerp(bayY, ys[i], smoothstep(0, 0.08, i / SN)));
    }
    // 弧长表
    const arc = [0];
    for (let i = 1; i <= SN; i++) arc.push(arc[i - 1] + rawPts[i].distanceTo(rawPts[i - 1]));
    const totalLen = arc[SN];

    const sampleAt = (t) => {
      const tt = clamp(t, 0, 1);
      const target = tt * totalLen;
      let lo = 0;
      let hi = SN;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (arc[mid] <= target) lo = mid; else hi = mid;
      }
      const f = (target - arc[lo]) / Math.max(1e-6, arc[hi] - arc[lo]);
      const p = new THREE.Vector3().lerpVectors(rawPts[lo], rawPts[hi], f);
      const tan = new THREE.Vector3().subVectors(rawPts[hi], rawPts[lo]);
      tan.y = 0;
      tan.normalize();
      return { p, tan };
    };

    const boardwalk = TRAIL_BOARDWALK.includes(stopIdx);
    const mat = boardwalk ? M.woodTex : M.stoneTex;
    const TW = 1.3; // 半宽
    const pos = [];
    const uv = [];
    const idx = [];
    const skirtPos = [];
    const skirtIdx = [];
    for (let i = 0; i <= SN; i++) {
      const p = rawPts[i];
      const a = rawPts[Math.max(0, i - 1)];
      const b = rawPts[Math.min(SN, i + 1)];
      let tx = b.x - a.x;
      let tz = b.z - a.z;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      const rx = -tz;
      const rz = tx;
      const topY = p.y + 0.06;
      pos.push(p.x - rx * TW, topY, p.z - rz * TW, p.x + rx * TW, topY, p.z + rz * TW);
      const v = arc[i] / 4.4;
      uv.push(0, v, 1, v);
      // 侧裙
      skirtPos.push(
        p.x - rx * TW, topY, p.z - rz * TW, p.x - rx * TW, topY - 0.55, p.z - rz * TW,
        p.x + rx * TW, topY, p.z + rz * TW, p.x + rx * TW, topY - 0.55, p.z + rz * TW
      );
      if (i < SN) {
        const k = i * 2;
        idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
        const sk = i * 4;
        skirtIdx.push(sk, sk + 1, sk + 4, sk + 1, sk + 5, sk + 4, sk + 2, sk + 6, sk + 3, sk + 3, sk + 6, sk + 7);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    trailObjects.add(mesh);
    const gs = new THREE.BufferGeometry();
    gs.setAttribute('position', new THREE.Float32BufferAttribute(skirtPos, 3));
    gs.setIndex(skirtIdx);
    gs.computeVertexNormals();
    trailObjects.add(new THREE.Mesh(gs, M.wood));

    // 栏杆
    const railOffset = 3.8;
    const nPosts = Math.max(2, Math.floor(totalLen / railOffset));
    for (let i = 0; i <= nPosts; i++) {
      const t = clamp(i / nPosts, 0.03, 1);
      const { p, tan } = sampleAt(t);
      const rx = -tan.z;
      const rz = tan.x;
      for (const sgn of [-1, 1]) {
        const px = p.x + rx * (TW - 0.08) * sgn;
        const pz = p.z + rz * (TW - 0.08) * sgn;
        const top = p.y + 1.02;
        const bot = p.y - 0.62;
        dummy.position.set(px, (top + bot) / 2, pz);
        dummy.rotation.set(0, Math.atan2(tan.x, tan.z), 0);
        dummy.scale.set(1, top - bot, 1);
        dummy.updateMatrix();
        trailRailPosts.push(dummy.matrix.clone());
        if (i < nPosts) {
          const t2 = clamp((i + 1) / nPosts, 0.03, 1);
          const { p: p2, tan: tan2 } = sampleAt(t2);
          const rx2 = -tan2.z;
          const rz2 = tan2.x;
          const qx = p2.x + rx2 * (TW - 0.08) * sgn;
          const qz = p2.z + rz2 * (TW - 0.08) * sgn;
          const y1 = p.y + 0.84;
          const y2 = p2.y + 0.84;
          const len = Math.hypot(qx - px, qz - pz, y2 - y1);
          const mid = new THREE.Vector3((px + qx) / 2, (y1 + y2) / 2, (pz + qz) / 2);
          dummy.position.copy(mid);
          dummy.rotation.set(-Math.asin(clamp((y2 - y1) / len, -1, 1)), Math.atan2(qx - px, qz - pz), 0);
          dummy.scale.set(1, 1, len);
          dummy.updateMatrix();
          trailRailBeams.push(dummy.matrix.clone());
          dummy.rotation.set(0, 0, 0);
        }
      }
    }

    // 终点平台
    const endSample = sampleAt(1);
    const endTan = endSample.tan.clone();
    const endPerp = new THREE.Vector3(-endTan.z, 0, endTan.x);
    const endP = endSample.p.clone();
    const deckCenter = endP.clone().addScaledVector(endTan, -1.15);
    const deckY = endP.y + 0.14;
    const deck = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.22, 5.4), M.woodTex);
    deck.position.set(deckCenter.x, deckY, deckCenter.z);
    deck.rotation.y = Math.atan2(endTan.x, endTan.z);
    deck.castShadow = true;
    deck.receiveShadow = true;
    trailObjects.add(deck);
    // 平台三面栏杆
    const halfW = 2.55;
    const halfD = 2.65;
    const corners = [
      deckCenter.clone().addScaledVector(endTan, -halfD).addScaledVector(endPerp, -halfW),
      deckCenter.clone().addScaledVector(endTan, halfD).addScaledVector(endPerp, -halfW),
      deckCenter.clone().addScaledVector(endTan, halfD).addScaledVector(endPerp, halfW),
      deckCenter.clone().addScaledVector(endTan, -halfD).addScaledVector(endPerp, halfW),
    ];
    // 入口在 -endTan 一侧，栏杆围另外三边（左右两侧 + 正前方）
    const railPairs = [[0, 1], [1, 2], [2, 3]];
    for (const [ia, ib] of railPairs) {
      const a = corners[ia];
      const b = corners[ib];
      for (let k = 0; k <= 2; k++) {
        const p = new THREE.Vector3().lerpVectors(a, b, k / 2);
        dummy.position.set(p.x, deckY + 0.5, p.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1.15, 1);
        dummy.updateMatrix();
        trailRailPosts.push(dummy.matrix.clone());
      }
      const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
      const len = a.distanceTo(b);
      dummy.position.set(mid.x, deckY + 0.92, mid.z);
      dummy.rotation.set(0, Math.atan2(b.x - a.x, b.z - a.z), 0);
      dummy.scale.set(1, 1, len);
      dummy.updateMatrix();
      trailRailBeams.push(dummy.matrix.clone());
      dummy.rotation.set(0, 0, 0);
    }

    // 步道起点木牌
    {
      const signPos = bay.clone().addScaledVector(sideVec, 3.3).addScaledVector(fwdVec, 3.3);
      signPos.y = bay.y + ROAD_LIFT + 0.02;
      const normal = new THREE.Vector3(-sideVec.x - fwdVec.x * 0.5, 0, -sideVec.z - fwdVec.z * 0.5).normalize();
      const sg = new THREE.Group();
      sg.position.copy(signPos);
      sg.rotation.y = Math.atan2(normal.x, normal.z);
      box(0.12, 2.3, 0.12, M.darkWood, -1.35, 1.1, 0, sg);
      box(0.12, 2.3, 0.12, M.darkWood, 1.35, 1.1, 0, sg);
      const tmat = new THREE.MeshStandardMaterial({ map: makeTrailSignTexture(st), roughness: 0.75 });
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.33), tmat);
      pl.position.set(0, 2.0, 0.075);
      pl.castShadow = true;
      sg.add(pl);
      box(3.3, 1.42, 0.09, M.darkWood, 0, 2.0, 0.01, sg);
      trailObjects.add(sg);
      exclusions.push({ x: signPos.x, z: signPos.z, r: 3.5 });
    }

    // 记录视图目标（各站地标）
    const vdef = TRAIL_VIEWS[stopIdx];
    let viewTarget;
    if (vdef && vdef.peak) {
      viewTarget = new THREE.Vector3(vdef.peak[0], peakTopY(vdef.peak[0], vdef.peak[1]) * (vdef.f ?? 0.92), vdef.peak[1]);
    } else if (vdef && vdef.point) {
      viewTarget = new THREE.Vector3(vdef.point[0], vdef.point[1], vdef.point[2]);
    } else {
      viewTarget = endP.clone().addScaledVector(endTan, 60);
      viewTarget.y = endP.y + 4;
    }
    const viewCam = endP.clone().addScaledVector(endTan, 0.95);
    viewCam.y = deckY + 1.66;

    const fset = STOPS[stopIdx].feature || [];
    const addBoulders = () => {
      for (let i = 0; i < 4; i++) {
        const b = new THREE.Mesh(new THREE.DodecahedronGeometry(0.8 + rnd() * 0.9, 0), M.rock);
        b.position.copy(deckCenter).addScaledVector(endTan, -1.4 + i * 0.9).addScaledVector(endPerp, (i % 2 ? 1 : -1) * (halfW + 0.8 + rnd() * 0.9));
        b.position.y = deckY - 0.3 + rnd() * 0.3;
        b.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
        b.castShadow = true;
        trailObjects.add(b);
      }
      const boulder = new THREE.Mesh(new THREE.DodecahedronGeometry(1.7, 0), M.rock);
      boulder.position.copy(endP).addScaledVector(endTan, 3.9).addScaledVector(endPerp, -3.3);
      boulder.position.y = endP.y - 0.85;
      boulder.rotation.set(0.4, 0.8, 0.2);
      boulder.castShadow = true;
      trailObjects.add(boulder);
    };
    const addBirdHut = () => {
      // 观鸟 / 观湖木屋
      const hut = new THREE.Group();
      hut.position.set(deckCenter.x, deckY + 0.11, deckCenter.z);
      hut.rotation.y = Math.atan2(endTan.x, endTan.z);
      for (const [hx, hz] of [[-2.2, -1.2], [2.2, -1.2], [-2.2, 1.4], [2.2, 1.4]]) {
        box(0.16, 2.7, 0.16, M.wood, hx, 1.35, hz, hut);
      }
      box(5.0, 0.12, 0.18, M.wood, 0, 2.72, -1.2, hut);
      box(5.0, 0.12, 0.18, M.wood, 0, 2.72, 1.4, hut);
      box(5.5, 0.13, 2.5, M.roof, -1.15, 3.2, 0.1, hut, 0, 0.42, 0);
      box(5.5, 0.13, 2.5, M.roof, 1.15, 3.2, 0.1, hut, 0, -0.42, 0);
      box(4.6, 0.5, 0.12, M.woodLight, 0, 1.05, -1.36, hut);
      box(4.6, 0.12, 0.5, M.woodLight, 0, 0.76, -1.22, hut);
      trailObjects.add(hut);
    };

    if (LOOP_ID === 'dianxi') {
      // 个性化的终点装置与经幡（滇西北环线保持手工布置）
      if (stopIdx === 0) {
        addPrayerFlags(
          deckCenter.clone().addScaledVector(endPerp, -halfW + 0.2).setY(deckY + 2.35),
          deckCenter.clone().addScaledVector(endPerp, halfW - 0.2).setY(deckY + 2.35),
          0.55, 22, 0.5, true
        );
        const cairn = new THREE.Group();
        const c1 = new THREE.Mesh(new THREE.SphereGeometry(0.62, 8, 6), M.rock);
        c1.scale.set(1, 0.55, 1); c1.position.y = 0.3; cairn.add(c1);
        const c2 = new THREE.Mesh(new THREE.SphereGeometry(0.43, 8, 6), M.rock);
        c2.scale.set(1, 0.6, 1); c2.position.y = 0.74; c2.position.x = 0.05; cairn.add(c2);
        const c3 = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), M.rock);
        c3.scale.set(1, 0.7, 1); c3.position.y = 1.06; c3.position.x = -0.02; cairn.add(c3);
        const cp = deckCenter.clone().addScaledVector(endTan, 0.9).addScaledVector(endPerp, halfW - 0.55);
        cairn.position.set(cp.x, deckY + 0.11, cp.z);
        trailObjects.add(cairn);
      }
      if (stopIdx === 1) addBoulders();
      if (stopIdx === 4) addBirdHut();
      if (stopIdx === 6) {
        addPrayerFlags(
          deckCenter.clone().addScaledVector(endPerp, -halfW + 0.25).setY(deckY + 2.45),
          deckCenter.clone().addScaledVector(endPerp, halfW - 0.25).setY(deckY + 2.45),
          0.6, 24, 0.52, true
        );
        addPrayerFlags(
          deckCenter.clone().addScaledVector(endTan, halfD - 0.2).addScaledVector(endPerp, -halfW + 0.2).setY(deckY + 2.2),
          deckCenter.clone().addScaledVector(endTan, -halfD + 0.6).addScaledVector(endPerp, halfW - 0.1).setY(deckY + 2.6),
          0.45, 22, 0.48, true
        );
        const sp = deckCenter.clone().addScaledVector(endTan, 0.9).addScaledVector(endPerp, halfW - 0.55);
        addStupa(sp.x, sp.z, 0.46, deckY + 0.11);
      }
      if (stopIdx === 7) {
        const sp = deckCenter.clone().addScaledVector(endTan, 0.6).addScaledVector(endPerp, halfW - 0.35);
        addStupa(sp.x, sp.z, 0.72, deckY + 0.11);
        addPrayerFlags(
          deckCenter.clone().addScaledVector(endTan, -halfD + 0.3).addScaledVector(endPerp, -halfW + 0.25).setY(deckY + 2.25),
          deckCenter.clone().addScaledVector(endTan, halfD - 0.4).addScaledVector(endPerp, halfW - 0.25).setY(deckY + 2.55),
          0.6, 26, 0.5, true
        );
      }
    } else {
      const lakeAt = LAKES.find((l) => land.lakeRho(l, viewTarget.x, viewTarget.z) < 1.3);
      const riverAt = !lakeAt && land.riverNearest(viewTarget.x, viewTarget.z).d < 50;
      if (vdef && vdef.peak) {
        // 雪峰观景台：经幡 + 白塔（或玛尼堆）
        addPrayerFlags(
          deckCenter.clone().addScaledVector(endPerp, -halfW + 0.2).setY(deckY + 2.35),
          deckCenter.clone().addScaledVector(endPerp, halfW - 0.2).setY(deckY + 2.35),
          0.55, 22, 0.5, true
        );
        const cp = deckCenter.clone().addScaledVector(endTan, 0.75).addScaledVector(endPerp, halfW - 0.5);
        const wantStupa = fset.includes('stupa') || fset.includes('stupa1') || fset.includes('monastery');
        if (wantStupa) {
          addStupa(cp.x, cp.z, 0.6, deckY + 0.11);
        } else {
          const cairn = new THREE.Group();
          const c1 = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), M.rock);
          c1.scale.set(1, 0.55, 1); c1.position.y = 0.28; cairn.add(c1);
          const c2 = new THREE.Mesh(new THREE.SphereGeometry(0.38, 8, 6), M.rock);
          c2.scale.set(1, 0.6, 1); c2.position.y = 0.68; c2.position.x = 0.04; cairn.add(c2);
          const c3 = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 6), M.rock);
          c3.scale.set(1, 0.7, 1); c3.position.y = 0.96; c3.position.x = -0.02; cairn.add(c3);
          cairn.position.set(cp.x, deckY + 0.11, cp.z);
          trailObjects.add(cairn);
        }
      } else if (lakeAt) {
        addBirdHut();
      } else if (riverAt) {
        addBoulders();
      }
    }

    // 排除带：步道两侧不长树
    for (let i = 0; i <= 20; i++) {
      const { p } = sampleAt(i / 20);
      exclusions.push({ x: p.x, z: p.z, r: 4.2 });
    }
    exclusions.push({ x: deckCenter.x, z: deckCenter.z, r: 5.2 });
    // 观景通廊：终点到地标之间不种高树
    {
      const dir = new THREE.Vector3().subVectors(viewTarget, endP);
      dir.y = 0;
      const dLen = dir.length();
      dir.normalize();
      for (let d = 6; d <= Math.min(155, dLen - 4); d += 8) {
        treeExclusions.push({ x: endP.x + dir.x * d, z: endP.z + dir.z * d, r: 11.5 });
      }
    }

    const arcMeters = st.trailMeters;
    return {
      stopIdx,
      style: boardwalk ? 'wood' : 'stone',
      totalLen,
      points: rawPts,
      arc,
      sampleAt,
      bay,
      endP,
      deckCenter,
      deckY,
      endTan,
      endPerp,
      viewCam,
      viewTarget,
      trailMeters: arcMeters,
      vMetersPerUnit: arcMeters / totalLen,
    };
  }

  function peakTopY(x, z) {
    // 取该坐标处附近的雪峰峰顶高度
    let best = null;
    let bd = 1e9;
    for (const pk of PEAKS) {
      const d = Math.hypot(pk.x - x, pk.z - z);
      if (d < bd) { bd = d; best = pk; }
    }
    return best ? heightAt(best.x, best.z) + best.h * 0.92 : 300;
  }

  for (const st of ROUTE.stops) {
    if (st.trail) trails[st.index] = buildTrail(st.index);
  }

  // =========================================================================
  // 6. 实例化：护栏、步道栏杆
  // =========================================================================
  function makeInstanced(geo, mat, matrices, opts = {}) {
    if (!matrices.length) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = opts.cast !== false;
    mesh.receiveShadow = opts.receive !== false;
    if (opts.noCull) mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  }
  makeInstanced(new THREE.BoxGeometry(0.075, 0.3, 6.02), M.rail, railInstances, { noCull: false });
  makeInstanced(new THREE.BoxGeometry(0.14, 0.98, 0.14), M.postWhite, postInstances);
  makeInstanced(new THREE.BoxGeometry(0.13, 0.92, 0.13), M.postWhite, delinPostInstances);
  makeInstanced(new THREE.BoxGeometry(0.17, 0.14, 0.17), M.postRed, delinCapInstances);
  makeInstanced(new THREE.CylinderGeometry(0.062, 0.075, 1, 6), M.wood, trailRailPosts);
  makeInstanced(new THREE.BoxGeometry(0.075, 0.085, 1), M.woodLight, trailRailBeams);

  // =========================================================================
  // 7. 植被
  // =========================================================================
  const FOREST_MIX = {
    conifer: { conifer: 0.86, broadleaf: 0.09, poplar: 0.05 },
    mixed: { conifer: 0.46, broadleaf: 0.44, poplar: 0.1 },
    meadow: { conifer: 0.14, broadleaf: 0.36, poplar: 0.5 },
    poplar: { conifer: 0.14, broadleaf: 0.26, poplar: 0.6 },
    dry: { conifer: 0.06, broadleaf: 0.48, poplar: 0.46 },
    broadleaf: { conifer: 0.12, broadleaf: 0.7, poplar: 0.18 },
  };

  function pickSpecies(species) {
    let total = 0;
    const ws = STOPS.map((s) => {
      const w = s.tree * (FOREST_MIX[s.forest]?.[species] ?? 0.3);
      total += w;
      return w;
    });
    let r = rnd() * total;
    for (let i = 0; i < ws.length; i++) {
      r -= ws[i];
      if (r <= 0) return i;
    }
    return 0;
  }

  function isExcluded(x, z, list, extra = 0) {
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      const dx = x - e.x;
      const dz = z - e.z;
      const rr = e.r + extra;
      if (dx * dx + dz * dz < rr * rr) return true;
    }
    return false;
  }

  function validTreeSpot(stopIdx, latMin, latMax) {
    const st = STOPS[stopIdx];
    const s = ROUTE.stops[stopIdx].s + (rnd() - 0.5) * 250;
    const lat = latMin + Math.pow(rnd(), 1.55) * (latMax - latMin);
    const side = rnd() < 0.5 ? -1 : 1;
    const p = ROUTE.posAt(s, side * lat, 0);
    const x = p.x;
    const z = p.z;
    if (land.distanceToRoad(x, z) < 16) return null;
    for (const l of LAKES) if (land.lakeRho(l, x, z) < 1.08) return null;
    if (land.riverNearest(x, z).d < 29) return null;
    for (const pk of PEAKS) {
      const d = Math.hypot(x - pk.x, z - pk.z);
      if (d < pk.r * 0.94) return null;
    }
    if (isExcluded(x, z, exclusions, 0.8)) return null;
    if (isExcluded(x, z, treeExclusions, 0)) return null;
    return { x, z, y: heightAt(x, z) };
  }

  function buildInstancedSet(geo, mat, items, opts = {}) {
    if (!items.length) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    const color = new THREE.Color();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(it.rx || 0, it.ry || 0, it.rz || 0);
      dummy.scale.set(it.sx, it.sy, it.sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (it.color) {
        color.set(it.color);
        mesh.setColorAt(i, color);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = opts.cast !== false;
    mesh.receiveShadow = opts.receive !== false;
    scene.add(mesh);
    return mesh;
  }

  function coneGeo(r, h, y, seg = 7) {
    const g = new THREE.ConeGeometry(r, h, seg);
    g.translate(0, y, 0);
    return g;
  }
  const coniferCrownGeo = mergeGeometries([
    coneGeo(1.7, 2.9, 3.1, 7),
    coneGeo(1.3, 2.6, 4.5, 7),
    coneGeo(0.9, 2.3, 5.75, 7),
    coneGeo(0.48, 1.85, 6.8, 6),
  ]);
  const coniferTrunkGeo = new THREE.CylinderGeometry(0.17, 0.27, 3.4, 6);
  coniferTrunkGeo.translate(0, 1.7, 0);

  const broadleafCrownGeo = mergeGeometries([
    new THREE.IcosahedronGeometry(1, 1).scale(2.05, 1.7, 2.05).translate(0, 4.75, 0),
    new THREE.IcosahedronGeometry(1, 1).scale(1.38, 1.22, 1.4).translate(1.25, 4.1, 0.45),
    new THREE.IcosahedronGeometry(1, 1).scale(1.45, 1.25, 1.4).translate(-1.1, 4.35, -0.5),
    new THREE.IcosahedronGeometry(1, 1).scale(1.25, 1.05, 1.25).translate(0.2, 5.75, -0.2),
  ]);
  const broadleafTrunkGeo = new THREE.CylinderGeometry(0.22, 0.32, 3.8, 6);
  broadleafTrunkGeo.translate(0, 1.9, 0);

  const poplarCrownGeo = mergeGeometries([
    new THREE.SphereGeometry(1.05, 8, 10).scale(0.95, 3.1, 0.95).translate(0.15, 5.5, 0),
    new THREE.SphereGeometry(0.85, 8, 8).scale(0.95, 2.3, 0.95).translate(-0.35, 4.6, 0.15),
  ]);
  const poplarTrunkGeo = new THREE.CylinderGeometry(0.14, 0.22, 3.4, 6);
  poplarTrunkGeo.translate(0, 1.7, 0);

  const leafMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.93, metalness: 0.0, envMapIntensity: 0.35 });
  addSnowOverlay(leafMat, 'inst');
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#5c4633', roughness: 1 });
  const flowerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });

  const conifers = [];
  const broadleaves = [];
  const poplars = [];
  const CONIFER_COLORS = ['#244b36', '#2d573a', '#36633e', '#3f6c42', '#2b5039', '#4b7041', '#566f3c'];
  const LARCH_COLORS = ['#8d7a35', '#a3883a', '#76823f'];
  const BROAD_COLORS = ['#4f7a3c', '#5d8a3e', '#748f3f', '#97a044', '#c69a39', '#cfa33f', '#b27b33', '#d2ab4d', '#6c8f43'];
  const BROAD_GREEN = ['#4c7b3e', '#5a8a43', '#6e9647', '#7da04a', '#4f8445'];
  const POPLAR_COLORS = ['#d0a83d', '#dcb84b', '#c29c3a', '#e6c257', '#b3953c', '#98a242'];

  // 云杉
  {
    let tries = 0;
    while (conifers.length < 1250 && tries++ < 26000) {
      const st = pickSpecies('conifer');
      const sp = validTreeSpot(st, 16, 245);
      if (!sp) continue;
      const sc = 0.72 + rnd() * 0.82;
      const cold = !!STOPS[st].cold;
      const useLarch = rnd() < (cold ? 0.2 : 0.07);
      const col = useLarch ? LARCH_COLORS[(rnd() * LARCH_COLORS.length) | 0] : CONIFER_COLORS[(rnd() * (cold ? 5 : CONIFER_COLORS.length)) | 0];
      conifers.push({
        x: sp.x, y: sp.y - 0.15, z: sp.z, ry: rnd() * TAU,
        sx: sc * (0.86 + rnd() * 0.22), sy: sc * (0.86 + rnd() * 0.38), sz: sc * (0.86 + rnd() * 0.22),
        color: col, syTrunk: sc * 0.92,
      });
    }
  }
  // 阔叶
  {
    let tries = 0;
    while (broadleaves.length < 1250 && tries++ < 26000) {
      const st = pickSpecies('broadleaf');
      const sp = validTreeSpot(st, 16, 230);
      if (!sp) continue;
      const sc = 0.76 + rnd() * 0.74;
      const greenish = !!STOPS[st].green;
      const pal = greenish ? BROAD_GREEN : BROAD_COLORS;
      const col = pal[(rnd() * pal.length) | 0];
      broadleaves.push({
        x: sp.x, y: sp.y - 0.12, z: sp.z, ry: rnd() * TAU,
        sx: sc * (0.85 + rnd() * 0.3), sy: sc * (0.82 + rnd() * 0.36), sz: sc * (0.85 + rnd() * 0.3),
        color: col, syTrunk: sc * 0.9,
      });
    }
  }
  // 白杨
  {
    let tries = 0;
    while (poplars.length < 360 && tries++ < 14000) {
      const st = pickSpecies('poplar');
      const sp = validTreeSpot(st, 15, 120);
      if (!sp) continue;
      const sc = 0.75 + rnd() * 0.6;
      poplars.push({
        x: sp.x, y: sp.y - 0.12, z: sp.z, ry: rnd() * TAU,
        sx: sc * (0.8 + rnd() * 0.25), sy: sc * (0.85 + rnd() * 0.35), sz: sc * (0.8 + rnd() * 0.25),
        color: POPLAR_COLORS[(rnd() * POPLAR_COLORS.length) | 0], syTrunk: sc * 0.9,
      });
    }
  }

  function trunkItems(items, factor = 0.9) {
    return items.map((it) => ({ x: it.x, y: it.y, z: it.z, ry: it.ry, sx: it.sx, sy: it.syTrunk ?? it.sy * factor, sz: it.sz }));
  }
  buildInstancedSet(coniferCrownGeo, leafMat, conifers);
  buildInstancedSet(coniferTrunkGeo, trunkMat, trunkItems(conifers));
  buildInstancedSet(broadleafCrownGeo, leafMat, broadleaves);
  buildInstancedSet(broadleafTrunkGeo, trunkMat, trunkItems(broadleaves, 0.95));
  buildInstancedSet(poplarCrownGeo, leafMat, poplars);
  buildInstancedSet(poplarTrunkGeo, trunkMat, trunkItems(poplars, 0.95));

  // 灌丛
  {
    const shrubs = [];
    const colors = ['#526d3c', '#657b42', '#7a8445', '#8d8743', '#4b6640', '#a08d48', '#6f7f4e'];
    let tries = 0;
    while (shrubs.length < 950 && tries++ < 16000) {
      const st = (rnd() * STOPS.length) | 0;
      const s = ROUTE.stops[st].s + (rnd() - 0.5) * 260;
      const lat = 8.6 + Math.pow(rnd(), 1.4) * 95;
      const side = rnd() < 0.5 ? -1 : 1;
      const p = ROUTE.posAt(s, side * lat, 0);
      if (isExcluded(p.x, p.z, exclusions, 0.6)) continue;
      let bad = false;
      for (const l of LAKES) if (land.lakeRho(l, p.x, p.z) < 1.04) { bad = true; break; }
      if (bad || land.riverNearest(p.x, p.z).d < 26) continue;
      const y = heightAt(p.x, p.z) + 0.22;
      const sc = 0.45 + rnd() * 0.95;
      shrubs.push({ x: p.x, y, z: p.z, ry: rnd() * TAU, sx: sc * (0.9 + rnd() * 0.7), sy: sc * (0.55 + rnd() * 0.45), sz: sc * (0.9 + rnd() * 0.7), color: colors[(rnd() * colors.length) | 0] });
    }
    buildInstancedSet(new THREE.IcosahedronGeometry(1, 1).scale(1, 0.72, 1), leafMat, shrubs, { cast: false });
  }

  // 岩石
  {
    const rocks = [];
    const colors = ['#6f6b64', '#7f7a70', '#625f5a', '#8a8174', '#5d5a56', '#94897a'];
    let tries = 0;
    while (rocks.length < 620 && tries++ < 12000) {
      const st = (rnd() * STOPS.length) | 0;
      const s = ROUTE.stops[st].s + (rnd() - 0.5) * 260;
      const lat = 7.3 + Math.pow(rnd(), 1.3) * 88;
      const side = rnd() < 0.5 ? -1 : 1;
      const p = ROUTE.posAt(s, side * lat, 0);
      if (isExcluded(p.x, p.z, exclusions, 0.4)) continue;
      let bad = false;
      for (const l of LAKES) if (land.lakeRho(l, p.x, p.z) < 0.95) { bad = true; break; }
      if (bad) continue;
      const y = heightAt(p.x, p.z);
      const sc = 0.3 + Math.pow(rnd(), 1.8) * 1.9;
      rocks.push({ x: p.x, y: y + sc * 0.15, z: p.z, ry: rnd() * TAU, rx: (rnd() - 0.5) * 0.8, rz: (rnd() - 0.5) * 0.8, sx: sc * (0.8 + rnd() * 0.8), sy: sc * (0.55 + rnd() * 0.5), sz: sc * (0.8 + rnd() * 0.7), color: colors[(rnd() * colors.length) | 0] });
    }
    buildInstancedSet(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.97 }), rocks);
  }

  // 草甸草丛
  {
    const tufts = [];
    const colors = ['#7c8b47', '#8e934b', '#9c9a50', '#6f8444', '#a8a058', '#b0a35a', '#5f7b42'];
    let tries = 0;
    while (tufts.length < 1750 && tries++ < 12000) {
      let st = (rnd() * STOPS.length) | 0;
      if (rnd() > 0.25 + STOPS[st].wild * 0.75) st = (rnd() * STOPS.length) | 0;
      const s = ROUTE.stops[st].s + (rnd() - 0.5) * 270;
      const lat = 6.9 + Math.pow(rnd(), 1.35) * 55;
      const side = rnd() < 0.5 ? -1 : 1;
      const p = ROUTE.posAt(s, side * lat, 0);
      if (isExcluded(p.x, p.z, exclusions, -1.8)) continue;
      let bad = false;
      for (const l of LAKES) if (land.lakeRho(l, p.x, p.z) < 0.98) { bad = true; break; }
      if (bad || land.riverNearest(p.x, p.z).d < 24) continue;
      const y = heightAt(p.x, p.z);
      const sc = 0.55 + rnd() * 0.85;
      tufts.push({ x: p.x, y: y + 0.32 * sc, z: p.z, ry: rnd() * TAU, sx: sc * (0.75 + rnd() * 0.5), sy: sc * (0.7 + rnd() * 0.7), sz: sc * (0.75 + rnd() * 0.5), color: colors[(rnd() * colors.length) | 0] });
    }
    const grassMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, side: THREE.DoubleSide });
    const grassGeo = mergeGeometries([
      new THREE.ConeGeometry(0.3, 0.9, 4, 1, true).translate(0, 0.45, 0),
      new THREE.ConeGeometry(0.24, 0.72, 4, 1, true).rotateY(0.8).translate(0.16, 0.36, 0.1),
    ]);
    buildInstancedSet(grassGeo, grassMat, tufts, { cast: false, receive: false });
  }

  // 野花
  {
    const flowers = [];
    const colors = ['#f3e6b8', '#f0d35e', '#e6b8cf', '#c9b6ea', '#f4f1e8', '#e99a62', '#d9c6f0', '#f7e07a'];
    let tries = 0;
    while (flowers.length < 720 && tries++ < 9000) {
      let st = (rnd() * STOPS.length) | 0;
      if (rnd() > STOPS[st].wild) continue;
      const s = ROUTE.stops[st].s + (rnd() - 0.5) * 250;
      const lat = 8.0 + Math.pow(rnd(), 1.3) * 46;
      const side = rnd() < 0.5 ? -1 : 1;
      const p = ROUTE.posAt(s, side * lat, 0);
      if (isExcluded(p.x, p.z, exclusions, -2.2)) continue;
      let bad = false;
      for (const l of LAKES) if (land.lakeRho(l, p.x, p.z) < 1.0) { bad = true; break; }
      if (bad || land.riverNearest(p.x, p.z).d < 26) continue;
      const y = heightAt(p.x, p.z);
      const sc = 0.55 + rnd() * 0.75;
      // 一簇 3 朵
      for (let k = 0; k < 3; k++) {
        flowers.push({
          x: p.x + (rnd() - 0.5) * 0.9, y: y + 0.58 + rnd() * 0.25, z: p.z + (rnd() - 0.5) * 0.9,
          ry: rnd() * TAU, sx: sc, sy: sc, sz: sc, color: colors[(rnd() * colors.length) | 0],
        });
      }
    }
    const fGeo = new THREE.OctahedronGeometry(0.115, 0).scale(1, 0.8, 1);
    buildInstancedSet(fGeo, flowerMat, flowers, { cast: false, receive: false });
  }

  // =========================================================================
  // 8. 飞鸟
  // =========================================================================
  const birds = [];
  function makeBird() {
    const g = new THREE.Group();
    const wingGeo = new THREE.BufferGeometry();
    wingGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.35, 0, 0, -0.2, 1.25, 0.05, -0.05], 3));
    wingGeo.computeVertexNormals();
    const l = new THREE.Mesh(wingGeo, M.bird);
    const r = new THREE.Mesh(wingGeo, M.bird);
    r.scale.x = -1;
    g.add(l, r);
    g.userData = { l, r };
    return g;
  }
  const lakeBirdSpecs = [];
  LAKES.filter((l) => Math.max(l.rx, l.rz) > 55).slice(0, 2).forEach((lk, i) => {
    const R = Math.max(lk.rx, lk.rz);
    lakeBirdSpecs.push(
      { lake: lk, n: 5, radius: R * 0.33, height: 18 + R * 0.05, speed: 0.16 + i * 0.02 },
      { lake: lk, n: 3, radius: R * 0.46, height: 26 + R * 0.07, speed: -0.11 - i * 0.02 },
    );
  });
  for (const spec of lakeBirdSpecs) {
    for (let i = 0; i < spec.n; i++) {
      const b = makeBird();
      b.scale.setScalar(1.3 + rnd() * 0.9);
      scene.add(b);
      birds.push({ obj: b, ...spec, phase: rnd() * TAU, offsetR: rnd() * 28 - 14, offsetH: rnd() * 12 });
    }
  }

  // =========================================================================
  // 9. 环境应用与更新
  // =========================================================================
  function applyEnv(env) {
    land.applyEnv(env);
    const wet = env.wetness;
    roadMat.roughness = lerp(0.86, 0.16, wet);
    roadMat.metalness = lerp(0.02, 0.34, wet);
    roadMat.envMapIntensity = lerp(0.8, 1.5, wet);
    roadMat.color.setScalar(lerp(1.0, 0.8, wet));
    M.bay.roughness = lerp(0.88, 0.28, wet);
    M.bay.metalness = lerp(0.02, 0.22, wet);
    M.bay.envMapIntensity = lerp(0.6, 1.25, wet);
    M.bay.color.setScalar(lerp(1.0, 0.84, wet));
    M.rail.envMapIntensity = lerp(1.0, 1.6, wet);
    snowOverlay.value = env.snowCover || 0;
  }

  function update(dt, time, env, focus) {
    land.update(dt, time, env, focus);
    // 牦牛轻轻摆尾低头
    for (const a of animals) {
      a.obj.position.y = a.baseY + Math.sin(time * 0.7 + a.phase) * 0.035;
      a.obj.rotation.y = a.yaw + Math.sin(time * 0.22 + a.phase) * 0.1;
    }
    // 飞鸟
    for (const b of birds) {
      const ang = time * b.speed + b.phase;
      const cx = b.lake.cx + Math.cos(ang) * (b.radius + b.offsetR);
      const cz = b.lake.cz + Math.sin(ang) * (b.radius + b.offsetR * 0.6);
      const cy = b.lake.level + b.height + b.offsetH + Math.sin(time * 0.6 + b.phase) * 2.2;
      b.obj.position.set(cx, cy, cz);
      b.obj.rotation.y = -ang + (b.speed > 0 ? -Math.PI / 2 : Math.PI / 2);
      b.obj.rotation.z = Math.sin(time * 0.5 + b.phase) * 0.18;
      const flap = Math.sin(time * 3.2 + b.phase * 3) * 0.5 + 0.15;
      b.obj.userData.l.rotation.z = flap * 0.55;
      b.obj.userData.r.rotation.z = -flap * 0.55;
    }
  }

  return {
    applyEnv,
    update,
    trails,
    heightAt,
    land,
    PEAKS,
    LAKES,
  };
}
