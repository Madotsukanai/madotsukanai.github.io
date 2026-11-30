// ===================== SNES host: bus + game sound driver glue =====================
class Bus {
  constructor(rom, apu) {
    this.rom = rom; this.apu = apu; this.wram = new Uint8Array(0x20000);
    this.wrmpya = 0xFF; this.wrdiv = 0xFFFF; this.rddiv = 0; this.rdmpy = 0; this.hv = 0; this.unk = {};
  }
  read(a) {
    const bank = a >> 16, off = a & 0xFFFF;
    if (bank === 0x7E) return this.wram[off];
    if (bank === 0x7F) return this.wram[0x10000 | off];
    const b = bank & 0x7F;
    if (b < 0x40) {
      if (off < 0x2000) return this.wram[off];
      if (off < 0x8000) return this.io(off);
      return this.rom[((b << 15) | (off & 0x7FFF)) % this.rom.length];
    }
    if (off >= 0x8000) return this.rom[((b << 15) | (off & 0x7FFF)) % this.rom.length];
    return 0;
  }
  write(a, v) {
    const bank = a >> 16, off = a & 0xFFFF;
    if (bank === 0x7E) { this.wram[off] = v; return; }
    if (bank === 0x7F) { this.wram[0x10000 | off] = v; return; }
    const b = bank & 0x7F;
    if (b < 0x40) {
      if (off < 0x2000) { this.wram[off] = v; return; }
      if (off < 0x8000) this.iow(off, v);
    }
  }
  io(off) {
    if (off >= 0x2140 && off <= 0x217F) return this.apu.cpuRead(off & 3);
    switch (off) {
      case 0x4210: return 0x82;
      case 0x4211: return 0x80;
      case 0x4212: this.hv ^= 0x80; return this.hv;
      case 0x4214: return this.rddiv & 0xFF; case 0x4215: return (this.rddiv >> 8) & 0xFF;
      case 0x4216: return this.rdmpy & 0xFF; case 0x4217: return (this.rdmpy >> 8) & 0xFF;
    }
    return 0;
  }
  iow(off, v) {
    if (off >= 0x2140 && off <= 0x217F) { this.apu.cpuWrite(off & 3, v); return; }
    switch (off) {
      case 0x4202: this.wrmpya = v; break;
      case 0x4203: this.rdmpy = this.wrmpya * v; break;
      case 0x4204: this.wrdiv = (this.wrdiv & 0xFF00) | v; break;
      case 0x4205: this.wrdiv = (this.wrdiv & 0x00FF) | (v << 8); break;
      case 0x4206: if (v) { this.rddiv = Math.floor(this.wrdiv / v); this.rdmpy = this.wrdiv % v; } else { this.rddiv = 0xFFFF; this.rdmpy = this.wrdiv; } break;
    }
  }
}

class BgmEngine {
  constructor(rom) {
    this.rom = rom; this.apu = new Apu(); this.bus = new Bus(rom, this.apu); this.cpu = new Cpu65816(this.bus);
    this.fifo = new Int16Array(1 << 21); this.fr = 0; this.fw = 0; // stereo interleaved ring, in samples (x2)
    this.apu.onSample = (l, r) => { this.fifo[this.fw & this.fifo.length - 1] = l; this.fifo[(this.fw + 1) & this.fifo.length - 1] = r; this.fw += 2; };
    this.nextFrame = 0; this.ready = false; this.stats = { cpuInstr: 0 };
    this.cycPerInstr = 1.7;
  }
  available() {
    if (this.fw - this.fr > this.fifo.length) this.fr = this.fw - this.fifo.length;
    return ((this.fw - this.fr) >> 1);
  }
  flush() { this.fr = this.fw; }
  // run a 65816 subroutine (JSR-style when isLong=false, JSL-style when true) until it returns
  call(entry, isLong, regs, maxInstr) {
    const c = this.cpu; maxInstr = maxInstr || 200000000;
    c.PB = 0; c.DB = 0; c.D = 0; c.S = 0x1FF; c.setP(0x30); c.E = 0;
    if (regs) { if (regs.A !== undefined) c.A = regs.A; if (regs.X !== undefined) c.X = regs.X; if (regs.Y !== undefined) c.Y = regs.Y; }
    if (isLong) c.push8(0);
    c.push16(0xFFEF);
    c.PB = (entry >> 16) & 0xFF; c.PC = entry & 0xFFFF;
    let n = 0;
    while (!(c.PB === 0 && c.PC === 0xFFF0)) {
      c.step(); this.apu.run(this.cycPerInstr); n++;
      if (n > maxInstr) throw new Error('call timeout at ' + c.PB.toString(16) + ':' + c.PC.toString(16));
    }
    this.stats.cpuInstr += n;
  }
  init() {
    const rom = this.rom;
    const find = (pat) => { outer: for (let i = 0; i < 0x8000; i++) { for (let j = 0; j < pat.length; j++) if (rom[i + j] !== pat[j]) continue outer; return i; } return -1; };
    const m = find([0x08, 0xC2, 0x30, 0x48, 0xDA, 0x5A, 0x22, 0x4B, 0xB7, 0x00, 0x22, 0x63, 0xB7, 0x00, 0x22, 0xB4, 0xB7, 0x00]);
    if (m < 0) throw new Error('sound init routine not found (unsupported ROM?)');
    this.initAddr = 0x8000 + m; // bank 0
    this.call(this.initAddr, true);
    // locate enqueue wrapper for command 0x01 ("play")
    const w = find([0x08, 0xE2, 0x20, 0x48, 0xA9, 0x01, 0x4C, 0x50, 0xB9]);
    if (w < 0) throw new Error('sound command wrapper not found');
    this.playWrapper = 0x8000 + w;
    const ws = find([0x08, 0xE2, 0x20, 0x48, 0xA9, 0x08, 0x4C, 0x50, 0xB9]);
    const wf = find([0x08, 0xE2, 0x20, 0x48, 0xA9, 0x07, 0x4C, 0x50, 0xB9]);
    this.stopWrapper = ws < 0 ? 0 : 0x8000 + ws; this.fadeWrapper = wf < 0 ? 0 : 0x8000 + wf;
    this.nextFrame = this.apu.clock; this.ready = true;
  }
  command(wrapperAddr, a, x, y) { this.call(wrapperAddr, true, { A: a, X: x || 0, Y: y || 0 }); }
  play(song) { this.command(this.playWrapper, song & 0xFF, 0, 0); }
  stop() { if (this.stopWrapper) this.command(this.stopWrapper, 0, 0, 0); }
  fade() { if (this.fadeWrapper) this.command(this.fadeWrapper, 0, 0, 0); }
  frame() {
    // one 1/60s tick: run the game's sound-queue service once, then idle until the frame boundary
    this.nextFrame += 17066.6667;
    this.call(0xE177, false, { A: 0 });
    if (this.apu.clock < this.nextFrame) this.apu.run(this.nextFrame - this.apu.clock);
  }
  // read n 32kHz stereo frames into Int16Array out (interleaved)
  generate(out, n) {
    while (this.available() < n) this.frame();
    const m = this.fifo.length - 1;
    for (let i = 0; i < n * 2; i++) out[i] = this.fifo[(this.fr + i) & m];
    this.fr += n * 2;
  }
}
