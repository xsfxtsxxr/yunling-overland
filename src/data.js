// ---------------------------------------------------------------------------
// 云岭 · 多环线自驾 —— 天气、车身与通用数据（站点/环线配置见 src/loops/）
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { ACTIVE_LOOP } from './loops.js';

const ENV_COLOR_KEYS = [
  'skyTop', 'skyHorizon', 'skyGlow', 'sunColor', 'hemiSky', 'hemiGround',
  'fogColor', 'cloudLight', 'cloudShadow', 'waterShallow', 'waterDeep',
];
const ENV_NUMBER_KEYS = [
  'sunIntensity', 'hemiIntensity', 'fogDensity', 'exposure', 'cloudCover',
  'cloudOpacity', 'stars', 'rain', 'rainFall', 'snowFall', 'snowCover', 'wetness', 'carLight', 'sunDisc', 'grain',
];

/** 把天气预设转成可插值的运行时环境 */
export function makeEnv(preset) {
  const env = {};
  for (const k of ENV_COLOR_KEYS) env[k] = new THREE.Color(preset[k]);
  for (const k of ENV_NUMBER_KEYS) env[k] = preset[k];
  env.sunDir = new THREE.Vector3(...preset.sunDir).normalize();
  env.name = preset.name;
  return env;
}

export function lerpEnv(out, a, b, t) {
  for (const k of ENV_COLOR_KEYS) out[k].copy(a[k]).lerp(b[k], t);
  for (const k of ENV_NUMBER_KEYS) out[k] = a[k] + (b[k] - a[k]) * t;
  out.sunDir.copy(a.sunDir).lerp(b.sunDir, t).normalize();
  out.name = t < 0.5 ? a.name : b.name;
  return out;
}

export const WEATHER_ORDER = ['clear', 'downpour', 'rain', 'snow', 'golden', 'sunset', 'night'];

export const WEATHER = {
  clear: {
    id: 'clear',
    name: '晴空',
    caption: '高原的云被风推得很远，雪线清晰得像刚擦过。',
    skyTop: '#2a63b6',
    skyHorizon: '#dbe8ee',
    skyGlow: '#fff0d2',
    sunColor: '#fff0d2',
    sunDir: [0.38, 0.42, -0.82],
    sunIntensity: 2.75,
    hemiSky: '#b4d2f2',
    hemiGround: '#6c6953',
    hemiIntensity: 1.02,
    fogColor: '#c5d8e3',
    fogDensity: 0.0004,
    exposure: 1.02,
    cloudLight: '#ffffff',
    cloudShadow: '#90a6c0',
    cloudCover: 0.42,
    cloudOpacity: 0.72,
    stars: 0.0,
    rain: 0.0,
    rainFall: 0.0,
    snowFall: 0.0,
    snowCover: 0.0,
    wetness: 0.06,
    carLight: 0.0,
    waterShallow: '#63a8b4',
    waterDeep: '#1f5670',
    sunDisc: 1.0,
    grain: 0.055,
  },
  rain: {
    id: 'rain',
    name: '雨后',
    caption: '雨脚刚收，柏油路还亮着，山谷里全是松脂和湿土的味道。',
    skyTop: '#4c657f',
    skyHorizon: '#c3cdca',
    skyGlow: '#ffe9c8',
    sunColor: '#ffe5bf',
    sunDir: [-0.3, 0.36, -0.88],
    sunIntensity: 1.55,
    hemiSky: '#a9bac9',
    hemiGround: '#5c5f55',
    hemiIntensity: 1.16,
    fogColor: '#b7c4c7',
    fogDensity: 0.00072,
    exposure: 0.98,
    cloudLight: '#edf1f2',
    cloudShadow: '#62758a',
    cloudCover: 0.82,
    cloudOpacity: 0.92,
    stars: 0.0,
    rain: 0.22,
    rainFall: 0.0,
    snowFall: 0.0,
    snowCover: 0.0,
    wetness: 1.0,
    carLight: 1.0,
    waterShallow: '#547f88',
    waterDeep: '#213d4c',
    sunDisc: 0.45,
    grain: 0.07,
  },
  downpour: {
    id: 'downpour',
    name: '山雨',
    caption: '云压到山腰，雨线斜斜扫过路面，柏油亮得能照出车灯，山谷里全是水汽。',
    skyTop: '#33465a',
    skyHorizon: '#8e9ca4',
    skyGlow: '#c2cccd',
    sunColor: '#c8d2d6',
    sunDir: [-0.28, 0.56, -0.78],
    sunIntensity: 0.9,
    hemiSky: '#94a6b5',
    hemiGround: '#4b5350',
    hemiIntensity: 1.4,
    fogColor: '#8d9ba3',
    fogDensity: 0.00115,
    exposure: 0.95,
    cloudLight: '#b8c3c8',
    cloudShadow: '#48586a',
    cloudCover: 0.98,
    cloudOpacity: 0.96,
    stars: 0.0,
    rain: 0.8,
    rainFall: 1.0,
    snowFall: 0.0,
    snowCover: 0.0,
    wetness: 1.0,
    carLight: 1.0,
    waterShallow: '#4d6770',
    waterDeep: '#1b2f3c',
    sunDisc: 0.1,
    grain: 0.08,
  },
  snow: {
    id: 'snow',
    name: '飞雪',
    caption: '雪片从垭口那边斜着飘下来，草甸、路肩和护栏都慢慢白了一层。',
    skyTop: '#76889d',
    skyHorizon: '#d5dde3',
    skyGlow: '#f4f5f2',
    sunColor: '#e9eff5',
    sunDir: [0.16, 0.62, -0.74],
    sunIntensity: 0.82,
    hemiSky: '#d2dce8',
    hemiGround: '#8e959b',
    hemiIntensity: 1.55,
    fogColor: '#c7d1d9',
    fogDensity: 0.00105,
    exposure: 1.0,
    cloudLight: '#e7ecf0',
    cloudShadow: '#8b98a7',
    cloudCover: 0.94,
    cloudOpacity: 0.9,
    stars: 0.0,
    rain: 0.0,
    rainFall: 0.0,
    snowFall: 1.0,
    snowCover: 1.0,
    wetness: 0.42,
    carLight: 1.0,
    waterShallow: '#7b949c',
    waterDeep: '#33495b',
    sunDisc: 0.18,
    grain: 0.07,
  },
  golden: {
    id: 'golden',
    name: '日照金山',
    caption: '太阳斜下来的十几分钟，雪峰被点成一排金色的灯。',
    skyTop: '#263e7c',
    skyHorizon: '#ffb17a',
    skyGlow: '#ffd0a0',
    sunColor: '#ffad6d',
    sunDir: [-0.62, 0.2, -0.58],
    sunIntensity: 3.55,
    hemiSky: '#e8b59e',
    hemiGround: '#5b4c50',
    hemiIntensity: 0.92,
    fogColor: '#e2aa93',
    fogDensity: 0.00044,
    exposure: 1.07,
    cloudLight: '#ffd0ad',
    cloudShadow: '#8d6783',
    cloudCover: 0.36,
    cloudOpacity: 0.66,
    stars: 0.0,
    rain: 0.0,
    rainFall: 0.0,
    snowFall: 0.0,
    snowCover: 0.0,
    wetness: 0.05,
    carLight: 0.0,
    waterShallow: '#c89685',
    waterDeep: '#3c4d75',
    sunDisc: 1.0,
    grain: 0.06,
  },
  sunset: {
    id: 'sunset',
    name: '晚霞',
    caption: '山脊把最后一团火含在嘴里，公路一直伸进玫瑰色的雾。',
    skyTop: '#282e6b',
    skyHorizon: '#ff845e',
    skyGlow: '#ffb07a',
    sunColor: '#ff7f55',
    sunDir: [-0.78, 0.13, -0.3],
    sunIntensity: 2.9,
    hemiSky: '#b784b2',
    hemiGround: '#40374b',
    hemiIntensity: 0.86,
    fogColor: '#ca8995',
    fogDensity: 0.0005,
    exposure: 1.05,
    cloudLight: '#ffb594',
    cloudShadow: '#695589',
    cloudCover: 0.5,
    cloudOpacity: 0.8,
    stars: 0.14,
    rain: 0.0,
    rainFall: 0.0,
    snowFall: 0.0,
    snowCover: 0.0,
    wetness: 0.05,
    carLight: 0.55,
    waterShallow: '#bd8096',
    waterDeep: '#383e6e',
    sunDisc: 1.0,
    grain: 0.065,
  },
  night: {
    id: 'night',
    name: '星夜',
    caption: '没有路灯，只有车灯、银河，和远处雪峰一点发蓝的白。',
    skyTop: '#030814',
    skyHorizon: '#10243c',
    skyGlow: '#b9d0ff',
    sunColor: '#b9d0ff',
    sunDir: [-0.35, 0.55, -0.72],
    sunIntensity: 0.66,
    hemiSky: '#334d80',
    hemiGround: '#0b0e16',
    hemiIntensity: 0.9,
    fogColor: '#0b1828',
    fogDensity: 0.00056,
    exposure: 1.18,
    cloudLight: '#4b6388',
    cloudShadow: '#0d192c',
    cloudCover: 0.26,
    cloudOpacity: 0.46,
    stars: 1.0,
    rain: 0.0,
    rainFall: 0.0,
    snowFall: 0.0,
    snowCover: 0.0,
    wetness: 0.1,
    carLight: 1.0,
    waterShallow: '#1e4967',
    waterDeep: '#061326',
    sunDisc: 0.75,
    grain: 0.075,
  },
};

// 车身颜色（各车型从色板里挑自己的一组）
export const PAINTS = [
  { id: 'snow', name: '月白', color: '#e8e2d5' },
  { id: 'pine', name: '松石', color: '#2f6c66' },
  { id: 'ochre', name: '赭石', color: '#a5542f' },
  { id: 'ink', name: '玄墨', color: '#22272b' },
  { id: 'silver', name: '霜银', color: '#b9bfc5' },
  { id: 'graphite', name: '石墨', color: '#4a5056' },
  { id: 'crimson', name: '赤焰', color: '#b01f1c' },
  { id: 'amber', name: '竞速黄', color: '#e2a81b' },
  { id: 'azure', name: '深海蓝', color: '#1d3f78' },
  { id: 'emerald', name: '英伦绿', color: '#1f4a3a' },
  { id: 'bronze', name: '流金', color: '#b08a56' },
  { id: 'verde', name: '曼巴绿', color: '#3f8f3b' },
];

// 当前环线的站点、港湾侧与地图装饰（按环线配置切换）
export const STOPS = ACTIVE_LOOP.stops;
export const BAY_SIDE = ACTIVE_LOOP.baySide;
export const TRAIL_STOPS = STOPS.map((s, i) => (s.trail ? i : -1)).filter((i) => i >= 0);
export const MAP_DECOR = ACTIVE_LOOP.map;

// 驾驶辅助模式
export const ASSISTS = [
  { id: 'easy', name: '轻松', desc: '松开方向自动回到右侧车道，转向更柔和，适合边开边看风景。' },
  { id: 'standard', name: '标准', desc: '保留轻度车道修正，弯前松油、减速，自己掌握过弯节奏。' },
  { id: 'native', name: '原生', desc: '完全自行控制方向与车速，不施加任何车道修正。' },
];

export const QUALITIES = [
  { id: 'low', name: '流畅', dpr: 0.85 },
  { id: 'balanced', name: '均衡', dpr: 1.25 },
  { id: 'high', name: '精细', dpr: 1.8 },
];

export function fmtKm(v) {
  if (v >= 100) return `${Math.round(v)} km`;
  return `${v.toFixed(v >= 10 ? 1 : 2)} km`;
}

export function altitudeText(m) {
  return `${Number(m).toLocaleString('en-US')} m`;
}
