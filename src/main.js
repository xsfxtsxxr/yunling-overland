import './style.css';
import * as THREE from 'three';
import {
  WEATHER, WEATHER_ORDER, PAINTS, STOPS, TRAIL_STOPS, ASSISTS, QUALITIES,
  makeEnv, lerpEnv, fmtKm,
} from './data.js';
import { ROUTE, ROAD_HALF, LANE_CENTER, LANE_LIMIT, BAY_CENTER, SPEED_FACTOR } from './route.js';
import { LOOPS, ACTIVE_LOOP, LOOP_ID, LOOP_KEY } from './loops.js';
import { CAR_MODELS, carModel, DEFAULT_CAR_ID } from './carmodels.js';
import { LAKES } from './landscape.js';
import { ICON, WEATHER_ICONS, STOP_ICONS } from './icons.js';
import { createWorld } from './world.js';
import { createCar } from './car.js';
import { createTraffic } from './traffic.js';
import { createWeatherFx } from './weather.js';
import { SoundEngine } from './audio.js';
import { clamp, lerp, smoothstep, damp, wrapAngle, TAU, mulberry32 } from './util.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEG = Math.PI / 180;
const ROAD_LIFT = 0.24;
const BAY_EXTRA_LIFT = 0.018;
const VMAX = 31; // 世界速度上限（约 93 km/h）
const ACC = 8.6;
const BRAKE = 21;
const REV_ACC = 4.0;
const REV_MAX = 6.0;
const HB_DECEL = 26;
// 各环线的设置与存档分开保存；滇西北沿用最初的键，旧的存档不会丢
const STORE_KEY = LOOP_ID === 'dianxi' ? 'yunling.v1' : `yunling.v1.${LOOP_ID}`;
// 前挡驾驶视线的眼位与车顶锚点随车型变化（见 carmodels.js 的 eye / anchor）
const IS_TOUCH = typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches;
const CAM_MODES = [
  { name: '车尾跟随', tip: '像坐在副驾后面看路' },
  { name: '远景跟随', tip: '把车放进整片山谷里' },
  { name: '前挡驾驶视角', tip: '坐在驾驶席，透过前挡风看路' },
  { name: '电影巡航', tip: '镜头绕着车慢慢转' },
];

// ---------------------------------------------------------------------------
// 元素
// ---------------------------------------------------------------------------
const appEl = $('#app');
const canvas = $('#scene');
const fadeEl = $('#fade');
const panelEl = $('#panel');
const panelCard = $('.panel-card', panelEl);
const panelContent = $('#panelContent');
const paintPopEl = $('#paintPop');
const carPopEl = $('#carPop');
const toastEl = $('#toast');
const toastTitle = $('#toastTitle');
const toastSub = $('#toastSub');
const promptEl = $('#interactPrompt');
const walkPromptEl = $('#walkPrompt');

// ---------------------------------------------------------------------------
// 状态
// ---------------------------------------------------------------------------
const APP = {
  ready: false,
  mode: 'load',
  modal: null,
  selectedStop: 0,
  startStop: 0,
  weather: 'golden',
  env: null,
  weatherTo: null,
  envFrom: null,
  envT: 1,
  envDirty: false,
  lightMode: 'auto',
  lightLevel: 0,
  hazardT: null,
  hazardCount: 0,
  lastHorn: -99,
  settings: { assist: 'standard', quality: 'balanced', paint: carModel(DEFAULT_CAR_ID).paintDefault, car: DEFAULT_CAR_ID, volume: 65, muted: false },
  savedProgress: null,
  progressActive: false,
  mapSelected: 0,
  visited: new Set([0]),
  trailsDone: new Set(),
  destination: null,
  destApproach: false,
  lastStampStop: -1,
  lastHit: -10,
  car: {
    s: 0, lat: LANE_CENTER, latVel: 0, speed: 0, steerVis: 0, accelVis: 0, brakingVis: 0,
    gearName: 'D1', cruise: false, nearS: 0,
  },
  cam: { mode: 0, yaw: 0, pitch: 0, zoom: 1, lastDrag: -100 },
  camPos: new THREE.Vector3(),
  camLook: new THREE.Vector3(),
  camFov: 46,
  focus: new THREE.Vector3(),
  autoPark: null,
  parkCandidate: -1,
  walk: { trail: null, stopIdx: -1, d: 0, lookYaw: 0, lookPitch: 0, phase: 0, lastDrag: -100, promptOn: false },
  photo: { yaw: 0, pitch: 0.3, dist: 12, target: new THREE.Vector3(), lastDrag: -100 },
  cinema: null,
  time: 0,
  toastTimer: 0,
  fpsAcc: 0, fpsFrames: 0, fpsShown: 0,
  simDist: 0,
  resetting: false,
  busy: false,
  lastPromptText: '',
  lastNavKey: '',
};

const keys = new Set();
const touchKeys = new Set();
const down = (code) => keys.has(code) || touchKeys.has(code);

let renderer, scene, camera, world, car, traffic = null, weatherFx = null;
const audio = new SoundEngine();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _ha = new THREE.Vector3();
const _hb = new THREE.Vector3();
const _hc = new THREE.Vector3();
const _hd = new THREE.Vector3();
const _he = new THREE.Vector3();
const _cy = new THREE.Vector3();
const _camAnchor = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// 首页各站的镜头设计：dir 为从车指向画面的方向；leftOff 让车落在画面右侧
// 每条环线的机位写在环线配置的 homeCams 里（滇西北为按下标索引的对象，其余为数组）
const HOME_CAMS = ACTIVE_LOOP.homeCams || {};
const DEFAULT_HOME_CAM = { ahead: true, dist: 10, leftOff: 3.5, height: 2.8, lookAhead: 20, lookLeft: 1.1, lookRise: 3.8, fov: 46 };
function homeCam(idx) {
  return HOME_CAMS[idx] || HOME_CAMS[0] || DEFAULT_HOME_CAM;
}
const LOOP_WEATHER = WEATHER[ACTIVE_LOOP.defaultWeather] ? ACTIVE_LOOP.defaultWeather : 'golden';

// 把当前环线的静态文案写进页面（标题、加载页、品牌、首页主标题等）
function applyLoopStatic() {
  const L = ACTIVE_LOOP;
  document.title = L.pageTitle;
  const meta = document.querySelector('meta[name="description"]');
  if (meta) meta.setAttribute('content', L.metaDesc);
  canvas.setAttribute('aria-label', `${L.pageTitle} 3D 场景`);
  const set = (sel, text) => { const el = $(sel); if (el) el.textContent = text; };
  set('.loader-kicker', L.loaderKicker);
  set('.loader-title', L.loaderTitle);
  set('.brand b', L.brand);
  set('.brand small', L.brandEn);
  set('.hero-title', L.heroTitle);
  set('.hero-sub-text', L.heroSub);
  set('.hero-sub-en', L.heroEn);
  set('#loopSwitchName', L.cardName);
  set('#loopSwitchRegion', `${L.region} · ${L.days}`);
  set('#footStops', String(STOPS.length));
  set('#footTrails', String(TRAIL_STOPS.length));
  const sw = $('#loopSwitchBtn');
  if (sw) {
    sw.style.setProperty('--from', L.cardFrom || '#173f38');
    sw.style.setProperty('--to', L.cardTo || '#b9773e');
  }
}

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------
function cloneEnv(env) {
  const out = {};
  for (const k of Object.keys(env)) {
    const v = env[k];
    out[k] = v && v.isColor ? v.clone() : v && v.isVector3 ? v.clone() : v;
  }
  return out;
}

function loadStore() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : {};
  } catch (err) {
    return {};
  }
}

function buildProgress() {
  return {
    active: true,
    s: APP.car.s,
    startStop: APP.startStop,
    visited: [...APP.visited],
    trails: [...APP.trailsDone],
    weather: APP.weather,
    destination: APP.destination,
    savedAt: Date.now(),
  };
}

function persist() {
  if (!APP.ready) return;
  try {
    if (APP.progressActive) APP.savedProgress = buildProgress();
    localStorage.setItem(STORE_KEY, JSON.stringify({ settings: APP.settings, progress: APP.savedProgress }));
  } catch (err) { /* 忽略隐私模式下的存储失败 */ }
}

function setMode(mode) {
  APP.mode = mode;
  appEl.dataset.mode = mode;
  if (mode !== 'play') closePaintPop();
  if (mode !== 'play' && mode !== 'walk') {
    keys.clear();
    touchKeys.clear();
  }
}

function showToast(title, sub = '', dur = 3200) {
  toastTitle.textContent = title;
  toastSub.textContent = sub;
  toastEl.classList.add('on');
  clearTimeout(APP.toastTimer);
  APP.toastTimer = setTimeout(() => toastEl.classList.remove('on'), dur);
}

function weatherName(id = APP.weather) { return WEATHER[id]?.name || ''; }
function escapeHTML(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function assistObj(id = APP.settings.assist) { return ASSISTS.find((a) => a.id === id) || ASSISTS[1]; }
function paintObj(id = APP.settings.paint) { return PAINTS.find((p) => p.id === id) || PAINTS[0]; }
function modelObj(id = APP.settings.car) { return carModel(id); }
// 当前车型可选的车漆
function modelPaints(id = APP.settings.car) {
  const m = modelObj(id);
  return m.paints.map((pid) => PAINTS.find((p) => p.id === pid)).filter(Boolean);
}

// 渐隐切换
async function withFade(fn, out = 300, hold = 70) {
  if (APP.busy) return false;
  APP.busy = true;
  fadeEl.classList.add('on');
  await sleep(out);
  try { fn(); } catch (err) { console.error(err); }
  await sleep(hold);
  fadeEl.classList.remove('on');
  setTimeout(() => { APP.busy = false; }, 420);
  return true;
}

// ---------------------------------------------------------------------------
// 载入
// ---------------------------------------------------------------------------
function setLoader(pct, text) {
  const bar = $('#loaderBar');
  const txt = $('#loaderText');
  if (bar) bar.style.width = `${pct}%`;
  if (txt && text) txt.textContent = text;
}

function injectStaticIcons() {
  $$('[data-icon]').forEach((el) => { el.innerHTML = ICON[el.dataset.icon] || ''; });
  $('#prevStop').innerHTML = ICON.chevronLeft;
  $('#nextStop').innerHTML = ICON.chevronRight;
  $('#legsArrow').innerHTML = ICON.arrowRight;
  $('#panelClose').innerHTML = ICON.close;
  $('.touch-steer [data-key="KeyA"]').innerHTML = ICON.chevronLeft;
  $('.touch-steer [data-key="KeyD"]').innerHTML = ICON.chevronRight;
  const navIcons = { sound: 'sound', help: 'help', fullscreen: 'full', map: 'map', weather: 'clear', paint: 'palette', car: 'car', camera: 'camera', photo: 'photo', pause: 'pause' };
  $$('#navHome button, #navPlay button').forEach((b) => { b.innerHTML = ICON[navIcons[b.dataset.action]] || ''; });
}

async function boot() {
  APP.weather = LOOP_WEATHER;
  APP.env = makeEnv(WEATHER[LOOP_WEATHER]);
  injectStaticIcons();
  applyLoopStatic();

  // 恢复设置与存档进度
  const store = loadStore();
  APP.savedProgress = store.progress && typeof store.progress === 'object' ? store.progress : null;
  if (store.settings) {
    APP.settings = { ...APP.settings, ...store.settings };
    APP.settings.assist = ASSISTS.some((a) => a.id === APP.settings.assist) ? APP.settings.assist : 'standard';
    APP.settings.quality = QUALITIES.some((q) => q.id === APP.settings.quality) ? APP.settings.quality : 'balanced';
    APP.settings.car = CAR_MODELS.some((m) => m.id === APP.settings.car) ? APP.settings.car : DEFAULT_CAR_ID;
    APP.settings.paint = PAINTS.some((p) => p.id === APP.settings.paint) ? APP.settings.paint : modelObj().paintDefault;
    if (!modelObj().paints.includes(APP.settings.paint)) APP.settings.paint = modelObj().paintDefault;
    APP.settings.volume = clamp(Number(APP.settings.volume) || 0, 0, 100);
    APP.settings.muted = !!APP.settings.muted;
  }
  audio.volume = APP.settings.volume / 100;
  audio.muted = APP.settings.muted;

  setLoader(10, '正在勘测环线');
  await new Promise((r) => requestAnimationFrame(() => r()));
  // 等字体就绪，站牌上的文字才是衬线体
  await Promise.race([document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve(), sleep(1600)]);
  await sleep(160);

  // 渲染器
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  } catch (err) {
    setLoader(100, '无法启用 WebGL，请换用支持 WebGL 2 的浏览器并开启硬件加速');
    return;
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.03;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x0c1714, 1);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.25, 16000);
  applyQuality();

  setLoader(26, `正在铺开${ACTIVE_LOOP.loaderRegion}的山路`);
  await new Promise((r) => requestAnimationFrame(() => r()));
  car = createCar(modelObj().id);
  scene.add(car.root);
  car.setPaint(paintObj().color);
  audio.engineTone = modelObj().engineTone || 0;

  setLoader(42, '正在种下云杉、白杨与村落');
  await new Promise((r) => requestAnimationFrame(() => r()));
  try {
    world = createWorld(scene, renderer);
  } catch (err) {
    console.error('世界生成失败', err);
    setLoader(100, '山路铺设失败：' + (err && err.message ? err.message : '未知错误'));
    return;
  }
  setLoader(78, '正在安排对向驶来的班车与皮卡');
  await new Promise((r) => requestAnimationFrame(() => r()));
  try {
    traffic = createTraffic(scene);
  } catch (err) {
    console.error('来车生成失败', err);
    traffic = null;
  }
  try {
    weatherFx = createWeatherFx(scene, renderer);
  } catch (err) {
    console.error('天气粒子生成失败', err);
    weatherFx = null;
  }
  setLoader(82, '正在等待第一缕照在雪峰上的光');
  await new Promise((r) => requestAnimationFrame(() => r()));

  // 环境立即应用
  APP.weather = LOOP_WEATHER;
  APP.envFrom = null;
  APP.envT = 1;
  APP.weatherTo = makeEnv(WEATHER[LOOP_WEATHER]);
  lerpEnv(APP.env, APP.weatherTo, APP.weatherTo, 0);
  world.applyEnv(APP.env);
  world.land.refreshEnvMap();
  APP.envDirty = false;
  setLoader(94, '正在校准时速与海拔');
  await new Promise((r) => requestAnimationFrame(() => r()));

  buildDynamicUI();
  bindEvents();
  resizeRenderer();
  APP.ready = true;
  audio.ensure();
  audio.setScene('home');
  APP.selectedStop = 0;
  enterHome({ initial: true });
  updateWeatherUI();
  updateAudioUI();
  updateEnvUIReadouts();
  refreshContinueBtn();
  setLoader(100, '准备出发');
  await sleep(380);
  const loader = $('#loader');
  loader.classList.add('out');
  await sleep(650);
  loader.style.display = 'none';
  APP.last = performance.now();
  requestAnimationFrame(frame);
  // 让首帧先画出来
  await sleep(120);
  showToast(ACTIVE_LOOP.name, '按 ← → 切换出发地，挑好天气与车身颜色，然后开始自驾', 3800);
}

function buildDynamicUI() {
  // 首页天气按钮
  const moods = $('#moods');
  moods.innerHTML = WEATHER_ORDER.map((id) => `<button role="tab" data-weather="${id}"><span class="mood-ico">${WEATHER_ICONS[id]}</span><span>${WEATHER[id].name}</span></button>`).join('');
  // 车型与车身颜色：首页常驻色块 + 游戏内调色盘/车型面板
  renderPaintLists();
  renderCarPickers();
  // 仪表盘刻度条
  const tach = $('#tach');
  tach.innerHTML = Array.from({ length: 26 }, (_, i) => `<i${i >= 21 ? ' class="hot"' : ''}></i>`).join('');
  // 进度条站点
  $('#progressStops').innerHTML = ROUTE.stops.map((st) => `<i style="left:${((st.s / ROUTE.L) * 100).toFixed(2)}%" data-stop="${st.index}" title="${st.name}"></i>`).join('');
  // 触屏提示文案
  if (IS_TOUCH) {
    $$('.prompt kbd').forEach((el) => { el.textContent = '点'; });
  }
}

function bindEvents() {
  // 顶栏
  $('#navHome').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    handleAction(b.dataset.action);
  });
  $('#navPlay').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    handleAction(b.dataset.action);
  });

  // 首页
  $('#prevStop').addEventListener('click', () => stepStop(-1));
  $('#nextStop').addEventListener('click', () => stepStop(1));
  $('#startBtn').addEventListener('click', () => { if (!audio.ensure()) return; startJourney(); });
  $('#continueBtn').addEventListener('click', () => { if (!audio.ensure()) return; continueJourney(); });
  $('#homeMapBtn').addEventListener('click', () => openPanel('map'));
  const loopBtn = $('#loopSwitchBtn');
  if (loopBtn) loopBtn.addEventListener('click', () => { if (audio.ensure()) openPanel('loops'); });
  $('#moods').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-weather]'); if (!b) return;
    if (!audio.ensure()) return;
    setWeather(b.dataset.weather);
  });
  // 首页车身颜色色块
  const homePaint = $('#homePaintList');
  if (homePaint) homePaint.addEventListener('click', (e) => {
    const b = e.target.closest('[data-paint]'); if (!b) return;
    setPaint(b.dataset.paint);
  });
  // 首页车型选择
  const homeCars = $('#homeCar');
  if (homeCars) homeCars.addEventListener('click', (e) => {
    const b = e.target.closest('[data-car]'); if (!b) return;
    setModel(b.dataset.car);
  });
  // 游戏内调色盘快捷面板
  if (paintPopEl) {
    paintPopEl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-paint]'); if (!b) return;
      setPaint(b.dataset.paint);
    });
  }
  // 游戏内车型快捷面板
  if (carPopEl) {
    carPopEl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-car]'); if (!b) return;
      setModel(b.dataset.car);
    });
  }
  // 点击调色盘 / 车型面板外部任意处收起
  document.addEventListener('pointerdown', (e) => {
    if (carPopEl && carPopEl.classList.contains('open')) {
      if (!carPopEl.contains(e.target) && !(e.target.closest && e.target.closest('#navPlay button[data-action="car"]'))) closeCarPop();
    }
    if (!paintPopEl || !paintPopEl.classList.contains('open')) return;
    if (paintPopEl.contains(e.target)) return;
    if (e.target.closest && e.target.closest('#navPlay button[data-action="paint"]')) return;
    closePaintPop();
  }, true);

  // 面板
  panelEl.addEventListener('click', (e) => {
    if (e.target.closest('[data-close-panel]') || e.target.closest('#panelClose')) { closePanel(); return; }
    const mapNode = e.target.closest('[data-map-stop]');
    if (mapNode) {
      APP.mapSelected = Number(mapNode.dataset.mapStop);
      if (audio.ensure()) audio.chime('click');
      renderPanel('map');
      return;
    }
    const act = e.target.closest('[data-act]');
    if (!act) return;
    handlePanelAction(act.dataset.act, act.dataset.val, act);
  });
  panelEl.addEventListener('input', (e) => {
    const act = e.target.closest('[data-act="volume"]');
    if (!act) return;
    const val = Number(act.value);
    APP.settings.volume = val;
    act.style.setProperty('--val', `${val}%`);
    audio.ensure();
    audio.setVolume(val / 100);
    const headSmall = act.closest('.setting')?.querySelector('.setting-head small');
    if (headSmall) headSmall.textContent = APP.settings.muted ? '已静音' : `${val}%`;
    persist();
  });
  panelEl.addEventListener('change', (e) => {
    // 滑杆松手后重新渲染，保持数值一致
    if (e.target.closest('[data-act="volume"]')) {
      if (APP.modal === 'pause') {
        const top = panelCard.scrollTop;
        renderPanel('pause');
        panelCard.scrollTop = top;
      }
    }
  });

  // 提示胶囊点击（触屏可用）
  promptEl.addEventListener('click', () => tryInteract());
  walkPromptEl.addEventListener('click', () => tryWalkInteract());
  $('#photoSaveBtn').addEventListener('click', savePhoto);
  $('#photoExitBtn').addEventListener('click', exitPhoto);

  // 键盘
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', (e) => { keys.delete(e.code); });
  window.addEventListener('blur', () => { keys.clear(); touchKeys.clear(); });

  // 指针
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // 触屏按键
  $$('#touch button').forEach((b) => {
    const code = b.dataset.key;
    const press = (e) => { e.preventDefault(); touchKeys.add(code); b.classList.add('active'); if (!audio.ensure()) return; };
    const release = (e) => { touchKeys.delete(code); b.classList.remove('active'); };
    b.addEventListener('pointerdown', press);
    b.addEventListener('pointerup', release);
    b.addEventListener('pointercancel', release);
    b.addEventListener('pointerleave', release);
  });

  window.addEventListener('resize', onResize);
  document.addEventListener('fullscreenchange', () => {});
}

// ---------------------------------------------------------------------------
// 画质与设置
// ---------------------------------------------------------------------------
function applyQuality() {
  const q = QUALITIES.find((x) => x.id === APP.settings.quality) || QUALITIES[1];
  const base = window.devicePixelRatio || 1;
  const dpr = Math.min(2.2, base * (q.id === 'low' ? 0.8 : q.id === 'high' ? 1.5 : 1));
  if (renderer) {
    renderer.setPixelRatio(dpr);
    resizeRenderer();
  }
}

function applyAudioUI() {
  audio.volume = APP.settings.volume / 100;
  audio.setMuted(APP.settings.muted);
  updateAudioUI();
}

function updateAudioUI() {
  $$('button[data-action="sound"]').forEach((b) => {
    b.innerHTML = APP.settings.muted ? ICON.mute : ICON.sound;
    b.classList.toggle('is-off', APP.settings.muted);
    b.dataset.tip = APP.settings.muted ? '已静音 · 点按开启 M' : '声音已开启 · 点按静音 M';
    b.setAttribute('aria-label', APP.settings.muted ? '开启声音' : '关闭声音');
  });
}

function toggleSound() {
  audio.ensure();
  APP.settings.muted = !APP.settings.muted;
  audio.setMuted(APP.settings.muted);
  updateAudioUI();
  persist();
  if (APP.mode === 'play' || APP.mode === 'walk') showToast(APP.settings.muted ? '已静音' : '声音已开启', APP.settings.muted ? '按 M 可以随时恢复' : `主音量 ${APP.settings.volume}%`, 1600);
}

function handleAction(action) {
  switch (action) {
    case 'sound': toggleSound(); break;
    case 'help': openPanel('guide'); break;
    case 'fullscreen': toggleFullscreen(); break;
    case 'map': openPanel('map'); break;
    case 'weather': cycleWeather(); break;
    case 'paint': togglePaintPop(); break;
    case 'car': toggleCarPop(); break;
    case 'camera': cycleCamera(); break;
    case 'photo': enterPhoto(); break;
    case 'pause': openPanel('pause'); break;
  }
}

function toggleFullscreen() {
  const el = document.documentElement;
  if (!document.fullscreenElement) {
    if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => { if (APP.mode === 'play') showToast('无法进入全屏', '当前环境不允许全屏，可使用浏览器菜单', 2200); });
    } else if (APP.mode === 'play') showToast('无法进入全屏', '当前浏览器不支持全屏接口', 2000);
  } else if (document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// 天气
// ---------------------------------------------------------------------------
function setWeather(id, opts = {}) {
  if (!WEATHER[id]) return;
  if (id === APP.weather && !opts.immediate) return;
  const target = makeEnv(WEATHER[id]);
  if (opts.immediate) {
    APP.weather = id;
    APP.weatherTo = target;
    APP.envFrom = null;
    APP.envT = 1;
    lerpEnv(APP.env, target, target, 0);
    world.applyEnv(APP.env);
    if (!opts.skipEnvMap) world.land.refreshEnvMap();
    APP.envDirty = false;
  } else {
    APP.envFrom = cloneEnv(APP.env);
    APP.weather = id;
    APP.weatherTo = target;
    APP.envT = 0;
    APP.envDirty = true;
    if (!opts.silent) audio.chime('click');
  }
  updateWeatherUI();
}

function updateEnvTransition(dt) {
  if (APP.envFrom && APP.envT < 1) {
    APP.envT = Math.min(1, APP.envT + dt / 2.4);
    const k = APP.envT * APP.envT * (3 - 2 * APP.envT);
    lerpEnv(APP.env, APP.envFrom, APP.weatherTo, k);
    if (APP.envDirty && APP.envT > 0.55) {
      world.land.refreshEnvMap();
      APP.envDirty = false;
    }
    if (APP.envT >= 1) APP.envFrom = null;
    world.applyEnv(APP.env);
  }
}

function updateWeatherUI() {
  $$('#moods button').forEach((b) => {
    const on = b.dataset.weather === APP.weather;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const navWeather = $('#navPlay button[data-action="weather"]');
  if (navWeather) {
    navWeather.innerHTML = WEATHER_ICONS[APP.weather];
    navWeather.dataset.tip = `切换天气 T · 当前 ${weatherName()}`;
  }
  updateHomeCaption();
}

function updateHomeCaption() {
  const cap = $('#homeCaption');
  const st = ROUTE.stop(APP.selectedStop);
  if (cap) cap.innerHTML = `<b>${weatherName()} · ${st.tagline}</b>${WEATHER[APP.weather].caption}`;
}

function cycleWeather() {
  if (APP.mode !== 'home' && APP.mode !== 'play') return;
  if (!audio.ensure()) return;
  const next = WEATHER_ORDER[(WEATHER_ORDER.indexOf(APP.weather) + 1) % WEATHER_ORDER.length];
  setWeather(next);
  if (APP.mode === 'play') showToast(`${WEATHER[next].name} · 沿途天气已切换`, WEATHER[next].caption, 3000);
}

function cycleLights() {
  APP.lightMode = APP.lightMode === 'auto' ? 'on' : APP.lightMode === 'on' ? 'off' : 'auto';
  const label = APP.lightMode === 'auto' ? `自动 · ${APP.env.carLight >= 0.45 ? '近光灯' : '车灯关闭'}` : APP.lightMode === 'on' ? '近光灯' : '车灯关闭';
  showToast('车灯', label, 1500);
  audio.chime('click');
  updateEnvUIReadouts();
}

// 双闪：按一下，大灯连闪两下（每下约 0.15 秒，中间隔 0.13 秒，边缘 25ms 淡入淡出）
function triggerHazard() {
  if (APP.mode !== 'play') return;
  if (APP.hazardT != null && APP.time - APP.hazardT < 0.45) return;
  APP.hazardT = APP.time;
  APP.hazardCount = (APP.hazardCount || 0) + 1;
  showToast('双闪', '大灯闪两下', 1200);
  if (audio.ensure()) audio.chime('click');
}

function hazardFlashLevel() {
  if (APP.hazardT == null) return 0;
  const el = APP.time - APP.hazardT;
  if (el >= 0.43) { APP.hazardT = null; return 0; }
  if (el < 0) return 0;
  const pulse = (a, b) => {
    if (el <= a || el >= b) return 0;
    const r = 0.025;
    return Math.min(1, (el - a) / r, (b - el) / r);
  };
  return Math.max(pulse(0, 0.15, el), pulse(0.28, 0.43, el));
}

// ---------------------------------------------------------------------------
// 车型与车身颜色：首页常驻色块 / 游戏内顶栏车型与调色盘 / 暂停设置共用
// ---------------------------------------------------------------------------
function renderPaintLists() {
  const paintHTML = modelPaints().map((p) => `<button class="paint-pill" data-paint="${p.id}"><i style="background:${p.color}"></i><span>${p.name}</span></button>`).join('');
  const homePaintList = $('#homePaintList');
  const popPaintList = $('#paintPopList');
  if (homePaintList) homePaintList.innerHTML = paintHTML;
  if (popPaintList) popPaintList.innerHTML = paintHTML;
  updatePaintUI();
}

function renderCarPickers() {
  const cur = APP.settings.car;
  const homeList = $('#homeCarList');
  if (homeList) {
    homeList.innerHTML = CAR_MODELS.map((m) => `<button class="car-pill${m.id === cur ? ' on' : ''}" data-car="${m.id}" aria-pressed="${m.id === cur ? 'true' : 'false'}"><span>${m.short}</span></button>`).join('');
  }
  const popList = $('#carPopList');
  if (popList) {
    popList.innerHTML = CAR_MODELS.map((m) => {
      const on = m.id === cur;
      return `<button class="car-opt${on ? ' on' : ''}" data-car="${m.id}" style="--from:${m.accentFrom};--to:${m.accentTo}" aria-pressed="${on ? 'true' : 'false'}">
        <span class="car-opt-ico">${ICON.car}</span>
        <span class="car-opt-txt"><b>${m.name}</b><small>${m.en} · ${m.type}</small></span>
        ${on ? '<em class="car-opt-cur">当前</em>' : ''}
      </button>`;
    }).join('');
  }
  updateCarUI();
}

function updateCarUI() {
  const cur = APP.settings.car;
  $$('#homeCarList .car-pill').forEach((b) => {
    const on = b.dataset.car === cur;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  $$('#carPopList .car-opt').forEach((b) => {
    const on = b.dataset.car === cur;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    let em = b.querySelector('.car-opt-cur');
    if (on && !em) {
      em = document.createElement('em');
      em.className = 'car-opt-cur';
      em.textContent = '当前';
      b.appendChild(em);
    } else if (!on && em) {
      em.remove();
    }
  });
  const btn = $('#navPlay button[data-action="car"]');
  if (btn) btn.dataset.tip = `切换车型 · 当前${modelObj().name}`;
}

function updatePaintUI() {
  const cur = APP.settings.paint;
  $$('#homePaintList .paint-pill, #paintPopList .paint-pill').forEach((b) => {
    const on = b.dataset.paint === cur;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const btn = $('#navPlay button[data-action="paint"]');
  if (btn) btn.dataset.tip = `车身颜色 · 当前 ${paintObj().name}`;
}

function setPaint(id, opts = {}) {
  if (!modelPaints().some((p) => p.id === id)) return;
  const changed = APP.settings.paint !== id;
  APP.settings.paint = id;
  if (car) car.setPaint(paintObj().color);
  persist();
  updatePaintUI();
  if (APP.modal === 'pause') rerenderPause();
  if (changed && !opts.silent) {
    if (audio.ensure()) audio.chime('click');
    if (APP.mode === 'play' && !APP.modal) showToast(`车身颜色 · ${paintObj().name}`, '车漆已换好，继续上路', 1400);
  }
}

function setModel(id, opts = {}) {
  if (!CAR_MODELS.some((m) => m.id === id)) return;
  const changed = APP.settings.car !== id;
  APP.settings.car = id;
  const m = modelObj();
  let paintChanged = false;
  // 换车型时默认换回这台车的招牌车漆，用户可以再随手改
  if (changed && m.paintDefault && APP.settings.paint !== m.paintDefault) {
    APP.settings.paint = m.paintDefault;
    paintChanged = true;
  }
  if (!m.paints.includes(APP.settings.paint)) {
    APP.settings.paint = m.paintDefault;
    paintChanged = true;
  }
  if (car) {
    car.setModel(id);
    car.setPaint(paintObj().color);
    if (APP.mode === 'home') {
      placeHomeCar();
      snapHomeCamera();
    } else if (APP.mode === 'play') {
      placeCarFromState();
      snapDriveCamera();
    }
    car.updateVisual(0, { speed: 0, steer: 0 });
    car.setLights(APP.lightLevel);
    car.setFlash(hazardFlashLevel());
  }
  audio.engineTone = m.engineTone || 0;
  persist();
  renderPaintLists();
  renderCarPickers();
  if (APP.modal === 'pause') rerenderPause();
  if (changed && !opts.silent) {
    if (audio.ensure()) audio.chime('click');
    if ((APP.mode === 'home' || APP.mode === 'play') && !APP.modal) {
      showToast(`座驾 · ${m.name}`, `${m.tagline}${paintChanged ? ` · 车漆换成了${paintObj().name}` : ''}`, 2400);
    }
  }
}

function openCarPop() {
  if (!carPopEl || APP.mode !== 'play') return;
  closePaintPop();
  updateCarUI();
  carPopEl.classList.add('open');
  carPopEl.setAttribute('aria-hidden', 'false');
  const btn = $('#navPlay button[data-action="car"]');
  if (btn) btn.classList.add('is-active');
}

function closeCarPop() {
  if (!carPopEl || !carPopEl.classList.contains('open')) return;
  carPopEl.classList.remove('open');
  carPopEl.setAttribute('aria-hidden', 'true');
  const btn = $('#navPlay button[data-action="car"]');
  if (btn) btn.classList.remove('is-active');
}

function toggleCarPop() {
  if (!carPopEl || APP.mode !== 'play') return;
  if (carPopEl.classList.contains('open')) closeCarPop(); else openCarPop();
}

function openPaintPop() {
  if (!paintPopEl || APP.mode !== 'play') return;
  closeCarPop();
  updatePaintUI();
  paintPopEl.classList.add('open');
  paintPopEl.setAttribute('aria-hidden', 'false');
  const btn = $('#navPlay button[data-action="paint"]');
  if (btn) btn.classList.add('is-active');
}

function closePaintPop() {
  if (!paintPopEl || !paintPopEl.classList.contains('open')) return;
  paintPopEl.classList.remove('open');
  paintPopEl.setAttribute('aria-hidden', 'true');
  const btn = $('#navPlay button[data-action="paint"]');
  if (btn) btn.classList.remove('is-active');
}

function togglePaintPop() {
  if (!paintPopEl || APP.mode !== 'play') return;
  if (paintPopEl.classList.contains('open')) closePaintPop(); else openPaintPop();
}

function updateCarLights(dt) {
  let target = APP.env.carLight >= 0.45 ? 1 : 0;
  if (APP.lightMode === 'on') target = 1;
  else if (APP.lightMode === 'off') target = 0;
  APP.lightLevel = damp(APP.lightLevel, target, 5, dt);
  if (car) {
    car.setLights(APP.lightLevel);
    car.setFlash(hazardFlashLevel());
  }
}

function lightText() {
  if (APP.lightMode === 'on') return '近光灯';
  if (APP.lightMode === 'off') return '车灯关闭';
  return APP.env.carLight >= 0.45 ? '近光灯' : '车灯关闭';
}

function updateEnvUIReadouts() {
  const lv = $('#lightVal');
  if (lv) lv.textContent = lightText();
}

// ---------------------------------------------------------------------------
// 对向来车
// ---------------------------------------------------------------------------
function resetTraffic(home) {
  if (!traffic) return;
  const isHome = home === undefined ? APP.mode === 'home' : !!home;
  const refS = isHome ? ROUTE.stop(APP.selectedStop).s : APP.car.s;
  traffic.resetAround(refS, { home: isHome });
}

function updateTraffic(dt, time) {
  if (!traffic || APP.modal || APP.trafficFrozen) return;
  stepTraffic(dt, time);
}

// 推进一次车流（渲染循环与自动化步进共用）；拍照模式不调用，冻结车流方便取景
function stepTraffic(dt, time) {
  const mode = APP.mode;
  if (mode !== 'play' && mode !== 'home' && mode !== 'walk' && mode !== 'cinema') return;
  const isHome = mode === 'home';
  const refS = isHome ? ROUTE.stop(APP.selectedStop).s : APP.car.s;
  const player = mode === 'play' && !APP.autoPark && !APP.modal ? { s: APP.car.s, lat: APP.car.lat } : null;
  traffic.update(dt, time, APP.env, refS, player);
  if (player) checkTrafficHit(time);
}

// 玩家压到对向车道与来车擦碰：本车被顶回右侧并掉速
function checkTrafficHit(time) {
  const c = APP.car;
  if (time - (APP.lastTrafficHit ?? -10) < 1.8) return;
  for (const n of traffic.cars) {
    const ds = ROUTE.signedDistance(c.s, n.s); // 来车在玩家前方（里程更大）为正
    const dl = c.lat - n.lat;
    if (Math.abs(ds) < 4.7 && Math.abs(dl) < 2.1) {
      APP.lastTrafficHit = time;
      let push = dl >= 0 ? 1 : -1;
      const pushed = n.lat + push * 2.35;
      if (pushed > LANE_LIMIT || pushed < -LANE_LIMIT) push = -push;
      c.cruise = false;
      c.speed = c.speed > 0 ? Math.max(0, c.speed * 0.22 - 1.2) : c.speed * 0.35;
      c.lat = clamp(n.lat + push * 2.35, -LANE_LIMIT, LANE_LIMIT);
      c.latVel = push * 3.4;
      c.s = ROUTE.normS(c.s - Math.sign(ds || 1) * 0.7);
      showToast('擦碰来车', '对向车都靠左侧行驶，回到右边车道再走 · 按 R 可回正', 2600);
      audio.thud();
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// 首页
// ---------------------------------------------------------------------------
function enterHome(opts = {}) {
  if (!opts.initial && APP.progressActive) {
    persist();
    APP.progressActive = false;
  }
  APP.autoPark = null;
  APP.cinema = null;
  APP.walk.trail = null;
  APP.car.cruise = false;
  APP.car.speed = 0;
  APP.car.latVel = 0;
  APP.car.steerVis = 0;
  APP.car.brakingVis = 0;
  APP.car.accelVis = 0;
  APP.destination = null;
  APP.lightMode = 'auto';
  APP.cam = { mode: 0, yaw: 0, pitch: 0, zoom: 1, lastDrag: -100 };
  setMode('home');
  closePanel(true);
  APP.parkCandidate = -1;
  promptEl.classList.remove('on');
  $('#cruiseChip').classList.remove('on');
  audio.setScene('home');
  audio.setDriveProps({ active: false, speed: 0, throttle: 0, rain: APP.env.rain });
  APP.selectedStop = clamp(APP.selectedStop | 0, 0, ROUTE.stops.length - 1);
  placeHomeCar();
  updateHomeUI();
  snapHomeCamera();
  resetTraffic(true);
  refreshContinueBtn();
  car.updateVisual(0, { speed: 0, steer: 0 });
  updateWeatherUI();
}

function placeHomeCar() {
  const st = ROUTE.stop(APP.selectedStop);
  poseCarOnRoad(car.root, st.s, 0, ROAD_LIFT + 0.005, ROUTE.yawAt(st.s));
}

function stepStop(dir) {
  if (APP.mode !== 'home' || APP.modal) return;
  const next = (APP.selectedStop + dir + ROUTE.stops.length) % ROUTE.stops.length;
  if (audio.ensure()) audio.chime('click');
  withFade(() => {
    APP.selectedStop = next;
    placeHomeCar();
    updateHomeUI();
    snapHomeCamera();
    resetTraffic(true);
  }, 230, 60);
}

function setSelectedStop(idx) {
  APP.selectedStop = clamp(idx, 0, ROUTE.stops.length - 1);
  if (APP.mode === 'home') {
    placeHomeCar();
    updateHomeUI();
    snapHomeCamera();
    resetTraffic(true);
  }
}

function updateHomeUI() {
  const st = ROUTE.stop(APP.selectedStop);
  const next = ROUTE.stop((APP.selectedStop + 1) % ROUTE.stops.length);
  $('#totalKm').textContent = fmtKm(ROUTE.totalKm);
  $('#fromName').textContent = st.name;
  $('#toName').textContent = next.name;
  $('#legsDist').textContent = fmtKm(ROUTE.forwardDistance(st.s, next.s) * ROUTE.kmPerUnit);
  $('#homeSideNote').lastElementChild.textContent = `${st.name} · 海拔 ${st.altitude.toLocaleString('en-US')} m`;
  updateHomeCaption();
}

function refreshContinueBtn() {
  const btn = $('#continueBtn');
  const p = APP.savedProgress;
  if (p && p.active && Array.isArray(p.visited)) {
    const near = ROUTE.nearestStop(Number(p.s) || 0);
    const km = (Number(p.s) || 0) * ROUTE.kmPerUnit;
    btn.hidden = false;
    btn.innerHTML = `${ICON.play}<span>继续上次旅程 · 从${ROUTE.stop(near.index).name}出发 · 已行驶 ${km.toFixed(1)} km</span>`;
  } else {
    btn.hidden = true;
  }
}

function continueJourney() {
  const p = APP.savedProgress;
  if (!p || !Array.isArray(p.visited)) return;
  startJourney(p);
}

// ---------------------------------------------------------------------------
// 相机
// ---------------------------------------------------------------------------
function snapHomeCamera() {
  const cfg = homeCam(APP.selectedStop);
  desiredHomeCamera(APP.camPos, APP.camLook);
  APP.camFov = cfg.fov;
}

function desiredHomeCamera(outPos, outLook) {
  const st = ROUTE.stop(APP.selectedStop);
  const cfg = homeCam(APP.selectedStop);
  const carPos = car.root.position;
  const dir = _hd;
  if (cfg.target) {
    dir.set(cfg.target[0] - st.pos.x, 0, cfg.target[1] - st.pos.z);
  } else {
    const yaw = ROUTE.yawAt(st.s);
    dir.set(Math.sin(yaw), 0, Math.cos(yaw));
  }
  dir.normalize();
  const left = _he.set(dir.z, 0, -dir.x);
  const time = APP.time;
  // 低矮的车（跑车/轿跑 SUV）把机位按车高收近一点，画面里的车不会显得太小
  const sizeK = clamp(car.anchor / 2.15, 0.86, 1.0);
  const sway = Math.sin(time * 0.13 + APP.selectedStop * 1.7) * 0.45;
  _hc.set(0, (cfg.height + Math.sin(time * 0.12) * 0.08) * sizeK, 0);
  outPos.copy(carPos)
    .addScaledVector(dir, (-cfg.dist + Math.sin(time * 0.09 + 0.6) * 0.55) * sizeK)
    .addScaledVector(left, (cfg.leftOff + sway) * sizeK)
    .add(_hc);
  _hc.set(0, cfg.lookRise + Math.sin(time * 0.1 + 1) * 0.25, 0);
  outLook.copy(carPos)
    .addScaledVector(dir, cfg.lookAhead + Math.sin(time * 0.07) * 0.5)
    .addScaledVector(left, cfg.lookLeft || 0)
    .add(_hc);
  const ground = world.heightAt(outPos.x, outPos.z) + 1.25;
  if (outPos.y < ground) outPos.y = ground;
}

function updateHome(dt, time) {
  desiredHomeCamera(_ha, _hb);
  APP.camPos.lerp(_ha, 1 - Math.exp(-2.4 * dt));
  APP.camLook.lerp(_hb, 1 - Math.exp(-2.4 * dt));
  APP.camFov = damp(APP.camFov, homeCam(APP.selectedStop).fov, 3, dt);
  car.updateVisual(dt, { speed: 0, steer: 0, latVel: 0, accel: 0, braking: 0 });
  const yaw = car.root.rotation.y;
  APP.focus.copy(car.root.position).add(_v1.set(Math.sin(yaw) * 7, 0, Math.cos(yaw) * 7));
  audio.setDriveProps({ active: false, speed: 0, throttle: 0, rain: APP.env.rain, gearBoost: 0 });
}

function carSlipYaw() {
  return clamp(APP.car.latVel * 0.022, -0.055, 0.055);
}

// ---------------------------------------------------------------------------
// 相机防穿地 / 防穿墙
//   地形在道路走廊被压平到路面以下，可见地形又是网格双线性插值的结果；
//   只按解析高度判断，下坡时车后的路面和路堑边坡会把镜头吃进去。
//   这里统一用「可见网格 + 路面」的高度，并沿车到镜头的视线做遮挡收缩。
// ---------------------------------------------------------------------------
function cameraGroundAt(x, z) {
  const land = world.land;
  let g = Math.max(land.heightAt(x, z), land.meshHeightAt(x, z));
  const nr = land.nearestRoute(x, z);
  if (nr.d < 15) {
    // 沥青路面 / 港湾 / 路肩的实际高度（下坡时车后的路面比车更高）
    g = Math.max(g, nr.y + ROAD_LIFT + 0.06 + (nr.d > ROAD_HALF + 0.2 ? 0.05 : 0));
  }
  return g;
}

// 从 anchor 沿视线检查到 pos：
//   · 需要抬高不多（例如只是被下坡时车后的路面挡住）就把镜头抬起来，别贴到车尾；
//   · 被山体/路堑挡死时再沿视线把相机拉近（不低于 minT）。
function keepCameraClear(anchorV, pos, pad = 0.95, minT = 0.22, maxLift = 2.3) {
  const dx = pos.x - anchorV.x, dy = pos.y - anchorV.y, dz = pos.z - anchorV.z;
  if (dx * dx + dy * dy + dz * dz < 1e-4) return 1;
  const steps = 9;
  let hitT = 1;
  let liftNeed = 0;
  let tPrev = 0;
  let gapPrev = anchorV.y - (cameraGroundAt(anchorV.x, anchorV.z) + pad);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const gap = anchorV.y + dy * t - (cameraGroundAt(anchorV.x + dx * t, anchorV.z + dz * t) + pad);
    if (gap < 0) {
      // 镜头抬高 Δ 时该采样点抬高 Δ·t，所以需要抬 Δ ≥ -gap / t
      liftNeed = Math.max(liftNeed, -gap / t);
      if (hitT === 1) {
        const k = gapPrev / Math.max(1e-4, gapPrev - gap);
        hitT = clamp(tPrev + (t - tPrev) * k - 0.03, minT, 1);
      }
    }
    tPrev = t;
    gapPrev = gap;
  }
  if (liftNeed > 0) {
    if (liftNeed <= maxLift) {
      pos.y += liftNeed;
    } else if (hitT < 1) {
      pos.set(anchorV.x + dx * hitT, anchorV.y + dy * hitT, anchorV.z + dz * hitT);
    }
  }
  const floor = cameraGroundAt(pos.x, pos.z) + pad * 0.86;
  if (pos.y < floor) pos.y = floor;
  return hitT;
}

function desiredDriveCamera(outPos, outLook, time) {
  const c = APP.car;
  const mode = APP.cam.mode;
  const speedAbs = Math.abs(c.speed);
  const sr = clamp(speedAbs / VMAX, 0, 1);
  const yaw = car.root.rotation.y - carSlipYaw(); // 道路航向
  const fwd = _v1.set(Math.sin(yaw), 0, Math.cos(yaw));
  const right = _v2.set(-fwd.z, 0, fwd.x);
  const carPos = car.root.position;
  const oy = APP.cam.yaw;
  const op = APP.cam.pitch;
  const zoom = APP.cam.zoom;
  let fov = 56;

  if (mode === 0) {
    // 车尾跟随：支持拖动环顾与滚轮缩放
    const dist = (8.8 + sr * 1.8) / Math.sqrt(zoom);
    const ang = yaw + Math.PI + oy;
    const h = clamp(car.anchor + 1.0 + sr * 0.12 + op * 3.4, 1.25, 10.5) / Math.sqrt(zoom * 0.6 + 0.4);
    outPos.set(carPos.x + Math.sin(ang) * dist, carPos.y + h, carPos.z + Math.cos(ang) * dist);
    const cosO = Math.cos(oy);
    const ahead = 9.5 * cosO * (cosO > 0 ? 1 : 0.55);
    outLook.copy(carPos).addScaledVector(fwd, ahead).add(_cy.set(0, car.lookY + op * 2.4, 0));
    fov = 56 + sr * 5;
  } else if (mode === 1) {
    const dist = 16.2 / Math.sqrt(zoom);
    const ang = yaw + Math.PI + oy;
    outPos.set(carPos.x + Math.sin(ang) * dist, carPos.y + car.anchor + 4.85 + op * 5.0, carPos.z + Math.cos(ang) * dist);
    const cosO = Math.cos(oy);
    outLook.copy(carPos).addScaledVector(fwd, 11.5 * cosO * (cosO > 0 ? 1 : 0.5)).add(_cy.set(0, car.anchor + 0.25 + op * 2, 0));
    fov = 46;
  } else if (mode === 2) {
    // 前挡驾驶视线：眼睛落在中国驾驶席（左侧）的前挡风玻璃后方，略微偏左，
    // 视线越过引擎盖看路；不再是悬在车顶上方的高机位。眼位随车型变化。
    const eye = car.eye;
    outPos.copy(carPos)
      .addScaledVector(right, -eye.left)
      .addScaledVector(fwd, eye.back);
    outPos.y += eye.height;
    const ang = yaw + oy * 0.9;
    const lookDist = 18;
    outLook.set(
      outPos.x + Math.sin(ang) * lookDist,
      outPos.y - eye.lookDown + op * 5.4,
      outPos.z + Math.cos(ang) * lookDist,
    );
    fov = 60 + sr * 4;
    return;
  } else {
    // 电影巡航：围着车慢慢转
    const ang = yaw + 2.3 + Math.sin(time * 0.065) * 0.62;
    const dist = 10.6 + Math.sin(time * 0.047 + 0.8) * 1.5;
    const h = car.anchor + 0.6 + Math.sin(time * 0.08) * 0.5;
    outPos.set(carPos.x + Math.sin(ang) * dist, carPos.y + h, carPos.z + Math.cos(ang) * dist);
    outLook.copy(carPos).addScaledVector(fwd, 0.6).add(_cy.set(0, car.lookY - 0.15, 0));
    fov = 42;
    return;
  }
  // 防穿地/穿墙：沿车顶到镜头的视线检查真实地形网格与路面
  _camAnchor.set(carPos.x, carPos.y + car.anchor, carPos.z);
  keepCameraClear(_camAnchor, outPos, mode === 1 ? 1.2 : 0.95, 0.26);
}

function snapDriveCamera() {
  // 前挡驾驶视线直接贴合
  desiredDriveCamera(APP.camPos, APP.camLook, APP.time);
  APP.camFov = APP.cam.mode === 0 ? 56 : APP.cam.mode === 1 ? 46 : APP.cam.mode === 2 ? 60 : 42;
}

function updateDriveCamera(dt, time) {
  // 松手后，行驶中镜头缓慢回到车后
  if (dt > 0 && !APP.dragging) {
    const idle = time - APP.cam.lastDrag;
    if (idle > 2.6 && Math.abs(APP.car.speed) > 2.2 && APP.cam.mode !== 3) {
      APP.cam.yaw = damp(APP.cam.yaw, 0, 1.5, dt);
      APP.cam.pitch = damp(APP.cam.pitch, 0, 1.5, dt);
    }
  }
  desiredDriveCamera(_v3, _v4, time);
  if (APP.cam.mode === 2) {
    // 前挡驾驶视线：镜头刚性固定在座舱里，不能有跟随延迟，否则高速时会被甩到后排/车外
    APP.camPos.copy(_v3);
    APP.camLook.copy(_v4);
  } else {
    const lambda = APP.cam.mode === 3 ? 3.2 : 6.5;
    APP.camPos.lerp(_v3, 1 - Math.exp(-lambda * dt));
    APP.camLook.lerp(_v4, 1 - Math.exp(-(lambda + 1.2) * dt));
  }
  let targetFov;
  const sr = clamp(Math.abs(APP.car.speed) / VMAX, 0, 1);
  if (APP.cam.mode === 0) targetFov = 56 + sr * 5;
  else if (APP.cam.mode === 1) targetFov = 46;
  else if (APP.cam.mode === 2) targetFov = 60 + sr * 4;
  else targetFov = 42;
  APP.camFov = damp(APP.camFov, targetFov, 3.2, dt);
  // 前挡驾驶视线固定在座舱内，不需要防穿校正
  if (APP.cam.mode === 2) return;
  // 插值后的位置再用同一套规则校正一次（换视角、下坡、靠山一侧拖镜头时防穿模）
  const cp = car.root.position;
  _camAnchor.set(cp.x, cp.y + car.anchor, cp.z);
  keepCameraClear(_camAnchor, APP.camPos, APP.cam.mode === 2 ? 0.85 : 0.92, 0.2);
}

function cycleCamera() {
  if (APP.mode !== 'play') return;
  APP.cam.mode = (APP.cam.mode + 1) % CAM_MODES.length;
  APP.cam.yaw = 0;
  APP.cam.pitch = 0;
  APP.cam.zoom = 1;
  APP.cam.lastDrag = -100;
  const m = CAM_MODES[APP.cam.mode];
  showToast(`视角 · ${m.name}`, `${m.tip} · 按 C 继续切换`, 1900);
  audio.chime('click');
  snapDriveCamera();
}

// ---------------------------------------------------------------------------
// 开始旅程
// ---------------------------------------------------------------------------
function startJourney(resume = null) {
  if (APP.busy) return;
  audio.ensure();
  const rnd0 = mulberry32(1);
  void rnd0;
  const isResume = !!resume && typeof resume.s === 'number';
  const startStop = isResume ? clamp(Number(resume.startStop) || 0, 0, ROUTE.stops.length - 1) : APP.selectedStop;
  const startS = isResume ? ROUTE.normS(Number(resume.s) || 0) : ROUTE.stop(startStop).s;
  const weather = isResume && WEATHER[resume.weather] ? resume.weather : APP.weather;
  const visited = new Set(isResume && Array.isArray(resume.visited) ? resume.visited.filter((i) => i >= 0 && i < ROUTE.stops.length) : [startStop]);
  const trails = new Set(isResume && Array.isArray(resume.trails) ? resume.trails.filter((i) => i >= 0 && i < ROUTE.stops.length) : []);
  const near = ROUTE.nearestStop(startS);

  withFade(() => {
    if (isResume) {
      visited.add(near.index);
      if (near.dist < 18 && ROUTE.stop(near.index).trail && resume.trails && resume.trails.includes(near.index)) {
        // 保留用户手账
      }
    }
    APP.startStop = startStop;
    APP.visited = visited;
    APP.trailsDone = trails;
    APP.car.s = startS;
    APP.car.lat = LANE_CENTER;
    APP.car.latVel = 0;
    APP.car.speed = 0;
    APP.car.steerVis = 0;
    APP.car.accelVis = 0;
    APP.car.brakingVis = 0;
    APP.car.cruise = false;
    APP.autoPark = null;
    APP.cinema = null;
    APP.walk.trail = null;
    APP.destination = isResume && resume.destination != null && ROUTE.stop(Number(resume.destination)) ? Number(resume.destination) : null;
    APP.destApproach = APP.destination != null ? ROUTE.forwardDistance(startS, ROUTE.stop(APP.destination).s) < 45 : false;
    APP.lastStampStop = near.index;
    APP.lastHit = -10;
    APP.progressActive = true;
    APP.lightMode = 'auto';
    APP.cam = { mode: 0, yaw: 0, pitch: 0, zoom: 1, lastDrag: -100 };
    APP.parkCandidate = -1;
    APP.lastNavKey = '';
    keys.clear(); touchKeys.clear();
    if (APP.weather !== weather) setWeather(weather, { immediate: true });
    APP.modal = null;
    panelEl.classList.remove('open');
    document.body.classList.remove('sheet-open');
    setMode('play');
    appEl.dataset.mode = 'play';
    placeCarFromState();
    resetTraffic(false);
    car.updateVisual(0, { speed: 0, steer: 0 });
    snapDriveCamera();
    audio.setScene('drive');
    audio.chime('start');
    APP.car.parked = false;
    APP.car.nearS = startS;
    updateProgressStopsUI();
    persist();
  });

  const st = ROUTE.stop(startStop);
  setTimeout(() => {
    if (APP.mode !== 'play') return;
    if (isResume) {
      showToast(`继续旅程 · ${ROUTE.nearestStop(APP.car.s).index === startStop ? st.name : ROUTE.stop(ROUTE.nearestStop(APP.car.s).index).name}`, `已行驶 ${(APP.car.s * ROUTE.kmPerUnit).toFixed(1)} km · 按 N 可重新选择目的地`, 3600);
    } else {
      const next = ROUTE.stop((startStop + 1) % ROUTE.stops.length);
      showToast(`旅程开始 · ${st.name}`, `下一站 ${next.name} · ${fmtKm(ROUTE.forwardDistance(st.s, next.s) * ROUTE.kmPerUnit)} · 按 W 出发`, 4200);
    }
  }, 650);
}

// ---------------------------------------------------------------------------
// 车辆位姿与驾驶
// ---------------------------------------------------------------------------
// 前后轮轴在车身局部坐标里的 z 偏移随车型变化（见 car.js / carmodels.js 的 axleF / axleR）
/**
 * 把车摆到路面上：用前后轴各自的路面高度求纵向坡度，车身绕横向轴俯仰，
 * 并调整根节点高度让前后轮接地点同时落在路面上（避免上坡时前轮陷进沥青）。
 */
function poseCarOnRoad(root, s, lat, lift, yaw) {
  const axleF = car.axleF;
  const axleR = car.axleR;
  const yF = ROUTE.posAt(s + axleF, lat, lift).y;
  const yR = ROUTE.posAt(s + axleR, lat, lift).y;
  const slope = (yF - yR) / (axleF - axleR);
  const c = Math.sqrt(1 + slope * slope);
  root.position.copy(ROUTE.posAt(s, lat, lift));
  // 轮心到接地点沿车身法向计算，按前后轮误差平方最小取根节点高度
  root.position.y = 0.5 * (yF + yR - (axleF + axleR) * slope / c);
  root.rotation.order = 'YXZ';
  root.rotation.set(-Math.atan(slope), yaw, 0);
}

function placeCarFromState() {
  const c = APP.car;
  const inBay = Math.abs(c.lat) > (LANE_LIMIT + 0.6);
  poseCarOnRoad(car.root, c.s, c.lat, ROAD_LIFT + (inBay ? BAY_EXTRA_LIFT : 0), ROUTE.yawAt(c.s) + carSlipYaw());
}

function updateCruise(dt, time) {
  const c = APP.car;
  let target = 20.2;
  const kAhead = ROUTE.maxCurvatureAhead(c.s, 6, 36);
  if (kAhead > 0.001) target = Math.min(target, Math.sqrt(3.4 / kAhead));
  target = clamp(target, 8.2, 20.2);
  const grade = ROUTE.gradeAt(c.s);
  target *= 1 - clamp(grade * 1.4, -0.16, 0.24);

  let stopForDest = false;
  if (APP.destination != null) {
    const fd = ROUTE.forwardDistance(c.s, ROUTE.stop(APP.destination).s);
    if (fd < 78) {
      target = Math.min(target, Math.max(2.4, fd * 0.25));
      if (fd < 3.2) stopForDest = true;
    }
  }
  // 回到右侧车道
  const laneVel = clamp((LANE_CENTER - c.lat) * 2.0, -2.8, 2.8);
  c.latVel = damp(c.latVel, laneVel, 4, dt);
  c.lat += c.latVel * dt;
  if (c.lat > LANE_LIMIT) { c.lat = LANE_LIMIT; c.latVel = Math.min(0, c.latVel); }
  if (c.lat < -LANE_LIMIT) { c.lat = -LANE_LIMIT; c.latVel = Math.max(0, c.latVel); }

  let braking = 0;
  if (stopForDest) {
    const prev = c.speed;
    c.speed = Math.max(0, c.speed - 14 * dt);
    braking = prev > c.speed + 0.01 ? 0.6 : 0.3;
  } else if (c.speed < target) {
    c.speed = Math.min(target, c.speed + 5.2 * dt);
  } else {
    c.speed = Math.max(target, c.speed - 8.5 * dt);
    braking = 0.45;
  }
  c.steerVis = damp(c.steerVis, clamp(-c.latVel * 0.08, -0.45, 0.45), 4, dt);
  c.brakingVis = damp(c.brakingVis, braking, 7, dt);
  c.accelVis = damp(c.accelVis, 0, 5, dt);

  if (APP.destination != null && stopForDest && c.speed < 0.4) {
    const st = ROUTE.stop(APP.destination);
    c.s = st.s;
    c.speed = 0;
    c.latVel = 0;
    c.cruise = false;
    APP.destination = null;
    APP.destApproach = false;
    showToast(`已抵达 · ${st.name}`, st.trail ? `已经停稳，按 F 停车去走${st.trailName}` : '沿路看看，或按 N 再选下一个目的地', 4200);
    audio.chime('stamp');
    persist();
  }
}

function hitGuardrail(time) {
  const c = APP.car;
  if (time - APP.lastHit < 1.0) return;
  APP.lastHit = time;
  c.speed *= 0.86;
  c.latVel *= -0.18;
  showToast('擦碰护栏', '按 R 回到右侧车道，弯前记得松一点油', 2000);
  audio.thud();
}

function updatePlay(dt, time) {
  if (APP.modal) return;
  const c = APP.car;

  // ---- 自动泊车 ----
  if (APP.autoPark) {
    const ap = APP.autoPark;
    const st = ROUTE.stop(ap.idx);
    ap.t = Math.min(1, ap.t + dt / 1.05);
    const k = ap.t * ap.t * (3 - 2 * ap.t);
    c.s = ROUTE.normS(st.s + ap.sOff * (1 - k));
    c.lat = lerp(ap.fromLat, st.side * BAY_CENTER, k);
    c.latVel = 0;
    c.speed = 0;
    c.steerVis = damp(c.steerVis, clamp((st.side * BAY_CENTER - ap.fromLat) * 0.14, -0.55, 0.55) * Math.sin(k * Math.PI), 8, dt);
    c.brakingVis = damp(c.brakingVis, k > 0.25 ? 0.8 : 0, 7, dt);
    poseCarOnRoad(car.root, c.s, c.lat, ROAD_LIFT + (Math.abs(c.lat) > 5 ? BAY_EXTRA_LIFT : 0), ROUTE.yawAt(c.s) - c.steerVis * 0.15);
    car.updateVisual(dt, { speed: 0, steer: c.steerVis, latVel: 0, accel: 0, braking: c.brakingVis });
    audio.setDriveProps({ active: true, speed: 0, throttle: 0.2, rain: APP.env.rain, gearBoost: 0 });
    updateDriveCamera(dt, time);
    APP.focus.copy(car.root.position);
    if (ap.t >= 1 && !ap.handing) {
      ap.handing = true;
      beginWalk(ap.idx);
    }
    return;
  }

  const thr = down('KeyW') || down('ArrowUp');
  const brk = down('KeyS') || down('ArrowDown');
  const left = down('KeyA') || down('ArrowLeft');
  const right = down('KeyD') || down('ArrowRight');
  const hb = down('Space');
  const steerInput = (right ? 1 : 0) - (left ? 1 : 0);
  const prevSpeed = c.speed;

  // 手动输入接管巡航
  if (c.cruise && (thr || brk || left || right || hb)) {
    c.cruise = false;
    APP.destApproach = APP.destination != null ? ROUTE.forwardDistance(c.s, ROUTE.stop(APP.destination).s) < 45 : false;
    showToast('已退出巡航', '方向盘交还给你', 1700);
  }

  const grade = ROUTE.gradeAt(c.s);
  if (c.cruise) {
    updateCruise(dt, time);
  } else {
    let accel = 0;
    if (thr) {
      const ratio = clamp(Math.max(0, c.speed) / VMAX, 0, 1);
      let f = 1 - ratio * 0.55;
      if (grade > 0) f *= 1 - clamp(grade * 2.0, 0, 0.32);
      else f *= 1 + clamp(-grade * 1.4, 0, 0.16);
      accel += ACC * f;
    }
    if (brk) {
      if (c.speed > 0.35) accel -= BRAKE;
      else if (c.speed > -REV_MAX) accel -= REV_ACC;
    }
    if (hb) {
      const dec = HB_DECEL * dt;
      if (Math.abs(c.speed) <= dec) c.speed = 0;
      else c.speed -= Math.sign(c.speed) * dec;
    }
    if (!thr && !brk) {
      const dec = (1.0 + 0.04 * Math.abs(c.speed)) * dt;
      if (Math.abs(c.speed) <= dec) c.speed = 0;
      else c.speed -= Math.sign(c.speed) * dec;
    }
    c.speed += accel * dt;
    c.speed = clamp(c.speed, -REV_MAX, VMAX);
    if (c.speed > VMAX - 0.2 && !thr) c.speed = Math.max(VMAX - 0.2, c.speed - 2 * dt);

    // 横向转向（道路坐标下的车道移动）
    const sr = clamp(Math.abs(c.speed) / VMAX, 0, 1);
    const assist = APP.settings.assist;
    let targetLatVel = 0;
    const dirSign = c.speed < -0.25 ? -1 : 1;
    const steerGain = assist === 'native' ? 4.9 : assist === 'easy' ? 4.0 : 4.35;
    if (steerInput !== 0) {
      targetLatVel = steerInput * steerGain * (1 - sr * 0.4) * dirSign * clamp(0.35 + Math.abs(c.speed) / 4.5, 0, 1);
    } else {
      const laneTarget = LANE_CENTER;
      if (assist === 'easy') targetLatVel = clamp(-(c.lat - laneTarget) * 1.25, -2.7, 2.7);
      else if (assist === 'standard') targetLatVel = clamp(-(c.lat - laneTarget) * 0.42, -1.25, 1.25);
    }
    c.latVel = damp(c.latVel, targetLatVel, hb ? 3.8 : 6.5, dt);
    c.lat += c.latVel * dt;
    if (c.lat > LANE_LIMIT) {
      c.lat = LANE_LIMIT;
      if (c.latVel > 0.35) hitGuardrail(time);
      c.latVel = Math.min(0, c.latVel);
    } else if (c.lat < -LANE_LIMIT) {
      c.lat = -LANE_LIMIT;
      if (c.latVel < -0.35) hitGuardrail(time);
      c.latVel = Math.max(0, c.latVel);
    }

    c.steerVis = damp(c.steerVis, steerInput * 0.82, 7, dt);
    c.brakingVis = damp(c.brakingVis, brk && c.speed > 0.2 ? 1 : (hb && Math.abs(c.speed) > 0.5 ? 0.7 : 0), 9, dt);
    c.accelVis = damp(c.accelVis, clamp((c.speed - prevSpeed) / Math.max(dt, 0.001), -30, 14), 5, dt);
  }

  // 位置推进
  c.s = ROUTE.normS(c.s + c.speed * dt);
  placeCarFromState();
  car.updateVisual(dt, { speed: c.speed, steer: c.cruise ? c.steerVis : c.steerVis, latVel: c.latVel, accel: c.accelVis, braking: c.brakingVis });

  // 音频
  const audioGear = Math.round(clamp(Math.abs(c.speed) / 7, 0, 4));
  audio.setDriveProps({
    active: true, speed: c.speed, throttle: c.cruise ? (c.speed < 20 ? 0.55 : 0.15) : (thr ? 1 : 0),
    rain: APP.env.rain, gearBoost: audioGear * 4,
  });

  // ---- 经过站点 ----
  const near = ROUTE.nearestStop(c.s);
  if (near.dist < 16 && APP.lastStampStop !== near.index) {
    APP.lastStampStop = near.index;
    const first = !APP.visited.has(near.index);
    APP.visited.add(near.index);
    const st = ROUTE.stop(near.index);
    if (first) {
      showToast(`已点亮 · ${st.name}`, `${st.tagline} · ${st.tags} · 海拔 ${st.altitude.toLocaleString('en-US')} m`, 3600);
      audio.chime('arrive');
    } else {
      let sub = st.tagline;
      if (st.trail && !APP.trailsDone.has(near.index)) sub = `前方有${st.trailName}，减速停稳后按 F 停车观景`;
      else if (st.trail && APP.trailsDone.has(near.index)) sub = `${st.viewpoint}已经收藏在手账里了`;
      showToast(`经过 · ${st.name}`, sub, 2600);
    }
    updateProgressStopsUI();
    persist();
  }
  c.nearS = near.index;

  // ---- 目的地驶过检测（手动驾驶） ----
  if (APP.destination != null) {
    const fd = ROUTE.forwardDistance(c.s, ROUTE.stop(APP.destination).s);
    if (fd < 32) APP.destApproach = true;
    if (APP.destApproach && fd > 90 && !c.cruise) {
      const st = ROUTE.stop(APP.destination);
      APP.destination = null;
      APP.destApproach = false;
      showToast(`已驶过 · ${st.name}`, '继续沿环线行驶，或按 N 在地图上重新选择', 2800);
    }
  }

  // ---- 可停车判断 ----
  let cand = -1;
  for (const st of ROUTE.stops) {
    if (!st.trail) continue;
    if (Math.abs(ROUTE.signedDistance(c.s, st.s)) < 22) {
      if (cand === -1 || Math.abs(ROUTE.signedDistance(c.s, st.s)) < Math.abs(ROUTE.signedDistance(c.s, ROUTE.stop(cand).s))) cand = st.index;
    }
  }
  APP.parkCandidate = cand;
  updateParkPrompt(cand);

  updateDriveCamera(dt, time);
  // 光影焦点放在车前方
  const yaw = car.root.rotation.y;
  APP.focus.copy(car.root.position).add(_v1.set(Math.sin(yaw) * 9 + c.latVel * 0.5, 0, Math.cos(yaw) * 9));
}

function updateParkPrompt(cand) {
  if (cand < 0) {
    if (APP.lastPromptText !== '') { promptEl.classList.remove('on'); APP.lastPromptText = ''; }
    return;
  }
  const st = ROUTE.stop(cand);
  const c = APP.car;
  const kmh = Math.abs(c.speed) * SPEED_FACTOR;
  const slow = kmh <= 19.5;
  const text = slow ? `停车观景 · ${st.trailName}` : `前方可停车 · 减速至 20 km/h 以下`;
  if (text !== APP.lastPromptText) {
    APP.lastPromptText = text;
    $('#promptText').textContent = text;
    promptEl.classList.add('on');
  }
}

function tryInteract() {
  if (APP.mode !== 'play' || APP.modal) return;
  if (APP.autoPark) return;
  const cand = APP.parkCandidate;
  if (cand < 0) return;
  const st = ROUTE.stop(cand);
  const kmh = Math.abs(APP.car.speed) * SPEED_FACTOR;
  if (kmh > 19.5) {
    showToast('速度还太快', `把车速降到 20 km/h 以下，再按 F 停进观景港湾`, 2300);
    return;
  }
  if (APP.car.cruise) {
    APP.car.cruise = false;
  }
  startAutoPark(cand);
}

function startAutoPark(idx) {
  const st = ROUTE.stop(idx);
  const c = APP.car;
  c.cruise = false;
  c.speed = 0;
  c.latVel = 0;
  const sOff = ROUTE.signedDistance(c.s, st.s);
  APP.autoPark = { idx, t: 0, fromLat: c.lat, sOff };
  APP.destination = null;
  APP.destApproach = false;
  keys.clear();
  touchKeys.clear();
  promptEl.classList.remove('on');
  APP.lastPromptText = '';
  showToast(`正在停靠 · ${st.name}`, `${st.trailName} · 停稳后下车步行`, 2000);
  audio.chime('click');
}

// ---------------------------------------------------------------------------
// 步行观景
// ---------------------------------------------------------------------------
function beginWalk(idx) {
  const tr = world.trails[idx];
  const st = ROUTE.stop(idx);
  if (!tr) {
    APP.autoPark = null;
    APP.car.lat = LANE_CENTER;
    APP.car.latVel = 0;
    return;
  }
  withFade(() => {
    APP.autoPark = null;
    APP.walk.trail = tr;
    APP.walk.stopIdx = idx;
    APP.walk.d = 0;
    APP.walk.lookYaw = 0;
    APP.walk.lookPitch = 0;
    APP.walk.phase = 0;
    APP.walk.lastDrag = -100;
    APP.walk.promptOn = false;
    APP.walk.bob = 0;
    setMode('walk');
    audio.setScene('walk');
    // 车留在港湾里
    const c = APP.car;
    c.s = st.s;
    c.lat = st.side * BAY_CENTER;
    c.speed = 0;
    placeCarFromState();
    car.updateVisual(0, { speed: 0, steer: 0 });
    APP.focus.copy(tr.endP);
    snapWalkCamera();
    updateWalkUI(true);
    audio.chime('click');
  }, 320, 80);
  setTimeout(() => {
    if (APP.mode === 'walk') showToast(`沿步道前行 · ${st.trailName}`, `按住 W（或点油门）走到${st.viewpoint}，拖动可以环顾四周`, 3400);
  }, 800);
}

function snapWalkCamera() {
  const tr = APP.walk.trail;
  if (!tr) return;
  const s = tr.sampleAt(0);
  APP.camPos.copy(s.p).add(_v1.set(0, 1.66, 0));
  const yaw = Math.atan2(s.tan.x, s.tan.z);
  APP.camLook.set(APP.camPos.x + Math.sin(yaw) * 10, APP.camPos.y, APP.camPos.z + Math.cos(yaw) * 10);
  APP.camFov = 66;
  camera.position.copy(APP.camPos);
  camera.lookAt(APP.camLook);
  camera.fov = APP.camFov;
  camera.updateProjectionMatrix();
}

function updateWalk(dt, time) {
  if (APP.modal) return;
  const tr = APP.walk.trail;
  if (!tr) return;
  const st = ROUTE.stop(APP.walk.stopIdx);
  const fwdKey = down('KeyW') || down('ArrowUp');
  const backKey = down('KeyS') || down('ArrowDown');
  const fast = down('ShiftLeft') || down('ShiftRight');
  const dir = (fwdKey ? 1 : 0) - (backKey ? 1 : 0);
  const speed = fast ? 10.2 : 6.2;
  const prevD = APP.walk.d;
  APP.walk.d = clamp(APP.walk.d + dir * speed * dt, 0, tr.totalLen);
  const moved = Math.abs(APP.walk.d - prevD) > 0.0001;
  APP.walk.phase += (APP.walk.d - prevD) * 1.15;

  if (!APP.dragging && moved && time - APP.walk.lastDrag > 1.4) {
    APP.walk.lookYaw = damp(APP.walk.lookYaw, 0, 1.4, dt);
    APP.walk.lookPitch = damp(APP.walk.lookPitch, 0, 1.4, dt);
  }

  const t = clamp(APP.walk.d / tr.totalLen, 0, 1);
  const sample = tr.sampleAt(t);
  const bob = moved ? Math.sin(APP.walk.phase * Math.PI) * 0.038 : 0;
  APP.walk.bob = damp(APP.walk.bob || 0, bob, 12, dt);
  const eye = sample.p.clone().add(_v1.set(0, 1.66 + APP.walk.bob, 0));
  const yaw = Math.atan2(sample.tan.x, sample.tan.z) + APP.walk.lookYaw;
  const pitch = APP.walk.lookPitch;
  _v2.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
  _v3.copy(eye).addScaledVector(_v2, 12);
  APP.camPos.lerp(eye, 1 - Math.exp(-22 * dt));
  APP.camLook.lerp(_v3, 1 - Math.exp(-18 * dt));
  APP.camFov = damp(APP.camFov, 66, 4, dt);
  APP.focus.copy(sample.p).addScaledVector(_v2, 6);

  const atEnd = APP.walk.d >= tr.totalLen - 0.45;
  if (atEnd !== APP.walk.promptOn) {
    APP.walk.promptOn = atEnd;
    walkPromptEl.classList.toggle('on', atEnd);
    if (atEnd) {
      const span = walkPromptEl.querySelector('span');
      if (span) span.textContent = `凭栏观景 · ${st.viewpoint}`;
      audio.chime('click');
    }
  }
  updateWalkUI(false);
  audio.setDriveProps({ active: false, speed: 0, throttle: 0, rain: APP.env.rain, walking: true });
  audio.setScene('walk');
}

function updateWalkUI(force) {
  const tr = APP.walk.trail;
  if (!tr) return;
  const st = ROUTE.stop(APP.walk.stopIdx);
  const t = clamp(APP.walk.d / tr.totalLen, 0, 1);
  const bar = $('#walkBar');
  if (bar && (force || Math.abs((APP.walk._lastT || 0) - t) > 0.002)) {
    APP.walk._lastT = t;
    bar.style.width = `${(t * 100).toFixed(1)}%`;
    $('#walkMeters').textContent = `${Math.round(t * st.trailMeters)} / ${st.trailMeters} m`;
    $('#walkAlt').textContent = `海拔 ${Math.round(st.altitude + t * 180).toLocaleString('en-US')} m`;
  }
  if (force) {
    $('#walkName').textContent = st.trailName;
    $('#walkMeters').textContent = `0 / ${st.trailMeters} m`;
    $('#walkAlt').textContent = `海拔 ${st.altitude.toLocaleString('en-US')} m`;
    bar.style.width = '0%';
    walkPromptEl.classList.remove('on');
    APP.walk.promptOn = false;
    APP.walk._lastT = 0;
  }
}

function tryWalkInteract() {
  if (APP.mode !== 'walk' || APP.modal) return;
  const tr = APP.walk.trail;
  if (!tr) return;
  if (APP.walk.d < tr.totalLen - 0.45) {
    showToast('再往前走一点', `走到步道尽头的${ROUTE.stop(APP.walk.stopIdx).viewpoint}再观景`, 1800);
    return;
  }
  startCinema();
}

function startCinema() {
  const idx = APP.walk.stopIdx;
  const tr = APP.walk.trail;
  const st = ROUTE.stop(idx);
  if (!tr) return;
  APP.cinema = { idx, timer: 0, ending: false };
  APP.trailsDone.add(idx);
  APP.visited.add(idx);
  APP.camPos.copy(tr.viewCam);
  APP.camLook.copy(tr.viewTarget);
  APP.camFov = 50;
  setMode('cinema');
  audio.setScene('cinema');
  audio.chime('stamp');
  $('#cinemaTitle').textContent = st.viewpoint;
  $('#cinemaMeta').textContent = `${st.name} · 海拔 ${st.altitude.toLocaleString('en-US')} m · ${st.trailName} ${st.trailMeters} m`;
  $('#cinemaQuote').textContent = `“${st.quote}”`;
  // 重启字幕入场动画
  const cap = $('.cinema-caption');
  cap.style.animation = 'none';
  void cap.offsetWidth;
  cap.style.animation = '';
  updateProgressStopsUI();
  persist();
}

function updateCinema(dt, time) {
  const ci = APP.cinema;
  if (!ci) { returnToCarFromWalk(); return; }
  ci.timer += dt;
  const tr = world.trails[ci.idx];
  const t = ci.timer;
  if (!tr) { if (!ci.ending) returnToCarFromWalk(); return; }
  const dir = _v1.subVectors(tr.viewTarget, tr.viewCam);
  const len = dir.length() || 1;
  dir.multiplyScalar(1 / len);
  const left = _v2.set(dir.z, 0, -dir.x);
  const push = smoothstep(0, 7.5, t) * 5.0;
  const sway = Math.sin(t * 0.16) * 1.3;
  APP.camPos.copy(tr.viewCam).addScaledVector(dir, push).addScaledVector(left, sway * 0.7).add(_v3.set(0, 0.25 + Math.sin(t * 0.12) * 0.12, 0));
  APP.camLook.copy(tr.viewTarget).addScaledVector(left, 7 + Math.sin(t * 0.1) * 7).add(_v3.set(0, -6, 0));
  APP.camFov = 50 - smoothstep(0, 8, t) * 4;
  APP.focus.copy(tr.endP);
  audio.setDriveProps({ active: false, speed: 0, throttle: 0, rain: APP.env.rain, walking: false });
  if (ci.timer > 7.2 && !ci.ending) returnToCarFromWalk();
}

function returnToCarFromWalk() {
  if (APP.mode !== 'cinema' && APP.mode !== 'walk') return;
  if (!APP.walk.trail && !APP.cinema) return;
  const idx = APP.walk.stopIdx >= 0 ? APP.walk.stopIdx : (APP.cinema ? APP.cinema.idx : APP.lastStampStop);
  const st = ROUTE.stop(idx);
  if (APP.mode === 'cinema' && APP.cinema) {
    if (APP.cinema.ending) return;
    APP.cinema.ending = true;
  }
  withFade(() => {
    APP.cinema = null;
    APP.walk.trail = null;
    APP.walk.stopIdx = -1;
    const c = APP.car;
    c.s = st.s;
    c.lat = LANE_CENTER;
    c.latVel = 0;
    c.speed = 0;
    c.steerVis = 0;
    c.brakingVis = 0;
    c.cruise = false;
    APP.autoPark = null;
    APP.lastStampStop = idx;
    APP.destination = null;
    APP.destApproach = false;
    APP.cam = { mode: 0, yaw: 0, pitch: 0, zoom: 1, lastDrag: -100 };
    setMode('play');
    appEl.dataset.mode = 'play';
    audio.setScene('drive');
    placeCarFromState();
    car.updateVisual(0, { speed: 0, steer: 0 });
    snapDriveCamera();
    keys.clear();
    touchKeys.clear();
    updateProgressStopsUI();
    persist();
  });
  setTimeout(() => {
    if (APP.mode !== 'play') return;
    showToast(`回到车上 · ${st.name}`, '按 W 或点油门驶离停车港湾，继续环线旅程', 3600);
  }, 700);
}

// ---------------------------------------------------------------------------
// 地图 / 暂停 / 说明 弹层
// ---------------------------------------------------------------------------
function openPanel(type, opts = {}) {
  if (APP.mode === 'load') return;
  if (type === 'pause' && APP.mode !== 'play') return;
  if (type === 'map' && APP.mode !== 'home' && APP.mode !== 'play') return;
  if (type === 'guide' && APP.mode !== 'home' && APP.mode !== 'play') return;
  if (APP.modal === type) { closePanel(); return; }
  closePaintPop();
  keys.clear();
  touchKeys.clear();
  APP.dragging = false;
  APP.modal = type;
  if (type === 'map') {
    if (APP.mode === 'home') APP.mapSelected = APP.selectedStop;
    else {
      const near = ROUTE.nearestStop(APP.car.s);
      APP.mapSelected = APP.destination != null ? APP.destination : ROUTE.nearestStopAhead(APP.car.s, false);
      if (near.dist < 14) APP.mapSelected = near.index;
    }
  }
  renderPanel(type);
  panelEl.classList.add('open');
  panelEl.setAttribute('aria-hidden', 'false');
  document.body.classList.add('sheet-open');
  panelCard.scrollTop = 0;
  const sideEl = $('.map-side', panelContent);
  if (sideEl) sideEl.scrollTop = 0;
  if (audio.ctx) audio.chime('click');
}

function closePanel(silent = false) {
  if (!APP.modal && !panelEl.classList.contains('open')) return;
  APP.modal = null;
  panelEl.classList.remove('open');
  panelEl.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('sheet-open');
  keys.clear();
  touchKeys.clear();
  if (!silent && audio.ctx) audio.chime('click');
}

function renderPanel(type) {
  panelCard.dataset.panel = type;
  if (type === 'pause') panelContent.innerHTML = pauseHTML();
  else if (type === 'guide') panelContent.innerHTML = guideHTML();
  else if (type === 'map') panelContent.innerHTML = mapHTML();
  else if (type === 'loops') panelContent.innerHTML = loopsHTML();
}

function loopsHTML() {
  const cards = LOOPS.map((L) => {
    const cur = L.id === LOOP_ID;
    const trails = L.stops.filter((s) => s.trail).length;
    const ico = ICON[L.icon] || ICON.mountain;
    return `<button class="loop-card${cur ? ' on' : ''}" data-act="loop-pick" data-val="${L.id}" style="--from:${L.cardFrom};--to:${L.cardTo}">
      <span class="loop-card-top">
        <span class="loop-card-ico">${ico}</span>
        <span class="loop-card-region">${L.region}</span>
        ${cur ? '<em class="loop-card-cur">当前环线</em>' : ''}
      </span>
      <b class="loop-card-name">${L.cardName}</b>
      <small class="loop-card-en">${L.brandEn}</small>
      <span class="loop-card-tag">${L.tagline}</span>
      <span class="loop-card-desc">${L.cardDesc}</span>
      <span class="loop-card-meta"><span>${L.stops.length} 站</span><i></i><span>${trails} 条步道</span><i></i><span>${L.days}</span><i></i><span>${L.realKm}</span></span>
    </button>`;
  }).join('');
  return `
  <span class="panel-kicker">CHOOSE A LOOP&nbsp;&nbsp;/&nbsp;&nbsp;切换自驾环线</span>
  <h2 class="panel-title">换一条环线，<br>换一片山河。</h2>
  <p class="panel-lede">每条环线都有独立的路线、风景与旅程手账。切换后整页会重新载入，当前环线的进度会留在本机，随时可以回来继续。</p>
  <div class="loop-grid">${cards}</div>`;
}

function switchLoop(id) {
  const target = LOOPS.find((l) => l.id === id);
  if (!target) return;
  if (id === LOOP_ID) { closePanel(); return; }
  if (APP.progressActive) persist();
  try { localStorage.setItem(LOOP_KEY, id); } catch (err) { /* 忽略隐私模式下的存储失败 */ }
  keys.clear();
  touchKeys.clear();
  fadeEl.classList.add('on');
  setTimeout(() => { location.reload(); }, 260);
}

function pauseHTML() {
  const assist = assistObj();
  const paint = paintObj();
  const model = modelObj();
  const c = APP.car;
  const travelled = (c.s * ROUTE.kmPerUnit).toFixed(1);
  return `
  <div class="pause-grid">
    <div>
      <span class="panel-kicker">OVERLAND&nbsp;&nbsp;/&nbsp;&nbsp;旅程暂停</span>
      <h2 class="panel-title">停一停，<br>看看云。</h2>
      <p class="panel-lede">山路不会跑。把车窗摇下来，听一会儿风，再决定下一段往哪里开。</p>
      <div class="pause-stats">
        <div><b>${travelled}<small>km</small></b><span>本次已行驶</span></div>
        <div><b>${APP.visited.size}<small>/ ${STOPS.length}</small></b><span>已点亮的地</span></div>
        <div><b>${APP.trailsDone.size}<small>/ ${TRAIL_STOPS.length}</small></b><span>已走完的步道</span></div>
      </div>
      <div class="menu-list">
        <button class="menu-btn primary" data-act="resume"><span class="left">${ICON.play}继续旅程</span><span class="shortcut">Esc</span></button>
        <button class="menu-btn" data-act="map"><span class="left">${ICON.map}环线地图</span><span class="shortcut">N</span></button>
        <button class="menu-btn" data-act="photo"><span class="left">${ICON.camera}拍照模式</span><span class="shortcut">H</span></button>
        <button class="menu-btn" data-act="guide"><span class="left">${ICON.help}操作说明</span><span class="shortcut">K</span></button>
        <button class="menu-btn" data-act="restart"><span class="left">${ICON.reset}从本段起点重新出发</span></button>
        <button class="menu-btn" data-act="loops"><span class="left">${ICON.loop}切换自驾环线</span><span class="shortcut">${escapeHTML(ACTIVE_LOOP.cardName)}</span></button>
        <button class="menu-btn danger" data-act="home"><span class="left">${ICON.home}返回标题</span></button>
      </div>
    </div>
    <div class="settings-box">
      <div class="settings-title">驾驶与画面 <small>随改随生效</small></div>
      <div class="setting">
        <div class="setting-head"><span>驾驶辅助</span><small>${assist.name}</small></div>
        <div class="seg">${ASSISTS.map((a) => `<button data-act="assist" data-val="${a.id}" class="${a.id === APP.settings.assist ? 'on' : ''}">${a.name}</button>`).join('')}</div>
        <p class="setting-desc">${assist.desc}</p>
      </div>
      <div class="setting">
        <div class="setting-head"><span>画面品质</span><small>${APP.settings.quality === 'high' ? '细节最丰富' : APP.settings.quality === 'low' ? '更省性能' : '清晰与流畅兼顾'}</small></div>
        <div class="seg">${QUALITIES.map((q) => `<button data-act="quality" data-val="${q.id}" class="${q.id === APP.settings.quality ? 'on' : ''}">${q.name}</button>`).join('')}</div>
      </div>
      <div class="setting">
        <div class="setting-head"><span>车型</span><small>${model.name} · ${model.type}</small></div>
        <div class="car-picks">${CAR_MODELS.map((m) => `<button class="car-pick ${m.id === APP.settings.car ? 'on' : ''}" data-act="car" data-val="${m.id}">${m.short}</button>`).join('')}</div>
        <p class="setting-desc">${model.tagline}。${model.desc}</p>
      </div>
      <div class="setting">
        <div class="setting-head"><span>车身颜色</span><small>${paint.name}</small></div>
        <div class="swatches">${modelPaints().map((p) => `<button class="swatch ${p.id === APP.settings.paint ? 'on' : ''}" data-act="paint" data-val="${p.id}"><i style="background:${p.color}"></i>${p.name}</button>`).join('')}</div>
      </div>
      <div class="setting">
        <div class="setting-head"><span>主音量</span><small>${APP.settings.muted ? '已静音' : `${APP.settings.volume}%`}</small></div>
        <input class="range" type="range" min="0" max="100" step="5" value="${APP.settings.volume}" data-act="volume" style="--val:${APP.settings.volume}%" aria-label="主音量" />
      </div>
    </div>
  </div>
  <div class="pause-foot"><kbd>Esc</kbd> 继续旅程 &nbsp;·&nbsp; 按 <kbd>T</kbd> 还可以换天气 &nbsp;·&nbsp; 所有进度会自动保存在本机浏览器</div>`;
}

function guideHTML() {
  const rows = [
    ['油门 / 前进', ['W', '↑']], ['刹车 / 倒车', ['S', '↓']], ['转向 / 步行移动', ['A', 'D']],
    ['手刹', ['空格']], ['停车观景 / 上车', ['F']], ['切换视角 / 环顾', ['C', '拖动']],
    ['自动巡航', ['G']], ['切换天气', ['T']], ['车灯', ['L']], ['鸣笛', ['B']], ['双闪', ['X']], ['回到车道', ['R']],
    ['环线地图 / 收起', ['N']], ['拍照模式 / 保存', ['H', 'P']], ['声音', ['M']], ['暂停 / 操作说明', ['Esc', 'K']],
  ];
  return `
  <div class="guide-grid">
    <div>
      <span class="panel-kicker">HOW TO DRIVE&nbsp;&nbsp;/&nbsp;&nbsp;操作说明</span>
      <h2 class="panel-title">把方向盘<br>交给山路。</h2>
      <p class="panel-lede">不用赶路。这条环线没有计时，也没有失败——只有 ${STOPS.length} 处值得停下来的地方，和 ${TRAIL_STOPS.length} 条通往风景里的步道。</p>
      <div class="bind-list">
        ${rows.map(([label, ks]) => `<div class="bind-row"><span>${label}</span><span class="bind-keys">${ks.map((k) => `<kbd>${k}</kbd>`).join('')}</span></div>`).join('')}
      </div>
      <p class="guide-pad">触屏设备：屏幕下方会出现方向与油门按键；靠近观景港湾时轻点屏幕上的提示即可停车。手机建议横屏游玩。</p>
    </div>
    <div class="guide-tips">
      <h4>给第一次上路的你</h4>
      <div class="tip"><b>1</b><div><strong>先选好座驾、天气与车漆再出发</strong><p>首页底部可以切换晴空、山雨、雨后、飞雪、日照金山、晚霞和星夜；出发地上面一排「车型」能换 6 款座驾（奔驰大G、保时捷卡宴、路虎揽胜、仰望 U8、兰博基尼 Urus、法拉利 Purosangue），下面一排色块是每款车各自的车漆。上路后按 T 随时换天气，右上角的小车和调色盘按钮也能随时换车型、换车漆。想看雪峰变成金色，选“日照金山”，想看雨线和落雪就选“山雨”或“飞雪”。</p></div></div>
      <div class="tip"><b>2</b><div><strong>沿着右侧车道，弯前松一点油</strong><p>W 加速、S 刹车、A/D 并线。速度太快会擦到护栏，按 R 回到右侧车道。对向车道会有班车、皮卡和小车迎面驶来，夜里还亮着大灯——压过去会擦碰掉速，被顶回右侧。按 L 切换车灯，按 B 鸣笛，按 X 双闪（大灯连闪两下）。标准辅助会帮你轻轻修正方向。</p></div></div>
      <div class="tip"><b>3</b><div><strong>想偷懒就按 G 巡航</strong><p>自动沿环线行驶，弯道自动减速。在地图上选定目的地后，巡航会把你送到门口并停稳。</p></div></div>
      <div class="tip"><b>4</b><div><strong>看到观景港湾，减速停稳按 F</strong><p>车会自己泊进车位。沿着栈道或石阶走到尽头，按 F 观景——风景会收进你的旅程手账，并触发拍照机位。</p></div></div>
      <div class="tip"><b>5</b><div><strong>按 H 进入拍照模式</strong><p>隐藏所有界面，拖动环绕车身、滚轮变焦，按 P 保存一张带“${escapeHTML(ACTIVE_LOOP.watermark)}”水印的旅行照片。</p></div></div>
    </div>
  </div>`;
}

// ---- 地图 ----
function smoothPolyline(pts, mx, my) {
  if (!pts || pts.length < 2) return '';
  const P = pts.map(([x, z]) => [mx(x), my(z)]);
  let d = `M ${P[0][0].toFixed(1)} ${P[0][1].toFixed(1)}`;
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[Math.max(0, i - 1)];
    const p1 = P[i];
    const p2 = P[i + 1];
    const p3 = P[Math.min(P.length - 1, i + 2)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

function buildMapSvg() {
  const stops = ROUTE.stops;
  const decor = ACTIVE_LOOP.map || {};
  const W = 900, H = 780;
  // 以路线包围盒适配到地图区域
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  for (const s of ROUTE.samples) { minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x); minZ = Math.min(minZ, s.z); maxZ = Math.max(maxZ, s.z); }
  // 把湖泊也纳入取景，避免盐湖等偏离环线的湖被画框裁掉
  for (const l of LAKES) {
    minX = Math.min(minX, l.cx - l.rx * 1.06); maxX = Math.max(maxX, l.cx + l.rx * 1.06);
    minZ = Math.min(minZ, l.cz - l.rz * 1.06); maxZ = Math.max(maxZ, l.cz + l.rz * 1.06);
  }
  const padL = 86, padR = 86, padT = 86, padB = 105;
  const sc = Math.min((W - padL - padR) / (maxX - minX), (H - padT - padB) / (maxZ - minZ));
  const ox = (W - (maxX - minX) * sc) / 2 - minX * sc;
  const oy = padT + ((H - padT - padB) - (maxZ - minZ) * sc) / 2 - minZ * sc;
  const mx = (x) => ox + x * sc;
  const my = (z) => oy + z * sc;
  const d = (() => {
    let str = '';
    const N = 190;
    for (let i = 0; i < N; i++) {
      const s = (i / N) * ROUTE.L;
      const p = ROUTE.posAt(s, 0, 0);
      str += `${i === 0 ? 'M' : 'L'}${mx(p.x).toFixed(1)} ${my(p.z).toFixed(1)} `;
    }
    return str + 'Z';
  })();
  const lakeSvg = LAKES.map((l) => `<g transform="translate(${mx(l.cx).toFixed(1)} ${my(l.cz).toFixed(1)}) rotate(${l.rot || 0})"><ellipse class="map-lake" cx="0" cy="0" rx="${(l.rx * sc).toFixed(1)}" ry="${(l.rz * sc).toFixed(1)}" /><text class="map-lake-label" x="0" y="4" text-anchor="middle">${l.name}</text></g>`).join('');
  // 等高线装饰
  const hills = decor.contours || [];
  let contours = '';
  hills.forEach(([hx, hz, rr], hi) => {
    for (let k = 1; k <= 4; k++) {
      const r = rr * k * 0.45;
      const cx = mx(hx), cy = my(hz);
      contours += `<ellipse class="map-contour" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${(r * sc).toFixed(1)}" ry="${(r * sc * 0.62).toFixed(1)}" transform="rotate(${-18 + hi * 9} ${cx.toFixed(1)} ${cy.toFixed(1)})" />`;
    }
  });
  // 山名标签
  const labels = decor.labels || [];
  const terrainLabels = labels.map(([lx, lz, text]) => `<text class="map-terrain-label" x="${mx(lx).toFixed(1)}" y="${my(lz).toFixed(1)}" text-anchor="middle">${text}</text>`).join('');
  // 站点标签偏移（未单独配置时按相对环线中心的方向朝外摆）
  let LOFF = decor.labelOffsets;
  if (!LOFF || !LOFF.length) {
    const ccx = stops.reduce((a, s) => a + s.pos.x, 0) / stops.length;
    const ccz = stops.reduce((a, s) => a + s.pos.z, 0) / stops.length;
    LOFF = stops.map((s, i) => {
      const px = mx(s.pos.x), py = my(s.pos.z);
      const ang = Math.atan2(s.pos.z - ccz, s.pos.x - ccx) + (i % 2 ? 0.26 : -0.26);
      let dx = Math.cos(ang) * 26;
      let dz = Math.sin(ang) * 26 + 4;
      let anchor = dx >= 0 ? 'start' : 'end';
      // 靠近画框左右边缘时把标签翻到内侧，避免长站名被裁切
      if (px > W - 150) { dx = -Math.abs(dx) - 6; anchor = 'end'; }
      else if (px < 110) { dx = Math.abs(dx) + 6; anchor = 'start'; }
      if (py + dz > H - padB + 18) dz = -Math.abs(dz) - 8;
      else if (py + dz < padT - 34) dz = Math.abs(dz) + 10;
      return [Math.round(dx), Math.round(dz), anchor];
    });
  }
  const riverD = smoothPolyline(decor.river, mx, my);
  const nodes = stops.map((st, i) => {
    const x = mx(st.pos.x), y = my(st.pos.z);
    const off = LOFF[i] || [22, 0, 'start'];
    const cls = ['map-stop-node', i === APP.mapSelected ? 'on' : '', APP.visited.has(i) ? 'done' : ''].join(' ');
    const showLabel = i === APP.mapSelected || true;
    return `<g class="${cls}" data-map-stop="${i}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})">
      <circle class="halo" r="25" />
      <circle class="dot" r="12.5" />
      <text class="num">${String(i + 1).padStart(2, '0')}</text>
      ${showLabel ? `<text class="map-stop-label" x="${off[0]}" y="${off[1]}" text-anchor="${off[2]}">${st.name}</text>` : ''}
    </g>`;
  }).join('');

  // 当前位置
  let carMarker = '';
  {
    const sNow = APP.mode === 'play' ? APP.car.s : ROUTE.stop(APP.selectedStop).s;
    const latNow = APP.mode === 'play' ? APP.car.lat : 0;
    const p = ROUTE.posAt(sNow, latNow, 0);
    const tan = ROUTE.tangentAt(sNow);
    const x = mx(p.x), y = my(p.z);
    const deg = (Math.atan2(tan.x, -tan.z) * 180) / Math.PI;
    carMarker = `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})">
      <circle class="map-car-dot-pulse" r="20" />
      <g transform="rotate(${deg.toFixed(1)})"><path class="map-car-dot" d="M0 -11 L7.5 8 L0 4.5 L-7.5 8 Z" /></g>
    </g>`;
  }
  // 指北针
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${ACTIVE_LOOP.mapAria || ACTIVE_LOOP.mapTitle}">
    <defs>
      <pattern id="mapDots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="rgba(34,54,46,0.12)"/></pattern>
      <radialGradient id="mapFade" cx="50%" cy="48%" r="62%"><stop offset="0%" stop-color="#f3ebdb"/><stop offset="100%" stop-color="#e7dcc7"/></radialGradient>
    </defs>
    <rect width="${W}" height="${H}" fill="url(#mapFade)" />
    <rect width="${W}" height="${H}" fill="url(#mapDots)" opacity="0.7" />
    <g>${contours}</g>
    ${lakeSvg}
    ${riverD ? `<path class="map-river" d="${riverD}" />` : ''}
    ${terrainLabels}
    <path class="map-route-shadow" d="${d}" />
    <path class="map-route-casing" d="${d}" />
    <path class="map-route-line" d="${d}" />
    ${nodes}
    ${carMarker}
    <g transform="translate(${W - 62} ${H - 60})">
      <circle r="21" fill="rgba(242,233,215,0.6)" stroke="rgba(23,36,31,0.16)" />
      <path d="M0 -12 L5 6 L0 2.5 L-5 6 Z" fill="#23342e" />
      <text x="0" y="-26" text-anchor="middle" font-size="10" font-family="var(--sans)" font-weight="700" fill="#36433d">N</text>
    </g>
  </svg>`;
}

function mapHTML() {
  const sel = ROUTE.stop(APP.mapSelected);
  const isHome = APP.mode === 'home';
  const done = APP.visited.has(sel.index);
  const trailDone = APP.trailsDone.has(sel.index);
  const fd = ROUTE.forwardDistance(APP.car.s, sel.s) * ROUTE.kmPerUnit;
  const nextIdx = ROUTE.nearestStopAhead(APP.mode === 'play' ? APP.car.s : sel.s, false);
  const nextName = ROUTE.stop(nextIdx).name;
  const actions = [];
  if (isHome) {
    actions.push(`<button class="menu-btn primary" data-act="map-go" data-val="${sel.index}"><span class="left">${ICON.arrowRight}从这里出发</span><span class="shortcut">出发地</span></button>`);
  } else {
    const isDest = APP.destination === sel.index;
    actions.push(`<button class="menu-btn primary" data-act="map-go" data-val="${sel.index}"><span class="left">${ICON.arrowRight}从这里重新出发</span><span class="shortcut">直接开到这</span></button>`);
    actions.push(`<button class="menu-btn" data-act="${isDest ? 'map-clear-dest' : 'map-dest'}" data-val="${sel.index}"><span class="left">${isDest ? ICON.close : ICON.flag}${isDest ? '取消目的地' : '设为目的地'}</span><span class="shortcut">${isDest ? '清除' : '按 G 巡航'}</span></button>`);
  }
  actions.push(`<button class="menu-btn" data-act="resume"><span class="left">${ICON.chevronLeft}返回${isHome ? '标题' : '旅程'}</span><span class="shortcut">Esc</span></button>`);
  return `
  <div class="map-layout">
    <aside class="map-side">
      <span class="panel-kicker">ROUTE MAP&nbsp;&nbsp;/&nbsp;&nbsp;环线地图</span>
      <h2 class="panel-title">${ACTIVE_LOOP.mapTitle}</h2>
      <p class="map-summary">${(ACTIVE_LOOP.mapSummary || '').replace('{km}', fmtKm(ROUTE.totalKm))}<br>${STOPS.length} 个停靠点，${TRAIL_STOPS.length} 条观景步道。${isHome ? '点选一处，把它设为出发地。' : '点选一处，设为目的地或直接从这里继续。'}</p>
      <div class="map-stop">
        <div class="map-stop-head"><span class="map-stop-no">${String(sel.index + 1).padStart(2, '0')} / ${STOPS.length}</span><span class="map-stop-en">${sel.en}</span></div>
        <h3>${sel.name}</h3>
        <div class="map-tagline">${sel.tagline}</div>
        <div class="map-tags">${sel.tags}</div>
        <div class="map-facts">
          <span>${ICON.mountain}海拔 ${sel.altitude.toLocaleString('en-US')} m</span>
          ${sel.trail ? `<span class="trail">${ICON.walk}${sel.trailName} · ${sel.trailMeters} m</span>` : ''}
          ${done ? `<span class="done">${ICON.check}已点亮</span>` : ''}
          ${trailDone ? `<span class="done">${ICON.check}步道已走</span>` : ''}
        </div>
        <p class="map-blurb">${sel.blurb}</p>
      </div>
      <div class="map-actions">${actions.join('')}</div>
      ${isHome ? '' : `<div class="map-route-note">${APP.destination != null ? `当前目的地：${ROUTE.stop(APP.destination).name} · 前方 ${fmtKm(ROUTE.forwardDistance(APP.car.s, ROUTE.stop(APP.destination).s) * ROUTE.kmPerUnit)}` : `按当前方向，前方是 ${nextName}（${fmtKm(ROUTE.forwardDistance(APP.car.s, ROUTE.stop(nextIdx).s) * ROUTE.kmPerUnit)}）`}。</div>`}
    </aside>
    <div class="map-stage">
      ${buildMapSvg()}
      <div class="map-legend">
        <span><i></i>未到</span><span><i class="done"></i>已点亮</span><span><i class="on"></i>当前选中</span>
      </div>
      <div class="map-credit">${ACTIVE_LOOP.credit}</div>
    </div>
  </div>`;
}

function handlePanelAction(act, val, el) {
  switch (act) {
    case 'loops':
      openPanel('loops');
      break;
    case 'loop-pick':
      switchLoop(val);
      break;
    case 'resume':
      closePanel();
      break;
    case 'map':
      APP.modal = 'map';
      APP.mapSelected = APP.destination != null ? APP.destination : ROUTE.nearestStop(APP.car.s).index;
      renderPanel('map');
      panelCard.scrollTop = 0;
      break;
    case 'guide':
      APP.modal = 'guide';
      renderPanel('guide');
      panelCard.scrollTop = 0;
      break;
    case 'photo':
      closePanel(true);
      enterPhoto();
      break;
    case 'restart': {
      closePanel(true);
      resetJourney();
      break;
    }
    case 'home': {
      closePanel(true);
      withFade(() => {
        if (APP.progressActive) { persist(); APP.progressActive = false; }
        APP.selectedStop = APP.startStop;
        enterHome();
      }, 280, 80);
      break;
    }
    case 'assist':
      APP.settings.assist = ASSISTS.some((a) => a.id === val) ? val : 'standard';
      persist();
      rerenderPause();
      if (audio.ctx) audio.chime('click');
      break;
    case 'quality':
      if (QUALITIES.some((q) => q.id === val)) {
        APP.settings.quality = val;
        applyQuality();
        persist();
        rerenderPause();
        if (audio.ctx) audio.chime('click');
      }
      break;
    case 'paint':
      setPaint(val);
      break;
    case 'car':
      setModel(val);
      break;
    case 'map-go': {
      const idx = clamp(Number(val) || 0, 0, ROUTE.stops.length - 1);
      if (APP.mode === 'home') {
        setSelectedStop(idx);
        closePanel();
        showToast(`出发地 · ${ROUTE.stop(idx).name}`, '按“开始自驾”从这里上路', 2200);
      } else if (APP.mode === 'play') {
        teleportToStop(idx);
      }
      break;
    }
    case 'map-dest': {
      const idx = clamp(Number(val) || 0, 0, ROUTE.stops.length - 1);
      const fd = ROUTE.forwardDistance(APP.car.s, ROUTE.stop(idx).s);
      if (fd < 9 || fd > ROUTE.L - 9) {
        showToast('你已经在这里了', '换一个更远的目的地吧', 2000);
        return;
      }
      APP.destination = idx;
      APP.destApproach = fd < 45;
      closePanel(true);
      showToast(`目的地 · ${ROUTE.stop(idx).name}`, `前方 ${fmtKm(fd * ROUTE.kmPerUnit)} · 按 G 开始巡航，或自己开过去`, 3600);
      if (audio.ctx) audio.chime('click');
      persist();
      break;
    }
    case 'map-clear-dest':
      APP.destination = null;
      APP.destApproach = false;
      closePanel(true);
      showToast('已取消目的地', '继续沿环线自由行驶', 1800);
      break;
  }
}

function rerenderPause() {
  const top = panelCard.scrollTop;
  if (APP.modal === 'pause') {
    renderPanel('pause');
    panelCard.scrollTop = top;
  }
}

function teleportToStop(idx) {
  const st = ROUTE.stop(idx);
  closePanel(true);
  withFade(() => {
    const c = APP.car;
    c.s = st.s;
    c.lat = LANE_CENTER;
    c.latVel = 0;
    c.speed = 0;
    c.steerVis = 0;
    c.brakingVis = 0;
    c.cruise = false;
    APP.autoPark = null;
    APP.destination = null;
    APP.destApproach = false;
    APP.lastStampStop = idx;
    APP.visited.add(idx);
    APP.cam = { mode: 0, yaw: 0, pitch: 0, zoom: 1, lastDrag: -100 };
    setMode('play');
    appEl.dataset.mode = 'play';
    placeCarFromState();
    resetTraffic(false);
    car.updateVisual(0, { speed: 0, steer: 0 });
    snapDriveCamera();
    APP.lastNavKey = '';
    updateProgressStopsUI();
    persist();
  }, 280, 70);
  setTimeout(() => {
    if (APP.mode !== 'play') return;
    showToast(`已到 · ${st.name}`, `${st.tagline} · 从这里继续出发`, 3000);
  }, 620);
}

function resetJourney() {
  if (APP.mode !== 'play') return;
  const idx = APP.startStop;
  const st = ROUTE.stop(idx);
  withFade(() => {
    const c = APP.car;
    c.s = st.s;
    c.lat = LANE_CENTER;
    c.latVel = 0;
    c.speed = 0;
    c.steerVis = 0;
    c.brakingVis = 0;
    c.cruise = false;
    APP.autoPark = null;
    APP.destination = null;
    APP.destApproach = false;
    APP.lastStampStop = idx;
    APP.visited = new Set([idx]);
    APP.trailsDone = new Set();
    APP.cam = { mode: 0, yaw: 0, pitch: 0, zoom: 1, lastDrag: -100 };
    APP.lightMode = 'auto';
    setMode('play');
    appEl.dataset.mode = 'play';
    placeCarFromState();
    resetTraffic(false);
    car.updateVisual(0, { speed: 0, steer: 0 });
    snapDriveCamera();
    updateProgressStopsUI();
    persist();
  }, 280, 70);
  setTimeout(() => {
    if (APP.mode === 'play') showToast(`重新出发 · ${st.name}`, `手账已清空，${STOPS.length} 处风景重新等你点亮`, 3200);
  }, 620);
}

// ---------------------------------------------------------------------------
// 拍照
// ---------------------------------------------------------------------------
function enterPhoto() {
  if (APP.mode !== 'play' || APP.modal) return;
  if (APP.autoPark) return;
  const c = APP.car;
  c.cruise = false;
  c.speed = 0;
  c.latVel = 0;
  c.steerVis = 0;
  c.brakingVis = 0;
  keys.clear();
  touchKeys.clear();
  promptEl.classList.remove('on');
  APP.lastPromptText = '';
  const target = _v1.copy(car.root.position).add(_v2.set(0, car.photoY, 0));
  APP.photo.target.copy(target);
  const rel = _v3.copy(APP.camPos).sub(target);
  const len = Math.max(4, rel.length());
  APP.photo.dist = clamp(len * 0.92, 7, 24);
  APP.photo.yaw = Math.atan2(rel.x, rel.z);
  APP.photo.pitch = clamp(Math.asin(clamp(rel.y / len, -1, 1)), 0.06, 1.1);
  APP.photo.lastDrag = -100;
  setMode('photo');
  appEl.dataset.mode = 'photo';
  audio.setScene('drive');
  audio.setDriveProps({ active: true, speed: 0, throttle: 0, rain: APP.env.rain });
  if (audio.ctx) audio.chime('click');
  updatePhotoCamera(0, APP.time, true);
}

function updatePhotoCamera(dt, time, snap = false) {
  const ph = APP.photo;
  const tgt = ph.target;
  const cp = Math.cos(ph.pitch);
  const desired = _v1.set(
    tgt.x + Math.sin(ph.yaw) * cp * ph.dist,
    tgt.y + Math.sin(ph.pitch) * ph.dist,
    tgt.z + Math.cos(ph.yaw) * cp * ph.dist
  );
  const ground = cameraGroundAt(desired.x, desired.z) + 1.05;
  if (desired.y < ground) desired.y = ground;
  keepCameraClear(tgt, desired, 0.9, 0.24); // 环绕取景时别把镜头转进山体
  if (snap) APP.camPos.copy(desired);
  else APP.camPos.lerp(desired, 1 - Math.exp(-14 * dt));
  APP.camLook.copy(tgt).add(_v2.set(0, 0.15, 0));
  APP.camFov = damp(APP.camFov, 40, 8, dt);
  APP.focus.copy(car.root.position);
}

function updatePhoto(dt, time) {
  if (APP.modal) return;
  updatePhotoCamera(dt, time, false);
  car.updateVisual(dt, { speed: 0, steer: 0 });
  audio.setDriveProps({ active: true, speed: 0, throttle: 0, rain: APP.env.rain });
}

function exitPhoto() {
  if (APP.mode !== 'photo') return;
  setMode('play');
  appEl.dataset.mode = 'play';
  APP.cam = { mode: 0, yaw: 0, pitch: 0, zoom: 1, lastDrag: -100 };
  snapDriveCamera();
  audio.setScene('drive');
  if (audio.ctx) audio.chime('click');
}

async function savePhoto() {
  if (APP.mode !== 'photo') return;
  try {
    // 用离屏画布合成一张带旅程水印的照片
    const w = canvas.width, h = canvas.height;
    const off = document.createElement('canvas');
    off.width = w; off.height = h;
    const ctx = off.getContext('2d');
    ctx.drawImage(canvas, 0, 0, w, h);
    const u = Math.min(w, h) / 900;
    const grad = ctx.createLinearGradient(0, h * 0.68, 0, h);
    grad.addColorStop(0, 'rgba(5,11,9,0)');
    grad.addColorStop(1, 'rgba(5,11,9,0.62)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, h * 0.68, w, h * 0.32);
    ctx.fillStyle = 'rgba(247,239,223,0.95)';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `900 ${Math.round(44 * u)}px "Noto Serif SC", "Songti SC", SimSun, serif`;
    ctx.fillText(ACTIVE_LOOP.watermark, 46 * u, h - 40 * u);
    ctx.fillStyle = 'rgba(255,182,92,0.95)';
    ctx.fillRect(46 * u + 116 * u, h - 72 * u, 1.5 * u, 32 * u);
    ctx.fillStyle = 'rgba(247,239,223,0.88)';
    ctx.font = `500 ${Math.round(17 * u)}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
    const near = ROUTE.nearestStop(APP.car.s);
    const st = ROUTE.stop(near.index);
    const d = new Date();
    const stamp = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
    ctx.fillText(`${st.name} · ${weatherName()} · ${stamp}`, 46 * u + 132 * u, h - 58 * u);
    ctx.fillStyle = 'rgba(247,239,223,0.58)';
    ctx.font = `500 ${Math.round(12 * u)}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
    ctx.fillText(ACTIVE_LOOP.watermarkEn, 46 * u + 132 * u, h - 36 * u);
    const blob = await new Promise((resolve) => off.toBlob(resolve, 'image/jpeg', 0.93));
    if (!blob) throw new Error('toBlob failed');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${ACTIVE_LOOP.watermark}-${st.name}-${weatherName()}-${Date.now()}.jpg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast('照片已保存', `${ACTIVE_LOOP.watermark} · ${st.name} · ${weatherName()}`, 2600);
    if (audio.ctx) audio.chime('stamp');
  } catch (err) {
    console.error('保存照片失败', err);
    showToast('照片保存失败', '请检查浏览器下载权限后重试', 2600);
  }
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------
function gearForSpeed(speed) {
  if (speed < -0.35) return 'R';
  const kmh = Math.abs(speed) * SPEED_FACTOR;
  if (kmh < 16) return 'D1';
  if (kmh < 33) return 'D2';
  if (kmh < 52) return 'D3';
  if (kmh < 72) return 'D4';
  return 'D5';
}

function updateProgressStopsUI() {
  const wrap = $('#progressStops');
  if (!wrap) return;
  const near = ROUTE.nearestStop(APP.car.s);
  for (const dot of wrap.children) {
    const idx = Number(dot.dataset.stop);
    dot.classList.toggle('visited', APP.visited.has(idx));
    dot.classList.toggle('current', APP.mode !== 'home' && near.dist < 26 && idx === near.index);
  }
  const cnt = $('#stampCount');
  if (cnt) cnt.textContent = `已点亮 ${APP.visited.size} / ${STOPS.length} 地 · 步道 ${APP.trailsDone.size} / ${TRAIL_STOPS.length}`;
}

// ---------------------------------------------------------------------------
// 小地图（正北朝上，整条环线 + 站点 + 车辆朝向）
// ---------------------------------------------------------------------------
const MINI = { ready: false, scale: 1, cx: 0, cz: 0, R: 160, route: null };
function initMiniMap() {
  const cv = document.getElementById('miniMap');
  if (!cv || MINI.ready) return;
  const pts = ROUTE.coarse;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
  }
  MINI.cx = (minX + maxX) / 2;
  MINI.cz = (minZ + maxZ) / 2;
  let maxR = 1;
  for (const p of pts) {
    const r = Math.hypot(p.x - MINI.cx, p.z - MINI.cz);
    if (r > maxR) maxR = r;
  }
  MINI.scale = (MINI.R - 22) / maxR;
  MINI.ready = true;
  MINI.cv = cv;
  MINI.ctx = cv.getContext('2d');
}

function drawMiniMap() {
  initMiniMap();
  if (!MINI.ready) return;
  const ctx = MINI.ctx, W = 320, C = W / 2, k = MINI.scale;
  const tx = (x) => C + (x - MINI.cx) * k;
  const ty = (z) => C + (z - MINI.cz) * k;
  ctx.clearRect(0, 0, W, W);
  ctx.save();
  ctx.beginPath();
  ctx.arc(C, C, C - 2, 0, Math.PI * 2);
  ctx.clip();

  // 底纹同心圈
  ctx.strokeStyle = 'rgba(247,239,223,0.07)';
  ctx.lineWidth = 1;
  for (const rr of [0.35, 0.68]) {
    ctx.beginPath(); ctx.arc(C, C, (C - 12) * rr, 0, Math.PI * 2); ctx.stroke();
  }

  // 环线
  const pts = ROUTE.coarse;
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(tx(pts[0].x), ty(pts[0].z));
  for (let i = 1; i < pts.length; i++) ctx.lineTo(tx(pts[i].x), ty(pts[i].z));
  ctx.closePath();
  ctx.strokeStyle = 'rgba(6,14,12,0.72)'; ctx.lineWidth = 9; ctx.stroke();
  ctx.strokeStyle = 'rgba(247,239,223,0.62)'; ctx.lineWidth = 4.2; ctx.stroke();

  // 已驶过的轨迹（从起点到当前位置，按里程高亮）
  const car = APP.car;
  const sNow = ROUTE.normS(car.s);
  ctx.beginPath();
  let started = false;
  const N = ROUTE.N;
  const stride = Math.max(1, Math.floor(N / 360));
  for (let i = 0; i <= N; i += stride) {
    const sp = ROUTE.posAt((i / N) * ROUTE.L, 0);
    const px = tx(sp.x), py = ty(sp.z);
    if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
  }
  ctx.strokeStyle = 'rgba(255,182,92,0.28)'; ctx.lineWidth = 9; ctx.stroke();

  // 站点圆点
  for (const st of ROUTE.stops) {
    const p = ROUTE.posAt(st.s, 0);
    const x = tx(p.x), y = ty(p.z);
    const visited = APP.visited.has(st.index);
    const isDest = APP.destination === st.index;
    const near = APP.nearStopIdx === st.index;
    if (near) {
      ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,182,92,0.55)'; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(x, y, isDest ? 8 : 6, 0, Math.PI * 2);
    ctx.fillStyle = isDest ? '#ffb65c' : (visited ? '#f2c98d' : 'rgba(12,23,20,0.9)');
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = isDest ? '#fff3dd' : (visited ? 'rgba(12,23,20,0.75)' : 'rgba(247,239,223,0.78)');
    ctx.stroke();
  }

  // 车辆箭头（车头朝上旋转）
  const cp = ROUTE.posAt(car.s, 0);
  const tg = ROUTE.tangentAt(car.s);
  const ang = Math.atan2(tg.z, tg.x) + Math.PI / 2;
  const x = tx(cp.x), y = ty(cp.z);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.beginPath(); ctx.arc(0, 0, 15, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,182,92,0.2)'; ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0, -13); ctx.lineTo(9, 10); ctx.lineTo(0, 5); ctx.lineTo(-9, 10); ctx.closePath();
  ctx.fillStyle = '#fff3dd'; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = '#12211d'; ctx.stroke();
  ctx.restore();

  ctx.restore();
}

const hudCache = {};
function setText(id, text) {
  if (hudCache[id] === text) return;
  hudCache[id] = text;
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function updatePlayHUD() {
  const c = APP.car;
  const time = APP.time;
  const kmh = Math.round(Math.abs(c.speed) * SPEED_FACTOR);
  setText('speedVal', String(kmh));
  const gear = gearForSpeed(c.speed);
  c.gearName = gear;
  setText('gearVal', gear);

  // 转速条
  const sr = clamp(Math.abs(c.speed) / VMAX, 0, 1);
  const thr = down('KeyW') || down('ArrowUp') || c.cruise;
  const segs = $('#tach').children;
  const lit = clamp(Math.round((0.07 + sr * 0.9 + (thr ? 0.06 : 0)) * segs.length), 1, segs.length);
  if (hudCache._lit !== lit) {
    hudCache._lit = lit;
    for (let i = 0; i < segs.length; i++) segs[i].classList.toggle('on', i < lit);
  }

  const grade = ROUTE.gradeAt(c.s) * 100;
  const gv = Math.round(grade);
  setText('gradeVal', `${gv > 0 ? '+' : ''}${gv}%`);
  setText('lightVal', lightText());
  setText('assistVal', assistObj().name);

  // 导航卡
  const near = ROUTE.nearestStop(c.s);
  let targetIdx;
  let label;
  let tag;
  if (APP.destination != null) {
    targetIdx = APP.destination;
    label = '目的地';
    tag = 'DESTINATION';
  } else {
    targetIdx = ROUTE.nearestStopAhead(c.s, false);
    label = '下一站';
    tag = 'NEXT';
  }
  const tgt = ROUTE.stop(targetIdx);
  const fdist = ROUTE.forwardDistance(c.s, tgt.s) * ROUTE.kmPerUnit;
  const navKey = `${label}|${targetIdx}|${c.cruise ? 1 : 0}`;
  if (navKey !== APP.lastNavKey) {
    APP.lastNavKey = navKey;
    $('#navLabel').textContent = label;
    $('#navTag').textContent = tag;
    $('#navName').textContent = tgt.name;
    $('#navNote').textContent = c.cruise ? (APP.destination != null ? '巡航中 · 抵达后自动停稳' : '巡航中 · 弯道会自动减速，踩刹车可接管') : (APP.destination != null ? '按 G 巡航前往 · 也可自己驾驶' : '沿公路行驶 · 靠右慢行');
  }
  setText('navDist', fmtKm(fdist));

  // 当前位置与进度
  const cur = ROUTE.stop(near.index);
  setText('placeNo', String(cur.index + 1).padStart(2, '0'));
  setText('placeName', cur.name);
  setText('placeTags', cur.tags);
  const pct = (c.s / ROUTE.L) * 100;
  $('#progressBar').style.width = `${pct.toFixed(2)}%`;
  setText('progressLabel', `已驶过 ${pct.toFixed(1)}% 环线 · ${(c.s * ROUTE.kmPerUnit).toFixed(1)} km`);
  if (hudCache._nearIdx !== near.index) {
    hudCache._nearIdx = near.index;
    updateProgressStopsUI();
  }

  // 巡航状态
  const chip = $('#cruiseChip');
  chip.classList.toggle('on', c.cruise);
  if (c.cruise) {
    setText('cruiseText', APP.destination != null ? `巡航中 → ${ROUTE.stop(APP.destination).name} · ${kmh} km/h` : `巡航中 · 环线慢行 ${kmh} km/h`);
  }
  // 灯光读数（随天气过渡变化）
  if (hudCache._lightLabel !== lightText()) {
    hudCache._lightLabel = lightText();
    updateEnvUIReadouts();
  }

  // 小地图
  APP.nearStopIdx = (near.dist < 40) ? near.index : -1;
  drawMiniMap();
}

function snapWalkingHud() {}

// ---------------------------------------------------------------------------
// 键盘 / 指针
// ---------------------------------------------------------------------------
function onKeyDown(e) {
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') {
    if (e.code === 'Escape') { e.preventDefault(); closePanel(); }
    return;
  }
  const blockCodes = ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD'];
  if (APP.mode === 'play' || APP.mode === 'walk') {
    if (blockCodes.includes(e.code)) e.preventDefault();
  }
  if (e.code === 'Escape') {
    e.preventDefault();
    if (e.repeat) return;
    handleEscape();
    return;
  }
  if (APP.modal) {
    // 地图打开时再按一次 N 直接收起（右上角关闭按钮仍保留）
    if (e.code === 'KeyN' && APP.modal === 'map') { e.preventDefault(); closePanel(); }
    return;
  }
  keys.add(e.code);
  if (e.repeat) return;
  switch (e.code) {
    case 'KeyN':
      if (APP.mode === 'home' || APP.mode === 'play') openPanel('map');
      break;
    case 'KeyK':
      if (APP.mode === 'home' || APP.mode === 'play') openPanel('guide');
      break;
    case 'KeyT':
      cycleWeather();
      break;
    case 'KeyM':
      toggleSound();
      break;
    case 'KeyH':
      if (APP.mode === 'play') enterPhoto(); else if (APP.mode === 'photo') exitPhoto();
      break;
    case 'KeyP':
      if (APP.mode === 'photo') savePhoto();
      break;
    case 'KeyC':
      cycleCamera();
      break;
    case 'KeyG':
      toggleCruiseKey();
      break;
    case 'KeyF':
      if (APP.mode === 'play') tryInteract();
      else if (APP.mode === 'walk') tryWalkInteract();
      else if (APP.mode === 'cinema') returnToCarFromWalk();
      break;
    case 'Space':
      if (APP.mode === 'cinema') { e.preventDefault(); returnToCarFromWalk(); }
      else if (APP.mode === 'home') { /* 空格在首页不触发开始，避免误触 */ }
      break;
    case 'KeyR':
      if (APP.mode === 'play') returnToLane();
      break;
    case 'KeyL':
      if (APP.mode === 'play') cycleLights();
      break;
    case 'KeyB':
      if (APP.mode === 'play') {
        const now = performance.now() / 1000;
        if (now - (APP.lastHorn || -99) > 0.28) {
          APP.lastHorn = now;
          APP.hornCount = (APP.hornCount || 0) + 1;
          if (audio.ensure()) audio.horn();
        }
      }
      break;
    case 'KeyX':
      triggerHazard();
      break;
    case 'Enter':
      if (APP.mode === 'home') {
        const t = e.target;
        if (t && t.closest && t.closest('button, a, input')) break;
        if (!audio.ensure()) return;
        startJourney();
      } else if (APP.mode === 'cinema') returnToCarFromWalk();
      break;
  }
}

function handleEscape() {
  if (carPopEl && carPopEl.classList.contains('open')) { closeCarPop(); return; }
  if (paintPopEl && paintPopEl.classList.contains('open')) { closePaintPop(); return; }
  if (APP.modal) { closePanel(); return; }
  if (APP.mode === 'photo') { exitPhoto(); return; }
  if (APP.mode === 'cinema') { returnToCarFromWalk(); return; }
  if (APP.mode === 'walk') { returnToCarFromWalk(); return; }
  if (APP.mode === 'play') { openPanel('pause'); return; }
  if (APP.mode === 'home') { /* 首页按 Esc 不处理 */ }
}

function toggleCruiseKey() {
  if (APP.mode !== 'play' || APP.autoPark) return;
  const c = APP.car;
  if (c.speed < -0.5) { showToast('倒车时不可开启巡航', '先向前行驶，再按 G', 1800); return; }
  c.cruise = !c.cruise;
  APP.cam.yaw = 0;
  APP.cam.pitch = 0;
  if (c.cruise) {
    APP.destApproach = APP.destination != null ? ROUTE.forwardDistance(c.s, ROUTE.stop(APP.destination).s) < 45 : false;
    if (APP.destination != null) showToast(`自动巡航 · 前往 ${ROUTE.stop(APP.destination).name}`, '抵达后会自动停稳 · 按 G 或踩刹车可随时接管', 3000);
    else showToast('自动巡航 · 环线慢行', '沿右侧车道连续环行 · 按 G 或踩任何驾驶键都能接管', 2800);
    audio.chime('click');
  } else {
    showToast('已退出巡航', '现在由你接管方向与油门', 1800);
    audio.chime('click');
  }
}

function returnToLane() {
  if (APP.mode !== 'play' || APP.modal) return;
  const c = APP.car;
  c.lat = LANE_CENTER;
  c.latVel = 0;
  showToast('已回到右侧车道', APP.settings.assist === 'native' ? '按 W 继续前行' : '保持车距，慢慢开', 1500);
  audio.chime('click');
}

function onPointerDown(e) {
  if (APP.modal) return;
  if (APP.mode !== 'play' && APP.mode !== 'photo' && APP.mode !== 'walk') return;
  if (APP.mode === 'play' && APP.cam.mode === 3) return;
  APP.dragging = true;
  APP.dragId = e.pointerId;
  APP.dragX = e.clientX;
  APP.dragY = e.clientY;
  canvas.classList.add('dragging');
  try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
}

function onPointerMove(e) {
  if (!APP.dragging) return;
  const dx = e.clientX - APP.dragX;
  const dy = e.clientY - APP.dragY;
  APP.dragX = e.clientX;
  APP.dragY = e.clientY;
  if (APP.mode === 'play') {
    APP.cam.yaw -= dx * 0.0045;
    APP.cam.pitch = clamp(APP.cam.pitch - dy * 0.0038, -0.5, 1.15);
    APP.cam.lastDrag = performance.now() / 1000;
  } else if (APP.mode === 'photo') {
    APP.photo.yaw -= dx * 0.005;
    APP.photo.pitch = clamp(APP.photo.pitch - dy * 0.004, 0.03, 1.2);
    APP.photo.lastDrag = performance.now() / 1000;
  } else if (APP.mode === 'walk') {
    APP.walk.lookYaw = clamp(APP.walk.lookYaw - dx * 0.004, -1.5, 1.5);
    APP.walk.lookPitch = clamp(APP.walk.lookPitch - dy * 0.003, -0.55, 0.65);
    APP.walk.lastDrag = performance.now() / 1000;
  }
}

function onPointerUp(e) {
  if (!APP.dragging) return;
  APP.dragging = false;
  canvas.classList.remove('dragging');
  if (APP.dragId != null) { try { canvas.releasePointerCapture(APP.dragId); } catch (err) { /* 忽略 */ } APP.dragId = null; }
  if (APP.mode === 'play' && !(APP.cam.mode === 3)) APP.cam.lastDrag = performance.now() / 1000;
  if (APP.mode === 'walk') APP.walk.lastDrag = performance.now() / 1000;
}

function onWheel(e) {
  if (APP.modal) return;
  if (APP.mode === 'play' || APP.mode === 'photo') e.preventDefault();
  if (APP.mode === 'play') {
    APP.cam.zoom = clamp(APP.cam.zoom - e.deltaY * 0.0009, 0.65, 1.65);
    APP.cam.lastDrag = performance.now() / 1000;
  } else if (APP.mode === 'photo') {
    APP.photo.dist = clamp(APP.photo.dist + e.deltaY * 0.012, 4.5, 42);
    APP.photo.lastDrag = performance.now() / 1000;
  }
}

function onResize() {
  resizeRenderer();
  if (APP.mode === 'home') snapHomeCamera();
}

function resizeRenderer() {
  if (!renderer) return;
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  if (camera) {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  // 竖屏手机横向视野很窄，适当加大纵向视角，避免车辆/景物被裁切
  APP.fovBoost = camera && camera.aspect < 0.8 ? 1.24 : camera && camera.aspect < 1.15 ? 1.1 : 1;
  APP.cachedFov = -1;
}

// ---------------------------------------------------------------------------
// 主循环
// ---------------------------------------------------------------------------
function frame(now) {
  requestAnimationFrame(frame);
  if (!APP.ready) return;
  const dt = clamp((now - APP.last) / 1000 || 0.016, 0.001, 0.05);
  APP.last = now;
  APP.time = now / 1000;
  const time = APP.time;

  updateEnvTransition(dt);
  updateCarLights(dt);
  updateTraffic(dt, time);
  if (car) car.setCockpitView(APP.mode === 'play' && APP.cam.mode === 2);

  if (!APP.modal) {
    if (APP.mode === 'home') updateHome(dt, time);
    else if (APP.mode === 'play') updatePlay(dt, time);
    else if (APP.mode === 'walk') updateWalk(dt, time);
    else if (APP.mode === 'cinema') updateCinema(dt, time);
    else if (APP.mode === 'photo') updatePhoto(dt, time);
  } else {
    // 弹层打开时仍然更新一点环境（光影、云），但车与时间停住
    if (APP.mode === 'home') car.updateVisual(0, { speed: 0, steer: 0 });
  }

  camera.position.copy(APP.camPos);
  camera.lookAt(APP.camLook);
  const wantFov = APP.camFov * (APP.fovBoost || 1);
  if (Math.abs(camera.fov - wantFov) > 0.001) {
    camera.fov = wantFov;
    camera.updateProjectionMatrix();
  }
  world.update(dt, time, APP.env, APP.focus);
  if (weatherFx) weatherFx.update(dt, time, APP.env, camera.position);

  if (APP.mode === 'play' && !APP.modal) updatePlayHUD();
  audio.update(dt);

  renderer.render(scene, camera);

  // 自动存档（每 2.5 秒）
  APP.saveAcc = (APP.saveAcc || 0) + dt;
  if (APP.saveAcc > 2.5) {
    APP.saveAcc = 0;
    if (APP.progressActive && APP.mode === 'play' && !APP.modal) persist();
  }
  // FPS 显示（给调试用，默认隐藏）
  const fpsEl = $('#fps');
  if (fpsEl && !fpsEl.hidden) {
    APP.fpsAcc += dt; APP.fpsFrames++;
    if (APP.fpsAcc >= 0.5) { fpsEl.textContent = `${Math.round(APP.fpsFrames / APP.fpsAcc)} FPS`; APP.fpsAcc = 0; APP.fpsFrames = 0; }
  }
}

// ---------------------------------------------------------------------------
// 调试接口（自动化测试用）
// ---------------------------------------------------------------------------
function exposeDebug() {
  window.__yunling = {
    APP, ROUTE, WEATHER,
    startJourney, continueJourney, enterHome, setWeather, setSelectedStop,
    enterPhoto, exitPhoto, savePhoto, openPanel, closePanel, toggleCruiseKey, tryInteract, tryWalkInteract,
    teleportToStop, beginWalk, startCinema, returnToCarFromWalk, cameraGroundAt, keepCameraClear, resetTraffic,
    tick: (dt = 0.016) => {
      // 手动推进驾驶模拟，便于自动化测试（不影响 rAF 循环太久）
      APP.car.s = ROUTE.normS(APP.car.s + APP.car.speed * dt);
    },
    // 自动化测试：直接设定按键状态并确定性地步进模拟（不受渲染帧率影响）
    press: (code, on = true) => { if (on) keys.add(code); else keys.delete(code); },
    step: (n = 1, dt = 1 / 60) => {
      for (let i = 0; i < n; i++) {
        APP.time += dt;
        updateEnvTransition(dt);
        updateCarLights(dt);
        if (APP.modal) continue;
        if (traffic) stepTraffic(dt, APP.time);
        if (APP.mode === 'play') updatePlay(dt, APP.time);
        else if (APP.mode === 'walk') updateWalk(dt, APP.time);
        else if (APP.mode === 'cinema') updateCinema(dt, APP.time);
        else if (APP.mode === 'home') updateHome(dt, APP.time);
        else if (APP.mode === 'photo') updatePhoto(dt, APP.time);
      }
    },
    get state() {
      return {
        mode: APP.mode, modal: APP.modal, s: APP.car.s, lat: APP.car.lat, speed: APP.car.speed,
        cruise: APP.car.cruise, destination: APP.destination, weather: APP.weather,
        visited: [...APP.visited], trails: [...APP.trailsDone], camMode: APP.cam.mode,
        carModel: APP.settings.car, paint: APP.settings.paint,
      };
    },
    get traffic() { return traffic; },
    get weatherFx() { return weatherFx; },
    get world() { return world; },
    get car() { return car; },
    get scene() { return scene; },
    get camera() { return camera; },
    get renderer() { return renderer; },
    snap: () => { if (APP.mode === 'home') snapHomeCamera(); else if (APP.mode === 'play') snapDriveCamera(); },
    setLight: (m) => { APP.lightMode = m; },
    hazard: () => triggerHazard(),
    setPaint: (id) => setPaint(id, { silent: true }),
    setModel: (id) => setModel(id, { silent: true }),
    openPaint: () => openPaintPop(),
    closePaint: () => closePaintPop(),
    openCar: () => openCarPop(),
    closeCar: () => closeCarPop(),
  };
}

// 启动
exposeDebug();
boot().catch((err) => {
  console.error('启动失败', err);
  setLoader(100, '启动失败：' + (err && err.message ? err.message : '未知错误'));
});
