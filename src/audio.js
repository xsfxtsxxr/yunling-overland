// 全程序化声音：发动机、胎噪风噪、雨声、氛围铺底与到站提示音

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.volume = 0.65;
    this.muted = false;
    this.scene = 'home';
    this.ready = false;
    this.engineTone = 0; // 车型音色：越大越高亢（越野车 0 → 超跑 30+）
    this.props = { speed: 0, throttle: 0, braking: 0, rain: 0, walking: false, active: false };
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return true;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      const ctx = new AC();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.volume;
      master.connect(ctx.destination);
      this.master = master;

      // 噪声缓冲
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.2 + white * 0.35;
      }
      this.noiseBuf = buf;

      // ---- 发动机 ----
      const engGain = ctx.createGain();
      engGain.gain.value = 0;
      const engFilter = ctx.createBiquadFilter();
      engFilter.type = 'lowpass';
      engFilter.frequency.value = 380;
      engFilter.Q.value = 0.8;
      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 46;
      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 92;
      const o2g = ctx.createGain();
      o2g.gain.value = 0.5;
      osc1.connect(engFilter);
      osc2.connect(o2g).connect(engFilter);
      engFilter.connect(engGain).connect(master);
      osc1.start();
      osc2.start();
      // 发动机低鸣（更接近真实怠速的粗糙感）
      const rumble = ctx.createOscillator();
      rumble.type = 'sine';
      rumble.frequency.value = 26;
      const rg = ctx.createGain();
      rg.gain.value = 0.0;
      rumble.connect(rg).connect(master);
      rumble.start();

      // ---- 风噪 ----
      const wind = ctx.createBufferSource();
      wind.buffer = buf;
      wind.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 620;
      windFilter.Q.value = 0.55;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      wind.connect(windFilter).connect(windGain).connect(master);
      wind.start();

      // ---- 雨声 ----
      const rain = ctx.createBufferSource();
      rain.buffer = buf;
      rain.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'highpass';
      rainFilter.frequency.value = 1900;
      const rainGain = ctx.createGain();
      rainGain.gain.value = 0;
      rain.connect(rainFilter).connect(rainGain).connect(master);
      rain.start();

      // ---- 氛围铺底（D 大调空五度） ----
      const padGain = ctx.createGain();
      padGain.gain.value = 0.0;
      const padFilter = ctx.createBiquadFilter();
      padFilter.type = 'lowpass';
      padFilter.frequency.value = 900;
      padFilter.Q.value = 0.3;
      padFilter.connect(padGain).connect(master);
      const padFreqs = [73.42, 110.0, 146.83, 220.0, 329.63];
      const padGains = [0.28, 0.22, 0.18, 0.11, 0.06];
      const padOscs = [];
      padFreqs.forEach((f, i) => {
        for (const det of [-3, 3]) {
          const o = ctx.createOscillator();
          o.type = i < 2 ? 'sine' : 'triangle';
          o.frequency.value = f;
          o.detune.value = det;
          const g = ctx.createGain();
          g.gain.value = padGains[i] * 0.5;
          o.connect(g).connect(padFilter);
          o.start();
          padOscs.push(o);
        }
      });
      // 缓慢呼吸
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.055;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 240;
      lfo.connect(lfoGain).connect(padFilter.frequency);
      lfo.start();

      this.nodes = { engGain, engFilter, osc1, osc2, rumble, rg, windFilter, windGain, rainGain, padGain, padFilter, padOscs };
      this.ready = true;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return true;
    } catch (err) {
      console.warn('音频初始化失败', err);
      this.ready = false;
      return false;
    }
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.06);
    }
  }

  setMuted(m) {
    this.muted = !!m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.06);
    }
  }

  setScene(scene) {
    this.scene = scene;
  }

  setDriveProps(p) {
    Object.assign(this.props, p);
  }

  update(dt) {
    if (!this.ready || !this.ctx) return;
    const t = this.ctx.currentTime;
    const p = this.props;
    const N = this.nodes;
    const active = p.active && this.scene === 'drive';
    const walking = p.active && this.scene === 'walk';
    const sp = Math.min(1, Math.abs(p.speed) / 30);
    const thr = active ? p.throttle : 0;

    if (active) {
      const tone = this.engineTone || 0;
      const freq = 44 + tone + sp * (92 + tone * 0.5) + thr * 9 + (p.gearBoost || 0);
      N.osc1.frequency.setTargetAtTime(freq, t, 0.08);
      N.osc2.frequency.setTargetAtTime(freq * 2.01, t, 0.08);
      N.engFilter.frequency.setTargetAtTime(280 + sp * 680 + thr * 220 + tone * 6, t, 0.1);
      const eg = (0.016 + sp * 0.032 + thr * 0.02) * (tone > 20 ? 0.9 : 1);
      N.engGain.gain.setTargetAtTime(eg, t, 0.12);
      N.rg.gain.setTargetAtTime(0.006 + sp * 0.01, t, 0.2);
    } else {
      N.engGain.gain.setTargetAtTime(0.0, t, 0.25);
      N.rg.gain.setTargetAtTime(0.0, t, 0.25);
    }
    const windG = active ? 0.008 + sp * 0.052 : walking ? 0.018 : this.scene === 'home' ? 0.005 : 0.008;
    N.windFilter.frequency.setTargetAtTime(active ? 480 + sp * 780 : 420, t, 0.2);
    N.windGain.gain.setTargetAtTime(windG, t, 0.25);
    N.rainGain.gain.setTargetAtTime(p.rain * 0.045, t, 0.6);
    const padTarget = this.scene === 'home' ? 0.05 : (walking || this.scene === 'cinema') ? 0.07 : 0.034;
    N.padGain.gain.setTargetAtTime(p.active ? padTarget * 0.6 : padTarget, t, 1.2);
  }

  chime(kind = 'arrive') {
    if (!this.ready || !this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.02;
    const seqs = {
      arrive: [587.33, 739.99, 880.0, 1174.66],
      stamp: [659.25, 880.0, 987.77, 1318.51],
      click: [880.0, 1174.66],
      start: [293.66, 440.0, 587.33, 880.0],
    };
    const seq = seqs[kind] || seqs.click;
    seq.forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const g = ctx.createGain();
      const st = t0 + i * 0.085;
      const dur = kind === 'click' ? 0.22 : 0.9;
      g.gain.setValueAtTime(0, st);
      g.gain.linearRampToValueAtTime(kind === 'click' ? 0.045 : 0.07, st + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, st + dur);
      o.connect(g).connect(this.master);
      o.start(st);
      o.stop(st + dur + 0.05);
    });
  }

  // 鸣笛：双音喇叭短促一响（约 0.42 秒）
  horn() {
    if (!this.ready || !this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.01;
    const dur = 0.42;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(0.115, t + 0.018);
    out.gain.setValueAtTime(0.115, t + dur - 0.1);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1750;
    lp.Q.value = 0.6;
    // 双音喇叭：415 Hz / 523 Hz 略微失谐，叠一点二次谐波让声音更“亮”
    [415, 523].forEach((f, i) => {
      for (const [mult, amp] of [[1, i === 0 ? 0.62 : 0.5], [2, 0.16]]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f * mult;
        const g = ctx.createGain();
        g.gain.value = amp;
        o.connect(g).connect(lp);
        o.start(t);
        o.stop(t + dur + 0.05);
      }
    });
    lp.connect(out).connect(this.master);
  }

  thud() {
    if (!this.ready || !this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(95, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.32);
  }
}
