// ミュージックプレイヤー（UI と AudioWorklet の管理）
// ROM から音源処理を実行して BGM を鳴らす。ROM 由来のデータはメモリ上でのみ扱い、保存・送信しない。

// ---- AudioWorklet 側で動かすコード（エンジン本体のクラスは toString() で渡す）----
const BGM_PROCESSOR_SRC = `
class BgmChannel {
  constructor(ratio) {
    this.engine = null; this.playing = false; this.paused = false; this.vol = 0.7;
    this.ratio = ratio; this.frac = 1;
    this.pl = 0; this.pr = 0; this.cl = 0; this.cr = 0;
    this.clen = 256; this.chunk = new Int16Array(this.clen * 2); this.cpos = this.clen;
  }
  reset() {
    this.cpos = this.clen; this.frac = 1;
    this.pl = this.pr = this.cl = this.cr = 0;
    this.paused = false;
  }
  next() {
    if (this.cpos >= this.clen) { this.engine.generate(this.chunk, this.clen); this.cpos = 0; }
    this.pl = this.cl; this.pr = this.cr;
    this.cl = this.chunk[this.cpos * 2]; this.cr = this.chunk[this.cpos * 2 + 1]; this.cpos++;
  }
  sample() {
    if (!this.playing || this.paused) return [0, 0];
    while (this.frac >= 1) { this.frac -= 1; this.next(); }
    const f = this.frac;
    const v = this.vol / 32768;
    const l = (this.pl + (this.cl - this.pl) * f) * v;
    const r = (this.pr + (this.cr - this.pr) * f) * v;
    this.frac += this.ratio;
    return [l, r];
  }
}
class BgmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    const ratio = 32000 / sampleRate;
    this.ch = { bgm: new BgmChannel(ratio), sfx: new BgmChannel(ratio) };
    this.port.onmessage = (e) => this.onMsg(e.data);
  }
  post(m) { this.port.postMessage(m); }
  onMsg(m) {
    const kind = m.kind === 'sfx' ? 'sfx' : 'bgm';
    try {
      if (m.type === 'load') {
        const rom = new Uint8Array(m.rom);
        for (const k of ['bgm', 'sfx']) {
          const c = this.ch[k];
          c.playing = false; c.engine = null;
          const en = new BgmEngine(rom); en.init(); c.engine = en;
        }
        this.post({ type: 'ready' });
        return;
      }
      const c = this.ch[kind]; if (!c || !c.engine) return;
      const en = c.engine;
      if (m.type === 'play') {
        c.playing = false; en.flush(); en.stop(); for (let i = 0; i < 4; i++) en.frame(); en.flush(); en.play(m.song);
        let g = 0; while (en.available() < 16000 && g++ < 600) en.frame();
        c.reset(); c.playing = true;
        this.post({ type: 'playing', song: m.song, kind });
      } else if (m.type === 'stop') {
        c.playing = false; c.reset(); en.flush(); en.stop(); for (let i = 0; i < 4; i++) en.frame(); en.flush();
        this.post({ type: 'stopped', kind });
      } else if (m.type === 'fade') {
        en.fade(); this.post({ type: 'fading', kind });
      } else if (m.type === 'vol') {
        c.vol = m.v;
      } else if (m.type === 'pause') {
        c.paused = !!m.paused;
      }
    } catch (err) {
      this.ch[kind].playing = false;
      this.post({ type: 'error', message: String((err && err.message) || err), kind });
    }
  }
  process(inputs, outputs) {
    const out = outputs[0]; const L = out[0]; const R = out.length > 1 ? out[1] : out[0];
    const a = this.ch.bgm, b = this.ch.sfx;
    if (!a.playing && !b.playing) { L.fill(0); if (R !== L) R.fill(0); return true; }
    try {
      for (let i = 0; i < L.length; i++) {
        const s1 = a.sample(), s2 = b.sample();
        const l = s1[0] + s2[0], r = s1[1] + s2[1];
        L[i] = l < -1 ? -1 : l > 1 ? 1 : l;
        if (R !== L) R[i] = r < -1 ? -1 : r > 1 ? 1 : r;
      }
    } catch (err) {
      for (const k of ['bgm', 'sfx']) this.ch[k].playing = false;
      this.post({ type: 'error', message: String((err && err.message) || err) });
    }
    return true;
  }
}
registerProcessor('bgm-processor', BgmProcessor);
`;

function bgmWorkletSource() {
  return [
    'const SPC_CYC = new Uint8Array(' + JSON.stringify(Array.from(SPC_CYC)) + ');',
    'const RATE_PERIOD = ' + JSON.stringify(RATE_PERIOD) + ';',
    Cpu65816.toString(), Spc700.toString(), Dsp.toString(), Apu.toString(), Bus.toString(), BgmEngine.toString(),
    BGM_PROCESSOR_SRC
  ].join('\n');
}

// ---- UI ----
if (typeof document !== 'undefined') (function () {
  const $ = (id) => document.getElementById(id);
  const TRACKS = 71; // 曲番号 0..70
  // 選択リスト（曲名 → 曲番号）。この順番で並ぶ。曲番号が null のものは未特定（選択不可）。
  const TRACK_LIST = [
    [48, 'かまいたちの夜'], [18, 'Introduction'], [42, 'ゲレンデの恋人たち'], [1, '花のOL三人組'],
    [3, 'わしが香山や！〜男の大往生〜'], [0, 'ペンション・シュプール'], [14, '不快'], [43, '遅れてきた客 美樹本'],
    [5, '悪夢'], [8, 'うろつく殺人鬼'], [10, '変な場面'], [25, '懐かしいあの風景'],
    [9, '疑心暗鬼'], [7, 'ひとつの推理'], [20, 'レクイエム'], [51, '俊夫の怒り'],
    [50, '闘い'], [54, '解決'], [11, '混乱'], [16, '長い夜の始まり'],
    [6, 'せまりくる恐怖'], [49, '意外な結末'], [12, '殺人鬼'], [21, '遠い日の幻影'],
    [45, '琥珀色の三日月'], [46, 'フランス情報部SDECE'], [56, '伝説のスパイ'], [29, 'mission'],
    [52, '追跡'], [55, '失くしたものは……'], [30, '雪の中の道路'], [23, 'LOVER'],
    [26, 'ノスタルジア'], [15, '追憶'], [13, '悪霊'], [2, 'Oの喜劇'],
    [44, '血のついたメッセージ'], [27, 'すてきな宝物']
  ];
  // 上のリストに入らない曲番号の注記（わかっているものだけ。それ以外は「曲名不明」）。
  const EXTRA_NOTES = {
    4: 'わしが香山や！〜男の大往生〜（カラオケ ver.）',
    19: 'レクイエム (フル？)',
    28: 'すてきな宝物（BGM 27と同じ？）',
    31: '不思議のペンション ダンジョン内（曲名不明）', 32: '不思議のペンション 戦闘BGM（曲名不明）',
    57: '不思議のペンション ゲームオーバー（曲名不明）',
    62: '疑心暗鬼（BGM 09と同名）'
  };
  for (let i = 33; i <= 41; i++) EXTRA_NOTES[i] = '効果音';
  for (let i = 58; i <= 59; i++) EXTRA_NOTES[i] = '効果音';
  // 無音の曲番号は一覧から除外する。
  const HIDDEN = new Set([22, 47, 67]);
  const LISTED = new Set(TRACK_LIST.map(t => t[0]).filter(n => n !== null));
  const EXTRA_LIST = [], SFX_LIST = [];
  for (let i = 0; i < TRACKS; i++) {
    if (LISTED.has(i) || HIDDEN.has(i)) continue;
    const nm = EXTRA_NOTES[i] || '曲名不明';
    (nm === '効果音' ? SFX_LIST : EXTRA_LIST).push([i, nm]);
  }
  // 「戦闘BGM」(BGM 32) の直後に「ゲームオーバー」(BGM 57) を置く。
  {
    const from = EXTRA_LIST.findIndex(t => t[0] === 57);
    if (from >= 0) {
      const [item] = EXTRA_LIST.splice(from, 1);
      const at = EXTRA_LIST.findIndex(t => t[0] === 32);
      EXTRA_LIST.splice(at >= 0 ? at + 1 : from, 0, item);
    }
  }
  // 同じ表示名が複数あるもの（曲名不明・効果音）は、見分けるために末尾に曲番号を付ける。
  const NAME_COUNT = new Map();
  EXTRA_LIST.concat(SFX_LIST).forEach(t => NAME_COUNT.set(t[1], (NAME_COUNT.get(t[1]) || 0) + 1));
  const extraText = ([song, name]) => NAME_COUNT.get(name) > 1 ? name + ' ' + String(song).padStart(2, '0') : name;
  // 曲番号 → 表示名（ステータス表示用）
  const SONG_NAME = new Map();
  TRACK_LIST.forEach((t, k) => { if (t[0] !== null) SONG_NAME.set(t[0], (k + 1) + '. ' + t[1]); });
  EXTRA_LIST.forEach(t => SONG_NAME.set(t[0], extraText(t)));
  SFX_LIST.forEach(t => SONG_NAME.set(t[0], extraText(t)));
  function songLabel(n) { return SONG_NAME.get(n) || ('BGM ' + String(n).padStart(2, '0')); }
  let ctx = null, node = null, rom = null, loaded = false, loading = null;
  let readyResolve = null, readyReject = null;
  const playingSong = { bgm: -1, sfx: -1 };
  const paused = { bgm: false, sfx: false };
  const VOL_KEYS = { bgm: 'kamaitachi.bgmVolume', sfx: 'kamaitachi.sfxVolume' };

  function status(t, err, kind) {
    const s = $((kind === 'sfx' ? 'sfxStatus' : 'bgmStatus'));
    s.textContent = t;
    s.style.color = err ? '#ff8a80' : '';
  }
  function setEnabled(on) {
    ['bgmTrack', 'bgmPlay', 'bgmStop', 'bgmFade', 'sfxTrack', 'sfxPlay', 'sfxStop', 'sfxFade'].forEach(id => { $(id).disabled = !on; });
    for (const k of ['bgm', 'sfx']) setPauseUi(false, k);
  }
  // 一時停止ボタンの表示と有効/無効（再生中のみ押せる）
  function setPauseUi(canPause, kind) {
    const b = $(kind === 'sfx' ? 'sfxPause' : 'bgmPause');
    b.disabled = !canPause;
    b.textContent = paused[kind] ? '\u25B6 \u518D\u958B' : '\u23F8 \u4E00\u6642\u505C\u6B62';
  }
  function togglePause(kind) {
    if (!ctx || playingSong[kind] < 0) return;
    const next = !paused[kind];
    paused[kind] = next;
    setPauseUi(true, kind);
    status((next ? '一時停止中: ' : '再生中: ') + songLabel(playingSong[kind]), false, kind);
    if (node) node.port.postMessage({ type: 'pause', paused: next, kind });
  }

  function onMessage(e) {
    const m = e.data;
    if (m.type === 'ready') { loaded = true; if (readyResolve) readyResolve(); }
    else if (m.type === 'playing') {
      const k = m.kind === 'sfx' ? 'sfx' : 'bgm';
      playingSong[k] = m.song; paused[k] = false; setPauseUi(true, k);
      status('再生中: ' + songLabel(m.song), false, k);
    }
    else if (m.type === 'stopped') {
      const k = m.kind === 'sfx' ? 'sfx' : 'bgm';
      playingSong[k] = -1; paused[k] = false; setPauseUi(false, k); status('停止', false, k);
    }
    else if (m.type === 'fading') { status('フェードアウト中…', false, m.kind); }
    else if (m.type === 'error') {
      const k = m.kind === 'sfx' ? 'sfx' : 'bgm';
      playingSong[k] = -1; paused[k] = false; setPauseUi(false, k); status('エラー: ' + m.message, true, k);
      if (readyReject) readyReject(new Error(m.message));
    }
  }

  async function ensureAudio() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC || !window.AudioWorkletNode) throw new Error('このブラウザは AudioWorklet に対応していません');
      ctx = new AC();
      const url = URL.createObjectURL(new Blob([bgmWorkletSource()], { type: 'text/javascript' }));
      try { await ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
      node = new AudioWorkletNode(ctx, 'bgm-processor', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      node.port.onmessage = onMessage;
      node.connect(ctx.destination);
      for (const k of ['bgm', 'sfx']) node.port.postMessage({ type: 'vol', v: volume(k), kind: k });
    }
    if (ctx.state === 'suspended') await ctx.resume();
    if (!loaded) {
      if (!loading) {
        status('音源を初期化中…');
        loading = new Promise((res, rej) => { readyResolve = res; readyReject = rej; });
        const copy = rom.slice().buffer;
        node.port.postMessage({ type: 'load', rom: copy }, [copy]);
        loading.catch(() => { loading = null; });
      }
      await loading;
    }
  }
  function volume(kind) {
    const pct = Number($(kind === 'sfx' ? 'sfxVol' : 'bgmVol').value);
    if (pct <= 100) { const v = pct / 100; return v * v * 2; }
    return 2 + (pct - 100) / 50;
  }
  function applyVolume(id) {
    const kind = id === 'sfxVol' ? 'sfx' : 'bgm';
    const val = $(id).value;
    if (node) node.port.postMessage({ type: 'vol', v: volume(kind), kind });
    try { localStorage.setItem(VOL_KEYS[kind], val); } catch (e) { /* 無視 */ }
  }

  async function play(kind) {
    if (!rom) return;
    const id = kind === 'sfx' ? 'sfxTrack' : 'bgmTrack';
    const song = Number($(id).value);
    if (!Number.isFinite(song)) return;
    try {
      paused[kind] = false;
      await ensureAudio();
      status(kind === 'sfx' ? '効果音を読み込み中…' : '曲を読み込み中…', false, kind);
      node.port.postMessage({ type: 'play', song, kind });
    } catch (err) { status('エラー: ' + err.message, true, kind); }
  }
  function stop(kind) { if (node && loaded) node.port.postMessage({ type: 'stop', kind }); }
  function fade(kind) { if (node && loaded && playingSong[kind] >= 0) node.port.postMessage({ type: 'fade', kind }); }

  function init() {
    const sel = $('bgmTrack');
    TRACK_LIST.forEach(([song, name], k) => {
      const o = document.createElement('option');
      o.value = song === null ? '' : String(song);
      o.disabled = song === null;
      o.textContent = (k + 1) + '. ' + name + (song === null ? '（未特定）' : '');
      sel.appendChild(o);
    });
    const g = document.createElement('optgroup');
    g.label = 'その他（曲名不明など）';
    EXTRA_LIST.forEach(([song, name]) => {
      const o = document.createElement('option');
      o.value = String(song);
      o.textContent = extraText([song, name]);
      g.appendChild(o);
    });
    sel.appendChild(g);
    sel.value = String(TRACK_LIST[0][0]);

    const sfxSel = $('sfxTrack');
    SFX_LIST.forEach(([song, name]) => {
      const o = document.createElement('option');
      o.value = String(song);
      o.textContent = extraText([song, name]);
      sfxSel.appendChild(o);
    });
    if (SFX_LIST.length) sfxSel.value = String(SFX_LIST[0][0]);

    $('bgmPlay').onclick = () => play('bgm');
    $('sfxPlay').onclick = () => play('sfx');
    sel.onchange = () => { if (playingSong.bgm >= 0) play('bgm'); };
    sfxSel.onchange = () => { if (playingSong.sfx >= 0) play('sfx'); };
    $('bgmPause').onclick = () => togglePause('bgm');
    $('sfxPause').onclick = () => togglePause('sfx');
    $('bgmStop').onclick = () => stop('bgm');
    $('sfxStop').onclick = () => stop('sfx');
    $('bgmFade').onclick = () => fade('bgm');
    $('sfxFade').onclick = () => fade('sfx');
    // 音量はブラウザの localStorage に保存して、リロード後も引き継ぐ（BGM と効果音で独立）
    try {
      for (const k of ['bgm', 'sfx']) {
        const saved = localStorage.getItem(VOL_KEYS[k]);
        const n = saved !== null ? Number(saved) : NaN;
        if (Number.isFinite(n) && n >= 0 && n <= 200) $(k + 'Vol').value = String(n);
      }
      if (localStorage.getItem(VOL_KEYS.sfx) === null) $('sfxVol').value = $('bgmVol').value;
    } catch (e) { /* 保存できない環境では無視 */ }
    $('bgmVol').oninput = () => applyVolume('bgmVol');
    $('sfxVol').oninput = () => applyVolume('sfxVol');
    setEnabled(false);
    status('ROM を読み込むと使えます', false, 'bgm');
    status('ROM を読み込むと使えます', false, 'sfx');
  }

  window.BgmPlayer = {
    setRom(bytes) {
      rom = bytes; loaded = false; loading = null;
      for (const k of ['bgm', 'sfx']) { playingSong[k] = -1; paused[k] = false; }
      if (node && loaded) for (const k of ['bgm', 'sfx']) node.port.postMessage({ type: 'stop', kind: k });
      setEnabled(true);
      status('停止（ROM 読み込み済み）', false, 'bgm');
      status('停止（ROM 読み込み済み）', false, 'sfx');
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
