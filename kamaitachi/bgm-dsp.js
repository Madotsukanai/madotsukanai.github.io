// ===================== S-DSP (original implementation) =====================
const RATE_PERIOD = [0, 2048, 1536, 1280, 1024, 768, 640, 512, 384, 320, 256, 192, 160, 128, 96, 80, 64, 48, 40, 32, 24, 20, 16, 12, 10, 8, 6, 5, 4, 3, 2, 1];
class Dsp {
  constructor(ram) {
    this.ram = ram; this.r = new Uint8Array(128); this.gc = 0;
    this.noise = 0x4000; this.kon = 0; this.koff = 0; this.endx = 0;
    this.v = [];
    for (let i = 0; i < 8; i++) this.v.push({
      active: false, addr: 0, counter: 0, buf: new Int16Array(19), p1: 0, p2: 0, env: 0, mode: 3 /*0 attack 1 decay 2 sustain 3 release*/,
      out: 0, hdrEnd: false, hdrLoop: false, loopAddr: 0, ended: false
    });
    this.echoPos = 0; this.echoLen = 1; this.hist = [new Int32Array(8), new Int32Array(8)]; this.histPos = 0;
    this.outL = 0; this.outR = 0;
  }
  reset() {
    this.r.fill(0); this.r[0x6C] = 0xE0; this.gc = 0; this.noise = 0x4000; this.kon = 0; this.koff = 0; this.endx = 0;
    for (const v of this.v) { v.active = false; v.env = 0; v.mode = 3; v.out = 0; }
    this.hist[0].fill(0); this.hist[1].fill(0); this.echoPos = 0;
  }
  read(a) {
    a &= 0x7F;
    if ((a & 0x0F) === 0x08) return (this.v[a >> 4].env >> 4) & 0x7F;
    if ((a & 0x0F) === 0x09) return (this.v[a >> 4].out >> 8) & 0xFF;
    if (a === 0x7C) return this.endx & 0xFF;
    return this.r[a];
  }
  write(a, val) {
    if (a & 0x80) return; a &= 0x7F; this.r[a] = val;
    if (a === 0x4C) { this.kon |= val; }
    else if (a === 0x5C) { this.koff = val; }
    else if (a === 0x7C) { this.endx = 0; }
  }
  keyOn(i) {
    const v = this.v[i]; const dir = (this.r[0x5D] << 8) & 0xFFFF; const e = (dir + (this.r[(i << 4) | 4] << 2)) & 0xFFFF;
    v.addr = this.ram[e] | (this.ram[(e + 1) & 0xFFFF] << 8); v.loopAddr = this.ram[(e + 2) & 0xFFFF] | (this.ram[(e + 3) & 0xFFFF] << 8);
    v.p1 = 0; v.p2 = 0; v.counter = 0; v.buf.fill(0); v.env = 0; v.mode = 0; v.active = true; v.ended = false;
    this.endx &= ~(1 << i);
    this.decodeBlock(v);
  }
  decodeBlock(v) {
    const ram = this.ram, a = v.addr; const hdr = ram[a & 0xFFFF]; const range = hdr >> 4, filter = (hdr >> 2) & 3;
    // keep last 3 samples
    v.buf[0] = v.buf[16]; v.buf[1] = v.buf[17]; v.buf[2] = v.buf[18];
    let p1 = v.p1, p2 = v.p2;
    for (let i = 0; i < 16; i++) {
      let byte = ram[(a + 1 + (i >> 1)) & 0xFFFF]; let n = (i & 1) ? (byte & 15) : (byte >> 4); if (n >= 8) n -= 16;
      let s;
      if (range <= 12) s = (n << range) >> 1; else s = n < 0 ? -2048 : 0;
      switch (filter) {
        case 1: s += p1 + ((-p1) >> 4); break;
        case 2: s += (p1 << 1) + ((-((p1 << 1) + p1)) >> 5) - p2 + (p2 >> 4); break;
        case 3: s += (p1 << 1) + ((-((p1 << 1) + (p1 << 2) + (p1 << 3))) >> 6) - p2 + (((p1 << 1) + p2) >> 5); break;
      }
      if (s > 32767) s = 32767; else if (s < -32768) s = -32768;
      s = ((s << 1) << 16) >> 16; s >>= 1; // wrap to 15-bit
      p2 = p1; p1 = s; v.buf[3 + i] = s;
    }
    v.p1 = p1; v.p2 = p2; v.hdrEnd = (hdr & 1) !== 0; v.hdrLoop = (hdr & 2) !== 0;
    v.addr = (a + 9) & 0xFFFF;
  }
  rateEvent(rate) { if (rate === 0) return false; return (this.gc % RATE_PERIOD[rate]) === 0; }
  envStep(v, i) {
    const r = this.r, base = i << 4; const adsr1 = r[base | 5], adsr2 = r[base | 6], gain = r[base | 7];
    let env = v.env;
    if (v.mode === 3) { env -= 8; if (env < 0) env = 0; v.env = env; return; }
    if (adsr1 & 0x80) {
      if (v.mode === 0) {
        const rate = (adsr1 & 15) * 2 + 1;
        if (this.rateEvent(rate)) { env += rate === 31 ? 1024 : 32; }
        if (env >= 0x7E0) { v.mode = 1; } if (env > 0x7FF) env = 0x7FF;
      } else if (v.mode === 1) {
        const rate = ((adsr1 >> 4) & 7) * 2 + 16;
        if (this.rateEvent(rate)) env -= ((env - 1) >> 8) + 1;
        if ((env >> 8) === (adsr2 >> 5)) v.mode = 2;
      } else {
        const rate = adsr2 & 31;
        if (this.rateEvent(rate)) env -= ((env - 1) >> 8) + 1;
      }
    } else {
      if (!(gain & 0x80)) env = (gain & 0x7F) << 4;
      else {
        const rate = gain & 31;
        if (this.rateEvent(rate)) {
          switch (gain >> 5) {
            case 4: env -= 32; break;
            case 5: env -= ((env - 1) >> 8) + 1; break;
            case 6: env += 32; break;
            default: env += env < 0x600 ? 32 : 8; break;
          }
        }
      }
    }
    if (env < 0) env = 0; if (env > 0x7FF) env = 0x7FF;
    v.env = env;
  }
  // produce one stereo sample (32kHz). returns via this.outL / this.outR
  sample() {
    const r = this.r, ram = this.ram; this.gc = (this.gc + 1) | 0;
    const flg = r[0x6C];
    // noise
    if (this.rateEvent(flg & 31)) { const n = this.noise; this.noise = ((n >> 1) | (((n << 14) ^ (n << 13)) & 0x4000)) & 0x7FFF; }
    const noiseSample = ((this.noise << 1) << 16) >> 16;
    if (flg & 0x80) { for (const v of this.v) { v.active = false; v.env = 0; v.mode = 3; } }
    let sumL = 0, sumR = 0, echoL = 0, echoR = 0; let prevOut = 0;
    const non = r[0x3D], pmon = r[0x2D], eon = r[0x4D];
    for (let i = 0; i < 8; i++) {
      const v = this.v[i], base = i << 4;
      if (this.kon & (1 << i)) { this.keyOn(i); this.kon &= ~(1 << i); }
      if (this.koff & (1 << i) && v.mode !== 3) { v.mode = 3; }
      let out = 0;
      if (v.active) {
        this.envStep(v, i);
        // interpolation (4-pt cubic between buf[idx+1] and buf[idx+2])
        const idx = v.counter >> 12; const f = (v.counter & 0xFFF) / 4096;
        let smp;
        if (non & (1 << i)) smp = noiseSample >> 1;
        else {
          const p0 = v.buf[idx], p1 = v.buf[idx + 1], p2 = v.buf[idx + 2], p3 = v.buf[idx + 3];
          smp = p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
          smp = smp | 0; if (smp > 16383) smp = 16383; else if (smp < -16384) smp = -16384;
        }
        out = (smp * v.env) >> 11;
        // pitch
        let pitch = r[base | 2] | ((r[base | 3] & 0x3F) << 8);
        if (pmon & (1 << i) && i > 0) pitch += ((prevOut >> 5) * pitch) >> 10;
        if (pitch < 0) pitch = 0; if (pitch > 0x3FFF) pitch = 0x3FFF;
        v.counter += pitch;
        while (v.counter >= 0x10000) {
          v.counter -= 0x10000;
          if (v.hdrEnd) {
            this.endx |= (1 << i);
            if (v.hdrLoop) { v.addr = v.loopAddr; }
            else { v.active = false; v.env = 0; v.mode = 3; break; }
          }
          this.decodeBlock(v);
        }
      }
      v.out = out; prevOut = out;
      const vl = (out * ((r[base] << 24) >> 24)) >> 7, vr = (out * ((r[base | 1] << 24) >> 24)) >> 7;
      sumL += vl; sumR += vr;
      if (eon & (1 << i)) { echoL += vl; echoR += vr; }
    }
    if (sumL > 32767) sumL = 32767; else if (sumL < -32768) sumL = -32768;
    if (sumR > 32767) sumR = 32767; else if (sumR < -32768) sumR = -32768;
    let mainL = (sumL * ((r[0x0C] << 24) >> 24)) >> 7, mainR = (sumR * ((r[0x1C] << 24) >> 24)) >> 7;
    // echo
    const esa = (r[0x6D] << 8) & 0xFFFF; const edl = r[0x7D] & 15; const echoLen = edl === 0 ? 1 : edl * 512;
    const ea = (esa + this.echoPos * 4) & 0xFFFF;
    const eL = (((ram[ea] | (ram[(ea + 1) & 0xFFFF] << 8)) << 16) >> 16) >> 1, eR = (((ram[(ea + 2) & 0xFFFF] | (ram[(ea + 3) & 0xFFFF] << 8)) << 16) >> 16) >> 1;
    const hp = this.histPos; this.hist[0][hp] = eL; this.hist[1][hp] = eR;
    let fL = 0, fR = 0;
    for (let k = 0; k < 8; k++) { const c = (r[(k << 4) | 0x0F] << 24) >> 24; const hi = (hp + 1 + k) & 7; fL += this.hist[0][hi] * c; fR += this.hist[1][hi] * c; }
    fL >>= 6; fR >>= 6; if (fL > 32767) fL = 32767; else if (fL < -32768) fL = -32768; if (fR > 32767) fR = 32767; else if (fR < -32768) fR = -32768;
    this.histPos = (hp + 1) & 7;
    const efb = (r[0x0D] << 24) >> 24;
    if (!(flg & 0x20)) {
      let wL = echoL + ((fL * efb) >> 7), wR = echoR + ((fR * efb) >> 7);
      if (wL > 32767) wL = 32767; else if (wL < -32768) wL = -32768; if (wR > 32767) wR = 32767; else if (wR < -32768) wR = -32768;
      ram[ea] = wL & 0xFF; ram[(ea + 1) & 0xFFFF] = (wL >> 8) & 0xFF; ram[(ea + 2) & 0xFFFF] = wR & 0xFF; ram[(ea + 3) & 0xFFFF] = (wR >> 8) & 0xFF;
    }
    this.echoPos++; if (this.echoPos >= echoLen) this.echoPos = 0;
    mainL += (fL * ((r[0x2C] << 24) >> 24)) >> 7; mainR += (fR * ((r[0x3C] << 24) >> 24)) >> 7;
    if (mainL > 32767) mainL = 32767; else if (mainL < -32768) mainL = -32768; if (mainR > 32767) mainR = 32767; else if (mainR < -32768) mainR = -32768;
    if (flg & 0x40) { mainL = 0; mainR = 0; }
    this.outL = mainL; this.outR = mainR;
  }
}

// ===================== APU: SPC700 + DSP + ports + IPL (HLE) =====================
class Apu {
  constructor() {
    this.ram = new Uint8Array(65536); this.dsp = new Dsp(this.ram); this.spc = new Spc700(this);
    this.portIn = new Uint8Array(4); this.portOut = new Uint8Array(4);
    this.dspAddr = 0; this.timerEn = [0, 0, 0]; this.timerTarget = [0, 0, 0]; this.timerStage = [0, 0, 0]; this.timerOut = [0, 0, 0];
    this.t01 = 0; this.t2 = 0; this.budget = 0; this.dspCount = 0; this.clock = 0;
    this.onSample = null; this.mode = 'ipl';
    this.ipl = { state: 'wait', dest: 0, expect: 0 };
    this.portOut[0] = 0xAA; this.portOut[1] = 0xBB;
  }
  cpuRead(n) { return this.portOut[n & 3]; }
  cpuWrite(n, v) { this.portIn[n & 3] = v; }
  // IPL boot ROM behaviour (re-implemented): polled while the SPC would be running the boot ROM
  iplPoll() {
    const s = this.ipl, pi = this.portIn, v = pi[0];
    if (s.state === 'wait') {
      if (v === 0xCC && pi[1] !== 0) { s.dest = pi[2] | (pi[3] << 8); s.expect = 0; s.state = 'xfer'; s.last = 0xCC; this.portOut[0] = 0xCC; }
      return;
    }
    if (v === s.last) return;
    if (v === s.expect) { this.ram[s.dest] = pi[1]; s.dest = (s.dest + 1) & 0xFFFF; this.portOut[0] = v; s.last = v; s.expect = (s.expect + 1) & 0xFF; }
    else if (pi[1] !== 0) { s.dest = pi[2] | (pi[3] << 8); s.expect = 0; this.portOut[0] = v; s.last = v; }
    else { const entry = pi[2] | (pi[3] << 8); this.portOut[0] = v; this.startProgram(entry); }
  }
  startProgram(entry) {
    this.mode = 'run'; this.spc.reset(entry); this.timerEn = [0, 0, 0]; this.timerOut = [0, 0, 0]; this.timerStage = [0, 0, 0];
  }
  ioRead(a) {
    switch (a) {
      case 0xF2: return this.dspAddr;
      case 0xF3: return this.dsp.read(this.dspAddr);
      case 0xF4: case 0xF5: case 0xF6: case 0xF7: return this.portIn[a - 0xF4];
      case 0xFD: case 0xFE: case 0xFF: { const i = a - 0xFD; const v = this.timerOut[i]; this.timerOut[i] = 0; return v; }
      default: return this.ram[a];
    }
  }
  ioWrite(a, v) {
    switch (a) {
      case 0xF1:
        for (let i = 0; i < 3; i++) { const en = (v >> i) & 1; if (en && !this.timerEn[i]) { this.timerStage[i] = 0; this.timerOut[i] = 0; } this.timerEn[i] = en; }
        if (v & 0x10) { this.portIn[0] = 0; this.portIn[1] = 0; }
        if (v & 0x20) { this.portIn[2] = 0; this.portIn[3] = 0; }
        break;
      case 0xF2: this.dspAddr = v; break;
      case 0xF3: this.dsp.write(this.dspAddr, v); break;
      case 0xF4: case 0xF5: case 0xF6: case 0xF7: this.portOut[a - 0xF4] = v; break;
      case 0xFA: case 0xFB: case 0xFC: this.timerTarget[a - 0xFA] = v; break;
    }
  }
  tickTimers(c) {
    this.t01 += c; this.t2 += c;
    while (this.t01 >= 128) { this.t01 -= 128; this.tick(0); this.tick(1); }
    while (this.t2 >= 16) { this.t2 -= 16; this.tick(2); }
  }
  tick(i) {
    if (!this.timerEn[i]) return;
    this.timerStage[i]++;
    const tgt = this.timerTarget[i] || 256;
    if (this.timerStage[i] >= tgt) { this.timerStage[i] = 0; this.timerOut[i] = (this.timerOut[i] + 1) & 15; }
  }
  emit() {
    this.dsp.sample(); if (this.onSample) this.onSample(this.dsp.outL, this.dsp.outR);
  }
  // advance by (possibly fractional) SPC cycles
  run(cycles) {
    this.budget += cycles;
    while (this.budget > 0) {
      let c;
      if (this.mode === 'run') { c = this.spc.halted ? 8 : this.spc.step(); } else { this.iplPoll(); c = 8; }
      this.budget -= c; this.clock += c; this.tickTimers(c);
      this.dspCount += c;
      while (this.dspCount >= 32) { this.dspCount -= 32; this.emit(); }
    }
  }
}
