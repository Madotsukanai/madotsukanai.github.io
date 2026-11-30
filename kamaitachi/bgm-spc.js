// SPC700 (サウンド CPU)
// ===================== SPC700 =====================
const SPC_CYC = new Uint8Array([
 2,8,4,5,3,4,3,6,2,6,5,4,5,4,6,8,  2,8,4,5,4,5,5,6,5,5,6,5,2,2,4,6,
 2,8,4,5,3,4,3,6,2,6,5,4,5,4,5,4,  2,8,4,5,4,5,5,6,5,5,6,5,2,2,3,8,
 2,8,4,5,3,4,3,6,2,6,4,4,5,4,6,6,  2,8,4,5,4,5,5,6,5,5,4,5,2,2,4,3,
 2,8,4,5,3,4,3,6,2,6,4,4,5,4,5,5,  2,8,4,5,4,5,5,6,5,5,5,5,2,2,3,6,
 2,8,4,5,3,4,3,6,2,6,5,4,5,2,4,5,  2,8,4,5,4,5,5,6,5,5,5,5,2,2,12,5,
 3,8,4,5,3,4,3,6,2,6,4,4,5,2,4,4,  2,8,4,5,4,5,5,6,5,5,5,5,2,2,3,4,
 3,8,4,5,4,5,4,7,2,5,6,4,5,2,4,9,  2,8,4,5,5,6,6,7,4,5,5,5,2,2,6,3,
 2,8,4,5,3,4,3,6,2,4,5,3,4,3,4,3,  2,8,4,5,4,5,5,6,3,4,5,5,2,2,4,3
]);
class Spc700 {
  constructor(apu) { this.apu = apu; this.ram = apu.ram; this.reset(0); }
  reset(pc) {
    this.A = 0; this.X = 0; this.Y = 0; this.SP = 0xEF; this.PC = pc & 0xFFFF;
    this.N = 0; this.V = 0; this.P = 0; this.H = 0; this.I = 0; this.Z = 1; this.C = 0; this.halted = false;
  }
  getPSW() { return (this.N << 7) | (this.V << 6) | (this.P << 5) | (this.H << 3) | (this.I << 2) | (this.Z << 1) | this.C; }
  setPSW(v) { this.N = (v >> 7) & 1; this.V = (v >> 6) & 1; this.P = (v >> 5) & 1; this.H = (v >> 3) & 1; this.I = (v >> 2) & 1; this.Z = (v >> 1) & 1; this.C = v & 1; }
  rd(a) { a &= 0xFFFF; if (a >= 0xF0 && a < 0x100) return this.apu.ioRead(a); return this.ram[a]; }
  wr(a, v) { a &= 0xFFFF; this.ram[a] = v; if (a >= 0xF0 && a < 0x100) this.apu.ioWrite(a, v & 0xFF); }
  f8() { const v = this.rd(this.PC); this.PC = (this.PC + 1) & 0xFFFF; return v; }
  f16() { const l = this.f8(); return l | (this.f8() << 8); }
  dp(o) { return (this.P << 8) | (o & 0xFF); }
  rdp(o) { return this.rd((this.P << 8) | (o & 0xFF)); }
  wrp(o, v) { this.wr((this.P << 8) | (o & 0xFF), v); }
  rdp16(o) { return this.rdp(o) | (this.rdp(o + 1) << 8); }
  push(v) { this.ram[0x100 | this.SP] = v & 0xFF; this.SP = (this.SP - 1) & 0xFF; }
  pop() { this.SP = (this.SP + 1) & 0xFF; return this.ram[0x100 | this.SP]; }
  nz(v) { this.N = (v >> 7) & 1; this.Z = (v & 0xFF) === 0 ? 1 : 0; }
  // arithmetic family; kind: 0 OR 1 AND 2 EOR 3 CMP 4 ADC 5 SBC
  op2(kind, a, b) {
    let r;
    switch (kind) {
      case 0: r = a | b; this.nz(r); return r;
      case 1: r = a & b; this.nz(r); return r;
      case 2: r = a ^ b; this.nz(r); return r;
      case 3: r = a - b; this.C = r >= 0 ? 1 : 0; this.nz(r); return a;
      case 4: r = a + b + this.C; this.V = (~(a ^ b) & (a ^ r) & 0x80) ? 1 : 0; this.H = ((a & 15) + (b & 15) + this.C) > 15 ? 1 : 0; this.C = r > 255 ? 1 : 0; r &= 255; this.nz(r); return r;
      default: { const nb = (~b) & 255; r = a + nb + this.C; this.V = (~(a ^ nb) & (a ^ r) & 0x80) ? 1 : 0; this.H = ((a & 15) + (nb & 15) + this.C) > 15 ? 1 : 0; this.C = r > 255 ? 1 : 0; r &= 255; this.nz(r); return r; }
    }
  }
  shift(kind, v) { // 0 ASL 1 ROL 2 LSR 3 ROR
    let r;
    switch (kind) {
      case 0: this.C = (v >> 7) & 1; r = (v << 1) & 255; break;
      case 1: { const c = this.C; this.C = (v >> 7) & 1; r = ((v << 1) | c) & 255; break; }
      case 2: this.C = v & 1; r = v >> 1; break;
      default: { const c = this.C; this.C = v & 1; r = (v >> 1) | (c << 7); break; }
    }
    this.nz(r); return r;
  }
  br(c) { const o = this.f8(); if (c) { this.PC = (this.PC + (o > 127 ? o - 256 : o)) & 0xFFFF; return 2; } return 0; }
  bitAddr() { const v = this.f16(); return [v & 0x1FFF, (v >> 13) & 7]; }
  step() {
    const op = this.f8(); let cyc = SPC_CYC[op]; let a, b, d, r, t;
    // arithmetic families
    const lo = op & 0x0F, hi = op >> 4;
    if ((op & 0x1F) >= 0 && op < 0xC0 && ((lo >= 4 && lo <= 9 && (hi & 1) === 0) || (lo >= 4 && lo <= 9 && (hi & 1) === 1)) && (op !== 0x1C) ) {
      // determine family by high nibble pair: 0/1 OR, 2/3 AND, 4/5 EOR, 6/7 CMP, 8/9 ADC, A/B SBC
      const kind = hi >> 1;
      if (lo === 0x0A || lo === 0x0B) { /* not arithmetic */ } else {
        const e = (hi & 1) ? lo + 0x10 : lo;
        // offsets: 04 A,d 05 A,!a 06 A,(X) 07 A,[d+X] 08 A,#i 09 dd,ds 14 A,d+X 15 A,!a+X 16 A,!a+Y 17 A,[d]+Y 18 d,#i 19 (X),(Y)
        if (e >= 4 && e <= 9 || e >= 0x14 && e <= 0x19) {
          switch (e) {
            case 0x04: b = this.rd(this.dp(this.f8())); this.A = this.op2(kind, this.A, b); return cyc;
            case 0x05: b = this.rd(this.f16()); this.A = this.op2(kind, this.A, b); return cyc;
            case 0x06: b = this.rd(this.dp(this.X)); this.A = this.op2(kind, this.A, b); return cyc;
            case 0x07: { const p = this.rdp16(this.f8() + this.X); b = this.rd(p); this.A = this.op2(kind, this.A, b); return cyc; }
            case 0x08: b = this.f8(); this.A = this.op2(kind, this.A, b); return cyc;
            case 0x09: { const s = this.dp(this.f8()), dd = this.dp(this.f8()); b = this.rd(s); a = this.rd(dd); r = this.op2(kind, a, b); if (kind !== 3) this.wr(dd, r); return cyc; }
            case 0x14: b = this.rd(this.dp(this.f8() + this.X)); this.A = this.op2(kind, this.A, b); return cyc;
            case 0x15: b = this.rd(this.f16() + this.X); this.A = this.op2(kind, this.A, b); return cyc;
            case 0x16: b = this.rd(this.f16() + this.Y); this.A = this.op2(kind, this.A, b); return cyc;
            case 0x17: { const p = this.rdp16(this.f8()); b = this.rd(p + this.Y); this.A = this.op2(kind, this.A, b); return cyc; }
            case 0x18: { b = this.f8(); const dd = this.dp(this.f8()); a = this.rd(dd); r = this.op2(kind, a, b); if (kind !== 3) this.wr(dd, r); return cyc; }
            case 0x19: { const ax = this.dp(this.X), ay = this.dp(this.Y); a = this.rd(ax); b = this.rd(ay); r = this.op2(kind, a, b); if (kind !== 3) this.wr(ax, r); return cyc; }
          }
        }
      }
    }
    switch (op) {
      case 0x00: return cyc;
      case 0x01: case 0x11: case 0x21: case 0x31: case 0x41: case 0x51: case 0x61: case 0x71:
      case 0x81: case 0x91: case 0xA1: case 0xB1: case 0xC1: case 0xD1: case 0xE1: case 0xF1: {
        const n = op >> 4; this.push(this.PC >> 8); this.push(this.PC & 0xFF);
        this.PC = this.rd(0xFFDE - n * 2) | (this.rd(0xFFDF - n * 2) << 8); return cyc;
      }
      case 0x02: case 0x22: case 0x42: case 0x62: case 0x82: case 0xA2: case 0xC2: case 0xE2: { const bt = op >> 5; const x = this.dp(this.f8()); this.wr(x, this.rd(x) | (1 << bt)); return cyc; }
      case 0x12: case 0x32: case 0x52: case 0x72: case 0x92: case 0xB2: case 0xD2: case 0xF2: { const bt = op >> 5; const x = this.dp(this.f8()); this.wr(x, this.rd(x) & ~(1 << bt)); return cyc; }
      case 0x03: case 0x23: case 0x43: case 0x63: case 0x83: case 0xA3: case 0xC3: case 0xE3: { const bt = op >> 5; const v = this.rdp(this.f8()); return cyc + this.br((v >> bt) & 1); }
      case 0x13: case 0x33: case 0x53: case 0x73: case 0x93: case 0xB3: case 0xD3: case 0xF3: { const bt = op >> 5; const v = this.rdp(this.f8()); return cyc + this.br(!((v >> bt) & 1)); }
      case 0x0A: { const [x, bt] = this.bitAddr(); this.C |= (this.rd(x) >> bt) & 1; return cyc; }
      case 0x2A: { const [x, bt] = this.bitAddr(); this.C |= ((this.rd(x) >> bt) & 1) ^ 1; return cyc; }
      case 0x4A: { const [x, bt] = this.bitAddr(); this.C &= (this.rd(x) >> bt) & 1; return cyc; }
      case 0x6A: { const [x, bt] = this.bitAddr(); this.C &= ((this.rd(x) >> bt) & 1) ^ 1; return cyc; }
      case 0x8A: { const [x, bt] = this.bitAddr(); this.C ^= (this.rd(x) >> bt) & 1; return cyc; }
      case 0xAA: { const [x, bt] = this.bitAddr(); this.C = (this.rd(x) >> bt) & 1; return cyc; }
      case 0xCA: { const [x, bt] = this.bitAddr(); const v = this.rd(x); this.wr(x, this.C ? (v | (1 << bt)) : (v & ~(1 << bt))); return cyc; }
      case 0xEA: { const [x, bt] = this.bitAddr(); this.wr(x, this.rd(x) ^ (1 << bt)); return cyc; }
      case 0x0B: case 0x2B: case 0x4B: case 0x6B: { const x = this.dp(this.f8()); this.wr(x, this.shift((op >> 5) & 3, this.rd(x))); return cyc; }
      case 0x0C: case 0x2C: case 0x4C: case 0x6C: { const x = this.f16(); this.wr(x, this.shift((op >> 5) & 3, this.rd(x))); return cyc; }
      case 0x1B: case 0x3B: case 0x5B: case 0x7B: { const x = this.dp(this.f8() + this.X); this.wr(x, this.shift((op >> 5) & 3, this.rd(x))); return cyc; }
      case 0x1C: case 0x3C: case 0x5C: case 0x7C: this.A = this.shift((op >> 5) & 3, this.A); return cyc;
      case 0x0D: this.push(this.getPSW()); return cyc;
      case 0x2D: this.push(this.A); return cyc;
      case 0x4D: this.push(this.X); return cyc;
      case 0x6D: this.push(this.Y); return cyc;
      case 0x8E: this.setPSW(this.pop()); return cyc;
      case 0xAE: this.A = this.pop(); return cyc;
      case 0xCE: this.X = this.pop(); return cyc;
      case 0xEE: this.Y = this.pop(); return cyc;
      case 0x0E: { const x = this.f16(); const v = this.rd(x); this.nz((this.A - v) & 255); this.wr(x, v | this.A); return cyc; }
      case 0x4E: { const x = this.f16(); const v = this.rd(x); this.nz((this.A - v) & 255); this.wr(x, v & ~this.A); return cyc; }
      case 0x0F: { this.push(this.PC >> 8); this.push(this.PC & 0xFF); this.push(this.getPSW()); this.PC = this.rd(0xFFDE) | (this.rd(0xFFDF) << 8); this.I = 0; return cyc; }
      case 0x10: return cyc + this.br(!this.N); case 0x30: return cyc + this.br(this.N);
      case 0x50: return cyc + this.br(!this.V); case 0x70: return cyc + this.br(this.V);
      case 0x90: return cyc + this.br(!this.C); case 0xB0: return cyc + this.br(this.C);
      case 0xD0: return cyc + this.br(!this.Z); case 0xF0: return cyc + this.br(this.Z);
      case 0x2F: return cyc + this.br(true);
      case 0x1A: { const o = this.f8(); const v = (this.rdp16(o) - 1) & 0xFFFF; this.wrp(o, v & 255); this.wrp(o + 1, v >> 8); this.N = v >> 15; this.Z = v === 0 ? 1 : 0; return cyc; }
      case 0x3A: { const o = this.f8(); const v = (this.rdp16(o) + 1) & 0xFFFF; this.wrp(o, v & 255); this.wrp(o + 1, v >> 8); this.N = v >> 15; this.Z = v === 0 ? 1 : 0; return cyc; }
      case 0x5A: { const m = this.rdp16(this.f8()); const ya = (this.Y << 8) | this.A; r = ya - m; this.C = r >= 0 ? 1 : 0; this.N = (r >> 15) & 1; this.Z = (r & 0xFFFF) === 0 ? 1 : 0; return cyc; }
      case 0x7A: { const m = this.rdp16(this.f8()); const ya = (this.Y << 8) | this.A; r = ya + m; this.V = (~(ya ^ m) & (ya ^ r) & 0x8000) ? 1 : 0; this.H = ((ya & 0xFFF) + (m & 0xFFF)) > 0xFFF ? 1 : 0; this.C = r > 0xFFFF ? 1 : 0; r &= 0xFFFF; this.N = r >> 15; this.Z = r === 0 ? 1 : 0; this.A = r & 255; this.Y = r >> 8; return cyc; }
      case 0x9A: { const m = this.rdp16(this.f8()); const ya = (this.Y << 8) | this.A; r = ya - m; this.V = ((ya ^ m) & (ya ^ r) & 0x8000) ? 1 : 0; this.H = (ya & 0xFFF) >= (m & 0xFFF) ? 1 : 0; this.C = r >= 0 ? 1 : 0; r &= 0xFFFF; this.N = r >> 15; this.Z = r === 0 ? 1 : 0; this.A = r & 255; this.Y = r >> 8; return cyc; }
      case 0xBA: { const o = this.f8(); this.A = this.rdp(o); this.Y = this.rdp(o + 1); this.N = this.Y >> 7; this.Z = (this.A | this.Y) === 0 ? 1 : 0; return cyc; }
      case 0xDA: { const o = this.f8(); this.wrp(o, this.A); this.wrp(o + 1, this.Y); return cyc; }
      case 0x1D: this.X = (this.X - 1) & 255; this.nz(this.X); return cyc;
      case 0x3D: this.X = (this.X + 1) & 255; this.nz(this.X); return cyc;
      case 0xDC: this.Y = (this.Y - 1) & 255; this.nz(this.Y); return cyc;
      case 0xFC: this.Y = (this.Y + 1) & 255; this.nz(this.Y); return cyc;
      case 0x9C: this.A = (this.A - 1) & 255; this.nz(this.A); return cyc;
      case 0xBC: this.A = (this.A + 1) & 255; this.nz(this.A); return cyc;
      case 0x8B: { const x = this.dp(this.f8()); const v = (this.rd(x) - 1) & 255; this.wr(x, v); this.nz(v); return cyc; }
      case 0xAB: { const x = this.dp(this.f8()); const v = (this.rd(x) + 1) & 255; this.wr(x, v); this.nz(v); return cyc; }
      case 0x8C: { const x = this.f16(); const v = (this.rd(x) - 1) & 255; this.wr(x, v); this.nz(v); return cyc; }
      case 0xAC: { const x = this.f16(); const v = (this.rd(x) + 1) & 255; this.wr(x, v); this.nz(v); return cyc; }
      case 0x9B: { const x = this.dp(this.f8() + this.X); const v = (this.rd(x) - 1) & 255; this.wr(x, v); this.nz(v); return cyc; }
      case 0xBB: { const x = this.dp(this.f8() + this.X); const v = (this.rd(x) + 1) & 255; this.wr(x, v); this.nz(v); return cyc; }
      case 0x1E: b = this.rd(this.f16()); this.op2(3, this.X, b); return cyc;
      case 0x3E: b = this.rdp(this.f8()); this.op2(3, this.X, b); return cyc;
      case 0xC8: b = this.f8(); this.op2(3, this.X, b); return cyc;
      case 0x5E: b = this.rd(this.f16()); this.op2(3, this.Y, b); return cyc;
      case 0x7E: b = this.rdp(this.f8()); this.op2(3, this.Y, b); return cyc;
      case 0xAD: b = this.f8(); this.op2(3, this.Y, b); return cyc;
      case 0x1F: { const x = (this.f16() + this.X) & 0xFFFF; this.PC = this.rd(x) | (this.rd(x + 1) << 8); return cyc; }
      case 0x20: this.P = 0; return cyc;
      case 0x40: this.P = 1; return cyc;
      case 0x60: this.C = 0; return cyc;
      case 0x80: this.C = 1; return cyc;
      case 0xA0: this.I = 1; return cyc; case 0xC0: this.I = 0; return cyc;
      case 0xE0: this.V = 0; this.H = 0; return cyc;
      case 0xED: this.C ^= 1; return cyc;
      case 0x2E: { const o = this.f8(); b = this.rdp(o); return cyc + this.br(this.A !== b); }
      case 0xDE: { const o = this.f8(); b = this.rdp(o + this.X); return cyc + this.br(this.A !== b); }
      case 0x6E: { const x = this.dp(this.f8()); const v = (this.rd(x) - 1) & 255; this.wr(x, v); return cyc + this.br(v !== 0); }
      case 0xFE: this.Y = (this.Y - 1) & 255; return cyc + this.br(this.Y !== 0);
      case 0x3F: { const x = this.f16(); this.push(this.PC >> 8); this.push(this.PC & 0xFF); this.PC = x; return cyc; }
      case 0x4F: { const u = this.f8(); this.push(this.PC >> 8); this.push(this.PC & 0xFF); this.PC = 0xFF00 | u; return cyc; }
      case 0x5F: this.PC = this.f16(); return cyc;
      case 0x6F: { const l = this.pop(); this.PC = l | (this.pop() << 8); return cyc; }
      case 0x7F: { this.setPSW(this.pop()); const l = this.pop(); this.PC = l | (this.pop() << 8); return cyc; }
      case 0x9D: this.X = this.SP; this.nz(this.X); return cyc;
      case 0xBD: this.SP = this.X; return cyc;
      case 0x9E: { const ya = (this.Y << 8) | this.A; this.V = this.Y >= this.X ? 1 : 0; this.H = (this.Y & 15) >= (this.X & 15) ? 1 : 0;
        if (this.Y < (this.X << 1)) { if (this.X) { this.A = Math.floor(ya / this.X) & 255; this.Y = ya % this.X; } else { this.A = 255; this.Y = this.A; } }
        else { const xx = this.X; const q = ya - (xx << 9); this.A = (255 - Math.floor(q / (256 - xx))) & 255; this.Y = (xx + (q % (256 - xx))) & 255; }
        this.nz(this.A); return cyc; }
      case 0xCF: { const p = this.Y * this.A; this.A = p & 255; this.Y = p >> 8; this.N = this.Y >> 7; this.Z = this.Y === 0 ? 1 : 0; return cyc; }
      case 0x9F: this.A = ((this.A << 4) | (this.A >> 4)) & 255; this.nz(this.A); return cyc;
      case 0xBE: { if (!this.C || this.A > 0x99) { this.A = (this.A - 0x60) & 255; this.C = 0; } if (!this.H || (this.A & 15) > 9) this.A = (this.A - 6) & 255; this.nz(this.A); return cyc; }
      case 0xDF: { if (this.C || this.A > 0x99) { this.A = (this.A + 0x60) & 255; this.C = 1; } if (this.H || (this.A & 15) > 9) this.A = (this.A + 6) & 255; this.nz(this.A); return cyc; }
      // MOV
      case 0x8F: { b = this.f8(); const x = this.dp(this.f8()); this.wr(x, b); return cyc; }
      case 0xFA: { const s = this.dp(this.f8()); const dd = this.dp(this.f8()); this.wr(dd, this.rd(s)); return cyc; }
      case 0xE8: this.A = this.f8(); this.nz(this.A); return cyc;
      case 0xCD: this.X = this.f8(); this.nz(this.X); return cyc;
      case 0x8D: this.Y = this.f8(); this.nz(this.Y); return cyc;
      case 0xE4: this.A = this.rd(this.dp(this.f8())); this.nz(this.A); return cyc;
      case 0xE5: this.A = this.rd(this.f16()); this.nz(this.A); return cyc;
      case 0xE6: this.A = this.rd(this.dp(this.X)); this.nz(this.A); return cyc;
      case 0xE7: this.A = this.rd(this.rdp16(this.f8() + this.X)); this.nz(this.A); return cyc;
      case 0xF4: this.A = this.rd(this.dp(this.f8() + this.X)); this.nz(this.A); return cyc;
      case 0xF5: this.A = this.rd(this.f16() + this.X); this.nz(this.A); return cyc;
      case 0xF6: this.A = this.rd(this.f16() + this.Y); this.nz(this.A); return cyc;
      case 0xF7: this.A = this.rd(this.rdp16(this.f8()) + this.Y); this.nz(this.A); return cyc;
      case 0xBF: this.A = this.rd(this.dp(this.X)); this.X = (this.X + 1) & 255; this.nz(this.A); return cyc;
      case 0xE9: this.X = this.rd(this.f16()); this.nz(this.X); return cyc;
      case 0xF8: this.X = this.rd(this.dp(this.f8())); this.nz(this.X); return cyc;
      case 0xF9: this.X = this.rd(this.dp(this.f8() + this.Y)); this.nz(this.X); return cyc;
      case 0xEB: this.Y = this.rd(this.dp(this.f8())); this.nz(this.Y); return cyc;
      case 0xEC: this.Y = this.rd(this.f16()); this.nz(this.Y); return cyc;
      case 0xFB: this.Y = this.rd(this.dp(this.f8() + this.X)); this.nz(this.Y); return cyc;
      case 0xC4: this.wr(this.dp(this.f8()), this.A); return cyc;
      case 0xC5: this.wr(this.f16(), this.A); return cyc;
      case 0xC6: this.wr(this.dp(this.X), this.A); return cyc;
      case 0xC7: this.wr(this.rdp16(this.f8() + this.X), this.A); return cyc;
      case 0xD4: this.wr(this.dp(this.f8() + this.X), this.A); return cyc;
      case 0xD5: this.wr(this.f16() + this.X, this.A); return cyc;
      case 0xD6: this.wr(this.f16() + this.Y, this.A); return cyc;
      case 0xD7: this.wr(this.rdp16(this.f8()) + this.Y, this.A); return cyc;
      case 0xAF: this.wr(this.dp(this.X), this.A); this.X = (this.X + 1) & 255; return cyc;
      case 0xC9: this.wr(this.f16(), this.X); return cyc;
      case 0xD8: this.wr(this.dp(this.f8()), this.X); return cyc;
      case 0xD9: this.wr(this.dp(this.f8() + this.Y), this.X); return cyc;
      case 0xCC: this.wr(this.f16(), this.Y); return cyc;
      case 0xCB: this.wr(this.dp(this.f8()), this.Y); return cyc;
      case 0xDB: this.wr(this.dp(this.f8() + this.X), this.Y); return cyc;
      case 0x5D: this.X = this.A; this.nz(this.X); return cyc;
      case 0x7D: this.A = this.X; this.nz(this.A); return cyc;
      case 0xDD: this.A = this.Y; this.nz(this.A); return cyc;
      case 0xFD: this.Y = this.A; this.nz(this.Y); return cyc;
      case 0xEF: case 0xFF: this.halted = true; this.PC = (this.PC - 1) & 0xFFFF; return cyc;
    }
    throw new Error('SPC unimplemented op ' + op.toString(16) + ' at ' + ((this.PC - 1) & 0xFFFF).toString(16));
  }
}
