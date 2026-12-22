// 程序化贴图：不依赖任何外部图片，离线也能完整运行

import * as THREE from 'three';
import { mulberry32 } from './util.js';
import { STOPS, fmtKm } from './data.js';
import { ACTIVE_LOOP } from './loops.js';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function tex(c, repeatX = 1, repeatY = 1, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeatX, repeatY);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function makeRoadTexture() {
  const W = 512;
  const H = 1024;
  const c = canvas(W, H);
  const ctx = c.getContext('2d');
  const rnd = mulberry32(8128);
  ctx.fillStyle = '#35383b';
  ctx.fillRect(0, 0, W, H);
  // 颗粒底噪
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rnd() - 0.5) * 26;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n * 0.9;
  }
  ctx.putImageData(img, 0, 0);
  // 细碎骨料
  for (let i = 0; i < 5200; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const r = rnd() * 1.8 + 0.4;
    const g = 85 + rnd() * 70;
    ctx.fillStyle = `rgba(${g},${g - 2},${g - 6},${0.12 + rnd() * 0.22})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // 车轮磨亮的轮迹
  for (const cx of [116, 396]) {
    const grad = ctx.createLinearGradient(cx - 58, 0, cx + 58, 0);
    grad.addColorStop(0, 'rgba(20,21,22,0)');
    grad.addColorStop(0.5, 'rgba(20,21,22,0.24)');
    grad.addColorStop(1, 'rgba(20,21,22,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - 58, 0, 116, H);
  }
  // 中央微亮（沥青老化差）
  const mid = ctx.createLinearGradient(0, 0, W, 0);
  mid.addColorStop(0, 'rgba(120,118,110,0.05)');
  mid.addColorStop(0.5, 'rgba(160,155,140,0.1)');
  mid.addColorStop(1, 'rgba(120,118,110,0.05)');
  ctx.fillStyle = mid;
  ctx.fillRect(0, 0, W, H);

  // 白色边线
  ctx.fillStyle = '#e7e2d5';
  ctx.fillRect(18, 0, 9, H);
  ctx.fillRect(W - 27, 0, 9, H);
  // 黄色中线（虚线）
  ctx.fillStyle = '#e3b449';
  ctx.fillRect(W / 2 - 5, 26, 10, 400);
  ctx.fillRect(W / 2 - 5, 538, 10, 400);

  // 磨损与细裂纹
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(40,41,43,${0.15 + rnd() * 0.3})`;
    ctx.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 7, 1 + rnd() * 24);
  }
  // 让标线也有点旧
  ctx.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < 700; i++) {
    ctx.fillStyle = `rgba(45,46,46,${rnd() * 0.16})`;
    ctx.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 4, 1 + rnd() * 8);
  }
  ctx.globalCompositeOperation = 'source-over';
  const t = tex(c, 1, 1);
  t.wrapS = THREE.ClampToEdgeWrapping;
  return t;
}

export function makeWoodTexture() {
  const W = 256;
  const H = 512;
  const c = canvas(W, H);
  const ctx = c.getContext('2d');
  const rnd = mulberry32(422);
  ctx.fillStyle = '#8d6a45';
  ctx.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y += 64) {
    const shade = 118 + rnd() * 28;
    ctx.fillStyle = `rgb(${shade + 22},${shade - 12},${shade - 48})`;
    ctx.fillRect(0, y, W, 60);
    ctx.fillStyle = 'rgba(30,20,12,0.55)';
    ctx.fillRect(0, y + 60, W, 4);
    for (let k = 0; k < 34; k++) {
      ctx.strokeStyle = `rgba(60,38,20,${0.06 + rnd() * 0.14})`;
      ctx.lineWidth = 0.6 + rnd();
      ctx.beginPath();
      const gy = y + 6 + rnd() * 48;
      ctx.moveTo(rnd() * W, gy);
      ctx.bezierCurveTo(rnd() * W, gy + rnd() * 4 - 2, rnd() * W, gy + rnd() * 4 - 2, rnd() * W, gy);
      ctx.stroke();
    }
    // 钉子
    ctx.fillStyle = 'rgba(35,30,25,0.55)';
    ctx.beginPath();
    ctx.arc(14, y + 30, 2, 0, 6.3);
    ctx.arc(W - 14, y + 30, 2, 0, 6.3);
    ctx.fill();
  }
  return tex(c, 1, 1);
}

export function makeStoneTexture() {
  const W = 256;
  const H = 512;
  const c = canvas(W, H);
  const ctx = c.getContext('2d');
  const rnd = mulberry32(991);
  ctx.fillStyle = '#8c8a82';
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 2400; i++) {
    const g = 95 + rnd() * 95;
    ctx.fillStyle = `rgba(${g},${g - 3},${g - 8},${0.08 + rnd() * 0.25})`;
    const r = 1 + rnd() * 6;
    ctx.beginPath();
    ctx.ellipse(rnd() * W, rnd() * H, r, r * (0.5 + rnd()), rnd() * 3, 0, 6.3);
    ctx.fill();
  }
  for (let y = 0; y < H; y += 86) {
    ctx.fillStyle = 'rgba(52,52,50,0.42)';
    ctx.fillRect(0, y, W, 5);
    ctx.fillStyle = 'rgba(232,228,214,0.22)';
    ctx.fillRect(0, y + 5, W, 3);
  }
  // 石缝
  for (let i = 0; i < 5; i++) {
    const x = 30 + i * 48 + rnd() * 14;
    ctx.strokeStyle = 'rgba(45,45,43,0.3)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 10, H);
    ctx.stroke();
  }
  return tex(c, 1, 1);
}

export function makeSignTexture(stop, route) {
  const W = 768;
  const H = 288;
  const c = canvas(W, H);
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#143c34');
  grad.addColorStop(1, '#0d2a25');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  // 内框
  ctx.strokeStyle = 'rgba(243,231,208,0.8)';
  ctx.lineWidth = 3;
  ctx.strokeRect(14, 14, W - 28, H - 28);
  ctx.strokeStyle = 'rgba(243,231,208,0.25)';
  ctx.lineWidth = 1;
  ctx.strokeRect(23, 23, W - 46, H - 46);
  // 序号
  ctx.fillStyle = '#f0b563';
  ctx.font = '700 28px "Noto Sans SC", "Microsoft YaHei", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(stop.index + 1).padStart(2, '0'), 46, 70);
  ctx.fillStyle = 'rgba(243,231,208,0.65)';
  ctx.font = '500 18px "Noto Sans SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(ACTIVE_LOOP.signBrand || 'YUNLING OVERLAND', 96, 70);
  // 站名
  ctx.fillStyle = '#f7efdf';
  ctx.font = '900 82px "Noto Serif SC", "Songti SC", SimSun, serif';
  ctx.fillText(stop.name, 44, 150);
  // 英文名
  ctx.fillStyle = 'rgba(240,181,99,0.95)';
  ctx.font = '600 20px "Noto Sans SC", "Microsoft YaHei", sans-serif';
  let en = stop.en;
  ctx.fillText(en.split('').join(String.fromCharCode(8202)), 48, 224);
  // 右侧信息
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(247,239,223,0.9)';
  ctx.font = '600 24px "Noto Sans SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(`海拔 ${stop.altitude.toLocaleString('en-US')} m`, W - 46, 78);
  ctx.fillStyle = 'rgba(247,239,223,0.62)';
  ctx.font = '500 19px "Noto Sans SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(stop.tags, W - 46, 126);
  ctx.fillStyle = 'rgba(240,181,99,0.92)';
  ctx.font = '600 21px "Noto Sans SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(`${fmtKm(stop.km)} · 第 ${stop.index + 1} 站`, W - 46, 222);
  ctx.textAlign = 'left';
  // 山形水印
  ctx.strokeStyle = 'rgba(243,231,208,0.16)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(520, 250);
  ctx.lineTo(585, 188);
  ctx.lineTo(612, 214);
  ctx.lineTo(640, 178);
  ctx.lineTo(724, 250);
  ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function makeParkingTexture() {
  const c = canvas(256, 256);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1c5585';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = '#f4ecdb';
  ctx.lineWidth = 10;
  ctx.strokeRect(12, 12, 232, 232);
  ctx.fillStyle = '#f7f0e1';
  ctx.font = '900 146px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('P', 118, 112);
  ctx.font = '600 26px "Noto Sans SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('观景停靠', 128, 212);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function makePlateTexture() {
  const c = canvas(256, 80);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1e4a86';
  ctx.fillRect(0, 0, 256, 80);
  ctx.strokeStyle = '#e9edf2';
  ctx.lineWidth = 4;
  ctx.strokeRect(5, 5, 246, 70);
  ctx.fillStyle = '#f4f7fb';
  ctx.font = '700 44px "Noto Sans SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('云L·Y168', 128, 43);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function makeTrailSignTexture(stop) {
  const c = canvas(384, 160);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#6c4b2d';
  ctx.fillRect(0, 0, 384, 160);
  ctx.strokeStyle = 'rgba(247,235,214,0.55)';
  ctx.lineWidth = 4;
  ctx.strokeRect(9, 9, 366, 142);
  ctx.fillStyle = '#f5ead6';
  ctx.font = '700 44px "Noto Serif SC", "Songti SC", SimSun, serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(stop.trailName, 34, 64);
  ctx.fillStyle = 'rgba(245,234,214,0.75)';
  ctx.font = '500 23px "Noto Sans SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(`步行 ${stop.trailMeters} m  ·  ${stop.viewpoint}`, 34, 114);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function makeCloudTexture(seed = 1) {
  const W = 256;
  const H = 128;
  const c = canvas(W, H);
  const ctx = c.getContext('2d');
  const rnd = mulberry32(seed * 97 + 13);
  ctx.clearRect(0, 0, W, H);
  for (let i = 0; i < 26; i++) {
    const x = 40 + rnd() * (W - 80);
    const y = 58 + rnd() * 34 - Math.abs(x - W / 2) * 0.12;
    const r = 20 + rnd() * 28;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const a = 0.22 + rnd() * 0.22;
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.55, `rgba(255,255,255,${a * 0.55})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.5, r * 0.72, 0, 0, 6.3);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function makeConcreteTexture() {
  const c = canvas(256, 256);
  const ctx = c.getContext('2d');
  const rnd = mulberry32(777);
  ctx.fillStyle = '#8c8b84';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2200; i++) {
    const g = 90 + rnd() * 80;
    ctx.fillStyle = `rgba(${g},${g},${g - 5},${0.08 + rnd() * 0.18})`;
    ctx.fillRect(rnd() * 256, rnd() * 256, 1 + rnd() * 3, 1 + rnd() * 3);
  }
  // 白色边线
  ctx.fillStyle = 'rgba(240,235,220,0.85)';
  ctx.fillRect(0, 238, 256, 5);
  return tex(c, 1, 1);
}
