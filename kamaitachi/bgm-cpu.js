// ===================== 65816 CPU (native mode only) =====================
class Cpu65816 {
  constructor(bus) { this.bus = bus; this.reset(); }
  reset() {
    this.A = 0; this.X = 0; this.Y = 0; this.S = 0x1FF; this.D = 0; this.DB = 0; this.PB = 0; this.PC = 0;
    this.N = 0; this.V = 0; this.M = 1; this.Xf = 1; this.Df = 0; this.I = 1; this.Z = 0; this.C = 0; this.E = 0;
    this.cycles = 0; this.halted = false;
  }
  getP() { return (this.N << 7) | (this.V << 6) | (this.M << 5) | (this.Xf << 4) | (this.Df << 3) | (this.I << 2) | (this.Z << 1) | this.C; }
  setP(v) {
    this.N = (v >> 7) & 1; this.V = (v >> 6) & 1; this.M = (v >> 5) & 1; this.Xf = (v >> 4) & 1;
    this.Df = (v >> 3) & 1; this.I = (v >> 2) & 1; this.Z = (v >> 1) & 1; this.C = v & 1;
    if (this.Xf) { this.X &= 0xFF; this.Y &= 0xFF; }
  }
  rd8(a) { return this.bus.read(a & 0xFFFFFF); }
  rd16(a) { return this.bus.read(a & 0xFFFFFF) | (this.bus.read((a + 1) & 0xFFFFFF) << 8); }
  rd24(a) { return this.rd16(a) | (this.bus.read((a + 2) & 0xFFFFFF) << 16); }
  wr8(a, v) { this.bus.write(a & 0xFFFFFF, v & 0xFF); }
  wr16(a, v) { this.bus.write(a & 0xFFFFFF, v & 0xFF); this.bus.write((a + 1) & 0xFFFFFF, (v >> 8) & 0xFF); }
  fetch8() { const v = this.bus.read((this.PB << 16) | this.PC); this.PC = (this.PC + 1) & 0xFFFF; return v; }
  fetch16() { const l = this.fetch8(); return l | (this.fetch8() << 8); }
  fetch24() { const l = this.fetch16(); return l | (this.fetch8() << 16); }
  push8(v) { this.wr8(this.S, v); this.S = (this.S - 1) & 0xFFFF; }
  push16(v) { this.push8(v >> 8); this.push8(v & 0xFF); }
  pull8() { this.S = (this.S + 1) & 0xFFFF; return this.rd8(this.S); }
  pull16() { const l = this.pull8(); return l | (this.pull8() << 8); }
  // ---- addressing: return 24-bit effective address ----
  dpo() { return (this.D + this.fetch8()) & 0xFFFF; }
  eaDp() { return this.dpo(); }
  eaDpX() { return (this.D + this.fetch8() + this.X) & 0xFFFF; }
  eaDpY() { return (this.D + this.fetch8() + this.Y) & 0xFFFF; }
  eaAbs() { return (this.DB << 16) | this.fetch16(); }
  eaAbsX() { return ((this.DB << 16) + this.fetch16() + this.X) & 0xFFFFFF; }
  eaAbsY() { return ((this.DB << 16) + this.fetch16() + this.Y) & 0xFFFFFF; }
  eaLong() { return this.fetch24(); }
  eaLongX() { return (this.fetch24() + this.X) & 0xFFFFFF; }
  eaIndDp() { const p = this.rd16(this.dpo()); return (this.DB << 16) | p; }
  eaIndDpX() { const p = this.rd16((this.D + this.fetch8() + this.X) & 0xFFFF); return (this.DB << 16) | p; }
  eaIndDpY() { const p = this.rd16(this.dpo()); return (((this.DB << 16) | p) + this.Y) & 0xFFFFFF; }
  eaIndLongDp() { const o = this.dpo(); return this.rd16(o) | (this.rd8((o + 2) & 0xFFFF) << 16); }
  eaIndLongDpY() { return (this.eaIndLongDp() + this.Y) & 0xFFFFFF; }
  eaSr() { return (this.S + this.fetch8()) & 0xFFFF; }
  eaSrIndY() { const p = this.rd16((this.S + this.fetch8()) & 0xFFFF); return (((this.DB << 16) | p) + this.Y) & 0xFFFFFF; }
  ea1(lo5) {
    switch (lo5) {
      case 0x01: return this.eaIndDpX(); case 0x03: return this.eaSr(); case 0x05: return this.eaDp();
      case 0x07: return this.eaIndLongDp(); case 0x0D: return this.eaAbs(); case 0x0F: return this.eaLong();
      case 0x11: return this.eaIndDpY(); case 0x12: return this.eaIndDp(); case 0x13: return this.eaSrIndY();
      case 0x15: return this.eaDpX(); case 0x17: return this.eaIndLongDpY(); case 0x19: return this.eaAbsY();
      case 0x1D: return this.eaAbsX(); case 0x1F: return this.eaLongX();
    }
    throw new Error('ea1 ' + lo5);
  }
  // ---- flags / alu ----
  nz8(v) { this.N = (v >> 7) & 1; this.Z = (v & 0xFF) === 0 ? 1 : 0; }
  nz16(v) { this.N = (v >> 15) & 1; this.Z = (v & 0xFFFF) === 0 ? 1 : 0; }
  nzM(v) { if (this.M) this.nz8(v); else this.nz16(v); }
  nzX(v) { if (this.Xf) this.nz8(v); else this.nz16(v); }
  rdM(a) { return this.M ? this.rd8(a) : this.rd16(a); }
  wrM(a, v) { if (this.M) this.wr8(a, v); else this.wr16(a, v); }
  setA(v) { if (this.M) this.A = (this.A & 0xFF00) | (v & 0xFF); else this.A = v & 0xFFFF; }
  getA() { return this.M ? (this.A & 0xFF) : this.A; }
  adc(v) {
    if (this.M) {
      const a = this.A & 0xFF; let r;
      if (this.Df) {
        let lo = (a & 0xF) + (v & 0xF) + this.C; if (lo > 9) lo += 6;
        r = (a & 0xF0) + (v & 0xF0) + lo; this.V = (~(a ^ v) & (a ^ r) & 0x80) ? 1 : 0; if (r > 0x9F) r += 0x60;
        this.C = r > 0xFF ? 1 : 0; r &= 0xFF;
      } else {
        r = a + v + this.C; this.V = (~(a ^ v) & (a ^ r) & 0x80) ? 1 : 0; this.C = r > 0xFF ? 1 : 0; r &= 0xFF;
      }
      this.A = (this.A & 0xFF00) | r; this.nz8(r);
    } else {
      const a = this.A; let r;
      if (this.Df) {
        let r0 = (a & 0xF) + (v & 0xF) + this.C; if (r0 > 9) r0 += 6;
        let r1 = ((a >> 4) & 0xF) + ((v >> 4) & 0xF) + (r0 > 0xF ? 1 : 0) + 0; r0 &= 0xF; if (r1 > 9) r1 += 6;
        let r2 = ((a >> 8) & 0xF) + ((v >> 8) & 0xF) + (r1 > 0xF ? 1 : 0); r1 &= 0xF; if (r2 > 9) r2 += 6;
        let r3 = ((a >> 12) & 0xF) + ((v >> 12) & 0xF) + (r2 > 0xF ? 1 : 0); r2 &= 0xF;
        const o = r3; this.V = 0; if (r3 > 9) r3 += 6; this.C = r3 > 0xF ? 1 : 0; r3 &= 0xF;
        r = r0 | (r1 << 4) | (r2 << 8) | (r3 << 12);
      } else {
        r = a + v + this.C; this.V = (~(a ^ v) & (a ^ r) & 0x8000) ? 1 : 0; this.C = r > 0xFFFF ? 1 : 0; r &= 0xFFFF;
      }
      this.A = r; this.nz16(r);
    }
  }
  sbc(v) {
    if (this.Df) { // decimal subtract
      if (this.M) {
        const a = this.A & 0xFF; let lo = (a & 0xF) - (v & 0xF) - (1 - this.C); let hi = (a >> 4) - (v >> 4);
        let r = a - v - (1 - this.C); this.V = ((a ^ v) & (a ^ r) & 0x80) ? 1 : 0;
        if (lo < 0) { lo += 10; hi -= 1; } if (hi < 0) { hi += 10; this.C = 0; } else this.C = 1;
        r = ((hi & 0xF) << 4) | (lo & 0xF); this.A = (this.A & 0xFF00) | r; this.nz8(r); return;
      }
    }
    this.adc(this.M ? ((~v) & 0xFF) : ((~v) & 0xFFFF));
  }
  cmpv(reg, v, is8) {
    const m = is8 ? 0xFF : 0xFFFF; const r = (reg & m) - (v & m);
    this.C = r >= 0 ? 1 : 0; const rr = r & m;
    if (is8) this.nz8(rr); else this.nz16(rr);
  }
  alu(aaa, v) {
    switch (aaa) {
      case 0: { const r = this.getA() | v; this.setA(r); this.nzM(r); break; }
      case 1: { const r = this.getA() & v; this.setA(r); this.nzM(r); break; }
      case 2: { const r = this.getA() ^ v; this.setA(r); this.nzM(r); break; }
      case 3: this.adc(v); break;
      case 5: this.setA(v); this.nzM(v); break;
      case 6: this.cmpv(this.getA(), v, this.M); break;
      case 7: this.sbc(v); break;
    }
  }
  // read-modify-write ops: kind 0 ASL,1 ROL,2 LSR,3 ROR,4 DEC,5 INC
  rmwOp(kind, v) {
    const m8 = this.M; const top = m8 ? 0x80 : 0x8000; const mask = m8 ? 0xFF : 0xFFFF; let r;
    switch (kind) {
      case 0: this.C = (v & top) ? 1 : 0; r = (v << 1) & mask; break;
      case 1: { const c = this.C; this.C = (v & top) ? 1 : 0; r = ((v << 1) | c) & mask; break; }
      case 2: this.C = v & 1; r = (v >> 1) & mask; break;
      case 3: { const c = this.C; this.C = v & 1; r = ((v >> 1) | (c ? top : 0)) & mask; break; }
      case 4: r = (v - 1) & mask; break;
      default: r = (v + 1) & mask; break;
    }
    this.nzM(r); return r;
  }
  branch(cond) { const o = this.fetch8(); if (cond) { this.PC = (this.PC + (o > 127 ? o - 256 : o)) & 0xFFFF; this.cycles++; } }
  incX(v) { return this.Xf ? (v & 0xFF) : (v & 0xFFFF); }
  // ---- one instruction ----
  step() {
    const op = this.fetch8(); this.cycles += 5;
    const lo5 = op & 0x1F;
    if (op !== 0x89 && (lo5 === 0x01 || lo5 === 0x03 || lo5 === 0x05 || lo5 === 0x07 || lo5 === 0x09 || lo5 === 0x0D || lo5 === 0x0F ||
        lo5 === 0x11 || lo5 === 0x12 || lo5 === 0x13 || lo5 === 0x15 || lo5 === 0x17 || lo5 === 0x19 || lo5 === 0x1D || lo5 === 0x1F)) {
      const aaa = op >> 5;
      if (aaa === 4) { const a = this.ea1(lo5); this.wrM(a, this.getA()); return; }
      let v;
      if (lo5 === 0x09) v = this.M ? this.fetch8() : this.fetch16(); else v = this.rdM(this.ea1(lo5));
      this.alu(aaa, v); return;
    }
    let a, v, r;
    switch (op) {
      case 0x00: case 0x02: throw new Error('BRK/COP at ' + this.PB.toString(16) + ':' + ((this.PC - 1) & 0xFFFF).toString(16));
      case 0x04: a = this.eaDp(); this.tsb(a, false); return;
      case 0x0C: a = this.eaAbs(); this.tsb(a, false); return;
      case 0x14: a = this.eaDp(); this.tsb(a, true); return;
      case 0x1C: a = this.eaAbs(); this.tsb(a, true); return;
      case 0x06: case 0x26: case 0x46: case 0x66: case 0xC6: case 0xE6:
        a = this.eaDp(); this.wrM(a, this.rmwOp(this.rmwKind(op), this.rdM(a))); return;
      case 0x0E: case 0x2E: case 0x4E: case 0x6E: case 0xCE: case 0xEE:
        a = this.eaAbs(); this.wrM(a, this.rmwOp(this.rmwKind(op), this.rdM(a))); return;
      case 0x16: case 0x36: case 0x56: case 0x76: case 0xD6: case 0xF6:
        a = this.eaDpX(); this.wrM(a, this.rmwOp(this.rmwKind(op), this.rdM(a))); return;
      case 0x1E: case 0x3E: case 0x5E: case 0x7E: case 0xDE: case 0xFE:
        a = this.eaAbsX(); this.wrM(a, this.rmwOp(this.rmwKind(op), this.rdM(a))); return;
      case 0x0A: this.setA(this.rmwOp(0, this.getA())); return;
      case 0x2A: this.setA(this.rmwOp(1, this.getA())); return;
      case 0x4A: this.setA(this.rmwOp(2, this.getA())); return;
      case 0x6A: this.setA(this.rmwOp(3, this.getA())); return;
      case 0x3A: this.setA(this.rmwOp(4, this.getA())); return;
      case 0x1A: this.setA(this.rmwOp(5, this.getA())); return;
      case 0x08: this.push8(this.getP()); return;
      case 0x28: this.setP(this.pull8()); return;
      case 0x0B: this.push16(this.D); return;
      case 0x2B: this.D = this.pull16(); this.nz16(this.D); return;
      case 0x4B: this.push8(this.PB); return;
      case 0x8B: this.push8(this.DB); return;
      case 0xAB: this.DB = this.pull8(); this.nz8(this.DB); return;
      case 0x48: if (this.M) this.push8(this.A & 0xFF); else this.push16(this.A); return;
      case 0x68: if (this.M) { v = this.pull8(); this.A = (this.A & 0xFF00) | v; this.nz8(v); } else { v = this.pull16(); this.A = v; this.nz16(v); } return;
      case 0xDA: if (this.Xf) this.push8(this.X); else this.push16(this.X); return;
      case 0xFA: if (this.Xf) { this.X = this.pull8(); this.nz8(this.X); } else { this.X = this.pull16(); this.nz16(this.X); } return;
      case 0x5A: if (this.Xf) this.push8(this.Y); else this.push16(this.Y); return;
      case 0x7A: if (this.Xf) { this.Y = this.pull8(); this.nz8(this.Y); } else { this.Y = this.pull16(); this.nz16(this.Y); } return;
      case 0x10: this.branch(!this.N); return; case 0x30: this.branch(this.N); return;
      case 0x50: this.branch(!this.V); return; case 0x70: this.branch(this.V); return;
      case 0x90: this.branch(!this.C); return; case 0xB0: this.branch(this.C); return;
      case 0xD0: this.branch(!this.Z); return; case 0xF0: this.branch(this.Z); return;
      case 0x80: this.branch(true); return;
      case 0x82: v = this.fetch16(); this.PC = (this.PC + (v > 32767 ? v - 65536 : v)) & 0xFFFF; return;
      case 0x18: this.C = 0; return; case 0x38: this.C = 1; return; case 0x58: this.I = 0; return; case 0x78: this.I = 1; return;
      case 0xB8: this.V = 0; return; case 0xD8: this.Df = 0; return; case 0xF8: this.Df = 1; return;
      case 0x20: v = this.fetch16(); this.push16((this.PC - 1) & 0xFFFF); this.PC = v; return;
      case 0x22: { v = this.fetch24(); this.push8(this.PB); this.push16((this.PC - 1) & 0xFFFF); this.PB = (v >> 16) & 0xFF; this.PC = v & 0xFFFF; return; }
      case 0x60: this.PC = (this.pull16() + 1) & 0xFFFF; return;
      case 0x6B: this.PC = (this.pull16() + 1) & 0xFFFF; this.PB = this.pull8(); return;
      case 0x40: this.setP(this.pull8()); this.PC = this.pull16(); this.PB = this.pull8(); return;
      case 0x4C: this.PC = this.fetch16(); return;
      case 0x5C: v = this.fetch24(); this.PB = (v >> 16) & 0xFF; this.PC = v & 0xFFFF; return;
      case 0x6C: v = this.fetch16(); this.PC = this.rd16(v); return;
      case 0x7C: v = (this.fetch16() + this.X) & 0xFFFF; this.PC = this.rd16((this.PB << 16) | v); return;
      case 0xDC: v = this.fetch16(); a = this.rd24(v); this.PC = a & 0xFFFF; this.PB = (a >> 16) & 0xFF; return;
      case 0xFC: v = (this.fetch16() + this.X) & 0xFFFF; this.push16((this.PC - 1) & 0xFFFF); this.PC = this.rd16((this.PB << 16) | v); return;
      case 0x24: this.bitm(this.rdM(this.eaDp())); return;
      case 0x2C: this.bitm(this.rdM(this.eaAbs())); return;
      case 0x34: this.bitm(this.rdM(this.eaDpX())); return;
      case 0x3C: this.bitm(this.rdM(this.eaAbsX())); return;
      case 0x89: v = this.M ? this.fetch8() : this.fetch16(); this.Z = (this.getA() & v) === 0 ? 1 : 0; return;
      case 0x44: case 0x54: { // MVP / MVN
        const dst = this.fetch8(), src = this.fetch8(); const dir = op === 0x54 ? 1 : -1;
        while (true) {
          this.wr8((dst << 16) | this.Y, this.rd8((src << 16) | this.X));
          this.X = this.incX(this.X + dir); this.Y = this.incX(this.Y + dir);
          this.A = (this.A - 1) & 0xFFFF; this.cycles += 7;
          if (this.A === 0xFFFF) break;
        }
        this.DB = dst; return;
      }
      case 0x62: v = this.fetch16(); this.push16((this.PC + (v > 32767 ? v - 65536 : v)) & 0xFFFF); return;
      case 0xD4: this.push16(this.rd16(this.dpo())); return;
      case 0xF4: this.push16(this.fetch16()); return;
      case 0x42: this.fetch8(); return;
      case 0xEA: return;
      case 0xCB: this.halted = true; return;
      case 0xDB: throw new Error('STP');
      case 0x5B: this.D = this.A & 0xFFFF; this.nz16(this.D); return;
      case 0x7B: this.A = this.D; this.nz16(this.A); return;
      case 0x1B: this.S = this.A & 0xFFFF; return;
      case 0x3B: this.A = this.S; this.nz16(this.A); return;
      case 0xAA: this.X = this.Xf ? (this.A & 0xFF) : this.A; this.nzX(this.X); return;
      case 0xA8: this.Y = this.Xf ? (this.A & 0xFF) : this.A; this.nzX(this.Y); return;
      case 0x8A: this.setA(this.X); this.nzM(this.getA()); return;
      case 0x98: this.setA(this.Y); this.nzM(this.getA()); return;
      case 0x9A: this.S = this.Xf ? (this.X & 0xFF) | 0x100 * 0 : this.X; if (this.Xf) this.S = this.X; return;
      case 0xBA: this.X = this.Xf ? (this.S & 0xFF) : this.S; this.nzX(this.X); return;
      case 0x9B: this.Y = this.X; this.nzX(this.Y); return;
      case 0xBB: this.X = this.Y; this.nzX(this.X); return;
      case 0xEB: this.A = ((this.A & 0xFF) << 8) | ((this.A >> 8) & 0xFF); this.nz8(this.A & 0xFF); return;
      case 0xFB: { const c = this.C; this.C = this.E; this.E = c; if (this.E) throw new Error('emulation mode entered'); return; }
      case 0xC2: this.setP(this.getP() & ~this.fetch8()); return;
      case 0xE2: this.setP(this.getP() | this.fetch8()); return;
      case 0xE8: this.X = this.incX(this.X + 1); this.nzX(this.X); return;
      case 0xC8: this.Y = this.incX(this.Y + 1); this.nzX(this.Y); return;
      case 0xCA: this.X = this.incX(this.X - 1); this.nzX(this.X); return;
      case 0x88: this.Y = this.incX(this.Y - 1); this.nzX(this.Y); return;
      // LDX / LDY
      case 0xA2: v = this.Xf ? this.fetch8() : this.fetch16(); this.X = v; this.nzX(v); return;
      case 0xA6: v = this.rdX(this.eaDp()); this.X = v; this.nzX(v); return;
      case 0xAE: v = this.rdX(this.eaAbs()); this.X = v; this.nzX(v); return;
      case 0xB6: v = this.rdX(this.eaDpY()); this.X = v; this.nzX(v); return;
      case 0xBE: v = this.rdX(this.eaAbsY()); this.X = v; this.nzX(v); return;
      case 0xA0: v = this.Xf ? this.fetch8() : this.fetch16(); this.Y = v; this.nzX(v); return;
      case 0xA4: v = this.rdX(this.eaDp()); this.Y = v; this.nzX(v); return;
      case 0xAC: v = this.rdX(this.eaAbs()); this.Y = v; this.nzX(v); return;
      case 0xB4: v = this.rdX(this.eaDpX()); this.Y = v; this.nzX(v); return;
      case 0xBC: v = this.rdX(this.eaAbsX()); this.Y = v; this.nzX(v); return;
      // STX / STY / STZ
      case 0x86: this.wrX(this.eaDp(), this.X); return;
      case 0x8E: this.wrX(this.eaAbs(), this.X); return;
      case 0x96: this.wrX(this.eaDpY(), this.X); return;
      case 0x84: this.wrX(this.eaDp(), this.Y); return;
      case 0x8C: this.wrX(this.eaAbs(), this.Y); return;
      case 0x94: this.wrX(this.eaDpX(), this.Y); return;
      case 0x64: this.wrM(this.eaDp(), 0); return;
      case 0x74: this.wrM(this.eaDpX(), 0); return;
      case 0x9C: this.wrM(this.eaAbs(), 0); return;
      case 0x9E: this.wrM(this.eaAbsX(), 0); return;
      // CPX / CPY
      case 0xE0: v = this.Xf ? this.fetch8() : this.fetch16(); this.cmpv(this.X, v, this.Xf); return;
      case 0xE4: this.cmpv(this.X, this.rdX(this.eaDp()), this.Xf); return;
      case 0xEC: this.cmpv(this.X, this.rdX(this.eaAbs()), this.Xf); return;
      case 0xC0: v = this.Xf ? this.fetch8() : this.fetch16(); this.cmpv(this.Y, v, this.Xf); return;
      case 0xC4: this.cmpv(this.Y, this.rdX(this.eaDp()), this.Xf); return;
      case 0xCC: this.cmpv(this.Y, this.rdX(this.eaAbs()), this.Xf); return;
    }
    throw new Error('unimplemented opcode ' + op.toString(16) + ' at ' + this.PB.toString(16) + ':' + ((this.PC - 1) & 0xFFFF).toString(16));
  }
  rdX(a) { return this.Xf ? this.rd8(a) : this.rd16(a); }
  wrX(a, v) { if (this.Xf) this.wr8(a, v); else this.wr16(a, v); }
  rmwKind(op) { switch (op & 0xE0) { case 0x00: return 0; case 0x20: return 1; case 0x40: return 2; case 0x60: return 3; case 0xC0: return 4; default: return 5; } }
  tsb(a, trb) { const v = this.rdM(a), A = this.getA(); this.Z = (A & v) === 0 ? 1 : 0; this.wrM(a, trb ? (v & ~A) : (v | A)); }
  bitm(v) { this.Z = (this.getA() & v) === 0 ? 1 : 0; if (this.M) { this.N = (v >> 7) & 1; this.V = (v >> 6) & 1; } else { this.N = (v >> 15) & 1; this.V = (v >> 14) & 1; } }
}
