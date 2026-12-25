// The fast lane: raw sound in 8 ms packets over an unordered data channel, played through a buffer that
// shrinks to whatever this Wi-Fi allows. The normal WebRTC call stays connected as a backup.
const CODE = `
class Cap extends AudioWorkletProcessor {
  constructor() { super(); this.seq = 0; this.fresh(); }
  fresh() { this.buf = new ArrayBuffer(8 + 768); const d = new DataView(this.buf); d.setUint32(0, this.seq++, true); d.setUint32(4, sampleRate, true); this.a = new Int16Array(this.buf, 8); this.n = 0; }
  process(inp) { const x = inp[0] && inp[0][0]; for (let i = 0; i < 128; i++) { const v = x ? x[i] : 0; this.a[this.n++] = v >= 1 ? 32767 : v <= -1 ? -32768 : v * 32767; if (this.n === 384) { this.port.postMessage(this.buf, [this.buf]); this.fresh(); } } return true; }
}
class Play extends AudioWorkletProcessor {
  constructor() { super(); this.B = new Float32Array(65536); this.w = -1; this.r = 0; this.on = false; this.k = 1; this.adj = 0; this.margin = 96; this.lo = 1e9; this.c = 0; this.g = 0; this.last = 0; this.u = 0; this.sum = 0; this.m = 0; this.xf = 0; this.r2 = 0;
    this.port.onmessage = e => this.push(e.data); }
  push(buf) { const d = new DataView(buf), at = d.getUint32(0, true) * 384, rate = d.getUint32(4, true), a = new Int16Array(buf, 8), B = this.B;
    if (rate < 7000 || rate > 200000) return; this.rate = rate; this.k = rate / sampleRate;
    if (this.w < 0 || at < this.w - 24000 || at > this.w + 24000) { this.w = at; this.r = at; this.on = false; }
    for (let v = this.w > 0 ? B[(this.w - 1) & 65535] : 0; this.w < at; this.w++) { v *= .97; B[this.w & 65535] = v; }
    for (let i = 0; i < a.length; i++) B[(at + i) & 65535] = a[i] / 32768;
    this.w = Math.max(this.w, at + a.length); }
  at(r) { const i = Math.floor(r), f = r - i, a = this.B[i & 65535]; return f ? a + f * (this.B[(i + 1) & 65535] - a) : a; }
  process(_, out) { const o = out[0][0], step = this.k * (1 + this.adj), need = 128 * step + 2, have = this.w - this.r;
    if (this.on && have < need) { this.on = false; this.u++; this.margin = Math.min(this.margin + 96, 2400); }
    if (!this.on && this.w >= 0 && have >= need + this.margin) { this.on = true; this.g = 0; this.lo = 1e9; }
    if (!this.on) { for (let i = 0; i < 128; i++) { this.last *= .96; o[i] = this.last; } }
    else { this.lo = Math.min(this.lo, have - need); this.sum += have; this.m++;
      for (let i = 0; i < 128; i++) { let v = this.at(this.r); this.r += step;
        if (this.xf > 0) { const q = this.xf-- / 128; v = v * (1 - q) + this.at(this.r2) * q; this.r2 += step; }
        if (this.g < 1) { v = v * this.g + this.last * (1 - this.g); this.g += 1 / 64; } else this.last = v; o[i] = v; } }
    this.c += 128;
    if (this.c >= sampleRate / 2) { this.c = 0;
      if (this.on && this.lo < 1e8) { const x = this.lo - this.margin; if (x > 480) { this.r2 = this.r; this.r += Math.floor(x); this.xf = 128; this.adj = 0; } else this.adj = Math.max(-.003, Math.min(.003, x / this.rate)); this.margin = Math.max(48, this.margin * .985); }
      this.port.postMessage({ ms: this.m ? this.sum / this.m / this.rate * 1000 : 0, u: this.u, on: this.on }); this.u = 0; this.sum = 0; this.m = 0; this.lo = 1e9; }
    return true; }
}
class Ear extends AudioWorkletProcessor { // hears the test beep come back
  constructor() { super(); this.t = 0; this.port.onmessage = e => { this.t = e.data; }; }
  process(inp) { const x = inp[0] && inp[0][0]; if (!x || !this.t || currentTime < this.t) return true; let re = 0, im = 0, e = 0; const w = 2 * Math.PI * 2400 / sampleRate;
    for (let i = 0; i < 128; i++) { re += x[i] * Math.cos(w * i); im += x[i] * Math.sin(w * i); e += x[i] * x[i]; }
    const p = (re * re + im * im) / 64; if (e / 128 > 4e-6 && p > e * .45) { this.port.postMessage(currentTime - this.t); this.t = 0; } return true; }
}
registerProcessor('mn-cap', Cap); registerProcessor('mn-play', Play); registerProcessor('mn-ear', Ear);`;

export async function loadWorklets(ctx) {
  if (!ctx.audioWorklet || !window.AudioWorkletNode) return false;
  const u = URL.createObjectURL(new Blob([CODE], { type: 'text/javascript' }));
  try { await ctx.audioWorklet.addModule(u); return true; } catch (e) { return false; }
}
// Both ends open the same pre-agreed channel on the connection they already have
export function lane(conn) { try { const c = conn.peerConnection.createDataChannel('voice', { negotiated: true, id: 101, ordered: false, maxRetransmits: 0 }); c.binaryType = 'arraybuffer'; return c; } catch (e) { return null; } }
// Seconds between sound leaving Web Audio and leaving the speaker, as far as the browser knows
export function outDelay(ctx) {
  if (ctx.outputLatency) return ctx.outputLatency + (ctx.baseLatency || 0);
  try { const s = ctx.getOutputTimestamp(), d = ctx.currentTime - s.contextTime - (performance.now() - s.performanceTime) / 1000; if (d > 0 && d < 2) return d; } catch (e) { /* older browser */ }
  return ctx.baseLatency || 0;
}
