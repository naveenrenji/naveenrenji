// Song links, the starter songbook, and the Songs panel used on phones and on the screen.
const S = (id, t, by) => ({ k: 'yt', id, t, by });
// From Starlight Karaoke, which allowed playback on other sites when this was built (24 Dec 2026)
export const BOOK = [S('xyF04rAhHaQ', 'Bohemian Rhapsody', 'Queen'), S('IrMSSbfJpJU', 'Dancing Queen', 'ABBA'), S('9GtmJpcBEew', 'I Wanna Dance With Somebody', 'Whitney Houston'), S('5TqN70ye05A', 'It’s My Life', 'Bon Jovi'), S('IXMLvBAgqiw', 'Zombie', 'The Cranberries'), S('RLdr7NOzwl4', 'Valerie', 'Amy Winehouse'), S('6UglpbkKCN4', 'Can’t Take My Eyes Off You', 'Frankie Valli'), S('n1uJplvI1LE', 'My Way', 'Frank Sinatra'), S('FXCAE-9-I8s', 'Proud Mary', 'Tina Turner'), S('m1oWgK-eEzs', 'You Shook Me All Night Long', 'AC/DC'), S('F3f2Rggn114', 'A Whole New World (duet)', 'Celine Dion & Peabo Bryson'), S('zH6SXO6gijU', 'Murder on the Dancefloor', 'Sophie Ellis-Bextor'), S('WQpY-SAf9hs', 'Whenever, Wherever', 'Shakira'), S('Qq67HuEcX2g', 'Get the Party Started', 'P!nk'), S('5lziTkEVfNE', 'Hot Stuff', 'Donna Summer'), S('IqksU_kP4iA', 'Hit the Road Jack', 'Ray Charles'), S('xvg5jUfJJg8', 'Delilah', 'Tom Jones'), S('4zQCYzvvwuQ', 'Sway', 'Dean Martin'), S('Oqq3O-2paGk', 'Johnny B. Goode', 'Chuck Berry')];

export function parseLink(txt) {
  const m = String(txt).match(/https?:\/\/[^\s]+/); let u;
  try { u = new URL(m ? m[0] : 'https://' + String(txt).trim()); } catch (e) { return null; }
  const h = u.hostname.replace(/^(www|m|music)\./, ''), p = u.pathname; let r;
  if (u.hostname === 'music.apple.com' || u.hostname === 'embed.music.apple.com') {
    const parts = p.split('/').filter(Boolean); if (parts.length < 3 || !/^[\w%.\/-]+$/.test(p)) return null;
    const i = u.searchParams.get('i'), slug = parts.length > 3 ? decodeURIComponent(parts[2]).replace(/-/g, ' ') : 'Apple Music';
    return { k: 'ap', id: p + (i && /^\d+$/.test(i) ? '?i=' + i : ''), t: slug, by: 'Apple Music' };
  }
  if (h === 'youtu.be') r = p.slice(1);
  else if (h === 'youtube.com') r = u.searchParams.get('v') || (p.match(/^\/(?:shorts|embed|live)\/([\w-]+)/) || [])[1];
  if (r && /^[\w-]{11}$/.test(r)) return { k: 'yt', id: r, t: 'YouTube video', by: 'YouTube' };
  if (h === 'open.spotify.com') { r = p.match(/\/(track|album|playlist)\/([A-Za-z0-9]{22})/); if (r) return { k: 'sp', id: r[1] + ':' + r[2], t: 'Spotify ' + r[1], by: 'Spotify' }; }
  return null;
}
export function cleanSong(s) { // never trust what arrives over the wire
  if (!s) return null; const ok = { yt: /^[\w-]{11}$/, sp: /^(track|album|playlist):[A-Za-z0-9]{22}$/, ap: /^\/[\w%.\/-]+(\?i=\d+)?$/, any: /^$/ }[s.k];
  return ok && ok.test(s.id || '') ? { k: s.k, id: s.id || '', t: String(s.t || '').slice(0, 120), by: String(s.by || '').slice(0, 80), who: String(s.who || '').slice(0, 16), blocked: !!s.blocked } : null;
}
// Finds the title, and whether YouTube lets the video play on other sites
async function lookup(s) {
  try {
    if (s.k === 'yt') { const j = await (await fetch('https://noembed.com/embed?url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + s.id))).json();
      if (j.title) { s.t = j.title; s.by = j.author_name || s.by; } else if (/^40[13]/.test(j.error || '')) s.blocked = true; }
    if (s.k === 'sp') { const [a, b] = s.id.split(':'), j = await (await fetch('https://open.spotify.com/oembed?url=' + encodeURIComponent('https://open.spotify.com/' + a + '/' + b))).json(); if (j.title) s.t = j.title; }
  } catch (e) { /* title stays generic */ }
  return s;
}
const E = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props || {}); kids.forEach(k => n.append(k)); return n; };
const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } } };
export { E, store };

export function songsPanel(root, send, say) {
  const now = E('div', { className: 'now' }), title = E('div', { className: 't' }), sub = E('div', { className: 'small' });
  const bPlay = E('button', { type: 'button', onclick: () => send({ t: 'cmd', c: 'toggle' }) }), bRe = E('button', { type: 'button', textContent: 'Restart', onclick: () => send({ t: 'cmd', c: 'restart' }) }), bSkip = E('button', { type: 'button', textContent: 'Skip', onclick: () => send({ t: 'cmd', c: 'skip' }) });
  const vol = E('input', { type: 'range', min: 0, max: 100, value: 70, oninput: () => send({ t: 'cmd', c: 'vol', v: +vol.value }) }); vol.setAttribute('aria-label', 'Music volume');
  now.append(title, sub, E('div', { className: 'tx' }, bPlay, bRe, bSkip), E('div', { className: 'row' }, 'Music', vol));

  const find = E('input', { type: 'text', placeholder: 'Song or artist' }), hits = E('div'); find.setAttribute('aria-label', 'Find a karaoke song');
  const fForm = E('form', {}, find, E('button', { className: 'pri', textContent: 'Search' }));
  const link = E('input', { type: 'text', placeholder: 'Paste a link' }); link.setAttribute('aria-label', 'Paste a song link');
  const lForm = E('form', {}, link, E('button', { className: 'pri', textContent: 'Add' }));
  const qh = E('h2', { textContent: 'Up next' }), qBox = E('div'), book = E('div');
  const add = (s, msg) => { send({ t: 'add', s }); say(msg || 'Added: ' + s.t); };

  function row(s, btns) { return E('div', { className: 'li' }, E('div', {}, E('b', { textContent: s.t }), E('span', { textContent: s.by + (s.who ? ', picked by ' + s.who : '') })), ...btns); }
  function drawBook() { const q = find.value.trim().toLowerCase();
    const l = BOOK.filter(s => !q || (s.t + ' ' + s.by).toLowerCase().indexOf(q) >= 0);
    book.textContent = ''; l.forEach(s => book.append(row(s, [E('button', { type: 'button', textContent: 'Add', onclick: () => add(s) })])));
    if (!l.length) book.append(E('p', { className: 'small', textContent: 'Not in the songbook. Press Search to look on YouTube.' })); }
  find.oninput = drawBook;
  fForm.onsubmit = async e => { e.preventDefault(); const q = find.value.trim(); if (!q) return;
    const key = store.get('mn-key'), url = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q + ' zoom karaoke'); hits.textContent = '';
    if (!key) { const a = E('a', { href: url, target: '_blank', rel: 'noopener', textContent: 'Open YouTube results for “' + q + '”' });
      hits.append(E('p', { style: 'margin-top:12px' }, a), E('p', { className: 'small', textContent: 'Pick a video, tap Share, Copy link, then come back and paste it below.' })); return; }
    try { const j = await (await fetch('https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=8&q=' + encodeURIComponent(q + ' karaoke') + '&key=' + encodeURIComponent(key))).json();
      if (!j.items) throw new Error(j.error && j.error.message || 'no answer');
      const txt = h => new DOMParser().parseFromString(h, 'text/html').documentElement.textContent;
      j.items.forEach(i => { const s = { k: 'yt', id: i.id.videoId, t: txt(i.snippet.title), by: txt(i.snippet.channelTitle) }; hits.append(row(s, [E('button', { type: 'button', className: 'pri', textContent: 'Add', onclick: () => add(s) })])); });
      if (!j.items.length) hits.append(E('p', { className: 'small', textContent: 'YouTube found nothing for that.' }));
    } catch (err) { hits.append(E('p', { className: 'warn', textContent: 'YouTube search failed: ' + err.message })); } };
  lForm.onsubmit = async e => { e.preventDefault(); const s = parseLink(link.value);
    if (!s) return say('That isn’t a YouTube, Spotify or Apple Music link');
    link.value = ''; await lookup(s);
    add(s, s.blocked ? 'Added. This channel only plays on YouTube itself, so the screen will offer to open it there.' : ''); };

  const key = E('input', { type: 'password', placeholder: 'YouTube Data API key', autocomplete: 'off', value: store.get('mn-key') || '', onchange: () => { store.set('mn-key', key.value.trim()); say(key.value.trim() ? 'Search now works inside the app' : 'Key removed'); } }); key.setAttribute('aria-label', 'YouTube API key');
  root.append(now, fForm, hits, lForm, E('p', { className: 'small', style: 'margin-top:8px', textContent: 'YouTube, Spotify or Apple Music links work.' }),
    qh, qBox, E('h2', { textContent: 'Songbook' }), book,
    E('details', {}, E('summary', { textContent: 'More options' }),
      E('button', { type: 'button', style: 'width:100%', textContent: 'Play music from another app', onclick: () => add({ k: 'any', id: '', t: 'Music from another app', by: 'Spotify, Apple Music, anything' }) }),
      E('p', { className: 'small', style: 'margin:8px 0 16px', textContent: 'Start any song on the computer that runs the screen. The mics stay live over it.' }),
      key, E('p', { className: 'small', style: 'margin-top:8px', textContent: 'Optional. A free Google key shows search results here instead of opening YouTube. It is saved only on this device.' })));
  drawBook();
  return st => {
    title.textContent = st.now ? st.now.t : 'Nothing playing'; sub.textContent = st.now ? (st.note || st.now.by) : 'Pick a song below';
    bPlay.textContent = st.playing ? 'Pause' : 'Play'; [bPlay, bRe].forEach(b => b.disabled = !st.now || st.now.k === 'any' || st.now.k === 'ap'); bSkip.disabled = !st.now;
    if (document.activeElement !== vol) vol.value = st.vol;
    qBox.textContent = ''; if (!st.queue.length) qBox.append(E('p', { className: 'small', textContent: 'Empty. Songs you add line up here.' }));
    st.queue.forEach((s, i) => qBox.append(row(s, [i ? E('button', { type: 'button', textContent: 'Next', onclick: () => send({ t: 'cmd', c: 'top', q: s.q }) }) : '', E('button', { type: 'button', textContent: 'Remove', onclick: () => send({ t: 'cmd', c: 'rm', q: s.q }) })])));
  };
}
