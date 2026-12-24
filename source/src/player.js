// Plays one song at a time on the screen: YouTube, Spotify embed, Apple Music embed, or "another app".
import { E } from './songs.js';
const load = src => new Promise((ok, no) => { const s = E('script', { src, onerror: () => { s.remove(); no(new Error('blocked')); } }); s.onload = ok; document.head.append(s); });
let ytReady, spReady;
const yt = () => ytReady || (ytReady = new Promise((ok, no) => { window.onYouTubeIframeAPIReady = () => ok(window.YT); load('https://www.youtube.com/iframe_api').catch(e => { ytReady = null; no(e); }); }));
const sp = () => spReady || (spReady = new Promise((ok, no) => { window.onSpotifyIframeApiReady = ok; load('https://open.spotify.com/embed/iframe-api/v1').catch(e => { spReady = null; no(e); }); }));

export function makePlayer(box, on) { // on: {playing(bool), ended(), blocked(song), fail(msg), note(text)}
  let cur = null, ctl = null, vol = 70, run = 0;
  function clear() { run++; if (ctl && ctl.kill) try { ctl.kill(); } catch (e) { /* already gone */ } ctl = null; cur = null; box.textContent = ''; box.className = ''; box.hidden = true; }
  async function play(s) {
    clear(); cur = s; const me = run, live = () => me === run;
    if (s.k === 'any') { on.playing(true); return; }
    box.hidden = false; const slot = E('div'); box.append(slot);
    try {
      if (s.k === 'yt') {
        if (s.blocked) { box.hidden = true; on.blocked(s); return; }
        const YT = await yt(); if (!live()) return;
        const p = new YT.Player(slot, { width: '100%', height: '100%', videoId: s.id, playerVars: { autoplay: 1, playsinline: 1, rel: 0, iv_load_policy: 3, origin: location.origin },
          events: { onReady: () => { if (!live()) return; p.setVolume(vol); p.playVideo(); },
            onStateChange: e => { if (!live()) return; if (e.data === 0) on.ended(); else if (e.data === 1 || e.data === 2) on.playing(e.data === 1); },
            onError: e => { if (!live()) return; if (e.data === 101 || e.data === 150 || e.data === 153) { box.hidden = true; on.blocked(s); } else on.fail('YouTube can’t play that video (it may be private or removed).'); } } });
        ctl = { play: () => p.playVideo(), pause: () => p.pauseVideo(), restart: () => { p.seekTo(0, true); p.playVideo(); }, vol: v => p.setVolume && p.setVolume(v), kill: () => p.destroy() };
      } else if (s.k === 'sp') {
        box.className = 'card'; const api = await sp(); if (!live()) return; let was = 0;
        api.createController(slot, { uri: 'spotify:' + s.id, width: '100%', height: 352 }, c => {
          if (!live()) return c.destroy();
          c.addListener('ready', () => c.play());
          c.addListener('playback_update', e => { if (!live()) return; const d = e.data; on.playing(!d.isPaused);
            if (d.duration && d.isPaused && was > d.duration - 1500 && s.id.indexOf('track') === 0) { was = 0; on.ended(); } else was = d.position;
            if (d.duration > 0 && d.duration < 31000) on.note('Only a preview: sign in to Spotify in this browser, or play it in the Spotify app on this computer.'); });
          ctl = { play: () => c.resume(), pause: () => c.pause(), restart: () => { c.seek(0); c.resume(); }, vol: () => {}, kill: () => c.destroy() };
        });
      } else if (s.k === 'ap') {
        box.className = 'card'; const f = E('iframe', { src: 'https://embed.music.apple.com' + s.id, title: 'Apple Music player' });
        f.allow = 'autoplay *; encrypted-media *; fullscreen *; clipboard-write'; slot.replaceWith(f); on.playing(true); on.note('Press play on the big screen. Apple Music can’t be started from a phone.');
      }
    } catch (e) { if (live()) on.fail('Couldn’t reach ' + (s.k === 'yt' ? 'YouTube' : 'Spotify') + '. Check the internet connection.'); }
  }
  return { play, clear, cmd: c => { if (ctl && ctl[c]) try { ctl[c](); } catch (e) { /* player not ready yet */ } }, setVol: v => { vol = v; if (ctl) ctl.vol(v); }, get cur() { return cur; } };
}
