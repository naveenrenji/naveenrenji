import { loadWorklets } from './fast.js';
// The mixing desk: every voice goes mic -> low cut -> squeal notches -> volume -> desk -> speakers, plus an echo send.
export function makeDesk() {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC({ latencyHint: 'interactive' });
  const out = ctx.createWaveShaper(), curve = new Float32Array(4097); // soft limiter with no look-ahead, so it adds no delay
  for (let i = 0; i < 4097; i++) { const x = (i / 2048 - 1) * 1.4, y = Math.abs(x); curve[i] = Math.sign(x) * (y < .6 ? y : .6 + .38 * Math.tanh((y - .6) / .38)); }
  out.curve = curve; out.connect(ctx.destination);
  const ready = loadWorklets(ctx);
  // Echo: a slap delay with repeats, plus a room tail
  const echo = ctx.createGain(), dl = ctx.createDelay(1), fb = ctx.createGain(), room = ctx.createConvolver(), roomG = ctx.createGain(), dlG = ctx.createGain();
  dl.delayTime.value = .17; fb.gain.value = .32; dlG.gain.value = .55; roomG.gain.value = .9;
  const n = Math.floor(ctx.sampleRate * 1.7), ir = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2); }
  room.buffer = ir;
  echo.connect(dl); dl.connect(fb); fb.connect(dl); dl.connect(dlG); dlG.connect(out);
  echo.connect(room); room.connect(roomG); roomG.connect(out);

  const voices = {};
  function addVoice(id, stream) {
    removeVoice(id);
    // Chrome only pulls remote WebRTC audio into Web Audio while a (muted) media element also holds it
    const el = new Audio(); el.muted = true; el.srcObject = stream; const p = el.play(); if (p) p.catch(() => {});
    const src = ctx.createMediaStreamSource(stream), slow = ctx.createGain(), hp = ctx.createBiquadFilter(), vol = ctx.createGain(), send = ctx.createGain(), trim = ctx.createGain(), an = ctx.createAnalyser();
    hp.type = 'highpass'; hp.frequency.value = 95;
    an.fftSize = 2048; an.smoothingTimeConstant = 0;
    const notches = [0, 1, 2].map(() => { const f = ctx.createBiquadFilter(); f.type = 'peaking'; f.Q.value = 9; f.gain.value = 0; return f; });
    src.connect(slow); slow.connect(hp); hp.connect(notches[0]); notches[0].connect(notches[1]); notches[1].connect(notches[2]); notches[2].connect(trim); trim.connect(vol);
    vol.connect(an); vol.connect(out); vol.connect(send); send.connect(echo);
    voices[id] = { el, src, slow, fast: null, last: 0, bad: 0, until: 0, depth: 0, quick: false, hp, vol, send, an, notches, trim, cut: 1, freq: new Float32Array(an.frequencyBinCount), time: new Float32Array(an.fftSize), hold: 0, bin: -1, nextNotch: 0, squeals: 0 };
    setVoice(id, 1, .35);
  }
  function setVoice(id, v, e) { const x = voices[id]; if (!x) return; x.vol.gain.setTargetAtTime(v, ctx.currentTime, .02); x.send.gain.setTargetAtTime(e * .8, ctx.currentTime, .02); }
  function removeVoice(id) { const x = voices[id]; if (!x) return; x.el.srcObject = null; if (x.fast) { x.fast.play.port.onmessage = null; x.fast.play.disconnect(); x.fast.g.disconnect(); } if (x.ear) x.ear.disconnect(); [x.src, x.slow, x.hp, x.vol, x.send].forEach(k => k.disconnect()); delete voices[id]; }
  // Takes packets from the fast lane; falls back to the ordinary call whenever they stop or stutter
  async function addFast(id, ch) {
    if (!ch || !await ready) return; const x = voices[id]; if (!x || x.fast) return;
    const play = new AudioWorkletNode(ctx, 'mn-play', { numberOfInputs: 0, outputChannelCount: [1] }), g = ctx.createGain(); g.gain.value = 0; play.connect(g); g.connect(x.hp); x.fast = { play, g };
    ch.onmessage = e => { if (voices[id] !== x || !(e.data instanceof ArrayBuffer) || e.data.byteLength !== 776) return; x.last = performance.now(); play.port.postMessage(e.data, [e.data]); };
    play.port.onmessage = e => { const m = e.data, t = performance.now(); x.depth = m.ms; x.bad = x.bad * .8 + m.u; if (x.bad > 9) { x.until = t + 20000; x.bad = 0; } x.runs = m.on; };
  }
  function pick() { const t = performance.now(); Object.keys(voices).forEach(id => { const x = voices[id]; if (!x.fast) return; const q = t - x.last < 400 && !!x.runs && t > x.until; if (q === x.quick) return; x.quick = q; x.fast.g.gain.setTargetAtTime(q ? 1 : 0, ctx.currentTime, .006); x.slow.gain.setTargetAtTime(q ? 0 : 1, ctx.currentTime, .006); }); }
  // Plays beeps from the speakers and times them coming back through that singer's mic: the true voice delay
  async function measure(id) {
    if (!await ready || !voices[id]) return 0; const x = voices[id]; if (!x.ear) { x.ear = new AudioWorkletNode(ctx, 'mn-ear'); x.hp.connect(x.ear); const z = ctx.createGain(); z.gain.value = 0; x.ear.connect(z); z.connect(ctx.destination); }
    const got = [];
    for (let k = 0; k < 6 && voices[id] === x; k++) {
      const T = ctx.currentTime + .06, o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 2400; g.gain.setValueAtTime(0, T); g.gain.linearRampToValueAtTime(.5, T + .002); g.gain.setValueAtTime(.5, T + .05); g.gain.linearRampToValueAtTime(0, T + .06); o.connect(g); g.connect(out); o.start(T); o.stop(T + .07);
      const d = await new Promise(ok => { const to = setTimeout(() => ok(0), 1100); x.ear.port.onmessage = e => { clearTimeout(to); setTimeout(() => ok(e.data), 450); }; x.ear.port.postMessage(T); });
      if (d) got.push(d * 1000);
    }
    got.sort((a, b) => a - b); return got.length < 3 ? 0 : Math.round(got[got.length >> 1]);
  }
  function level(id) {
    const x = voices[id]; if (!x) return 0;
    x.an.getFloatTimeDomainData(x.time);
    let pk = 0; for (let i = 0; i < x.time.length; i++) { const a = Math.abs(x.time[i]); if (a > pk) pk = a; }
    return Math.min(1, Math.pow(pk, .6));
  }
  // A squeal is one steady tone. Three ways to know it from a held note: it is pure (no overtones), or it sits above
  // sung fundamentals with nothing underneath it, or it is pinned at full blast without moving.
  function hunt(id) {
    const x = voices[id]; if (!x) return 0;
    x.an.getFloatFrequencyData(x.freq); x.an.getFloatTimeDomainData(x.time);
    const f = x.freq, hz = ctx.sampleRate / x.an.fftSize, lo = Math.ceil(120 / hz), hi = Math.floor(9000 / hz);
    let b = lo, under = -200, over = -200, pk = 0;
    for (let i = lo; i < hi; i++) if (f[i] > f[b]) b = i;
    for (let i = lo; i < Math.min(b - 5, b * .88); i++) if (f[i] > under) under = f[i];
    for (let i = b + 6; i < hi; i++) if (f[i] > over) over = f[i];
    for (let i = 0; i < x.time.length; i++) pk = Math.max(pk, Math.abs(x.time[i]));
    const pure = f[b] > -34 && f[b] - Math.max(under, over) > 32, high = b * hz > 1100 && f[b] > -26 && f[b] - under > 24, slam = pk > .97 && b * hz > 500 && f[b] - under > 24;
    const step = Math.abs(b - x.bin); // a howl can hop between two neighbouring pitches; a voice up there never stands alone
    x.hold = (pure || slam) && step <= 1 || high && step <= Math.max(1, b * .09) ? x.hold + (pure || high ? 1 : .35) : 0;
    x.bin = b;
    if (x.hold < 7) return 0; // about 0.4 s at one look per 60 ms
    x.hold = 0;
    const nt = x.notches[x.nextNotch++ % 3], t = ctx.currentTime;
    nt.frequency.setValueAtTime(b * hz, t); nt.gain.setTargetAtTime(-24, t, .01);
    clearTimeout(nt._t); nt._t = setTimeout(() => nt.gain.setTargetAtTime(0, ctx.currentTime, .5), 45000);
    if (++x.squeals > 1) { x.cut *= .7; x.trim.gain.setTargetAtTime(x.cut, t, .01); } // still howling: turn this mic down too
    clearTimeout(x.calm); x.calm = setTimeout(() => { x.squeals = 0; x.cut = 1; x.trim.gain.setTargetAtTime(1, ctx.currentTime, 2); }, 30000);
    return b * hz;
  }
  let clap;
  function applause() {
    const sr = ctx.sampleRate, len = Math.floor(sr * 3.2);
    if (!clap) {
      clap = ctx.createBuffer(2, len, sr);
      for (let c = 0; c < 2; c++) { const d = clap.getChannelData(c);
        for (let k = 0; k < 620; k++) { const at = Math.floor(Math.pow(Math.random(), 1.25) * (len - 2000)), g = .05 + Math.random() * .16; let lp = 0; const col = .25 + Math.random() * .5;
          for (let i = 0; i < 1500; i++) { lp += col * ((Math.random() * 2 - 1) - lp); d[at + i] += lp * g * Math.exp(-i / 210); } } }
    }
    const s = ctx.createBufferSource(), g = ctx.createGain(), h = ctx.createBiquadFilter(); h.type = 'highpass'; h.frequency.value = 500;
    s.buffer = clap; s.connect(h); h.connect(g); g.connect(out); const t = ctx.currentTime;
    g.gain.setValueAtTime(.9, t); g.gain.setValueAtTime(.9, t + 1.8); g.gain.linearRampToValueAtTime(0, t + 3.1); s.start();
  }
  return { ctx, out, voices, addVoice, setVoice, removeVoice, addFast, pick, measure, level, hunt, applause, resume: () => ctx.resume() };
}

// Raw microphone: phone-call processing is switched off because it chops up singing.
export async function openMic(deviceId) {
  const a = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
  if (deviceId) a.deviceId = { exact: deviceId };
  const s = await navigator.mediaDevices.getUserMedia({ audio: a });
  return s;
}
export function micError(e) {
  if (!navigator.mediaDevices) return 'This browser can’t use a mic here. Open the page in Safari or Chrome, using its https link.';
  if (e && e.name === 'NotAllowedError') return 'The mic is blocked. Allow the microphone for this site in your browser settings, then try again.';
  if (e && e.name === 'NotFoundError') return 'No microphone found on this device.';
  if (e && e.name === 'NotReadableError') return 'Another app is using the mic. Close it and try again.';
  return 'The mic could not start. ' + (e && e.message || '');
}
