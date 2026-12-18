// ---------------------------------------------------------------------------
// 天气粒子：下雨（斜雨线）与下雪（飘落的雪花）
// 两套粒子都以相机为中心在一个随镜头移动的盒子里循环，不依赖世界坐标，
// 因此无论开车、步行、拍照还是看观景短片都始终围绕镜头。
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { mulberry32 } from './util.js';

export function createWeatherFx(scene, renderer) {
  const rnd = mulberry32(20260214);
  const _white = new THREE.Color('#ffffff');

  // -------------------------------------------------------------------------
  // 雨：LineSegments，每一滴一根短线段
  // -------------------------------------------------------------------------
  const RAIN_N = 2600;
  const RAIN_R = 26;      // 水平半径
  const RAIN_H = 28;      // 下落高度
  const rainBase = new Float32Array(RAIN_N * 2 * 3);
  const rainEnd = new Float32Array(RAIN_N * 2);
  const rainSpd = new Float32Array(RAIN_N * 2);
  for (let i = 0; i < RAIN_N; i++) {
    const x = (rnd() * 2 - 1) * RAIN_R;
    const y = rnd() * RAIN_H;
    const z = (rnd() * 2 - 1) * RAIN_R;
    const sp = rnd();
    for (let k = 0; k < 2; k++) {
      const o = (i * 2 + k) * 3;
      rainBase[o] = x;
      rainBase[o + 1] = y;
      rainBase[o + 2] = z;
      rainEnd[i * 2 + k] = k;
      rainSpd[i * 2 + k] = sp;
    }
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainBase, 3));
  rainGeo.setAttribute('aEnd', new THREE.BufferAttribute(rainEnd, 1));
  rainGeo.setAttribute('aSpeed', new THREE.BufferAttribute(rainSpd, 1));
  const rainUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0 },
    uCenter: { value: new THREE.Vector3() },
    uColor: { value: new THREE.Color('#cddbe6') },
    uWind: { value: new THREE.Vector2(0.42, 0.2) },
  };
  const rainMat = new THREE.ShaderMaterial({
    uniforms: rainUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    vertexShader: /* glsl */`
      attribute float aEnd;
      attribute float aSpeed;
      uniform float uTime;
      uniform vec3 uCenter;
      uniform vec2 uWind;
      varying float vA;
      void main() {
        float sp = 0.72 + aSpeed * 0.62;
        float fall = mod(position.y - uTime * 30.0 * sp, ${RAIN_H.toFixed(1)});
        float len = 1.25 * (0.6 + aSpeed * 0.8);
        vec3 p = vec3(position.x, ${RAIN_H.toFixed(1)} - fall, position.z);
        p.x += uWind.x * fall * 0.42;
        p.z += uWind.y * fall * 0.42;
        if (aEnd > 0.5) {
          p.y -= len;
          p.x -= uWind.x * len * 0.42;
          p.z -= uWind.y * len * 0.42;
        }
        vec3 world = uCenter + p - vec3(0.0, 3.0, 0.0);
        vec4 mv = viewMatrix * vec4(world, 1.0);
        float k = fall / ${RAIN_H.toFixed(1)};
        // 落到镜头下方时淡出，循环回顶部时不会突然闪现
        vA = (0.35 + 0.65 * aSpeed) * smoothstep(1.0, 0.84, k);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vA;
      void main() {
        gl_FragColor = vec4(uColor, uOpacity * vA);
      }
    `,
  });
  const rain = new THREE.LineSegments(rainGeo, rainMat);
  rain.frustumCulled = false;
  rain.renderOrder = 20;
  rain.visible = false;
  scene.add(rain);

  // -------------------------------------------------------------------------
  // 雪：Points，每片雪花是一个柔和的圆点
  // -------------------------------------------------------------------------
  const SNOW_N = 2800;
  const SNOW_R = 28;
  const SNOW_H = 26;
  const snowBase = new Float32Array(SNOW_N * 3);
  const snowPhase = new Float32Array(SNOW_N);
  const snowSize = new Float32Array(SNOW_N);
  const snowSpd = new Float32Array(SNOW_N);
  for (let i = 0; i < SNOW_N; i++) {
    snowBase[i * 3] = (rnd() * 2 - 1) * SNOW_R;
    snowBase[i * 3 + 1] = rnd() * SNOW_H;
    snowBase[i * 3 + 2] = (rnd() * 2 - 1) * SNOW_R;
    snowPhase[i] = rnd() * Math.PI * 2;
    snowSize[i] = 0.085 + rnd() * 0.11;
    snowSpd[i] = rnd();
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowBase, 3));
  snowGeo.setAttribute('aPhase', new THREE.BufferAttribute(snowPhase, 1));
  snowGeo.setAttribute('aSize', new THREE.BufferAttribute(snowSize, 1));
  snowGeo.setAttribute('aSpeed', new THREE.BufferAttribute(snowSpd, 1));
  const snowUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0 },
    uCenter: { value: new THREE.Vector3() },
    uColor: { value: new THREE.Color('#f5f9ff') },
    uPx: { value: 1 },
    uWind: { value: new THREE.Vector2(0.3, 0.14) },
  };
  const snowMat = new THREE.ShaderMaterial({
    uniforms: snowUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    vertexShader: /* glsl */`
      attribute float aPhase;
      attribute float aSize;
      attribute float aSpeed;
      uniform float uTime;
      uniform vec3 uCenter;
      uniform vec2 uWind;
      uniform float uPx;
      varying float vA;
      void main() {
        float sp = 0.5 + aSpeed * 0.6;
        float fall = mod(position.y - uTime * 4.6 * sp, ${SNOW_H.toFixed(1)});
        vec3 p = vec3(position.x, ${SNOW_H.toFixed(1)} - fall, position.z);
        float sway = 0.75 + aSpeed * 0.7;
        p.x += sin(uTime * (0.55 + aSpeed * 0.5) + aPhase + p.y * 0.2) * sway;
        p.z += cos(uTime * (0.42 + aSpeed * 0.4) + aPhase * 1.7 + p.y * 0.13) * sway;
        p.x += uWind.x * fall * 0.22;
        p.z += uWind.y * fall * 0.22;
        vec3 world = uCenter + p - vec3(0.0, 4.0, 0.0);
        vec4 mv = viewMatrix * vec4(world, 1.0);
        float dist = max(0.5, -mv.z);
        gl_PointSize = clamp(aSize * 470.0 * uPx / dist, 1.5, 28.0);
        float k = fall / ${SNOW_H.toFixed(1)};
        vA = (0.45 + 0.55 * aSpeed) * smoothstep(1.0, 0.9, k) * smoothstep(0.6, 2.4, dist);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vA;
      void main() {
        vec2 q = gl_PointCoord - vec2(0.5);
        float d = length(q);
        float a = smoothstep(0.5, 0.1, d);
        if (a < 0.01) discard;
        gl_FragColor = vec4(uColor, a * uOpacity * vA);
      }
    `,
  });
  const snow = new THREE.Points(snowGeo, snowMat);
  snow.frustumCulled = false;
  snow.renderOrder = 21;
  snow.visible = false;
  scene.add(snow);

  // -------------------------------------------------------------------------
  // 更新
  // -------------------------------------------------------------------------
  function update(dt, time, env, camPos) {
    const rainAmt = env.rainFall || 0;
    const snowAmt = env.snowFall || 0;

    if (rainAmt > 0.01) {
      rain.visible = true;
      rainUniforms.uTime.value = time;
      rainUniforms.uOpacity.value = Math.min(1, rainAmt) * 0.52;
      rainUniforms.uCenter.value.copy(camPos);
      // 阴雨天光线暗，雨线用比雾色略亮的冷灰白
      rainUniforms.uColor.value.copy(env.fogColor).lerp(_white, 0.62);
    } else {
      rain.visible = false;
    }

    if (snowAmt > 0.01) {
      snow.visible = true;
      snowUniforms.uTime.value = time;
      snowUniforms.uOpacity.value = Math.min(1, snowAmt);
      snowUniforms.uCenter.value.copy(camPos);
      snowUniforms.uPx.value = renderer.getPixelRatio ? renderer.getPixelRatio() : 1;
      snowUniforms.uColor.value.copy(env.fogColor).lerp(_white, 0.86);
    } else {
      snow.visible = false;
    }
  }

  return { update, rain, snow, rainUniforms, snowUniforms };
}
