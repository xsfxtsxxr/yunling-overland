// 环线注册表：首页可切换的几条中国经典自驾环线。
// 当前环线记在 localStorage 的 yunling.loop 里，切换后整页重新加载，
// 其余模块（route / landscape / world / main）都只读取 ACTIVE_LOOP。

import { DIANXI } from './loops/dianxi.js';
import { CHUANXI } from './loops/chuanxi.js';
import { QINGHAI } from './loops/qinghai.js';
import { GANNAN } from './loops/gannan.js';
import { YILI } from './loops/yili.js';

export const LOOP_KEY = 'yunling.loop';
export const LOOPS = [DIANXI, CHUANXI, QINGHAI, GANNAN, YILI];

function readLoopId() {
  try {
    if (typeof localStorage === 'undefined') return LOOPS[0].id;
    const id = localStorage.getItem(LOOP_KEY);
    if (LOOPS.some((l) => l.id === id)) return id;
  } catch (err) { /* 忽略隐私模式下的存储失败 */ }
  return LOOPS[0].id;
}

export const ACTIVE_LOOP = LOOPS.find((l) => l.id === readLoopId()) || LOOPS[0];
export const LOOP_ID = ACTIVE_LOOP.id;

export function loopById(id) {
  return LOOPS.find((l) => l.id === id) || null;
}
