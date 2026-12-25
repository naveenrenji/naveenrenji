import qrcode from 'qrcode-generator';
import { makeDesk, openMic, micError } from './audio.js';
import { songsPanel, cleanSong, store, E } from './songs.js';
import { makePlayer } from './player.js';
import { newCode, okCode, makePeer, stageId, sdpTune, hurry, delayOf } from './net.js';
import { loadWorklets, lane, outDelay } from './fast.js';
const $ = id => document.getElementById(id), show = id => ['home', 'join', 'stage', 'mic'].forEach(x => $(x).hidden = x !== id);
let toastT; function say(m) { if (!m) return; const o = document.querySelector('.toast'); if (o) o.remove(); const t = E('div', { className: 'toast', textContent: m }); t.setAttribute('role', 'status'); document.body.append(t); clearTimeout(toastT); toastT = setTimeout(() => t.remove(), 4200); }
let lock; async function stayAwake() { try { if (navigator.wakeLock && !document.hidden) lock = await navigator.wakeLock.request('screen'); } catch (e) { /* not allowed: screen may dim */ } }
const session = t => { try { if (navigator.audioSession) navigator.audioSession.type = t; } catch (e) { /* only Safari has this */ } };

/* ---------- the screen, and the optional voice speaker ---------- */
function startStage(mode, givenCode) { // 'tv', 'solo' (sing into this same device) or 'voice' (plays only the voices, for TVs whose sound lags)
  const solo = mode === 'solo', voiceOnly = mode === 'voice'; show('stage'); $('stage').classList.toggle('voice', voiceOnly); $('stage').classList.toggle('solo', solo); stayAwake();
  const desk = makeDesk(); desk.resume(); const singers = {}; // id -> {name, live, vol, echo, conn, pc, mem, ms, seen, off}
  const st = { now: null, queue: [], playing: false, vol: 70, note: '' }; let helper = null, helperSeen = 0, link = null, testing = false; const found = {}; let qn = 0, code, peer, tries = 0, blockedSong = null;
  const player = makePlayer($('player'), {
    playing: p => { if (st.playing !== p) { st.playing = p; sync(); } }, ended: () => next(), note: n => { if (st.note !== n) { st.note = n; say(n); sync(); } },
    fail: m => { say(m); st.note = m; st.playing = false; sync(); setTimeout(() => { if (st.note === m) next(); }, 4000); },
    blocked: s => { blockedSong = s; st.playing = false; st.note = 'Open it from the big screen'; $('bhead').textContent = s.t === 'YouTube video' ? 'Play this one on YouTube' : s.t; $('bmsg').textContent = 'YouTube won’t play this one inside the app, often because the channel doesn’t allow it. Open it in a new tab and the mics stay live over it, or skip it and look for a Zoom Karaoke version.'; $('block').hidden = false; $('lobby').hidden = true; sync(); $('bopen').focus(); } });
  $('bopen').onclick = () => { if (blockedSong) window.open('https://www.youtube.com/watch?v=' + blockedSong.id, '_blank'); };
  $('bskip').onclick = () => next();

  function next() { $('block').hidden = true; blockedSong = null; st.note = ''; const s = st.queue.shift() || null; st.now = s; st.playing = false; if (s) player.play(s); else player.clear(); sync(); }
  const panel = songsPanel($('drawer'), m => handle(m, 'host'), say);
  const mine = E('div', { hidden: true }), slide = (name, max, v, f) => { const r = E('input', { type: 'range', min: 0, max, value: v, oninput: () => { if (singers.me) { f(+r.value / 100); mix('me'); } } }); r.setAttribute('aria-label', name); return E('div', { className: 'row' }, name, r); };
  mine.append(slide('Volume', 200, 100, v => { singers.me.vol = v; }), slide('Echo', 100, 35, v => { singers.me.echo = v; })); 
  const mPick = E('select', { onchange: () => self(mPick.value) }); mPick.setAttribute('aria-label', 'Which microphone');
  const mTest = E('button', { type: 'button', style: 'width:100%;margin-top:8px', textContent: 'Measure my real delay', onclick: async () => { if (!singers.me || testing) return; mTest.disabled = true; mTest.textContent = 'Listening for beeps. Stay quiet.'; mOut.hidden = true; const d = await test('me'); mTest.disabled = false; mTest.textContent = 'Measure my real delay'; mOut.hidden = false;
    mOut.className = d > 150 ? 'warn' : 'small'; mOut.textContent = !d ? 'Couldn’t hear the beeps. Turn the speaker up, move closer to it, and try again.' : d > 150 ? 'Real delay: ' + d + ' ms. That is the speaker, most likely Bluetooth. Plug it in with a cable, or turn this mic off and sing out loud over the music.' : 'Real delay: ' + d + ' ms. Good to sing with.'; } }), mOut = E('p', { style: 'margin-top:10px', hidden: true }); mOut.setAttribute('role', 'status');
  mine.className = 'mine'; mine.append(mPick, mTest, mOut); $('drawer').prepend(mine);
  $('drawer').prepend(E('button', { type: 'button', textContent: 'Close', id: 'dclose', onclick: () => { $('drawer').hidden = true; } })); if (solo) $('drawer').hidden = false;

  function handle(m, id) {
    const who = singers[id];
    if (m.t === 'add') { const s = cleanSong(m.s); if (!s || st.queue.length > 99) return; s.q = ++qn; s.who = who ? who.name : ''; st.queue.push(s); if (!st.now) next(); else sync(); }
    else if (m.t === 'cmd') {
      if (m.c === 'toggle') player.cmd(st.playing ? 'pause' : 'play'); else if (m.c === 'restart') player.cmd('restart'); else if (m.c === 'skip') next();
      else if (m.c === 'vol') { st.vol = Math.max(0, Math.min(100, +m.v || 0)); player.setVol(st.vol); sync(); }
      else { const i = st.queue.findIndex(s => s.q === m.q); if (i < 0) return; const s = st.queue.splice(i, 1)[0]; if (m.c === 'top') st.queue.unshift(s); sync(); }
    }
    else if (m.t === 'ping') helperSeen = Date.now();
    else if (m.t === 'key') { const k = String(m.key || '').trim(); if (/^[\w-]{20,80}$/.test(k)) store.set('mn-key', k); else if (!k) store.set('mn-key', ''); sync(); }
    else if (m.t === 'find') find(String(m.q || '').slice(0, 80)).then(r => { if (id === 'host') panel.hits(r); else if (singers[id] && singers[id].conn.open) singers[id].conn.send(r); });
    else if (m.t === 'hush') hush();
    else if (m.t === 'measure' && who) test(id);
    else if (m.t === 'cheer') { desk.applause(); confetti(); }
    else if (m.t === 'set' && who) { who.live = !!m.live; who.vol = Math.max(0, Math.min(2, +m.vol || 0)); who.echo = Math.max(0, Math.min(1, +m.echo || 0)); who.via = !!m.via; if (m.name) who.name = String(m.name).slice(0, 16); mix(id); draw(); }
  }
  const mix = id => { const s = singers[id]; if (s) desk.setVoice(id, s.live && !s.off && !s.via && !testing ? s.vol : 0, s.echo); };
  let hushT; function hush() { player.setVol(0); clearTimeout(hushT); hushT = setTimeout(() => player.setVol(st.vol), 7500); }
  // What the app itself adds, in ms: packet, Wi-Fi, buffer. The rest of a measured delay is the speaker and the phone's mic.
  async function appPart(s, id) { const v = desk.voices[id], d = s.call && s.call.peerConnection ? await delayOf(s.call.peerConnection, s.mem) : { jb: 0, rtt: 0 }; return v && v.quick ? 8 + v.depth + d.rtt : 20 + d.jb + d.rtt; }
  async function test(id) {
    if (testing) return; const s = singers[id]; testing = true; hush(); Object.keys(singers).forEach(mix); await new Promise(r => setTimeout(r, 900));
    const real = await desk.measure(id), app = Math.round(await appPart(s, id)); testing = false; Object.keys(singers).forEach(mix); player.setVol(st.vol);
    if (real) { s.hidden = Math.max(0, real - app); s.ms = real; } if (!s.conn) return real; if (s.conn.open) s.conn.send({ t: 'real', ms: real, app: Math.min(app, real) }); tell(id); }
  // YouTube search runs here once, with the host's own key, so every phone in the room can use it
  async function find(q) { const key = store.get('mn-key'); if (!q) return { t: 'hits', q, items: [] }; if (!key) return { t: 'hits', q, err: 'YouTube search isn’t set up yet.' }; const k = q.toLowerCase(); if (found[k]) return found[k];
    try { const word = /karaoke/i.test(q) ? q : q + ' karaoke', j = await (await fetch('https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=12&q=' + encodeURIComponent(word) + '&key=' + encodeURIComponent(key))).json();
      if (!j.items) { const why = j.error && j.error.errors && j.error.errors[0] && j.error.errors[0].reason || ''; throw new Error(/quota|rateLimit/i.test(why) ? 'Today’s 100 free searches are used up. Paste links until tomorrow.' : String(j.error && j.error.message || 'No answer from YouTube').slice(0, 200)); }
      const txt = h => new DOMParser().parseFromString(h, 'text/html').documentElement.textContent;
      return found[k] = { t: 'hits', q, items: j.items.filter(i => i.id && i.id.videoId).map(i => ({ k: 'yt', id: i.id.videoId, t: txt(i.snippet.title), by: txt(i.snippet.channelTitle) })) };
    } catch (e) { return { t: 'hits', q, err: e.message === 'Failed to fetch' ? 'The screen couldn’t reach YouTube search.' : e.message }; } }
  function drop(id) { const s = singers[id]; if (!s) return; desk.removeVoice(id); if (s.stop) s.stop(); delete singers[id]; try { if (s.call) s.call.close(); if (s.conn) s.conn.close(); } catch (e) { /* closed already */ } draw(); }

  function draw() {
    const box = $('singers'), ids = Object.keys(singers); box.textContent = '';
    ids.forEach(id => { const s = singers[id]; s.b = E('button', { type: 'button', className: 'wipe' + (s.live && !s.off ? '' : ' off'), textContent: s.name + (s.via ? ' (voice speaker)' : ''), title: s.off ? 'Unmute' : 'Mute', onclick: () => { s.off = !s.off; mix(id); draw(); } }); box.append(s.b); });
    if (!ids.length) box.append(E('span', { className: 'small', textContent: 'No mics yet' }));
  }
  function sync() {
    if (voiceOnly) { $('lhead').textContent = 'Voice speaker'; $('lmsg').textContent = link && link.open ? 'Voices come out here with less delay. The TV keeps playing the song. Leave this page open.' : 'Looking for the TV with this code. Open Mic Night on the TV first.'; Object.keys(singers).forEach(tell); return; }
    st.search = !!store.get('mn-key'); st.vs = !!helper;
    $('next').textContent = st.queue.length ? 'Next: ' + st.queue[0].t : ''; const idle = !st.now || st.now.k === 'any'; if ($('block').hidden) $('lobby').hidden = !idle;
    $('lhead').textContent = st.now && st.now.k === 'any' ? 'Mics are live' : solo ? 'Pick a song' : 'Scan to sing';
    $('lmsg').textContent = st.now && st.now.k === 'any' ? 'Start any song in Spotify, Apple Music or another tab on this computer. Leave this page open.' : solo ? 'Your mic is live on this phone. Friends can scan the square to join as extra mics.' : 'Point your phone’s camera at the square. No app to install.';
    panel(st); Object.keys(singers).forEach(tell);
  }
  function tell(id) { const s = singers[id]; if (s.conn && s.conn.open) s.conn.send({ t: 'state', st: { now: st.now, queue: st.queue, playing: st.playing, vol: st.vol, note: st.note, search: st.search, vs: st.vs }, ms: s.ms || 0, got: !!desk.voices[id], off: !!s.off }); }

  function open() {
    peer = makePeer(code, voiceOnly);
    peer.on('open', () => { tries = 0; $('code').textContent = code; $('mini').textContent = solo ? '' : code; if (voiceOnly) { attachTv(); return; } const q = qrcode(0, 'M'); q.addData(location.href.split(/[?#]/)[0] + location.search + '#' + code); q.make(); $('qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); });
    peer.on('connection', c => {
      if (c.metadata && c.metadata.role === 'voice') { c.on('open', () => { helper = c; helperSeen = Date.now(); say('Voice speaker connected'); sync(); }); c.on('data', () => { helperSeen = Date.now(); }); c.on('close', () => { if (helper === c) { helper = null; sync(); } }); return; }
      const id = 'p' + String(c.metadata && c.metadata.cid || c.peer).slice(0, 24);
      c.on('open', () => { drop(id); singers[id] = { name: String(c.metadata && c.metadata.name || 'Singer').slice(0, 16), live: false, vol: 1, echo: .35, conn: c, mem: {}, seen: Date.now(), lane: lane(c), hidden: null }; draw(); tell(id); say(singers[id].name + ' joined'); });
      c.on('data', m => { const s = singers[id]; if (!s || s.conn !== c || !m || typeof m !== 'object') return; s.seen = Date.now(); handle(m, id); });
      c.on('close', () => { if (singers[id] && singers[id].conn === c) drop(id); }); });
    peer.on('call', call => { const id = 'p' + String(call.metadata && call.metadata.cid || '').slice(0, 24); const s = singers[id]; if (!s || s.conn.peer !== call.peer) return call.close();
      if (s.call) try { s.call.close(); } catch (e) { /* old call */ } s.call = call; s.mem = {};
      call.answer(undefined, { sdpTransform: sdpTune });
      call.on('stream', stream => { if (s.call !== call || s.heard === stream) return; s.heard = stream; hurry(call.peerConnection); desk.addVoice(id, stream); desk.addFast(id, s.lane); mix(id); tell(id); }); });
    peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => { if (!peer.destroyed && peer.disconnected) peer.reconnect(); }, 1500); });
    peer.on('error', e => {
      if (e.type === 'peer-unavailable') { link = null; sync(); }
      else if (e.type === 'unavailable-id') { peer.destroy(); if (++tries > 5 && !voiceOnly) { code = newCode(); tries = 0; } setTimeout(open, 1500); }
      else if (/network|server|socket/.test(e.type)) { $('lmsg').textContent = 'No connection to the room service. Check the internet; retrying.'; if (peer.destroyed) setTimeout(open, 3000); }
      else if (e.type === 'browser-incompatible') $('lmsg').textContent = 'This browser can’t receive phone mics. Use Chrome, Edge or Safari on a laptop connected to the TV.'; });
  }
  function attachTv() { const c = link = peer.connect(stageId(code), { metadata: { role: 'voice' }, reliable: true }); c.on('open', () => sync()); c.on('close', () => { if (link === c) link = null; sync(); }); }
  if (voiceOnly) { code = givenCode; setInterval(() => { if (link && link.open) link.send({ t: 'ping' }); else if (peer && peer.open && !peer.destroyed) { if (link) try { link.close(); } catch (e) { /* never opened */ } attachTv(); } }, 3000); ['bSelf', 'bSongs', 'qr', 'next'].forEach(i => { $(i).hidden = true; }); }
  else try { code = sessionStorage.getItem('mn-code'); } catch (e) { /* fine */ } if (!code || !okCode(code)) code = newCode(); if (!voiceOnly) try { sessionStorage.setItem('mn-code', code); } catch (e) { /* fine */ }
  open(); draw(); sync();

  async function self(dev) { // sing straight into this device
    if (singers.me && dev) drop('me'); else if (singers.me) { drop('me'); mine.hidden = true; $('bSelf').textContent = 'Sing from this device'; session('auto'); return; }
    try { session('auto'); const s = await openMic(typeof dev === 'string' ? dev : ''); session('play-and-record'); await desk.resume();
      singers.me = { name: store.get('mn-name') || 'You', live: true, vol: 1, echo: .35, stop: () => s.getTracks().forEach(t => t.stop()) }; desk.addVoice('me', s); mix('me'); mine.hidden = false; mine.querySelectorAll('input').forEach(r => r.oninput()); $('bSelf').textContent = 'Turn this mic off'; draw();
      const l = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput'), cur = s.getAudioTracks()[0].getSettings().deviceId; mPick.textContent = ''; l.forEach((d, i) => mPick.append(E('option', { value: d.deviceId, textContent: 'Mic: ' + (d.label || 'Microphone ' + (i + 1)), selected: d.deviceId === cur }))); mPick.hidden = l.length < 2;
      s.getAudioTracks()[0].onended = () => { if (singers.me) { drop('me'); mine.hidden = true; $('bSelf').textContent = 'Sing from this device'; say('This phone’s mic stopped. Tap to turn it back on.'); } }; }
    catch (e) { say(micError(e)); } }
  $('bSelf').onclick = () => self(); $('bSongs').onclick = () => { $('drawer').hidden = !$('drawer').hidden; };
  $('bFull').onclick = () => { const d = document, e = d.documentElement; if (d.fullscreenElement) d.exitFullscreen(); else if (e.requestFullscreen) e.requestFullscreen().catch(() => {}); };
  if (!document.documentElement.requestFullscreen) $('bFull').hidden = true;
  if (solo) self();

  setInterval(() => { desk.pick(); Object.keys(singers).forEach(id => { const s = singers[id]; if (s.b) s.b.style.setProperty('--p', s.live && !s.off ? Math.round(desk.level(id) * 100) : 0);
    if (s.live && desk.hunt(id)) say('Caught a squeal. Keep ' + s.name + '’s mic away from the speakers.'); }); }, 60);
  setInterval(async () => { const ctx = desk.ctx; if (ctx.state !== 'running') desk.resume(); if (helper && Date.now() - helperSeen > 11000) { helper = null; sync(); }
    for (const id of Object.keys(singers)) { const s = singers[id]; if (!s.conn) continue; if (Date.now() - s.seen > 12000) { drop(id); continue; }
      if (s.call && s.call.peerConnection) try { const a = await appPart(s, id); s.ms = Math.round(a + (s.hidden === null ? 12 + 1000 * outDelay(ctx) : s.hidden)); } catch (e) { /* call closing */ }
      if (singers[id]) tell(id); } }, 2000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { stayAwake(); desk.resume(); } });
  ['click', 'touchend', 'keydown'].forEach(e => document.addEventListener(e, () => desk.resume()));
  window.addEventListener('beforeunload', e => { if (Object.keys(singers).length) { e.preventDefault(); e.returnValue = ''; } });
  window.addEventListener('pagehide', () => peer && peer.destroy());
  window.micNight = { mode, desk, st, singers, get code() { return code; } };
}
function confetti() { const c = ['#ffe81a', '#ff2f4b', '#fff', '#5de0ff']; for (let i = 0; i < 60; i++) { const b = E('i', { className: 'bit' }); b.style.cssText = 'left:' + Math.random() * 100 + '%;background:' + c[i % 4] + ';animation-delay:' + Math.random() * .7 + 's'; document.body.append(b); setTimeout(() => b.remove(), 3700); } }

/* ---------- the mic ---------- */
function startMic(code, name, stream) {
  show('mic'); stayAwake(); store.set('mn-name', name); history.replaceState(null, '', location.pathname + location.search + '#' + code);
  let cid = store.get('mn-cid'); if (!cid) { cid = newCode() + newCode(); store.set('mn-cid', cid); }
  // tv = link to the screen; vs = extra link to a voice speaker, when the room has one
  let peer, tv = null, vs = null, live = true, vol = +(store.get('mn-vol') || 100), echo = +(store.get('mn-echo') || 35), timer, gen = 0, ctx, an, buf, src, cap, zero, worklets, reopening = false, keySent = false, vsTry = 0;
  $('mroom').textContent = 'Room ' + code; $('rVol').value = vol; $('rEcho').value = echo;
  const up = l => !!(l && l.conn && l.conn.open), via = () => up(vs) && vs.got;
  const send = m => { if (up(tv)) tv.conn.send(m); else say('Not connected to the screen yet'); };
  const panel = songsPanel($('msongs'), m => { if (m.t === 'key') store.set('mn-key', m.key); send(m); }, say); panel({ now: null, queue: [], playing: false, vol: 70, search: true });
  const push = () => { const m = { t: 'set', live, vol: vol / 100, echo: echo / 100, name }; if (up(tv)) tv.conn.send(Object.assign({ via: via() }, m)); if (up(vs)) vs.conn.send(m); };
  const track = () => stream && stream.getAudioTracks()[0];
  function paint() { const t = track(), ok = t && t.readyState === 'live' && !t.muted; if (t) t.enabled = live; $('micb').classList.toggle('on', live && ok); $('micb').setAttribute('aria-pressed', live);
    $('mword').textContent = !ok ? 'Mic paused' : live ? 'You’re live' : 'Mic off'; $('mhint').textContent = !ok ? 'Tap the mic to wake it up' : live ? 'Hold the phone close, like a real mic' : 'Tap the mic to go live'; }
  async function tap() { try { if (!ctx) { const AC = window.AudioContext || window.webkitAudioContext; ctx = new AC({ latencyHint: 'interactive' }); zero = ctx.createGain(); zero.gain.value = 0; zero.connect(ctx.destination); worklets = loadWorklets(ctx); }
      ctx.resume(); if (src) src.disconnect(); const s = src = ctx.createMediaStreamSource(stream); an = ctx.createAnalyser(); an.fftSize = 512; buf = new Uint8Array(512); s.connect(an); an.connect(zero);
      if (!await worklets || src !== s) return; if (!cap) { cap = new AudioWorkletNode(ctx, 'mn-cap', { channelCount: 1, channelCountMode: 'explicit' }); cap.connect(zero); cap.port.onmessage = e => { const l = via() ? vs : tv; if (l && l.lane && l.lane.readyState === 'open' && l.lane.bufferedAmount < 6000) try { l.lane.send(e.data); } catch (x) { /* closing */ } }; } s.connect(cap); } catch (e) { /* the ordinary call still carries the voice */ } }
  function watch() { const t = track(); if (!t) return; t.onended = t.onmute = t.onunmute = paint; tap(); paint(); }
  async function devices() { try { const l = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput'), cur = track() && track().getSettings().deviceId; $('mdev').textContent = '';
    l.forEach((d, i) => $('mdev').append(E('option', { value: d.deviceId, textContent: 'Mic: ' + (d.label || 'Microphone ' + (i + 1)), selected: d.deviceId === cur }))); $('mdev').hidden = l.length < 1; } catch (e) { $('mdev').hidden = true; } }
  async function reopen(id) { if (reopening) return; reopening = true; try { if (stream) stream.getTracks().forEach(t => t.stop()); stream = await openMic(id); watch(); devices();
      for (const l of [tv, vs]) { if (!up(l)) continue; const s = l.call && l.call.open && l.call.peerConnection.getSenders().find(x => x.track && x.track.kind === 'audio' || !x.track); if (s) await s.replaceTrack(track()); else ring(l); } } catch (e) { say(micError(e)); paint(); } reopening = false; }
  function ring(l) { if (!up(l) || !stream) return; if (l.call) try { l.call.close(); } catch (e) { /* old */ } l.call = peer.call(stageId(code, l.voice), stream, { metadata: { cid }, sdpTransform: sdpTune }); }
  const status = (t, bad) => { $('mstat').textContent = t; $('mstat').className = bad ? 'warn' : ''; };
  function report() { const l = via() ? vs : tv; if (!tv) return; status(tv.off ? 'Muted by the screen' : !l.got ? 'Connecting your mic' : l.ms ? 'On air, ' + l.ms + ' ms delay' : 'On air', tv.off || l.ms > 150); $('slowtip').hidden = !(l.ms > 150); }

  function attach(voice, me, lost) {
    const l = { voice, got: false, heard: Date.now(), ms: 0, miss: 0 }; l.conn = peer.connect(stageId(code, voice), { metadata: { cid, name }, reliable: true });
    l.conn.on('open', () => { if (me !== gen) return; l.heard = Date.now(); l.lane = lane(l.conn); if (!voice) status('Connected'); push(); setTimeout(() => { if (me === gen) { push(); ring(l); } }, 150); });
    l.conn.on('data', m => { if (me !== gen || !m) return; l.heard = Date.now();
      if (m.t === 'hits' && !voice) panel.hits(m);
      if (m.t === 'real') result(m);
      if (m.t !== 'state') return; const first = m.got && !l.got; l.got = m.got; l.ms = m.ms; l.off = m.off; if (first) push();
      if (!voice) { panel(m.st); const k = store.get('mn-key'); if (!m.st.search && k && !keySent) { keySent = true; l.conn.send({ t: 'key', key: k }); }
        if (m.st.vs && !vs && Date.now() - vsTry > 4000) { vsTry = Date.now(); vs = attach(true, me, () => { vs = null; push(); report(); }); } if (!m.st.vs && vs) { const o = vs; vs = null; try { o.conn.close(); } catch (e) { /* gone */ } push(); } }
      report(); });
    l.conn.on('close', () => { if (me === gen && (voice ? vs === l : tv === l)) lost(); }); return l; }
  function dial() { const me = ++gen; clearTimeout(timer); if (peer) peer.destroy(); tv = vs = null; keySent = false; status('Connecting'); let failed = false;
    const again = (why, wait) => { if (me !== gen || failed) return; failed = true; status(why, true); timer = setTimeout(dial, wait || 2500); };
    peer = makePeer();
    peer.on('open', () => { if (me !== gen || tv) return; tv = attach(false, me, () => again('Lost the screen, retrying')); });
    peer.on('error', e => { if (e.type === 'peer-unavailable' && /-voice/.test(e.message)) { vs = null; return; } again(e.type === 'peer-unavailable' ? 'No screen with code ' + code : e.type === 'browser-incompatible' ? 'This browser can’t send audio. Try Safari or Chrome.' : 'Connection trouble, retrying'); });
    peer.on('disconnected', () => { if (me === gen && up(tv)) setTimeout(() => { if (me === gen && !peer.destroyed && peer.disconnected) peer.reconnect(); }, 2000); });
    setTimeout(() => { if (me === gen && !up(tv)) again('Can’t reach the screen. Are both on the same Wi‑Fi?'); }, 12000); }

  let testT; function endTest(t) { clearTimeout(testT); $('mtest').disabled = false; $('mtest').textContent = 'Measure my real delay'; $('mreal').textContent = t; $('mreal').hidden = !t; }
  function result(m) { endTest(!m.ms ? 'Couldn’t hear the beeps. Turn the sound up, hold the phone nearer the speaker, and try again.' : 'Real delay: ' + m.ms + ' ms. The app and Wi‑Fi take ' + m.app + ' ms. ' + (via() ? 'The voice speaker' : 'The TV’s own sound') + ' and your phone’s mic take ' + (m.ms - m.app) + ' ms.'); }
  $('mtest').onclick = () => { const l = via() ? vs : tv; if (!up(l) || !l.got) return say('Not connected to the screen yet'); if (!live) { live = true; paint(); push(); } if (l === vs) send({ t: 'hush' }); l.conn.send({ t: 'measure' }); $('mtest').disabled = true; $('mtest').textContent = 'Listening for beeps. Stay quiet.'; clearTimeout(testT); testT = setTimeout(() => endTest('No answer from the screen. Try again.'), 15000); };
  $('micb').onclick = () => { const t = track(); if (!t || t.readyState !== 'live' || t.muted) { live = true; reopen($('mdev').value); push(); return; } live = !live; if (ctx) ctx.resume(); paint(); push(); };
  $('rVol').oninput = () => { vol = +$('rVol').value; store.set('mn-vol', vol); push(); }; $('rEcho').oninput = () => { echo = +$('rEcho').value; store.set('mn-echo', echo); push(); };
  $('mdev').onchange = () => reopen($('mdev').value); $('cheer').onclick = () => send({ t: 'cheer' });
  const tab = s => { $('mlive').hidden = s; $('msongs').hidden = !s; $('tMic').setAttribute('aria-selected', !s); $('tSongs').setAttribute('aria-selected', s); }; $('tMic').onclick = () => tab(false); $('tSongs').onclick = () => tab(true);
  if (navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', devices);
  document.addEventListener('visibilitychange', () => { if (document.hidden) return; stayAwake(); if (ctx) ctx.resume(); setTimeout(() => { const t = track(); if (!t || t.readyState !== 'live' || t.muted) reopen($('mdev').value); }, 600); if (!tv || Date.now() - tv.heard > 7000) dial(); });
  ['click', 'touchend'].forEach(e => document.addEventListener(e, () => { if (ctx && ctx.state !== 'running') ctx.resume(); }));
  setInterval(() => { push(); if (!document.hidden && up(tv) && Date.now() - tv.heard > 8000) return dial(); if (vs && Date.now() - vs.heard > 9000) { const o = vs; vs = null; try { o.conn.close(); } catch (e) { /* gone */ } push(); } for (const l of [tv, vs]) if (up(l)) { if (l.got) l.miss = 0; else if (++l.miss > 2) { l.miss = 0; ring(l); } } }, 3000);
  setInterval(() => { let l = 0; if (an && live) { an.getByteTimeDomainData(buf); for (let i = 0; i < buf.length; i++) l = Math.max(l, Math.abs(buf[i] - 128) / 128); } $('micb').style.setProperty('--l', (1 + Math.min(.22, l * .5)).toFixed(3)); }, 50);
  watch(); devices(); dial(); window.micPhone = { get tv() { return tv; }, get vs() { return vs; } };
}

/* ---------- start ---------- */
function toJoin() { show('join'); const h = location.hash.slice(1).toUpperCase(); if (okCode(h)) $('jcode').value = h; $('jname').value = store.get('mn-name') || ''; if ($('jcode').value) { if (!$('jname').value) $('jname').focus(); } else $('jcode').focus(); }
$('goStage').onclick = () => startStage('tv'); $('goSolo').onclick = () => startStage('solo'); $('goJoin').onclick = toJoin;
$('jform').onsubmit = async e => { e.preventDefault(); const code = $('jcode').value.trim().toUpperCase(), name = $('jname').value.trim(); if (!okCode(code)) { $('jmsg').textContent = 'The code is five letters, shown on the big screen.'; return; }
  try { const s = await openMic(); startMic(code, name, s); } catch (err) { $('jmsg').textContent = micError(err); $('jmsg').className = 'warn'; } };
$('beVoice').onclick = () => { const code = $('jcode').value.trim().toUpperCase(); if (!okCode(code)) { $('jmsg').textContent = 'Type the five-letter code from the TV first.'; $('jcode').focus(); return; } startStage('voice', code); };
if (okCode(location.hash.slice(1).toUpperCase())) toJoin();
