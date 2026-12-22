// 环线几何：以一条闭合的 Catmull-Rom 样条描述整条环线（控制点与站点来自当前环线配置），
// 所有沿途内容（路面、护栏、停车港湾、路牌、林木、步道）都从这条线上取位置。

import * as THREE from 'three';
import { ACTIVE_LOOP } from './loops.js';
import { clamp, lerp, wrapAngle } from './util.js';

// 控制点（loop.nodes）：stop 字段表示这是一处可停靠的站点；x/z 决定平面线形，y 是纵断面设计高程。
export const ROAD_HALF = 4.8; // 路面半宽
export const LANE_CENTER = 2.2; // 右侧车道中心
export const LANE_LIMIT = 3.55; // 行车横向极限
export const BAY_CENTER = 8.3; // 停车港湾中心到道路中线距离
export const SPEED_FACTOR = 3.0; // 世界速度 -> 表显 km/h
export const KM_PER_UNIT = 0.0128; // 世界距离 -> 表显 km

// 纵断面最大纵坡（实际约 9.3%，山区公路常见范围，地形网格也能贴合路面）
export const MAX_ROUTE_GRADE = 0.093;

// 纵断面：控制点设计高程按弧长分段线性 -> 循环三角核平滑 -> 循环限坡。
// 这样站与站之间的坡度不会超过 MAX_ROUTE_GRADE，避免出现 40% 的“陡坡”和急弯处上下两层路贴在一起。
function buildElevation(nodeS, nodeY, L, N) {
  const elev = new Float32Array(N);
  const n = nodeS.length;
  for (let i = 0; i < N; i++) {
    const s = (i / N) * L;
    let k = n - 1;
    for (let j = 0; j < n; j++) if (nodeS[j] <= s) k = j;
    const a = k;
    const b = (k + 1) % n;
    const sa = nodeS[a];
    const sb = b === 0 ? nodeS[0] + L : nodeS[b];
    const q = s < nodeS[0] ? s + L : s;
    elev[i] = lerp(nodeY[a], nodeY[b], (q - sa) / (sb - sa));
  }
  // 循环平滑，消掉控制点处的折角
  const tmp = new Float32Array(N);
  const rad = Math.max(2, Math.round(26 / (L / N)));
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < N; i++) {
      let sw = 0;
      let sy = 0;
      for (let d = -rad; d <= rad; d++) {
        const w = 1 - Math.abs(d) / (rad + 1);
        sy += elev[(i + d + N) % N] * w;
        sw += w;
      }
      tmp[i] = sy / sw;
    }
    elev.set(tmp);
  }
  // 循环限坡：多轮前向 + 后向夹紧，保证环线首尾也平滑衔接
  const dMax = MAX_ROUTE_GRADE * (L / N);
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 1; i <= N * 2; i++) {
      const a = (i - 1) % N;
      const b = i % N;
      elev[b] = clamp(elev[b], elev[a] - dMax, elev[a] + dMax);
    }
    for (let i = N * 2 - 1; i >= 1; i--) {
      const a = i % N;
      const b = (i - 1) % N;
      elev[b] = clamp(elev[b], elev[a] - dMax, elev[a] + dMax);
    }
  }
  return elev;
}

export function buildRoute(loop) {
  const RAW_NODES = loop.nodes;
  const STOPS = loop.stops;
  const BAY_SIDE = loop.baySide;
  // 平面线形只用 x/z 建样条；高程由纵断面函数单独给出
  const ctrl = RAW_NODES.map((n) => new THREE.Vector3(n.p[0], 0, n.p[2]));
  const curve = new THREE.CatmullRomCurve3(ctrl, true, 'centripetal', 0.5);
  curve.arcLengthDivisions = 5000;
  curve.updateArcLengths();
  const L = curve.getLength();
  const N = 2600;
  const samples = [];
  for (let i = 0; i < N; i++) samples.push(curve.getPointAt(i / N));

  // 控制点弧长比例与纵断面
  const lengths = curve.getLengths(5000);
  const totalSub = lengths[lengths.length - 1];
  const nodeS = RAW_NODES.map((_, idx) => (lengths[Math.round((idx / RAW_NODES.length) * 5000)] / totalSub) * L);
  const elev = buildElevation(nodeS, RAW_NODES.map((n) => n.p[1]), L, N);
  for (let i = 0; i < N; i++) samples[i].y = elev[i];

  // 切线与右侧方向
  const tangents = [];
  for (let i = 0; i < N; i++) {
    const a = samples[(i - 1 + N) % N];
    const b = samples[(i + 1) % N];
    const t = new THREE.Vector3().subVectors(b, a);
    t.y = 0; // 平面航向，坡度另算
    t.normalize();
    tangents.push(t);
  }

  // 控制点在曲线上的弧长比例
  const stopInfo = [];
  RAW_NODES.forEach((n, idx) => {
    if (n.stop === undefined) return;
    stopInfo.push({ idx: n.stop, s: nodeS[idx], t: idx / RAW_NODES.length });
  });
  stopInfo.sort((a, b) => a.idx - b.idx);

  // 曲率（带符号）与缓存
  const curv = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t0 = tangents[(i - 4 + N) % N];
    const t1 = tangents[(i + 4) % N];
    const ds = (8 / N) * L;
    curv[i] = Math.atan2(t0.x * t1.z - t0.z * t1.x, t0.x * t1.x + t0.z * t1.z) / ds;
  }

  const step = L / N;
  const kmPerUnit = KM_PER_UNIT;
  const totalKm = L * kmPerUnit;

  const stops = STOPS.map((data, i) => {
    const info = stopInfo.find((x) => x.idx === i);
    const s = info.s;
    const i0 = Math.floor((s / L) * N) % N;
    const pos = samples[i0].clone();
    const tan = tangents[i0].clone();
    const right = new THREE.Vector3(-tan.z, 0, tan.x);
    const side = BAY_SIDE[i];
    const bay = pos.clone().addScaledVector(right, side * BAY_CENTER);
    return {
      ...data,
      index: i,
      s,
      pos,
      tan,
      right,
      side,
      bay,
      km: s * kmPerUnit,
      altitude: data.altitude,
    };
  });

  function normS(s) {
    return ((s % L) + L) % L;
  }

  function sampleIndex(s) {
    const f = (normS(s) / L) * N;
    const i0 = Math.floor(f) % N;
    return { i0, i1: (i0 + 1) % N, f: f - Math.floor(f) };
  }

  function posAt(s, lat = 0, lift = 0) {
    const { i0, i1, f } = sampleIndex(s);
    const a = samples[i0];
    const b = samples[i1];
    const ta = tangents[i0];
    const rx = -ta.z;
    const rz = ta.x;
    return new THREE.Vector3(
      lerp(a.x, b.x, f) + rx * lat,
      lerp(a.y, b.y, f) + lift,
      lerp(a.z, b.z, f) + rz * lat
    );
  }

  function tangentAt(s) {
    const { i0, i1, f } = sampleIndex(s);
    return new THREE.Vector3().lerpVectors(tangents[i0], tangents[i1], f).normalize();
  }

  function rightAt(s) {
    const t = tangentAt(s);
    return new THREE.Vector3(-t.z, 0, t.x);
  }

  function yawAt(s) {
    const t = tangentAt(s);
    return Math.atan2(t.x, t.z);
  }

  function curvatureAt(s) {
    const f = (normS(s) / L) * N;
    const i0 = Math.floor(f) % N;
    const i1 = (i0 + 1) % N;
    return lerp(curv[i0], curv[i1], f - Math.floor(f));
  }

  function maxCurvatureAhead(s, from = 8, to = 34) {
    let m = 0;
    for (let d = from; d <= to; d += 3.5) m = Math.max(m, Math.abs(curvatureAt(s + d)));
    return m;
  }

  function gradeAt(s) {
    const a = posAt(s - 5).y;
    const b = posAt(s + 5).y;
    // 真实纵坡（已由纵断面限制在 ±9.3%），留一点余量防抖
    return clamp((b - a) / 10, -0.11, 0.11);
  }

  function forwardDistance(s, target) {
    return (((target - s) % L) + L) % L;
  }

  function signedDistance(s, target) {
    return wrapAngle(((target - s) / L) * Math.PI * 2) / (Math.PI * 2) * L;
  }

  function nearestStop(s) {
    let best = 0;
    let bd = 1e9;
    for (let i = 0; i < stops.length; i++) {
      const d = Math.abs(signedDistance(s, stops[i].s));
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return { index: best, dist: bd };
  }

  function nearestStopAhead(s, includeSelf = false) {
    const cur = nearestStop(s);
    if (includeSelf && cur.dist < 16) return cur.index;
    for (let i = 1; i <= stops.length; i++) {
      const idx = (cur.index + i) % stops.length;
      if (forwardDistance(s, stops[idx].s) > 24) return idx;
    }
    return (cur.index + 1) % stops.length;
  }

  // 给世界生成用：带世界坐标的粗略采样点（每 ~6 单位一个）
  const coarse = [];
  const coarseStep = Math.max(1, Math.round(N / 520));
  for (let i = 0; i < N; i += coarseStep) {
    coarse.push({ x: samples[i].x, y: samples[i].y, z: samples[i].z, s: (i / N) * L, tx: tangents[i].x, tz: tangents[i].z, i });
  }

  return {
    L,
    N,
    curve,
    samples,
    tangents,
    curv,
    step,
    kmPerUnit,
    totalKm,
    stops,
    coarse,
    elev,
    normS,
    posAt,
    tangentAt,
    rightAt,
    yawAt,
    curvatureAt,
    maxCurvatureAhead,
    gradeAt,
    forwardDistance,
    signedDistance,
    nearestStop,
    nearestStopAhead,
    stopS: (i) => stops[(i + stops.length) % stops.length].s,
    stop: (i) => stops[(i + stops.length) % stops.length],
  };
}

export const ROUTE = buildRoute(ACTIVE_LOOP);
