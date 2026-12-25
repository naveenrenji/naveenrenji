// Phones find the screen through the free PeerJS broker; sound then goes straight across the Wi-Fi.
import { Peer } from 'peerjs';
const PRE = 'micnight-v1-', AB = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const newCode = () => { const r = new Uint32Array(5); crypto.getRandomValues(r); return Array.from(r, x => AB[x % AB.length]).join(''); };
export const okCode = c => new RegExp('^[' + AB + ']{5}$').test(c);
const dev = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
export function makePeer(code, voice) {
  const o = { debug: 0 }; const b = dev && new URLSearchParams(location.search).get('broker');
  if (b) { const [h, p] = b.split(':'); Object.assign(o, { host: h, port: +p, path: '/', secure: false, config: { iceServers: [] } }); }
  return code ? new Peer(stageId(code, voice), o) : new Peer(o);
}
export const stageId = (code, voice) => PRE + code + (voice ? '-voice' : '');
// Opus tuned for singing: mono, high bitrate, 10 ms packets, never drops to silence
export function sdpTune(sdp) {
  const m = sdp.match(/a=rtpmap:(\d+) opus\/48000/i); if (!m) return sdp;
  return sdp.replace(/a=ptime:\d+\r\n/g, '').replace(new RegExp('a=fmtp:' + m[1] + ' [^\\r\\n]*'), 'a=fmtp:' + m[1] + ' minptime=10;useinbandfec=1;usedtx=0;stereo=0;maxaveragebitrate=128000\r\na=ptime:10');
}
export function hurry(pc) { pc.getReceivers().forEach(r => { try { if ('jitterBufferTarget' in r) r.jitterBufferTarget = 0; if ('playoutDelayHint' in r) r.playoutDelayHint = 0; } catch (e) { /* older browser */ } }); }
export async function delayOf(pc, mem) { // ms spent on the network and in the jitter buffer
  let jb = 0, rtt = 0; const st = await pc.getStats();
  st.forEach(r => { if (r.type === 'inbound-rtp' && (r.kind || r.mediaType) === 'audio' && r.jitterBufferEmittedCount) { const d = r.jitterBufferDelay - (mem.d || 0), n = r.jitterBufferEmittedCount - (mem.n || 0); if (n > 0) mem.jb = d / n * 1000; mem.d = r.jitterBufferDelay; mem.n = r.jitterBufferEmittedCount; }
    if (r.type === 'candidate-pair' && r.nominated && r.currentRoundTripTime) rtt = r.currentRoundTripTime * 500; });
  jb = mem.jb || 0; return { jb, rtt };
}
