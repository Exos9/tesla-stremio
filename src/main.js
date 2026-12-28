import './styles.css';
import {
  addons, settings, auth, progress, homeCatalogs, fetchCatalog, search, fetchMeta,
  fetchStreams, fetchSubtitles, stremioLogin, stremioLogout, importAccountAddons, classifyStream, relayed,
} from './addons.js';
import { langName, normLang } from './lang.js';
import { loadSubtitle } from './subs.js';
import { icon, plainText } from './icons.js';
import { runDiagnostics, testStreamUrl } from './diagnostics.js';

// ---------- tiny DOM helper ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const app = document.getElementById('app');
const fmtTime = (s) => {
  if (!isFinite(s)) return '--:--';
  s = Math.floor(s);
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return (hh ? hh + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0');
};
const go = (hash) => { location.hash = hash; };
const toast = (msg) => {
  const t = h('div', { class: 'toast' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 4000);
};

// ---------- layout ----------
function shell(active, ...content) {
  const nav = h('nav', { class: 'topnav' },
    h('div', { class: 'brand' }, 'Tesla', h('b', {}, 'Stremio')),
    navBtn('Home', '#/', active === 'home'),
    navBtn('Search', '#/search', active === 'search'),
    navBtn('Settings', '#/settings', active === 'settings'),
  );
  return [nav, h('main', { class: 'content' }, ...content)];
}
function navBtn(label, hash, on) {
  return h('button', { class: 'navbtn' + (on ? ' on' : ''), onclick: () => go(hash) }, label);
}

function posterCard(meta, onclick, sub) {
  return h('button', { class: 'card', onclick },
    meta.poster ? h('img', { src: meta.poster, loading: 'lazy', alt: '' }) : h('div', { class: 'noposter' }, meta.name),
    h('div', { class: 'cardtitle' }, meta.name),
    sub ? h('div', { class: 'cardsub' }, sub) : null,
  );
}
const openMeta = (m) => go(`#/detail/${m.type}/${encodeURIComponent(m.id || m.imdb_id)}`);

// ---------- views ----------
async function viewHome() {
  const rows = h('div', {});
  app.replaceChildren(...shell('home', rows));

  const cont = Object.entries(progress.all())
    .sort((a, b) => b[1].updated - a[1].updated)
    .filter(([, p]) => p.duration && p.position / p.duration < 0.95);
  if (cont.length) {
    rows.append(h('section', { class: 'row' }, h('h2', {}, 'Continue watching'),
      h('div', { class: 'scroller' }, cont.map(([vid, p]) => posterCard(
        { name: p.title, poster: p.poster },
        () => go(`#/streams/${p.type}/${encodeURIComponent(vid)}`),
        `${fmtTime(p.position)} / ${fmtTime(p.duration)}`,
      )))));
  }

  let cats;
  try { cats = await homeCatalogs(); } catch (e) { rows.append(h('p', { class: 'err' }, String(e))); return; }
  const broken = (await addons.all()).filter((a) => a.error);
  for (const b of broken) rows.append(h('p', { class: 'err' }, `Addon failed to load: ${b.url} (${b.error})`));
  if (!cats.length) rows.append(h('p', {}, 'No catalogs. Add addons in Settings.'));
  for (const c of cats) {
    const scroller = h('div', { class: 'scroller' }, h('div', { class: 'loading' }, 'Loading…'));
    rows.append(h('section', { class: 'row' },
      h('h2', {}, `${c.catalog.name || c.catalog.id} `, h('small', {}, `${c.catalog.type} · ${c.addon.manifest.name}`)),
      scroller));
    fetchCatalog(c).then((metas) => {
      scroller.replaceChildren(...metas.slice(0, 40).map((m) => posterCard(m, () => openMeta(m))));
      if (!metas.length) scroller.closest('section').remove();
    }).catch((e) => scroller.replaceChildren(h('div', { class: 'err' }, String(e.message || e))));
  }
}

async function viewSearch(q) {
  const input = h('input', { class: 'bigin', type: 'search', placeholder: 'Search movies & series', value: q || '' });
  const form = h('form', { class: 'searchbar', onsubmit: (e) => { e.preventDefault(); go('#/search?q=' + encodeURIComponent(input.value)); } },
    input, h('button', { class: 'btn primary' }, 'Search'));
  const results = h('div', {});
  app.replaceChildren(...shell('search', form, results));
  if (!q) { input.focus(); return; }
  results.append(h('div', { class: 'loading' }, 'Searching…'));
  const res = await search(q);
  results.replaceChildren();
  if (!res.length) results.append(h('p', {}, 'Nothing found.'));
  for (const r of res) {
    results.append(h('section', { class: 'row' },
      h('h2', {}, `${r.catalog.name || r.catalog.id} `, h('small', {}, r.catalog.type)),
      h('div', { class: 'grid' }, r.metas.map((m) => posterCard(m, () => openMeta(m))))));
  }
}

async function viewDetail(type, id) {
  app.replaceChildren(...shell('', h('div', { class: 'loading' }, 'Loading…')));
  const meta = await fetchMeta(type, id);
  if (!meta) { app.replaceChildren(...shell('', h('p', { class: 'err' }, 'No addon could describe this title.'))); return; }
  sessionStorage.setItem('ts.meta', JSON.stringify({ id: meta.id, type, name: meta.name, poster: meta.poster, videos: meta.videos?.map((v) => ({ id: v.id, season: v.season, episode: v.episode ?? v.number, title: v.title || v.name })) }));

  const info = h('div', { class: 'detail' },
    meta.background ? h('div', { class: 'bg', style: { backgroundImage: `url("${meta.background}")` } }) : null,
    h('div', { class: 'detailinner' },
      meta.poster ? h('img', { class: 'dposter', src: meta.poster, alt: '' }) : null,
      h('div', { class: 'dtext' },
        h('h1', {}, meta.name),
        h('div', { class: 'dsub' }, [meta.releaseInfo || meta.year, meta.runtime, meta.imdbRating && `IMDb ${meta.imdbRating}`, (meta.genres || meta.genre || []).slice(0, 3).join(', ')].filter(Boolean).join(' · ')),
        h('p', { class: 'ddesc' }, meta.description || ''),
        type !== 'series' || !meta.videos?.length
          ? h('button', { class: 'btn primary big', onclick: () => go(`#/streams/${type}/${encodeURIComponent(meta.id)}`) }, icon('play', 30), ' Find streams')
          : null,
      )));
  const parts = [info];

  if (meta.videos?.length && type === 'series') {
    const seasons = [...new Set(meta.videos.map((v) => v.season ?? 0))].sort((a, b) => (a || 99) - (b || 99));
    let current = Number(sessionStorage.getItem('ts.season.' + meta.id)) || seasons.find((s) => s > 0) || seasons[0];
    const tabs = h('div', { class: 'tabs' });
    const list = h('div', { class: 'episodes' });
    const render = () => {
      tabs.replaceChildren(...seasons.map((s) => h('button', { class: 'tab' + (s === current ? ' on' : ''), onclick: () => { current = s; sessionStorage.setItem('ts.season.' + meta.id, s); render(); } }, s === 0 ? 'Specials' : `Season ${s}`)));
      list.replaceChildren(...meta.videos.filter((v) => (v.season ?? 0) === current)
        .sort((a, b) => (a.episode ?? a.number) - (b.episode ?? b.number))
        .map((v) => {
          const p = progress.get(v.id);
          return h('button', { class: 'episode', onclick: () => go(`#/streams/series/${encodeURIComponent(v.id)}`) },
            v.thumbnail ? h('img', { src: v.thumbnail, loading: 'lazy', alt: '' }) : h('div', { class: 'nothumb' }),
            h('div', {},
              h('div', { class: 'eptitle' }, `${v.episode ?? v.number}. ${v.title || v.name || 'Episode'}`),
              h('div', { class: 'epsub' }, v.released ? new Date(v.released).toLocaleDateString() : ''),
              p && p.duration ? h('div', { class: 'epbar' }, h('i', { style: { width: `${Math.min(100, 100 * p.position / p.duration)}%` } })) : null));
        }));
    };
    render();
    parts.push(tabs, list);
  }
  app.replaceChildren(...shell('', ...parts));
}

async function viewStreams(type, id) {
  const st = settings.get();
  const metaInfo = JSON.parse(sessionStorage.getItem('ts.meta') || 'null');
  const ep = metaInfo?.videos?.find((v) => v.id === id);
  const resume = progress.get(id);
  const sameTitle = metaInfo && (id === metaInfo.id || id.startsWith(metaInfo.id + ':'));
  const title = ep ? `${metaInfo.name} S${ep.season}E${ep.episode}${ep.title ? ' · ' + ep.title : ''}`
    : sameTitle ? metaInfo.name : (resume?.title || id);

  const filters = h('div', { class: 'filters' },
    toggle('Hide torrents (need a streaming server)', st.hideTorrents, (v) => { settings.set({ hideTorrents: v }); viewStreams(type, id); }),
    toggle('Hide HEVC/HDR/DV (may not play on car)', st.hideIncompatible, (v) => { settings.set({ hideIncompatible: v }); viewStreams(type, id); }),
  );
  const list = h('div', { class: 'streams' });
  const status = h('div', { class: 'loading' }, 'Asking addons for streams…');
  app.replaceChildren(...shell('', h('h1', {}, title),
    resume ? h('p', { class: 'hint' }, `Last stream will resume at ${fmtTime(resume.position)}.`,
      resume.stream ? h('button', { class: 'btn primary', style: { marginLeft: '16px' }, onclick: () => play(resume.stream, type, id, title) }, 'Resume') : null) : null,
    filters, status, list));

  let got = 0;
  const n = await fetchStreams(type, id, (addon, streams, err) => {
    const group = h('section', { class: 'sgroup' }, h('h2', {}, addon.manifest.name));
    if (err) { group.append(h('p', { class: 'err' }, String(err.message || err))); list.append(group); return; }
    let shown = 0;
    for (const s of streams) {
      const c = classifyStream(s);
      if (st.hideTorrents && c.kind === 'torrent') continue;
      if (st.hideIncompatible && c.risky) continue;
      const playable = c.kind === 'http';
      shown++;
      got++;
      group.append(h('button', { class: 'stream' + (playable ? '' : ' disabled') + (c.risky ? ' risky' : ''), onclick: () => {
        if (playable) play(s, type, id, title);
        else if (c.kind === 'external') window.open(s.externalUrl, '_blank');
        else toast(c.kind === 'torrent' ? 'Torrent streams need a streaming server. Use a debrid-enabled addon (e.g. Torrentio + Real-Debrid) to get direct links.' : 'Not supported yet');
      } },
        h('div', { class: 'sname' }, plainText(s.name || addon.manifest.name).replace(/\n/g, ' ')),
        h('div', { class: 'stitle' }, plainText(s.title || s.description || '').split('\n').map((l) => h('div', {}, l))),
        h('div', { class: 'tags' }, c.tags.map((t) => h('span', { class: 'tag' + (['HEVC', 'HDR/DV', 'AV1'].includes(t) ? ' warn' : '') }, t)),
          c.kind === 'torrent' ? h('span', { class: 'tag bad' }, 'Torrent') : null,
          c.size ? h('span', { class: 'tag' }, c.size) : null)));
    }
    if (shown) list.append(group);
  });
  status.textContent = n ? (got ? '' : 'No playable streams found with current filters.') : 'No installed addon provides streams for this. Add one in Settings (e.g. Torrentio configured with your debrid service).';
  if (!status.textContent) status.remove();
}

function toggle(label, on, onchange) {
  return h('label', { class: 'toggle' },
    h('input', { type: 'checkbox', checked: on, onchange: (e) => onchange(e.target.checked) }),
    h('span', {}, label));
}

function play(stream, type, id, title) {
  const metaInfo = JSON.parse(sessionStorage.getItem('ts.meta') || 'null');
  sessionStorage.setItem('ts.current', JSON.stringify({ stream, type, id, title, poster: metaInfo?.poster }));
  go('#/play');
}

// ---------- player ----------
let activeEngine = null;

async function viewPlayer() {
  const cur = JSON.parse(sessionStorage.getItem('ts.current') || 'null');
  if (!cur) { go('#/'); return; }
  const st = settings.get();
  const video = h('video', { playsinline: true });
  const statusEl = h('div', { class: 'pstatus' }, 'Opening…');
  const banner = h('div', { class: 'pbanner hidden' });
  const titleEl = h('div', { class: 'ptitle' }, cur.title);
  const timeEl = h('div', { class: 'ptime' }, '0:00 / --:--');
  const seek = h('input', { class: 'pseek', type: 'range', min: 0, max: 1000, value: 0 });
  const bufBar = h('div', { class: 'pbuf' });
  const playBtn = h('button', { class: 'pbtn big' }, icon('pause', 36));
  const audioBtn = h('button', { class: 'pbtn' }, 'Audio');
  const subsBtn = h('button', { class: 'pbtn' }, 'Subtitles');
  const modeEl = h('span', { class: 'pmode' });
  const menu = h('div', { class: 'pmenu hidden' });
  const backBtn = h('button', { class: 'pbtn', onclick: () => history.back() }, icon('chevronLeft', 28), ' Back');

  const controls = h('div', { class: 'pcontrols' },
    h('div', { class: 'ptop' }, backBtn, titleEl, modeEl),
    h('div', { class: 'pbottom' },
      h('div', { class: 'pseekwrap' }, bufBar, seek),
      h('div', { class: 'prow' },
        h('button', { class: 'pbtn', onclick: () => engine.seek(video.currentTime - 10) }, icon('back10', 32), '10'),
        playBtn,
        h('button', { class: 'pbtn', onclick: () => engine.seek(video.currentTime + 30) }, '30', icon('fwd30', 32)),
        timeEl,
        h('div', { class: 'spacer' }),
        audioBtn, subsBtn,
        h('button', { class: 'pbtn', onclick: () => { document.fullscreenElement ? document.exitFullscreen() : player.requestFullscreen?.().catch(() => {}); } }, icon('fullscreen', 32)))));
  const netEl = h('div', { class: 'pnet hidden' });
  const player = h('div', { class: 'player' }, video, statusEl, netEl, banner, controls, menu);
  app.replaceChildren(player);

  // auto-hide controls
  let hideTimer;
  const poke = () => {
    player.classList.remove('idle');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (!video.paused && menu.classList.contains('hidden')) player.classList.add('idle'); }, 4000);
  };
  let wasIdle = false;
  player.addEventListener('pointerdown', () => { wasIdle = player.classList.contains('idle'); poke(); });
  poke();
  // tap on the picture toggles the controls; play/pause lives on its button
  video.addEventListener('click', () => {
    if (!wasIdle && !video.paused && menu.classList.contains('hidden')) { clearTimeout(hideTimer); player.classList.add('idle'); }
  });

  let audioTracks = [], audioSel = null;
  const { Engine } = await import('./engine.js');
  const engine = new Engine(video, {
    onStatus: (m) => { statusEl.textContent = m || ''; statusEl.classList.toggle('hidden', !m); },
    onTracks: (tracks, sel) => { audioTracks = tracks; audioSel = sel; },
  });
  activeEngine = engine;
  // while loading/buffering, show network speed vs. what the stream needs
  const netTimer = setInterval(() => {
    if (!document.body.contains(player)) { clearInterval(netTimer); return; }
    const show = !statusEl.classList.contains('hidden') && !statusEl.classList.contains('error') && engine.mode !== 'native';
    netEl.classList.toggle('hidden', !show);
    if (!show) return;
    const net = engine.meter.mbps(), need = engine.streamMbps;
    netEl.textContent = `Network ${net.toFixed(1)} Mbps` + (need ? ` · this stream needs about ${need.toFixed(1)} Mbps` : '')
      + (need && net > 0.2 && net < need ? '. Too slow for this stream: pick a smaller file (1080p WEB-DL instead of remux/4K).' : '');
  }, 1000);

  const resume = progress.get(cur.id);
  const startAt = resume && resume.stream?.url === cur.stream.url && resume.position < resume.duration - 30 ? resume.position : 0;
  const headers = cur.stream.behaviorHints?.proxyHeaders?.request;

  engine.open(cur.stream.url, { headers, preferredLangs: st.audioLangs, startAt, relayUrl: st.relayUrl }).then((r) => {
    if (r.mode === 'native') {
      modeEl.textContent = 'Direct';
      banner.textContent = `Playing directly because ${r.reason}. Audio switching and AC3/DTS conversion are unavailable for this stream.`;
      banner.classList.remove('hidden');
      setTimeout(() => banner.classList.add('hidden'), 10000);
      statusEl.classList.add('hidden');
    } else {
      const a = audioTracks.find((t) => t.id === audioSel);
      modeEl.textContent = (a && !a.copyOk ? 'In-browser audio conversion' : 'In-browser remux') + (engine.viaRelay ? ' · via relay' : '');
    }
  }).catch((e) => {
    statusEl.textContent = e.message || String(e);
    statusEl.classList.remove('hidden');
    statusEl.classList.add('error');
  });

  // controls wiring
  playBtn.onclick = () => (video.paused ? video.play() : video.pause());
  video.addEventListener('play', () => { playBtn.replaceChildren(icon('pause', 36)); poke(); });
  video.addEventListener('pause', () => { playBtn.replaceChildren(icon('play', 36)); player.classList.remove('idle'); });
  video.addEventListener('waiting', () => { if (statusEl.classList.contains('hidden')) { statusEl.textContent = 'Buffering…'; statusEl.classList.remove('hidden'); } });
  video.addEventListener('playing', () => { if (!statusEl.classList.contains('error')) statusEl.classList.add('hidden'); });
  let seeking = false;
  seek.addEventListener('input', () => { seeking = true; const d = engine.duration || video.duration; timeEl.textContent = `${fmtTime(seek.value / 1000 * d)} / ${fmtTime(d)}`; });
  seek.addEventListener('change', () => { seeking = false; const d = engine.duration || video.duration; engine.seek(seek.value / 1000 * d); });

  let lastSave = 0;
  video.addEventListener('timeupdate', () => {
    const d = engine.duration || video.duration;
    if (!seeking) {
      seek.value = d ? (video.currentTime / d) * 1000 : 0;
      timeEl.textContent = `${fmtTime(video.currentTime)} / ${fmtTime(d)}`;
    }
    const b = video.buffered;
    if (d && b.length) {
      let end = 0;
      for (let i = 0; i < b.length; i++) if (video.currentTime >= b.start(i) - 1) end = b.end(i);
      bufBar.style.width = `${(end / d) * 100}%`;
    }
    if (Date.now() - lastSave > 5000 && video.currentTime > 5 && d) {
      lastSave = Date.now();
      progress.set(cur.id, { position: video.currentTime, duration: d, title: cur.title, poster: cur.poster, type: cur.type, stream: cur.stream });
    }
  });

  const showMenu = (title, items) => {
    menu.replaceChildren(h('div', { class: 'mtitle' }, title,
      h('button', { class: 'pbtn', onclick: () => menu.classList.add('hidden') }, icon('close', 28))),
    h('div', { class: 'mitems' }, items));
    menu.classList.remove('hidden');
    player.classList.remove('idle');
  };

  audioBtn.onclick = () => {
    if (engine.mode !== 'remux') {
      showMenu('Audio', [h('p', { class: 'hint' }, engine.mode === 'native'
        ? 'This stream is playing directly, so only its default audio track is available.'
        : 'Still loading…')]);
      return;
    }
    showMenu('Audio', audioTracks.map((t) => h('button', { class: 'mitem' + (t.id === engine.currentAudioId ? ' on' : ''), onclick: async () => {
      menu.classList.add('hidden');
      audioSel = t.id;
      modeEl.textContent = (t.copyOk ? 'In-browser remux' : 'In-browser audio conversion') + (engine.viaRelay ? ' · via relay' : '');
      await engine.setAudioTrack(t.id);
    } }, t.label)));
  };

  // subtitles from addons
  let subs = null, subTrackEl = null, subSel = null;
  const subsPromise = fetchSubtitles(cur.type, cur.id, cur.stream.behaviorHints?.filename ? { filename: cur.stream.behaviorHints.filename } : undefined)
    .then((list) => (subs = list)).catch(() => (subs = []));
  const setSub = async (s) => {
    subSel = s?.id ?? null;
    if (subTrackEl) { subTrackEl.remove(); subTrackEl = null; }
    if (!s) return;
    try {
      const url = await loadSubtitle(s.url);
      subTrackEl = h('track', { kind: 'subtitles', src: url, srclang: normLang(s.lang), label: langName(normLang(s.lang)), default: true });
      video.append(subTrackEl);
      subTrackEl.track.mode = 'showing';
    } catch (e) { toast(String(e.message || e)); }
  };
  if (st.subsOnByDefault) {
    subsPromise.then(() => {
      for (const l of st.subLangs) {
        const s = subs.find((x) => normLang(x.lang) === normLang(l));
        if (s) { setSub(s); break; }
      }
    });
  }
  subsBtn.onclick = async () => {
    if (!subs) { showMenu('Subtitles', [h('p', { class: 'hint' }, 'Loading…')]); await subsPromise; }
    const prefs = st.subLangs.map(normLang);
    const sorted = [...subs].sort((a, b) => {
      const ia = prefs.indexOf(normLang(a.lang)), ib = prefs.indexOf(normLang(b.lang));
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    showMenu('Subtitles', [
      h('button', { class: 'mitem' + (subSel === null ? ' on' : ''), onclick: () => { menu.classList.add('hidden'); setSub(null); } }, 'Off'),
      ...sorted.slice(0, 60).map((s) => h('button', { class: 'mitem' + (s.id === subSel ? ' on' : ''), onclick: () => { menu.classList.add('hidden'); setSub(s); } },
        `${langName(normLang(s.lang))} · ${s.addon}`)),
    ]);
  };
}

// ---------- settings ----------
async function viewSettings() {
  const st = settings.get();
  const a = auth.get();
  const accountBox = h('section', { class: 'panel' }, h('h2', {}, 'Stremio account'));
  if (a) {
    accountBox.append(
      h('p', {}, `Signed in as ${a.email}`),
      h('div', { class: 'btnrow' },
        h('button', { class: 'btn primary', onclick: async () => {
          try { const urls = await importAccountAddons(); toast(`Imported ${urls.length} addons`); viewSettings(); } catch (e) { toast(e.message); }
        } }, 'Import my addons'),
        h('button', { class: 'btn', onclick: async () => { await stremioLogout(); viewSettings(); } }, 'Sign out')));
  } else {
    const email = h('input', { class: 'bigin', type: 'email', placeholder: 'Email', autocomplete: 'username' });
    const pw = h('input', { class: 'bigin', type: 'password', placeholder: 'Password', autocomplete: 'current-password' });
    accountBox.append(
      h('p', { class: 'hint' }, 'Optional. Signs in to api.strem.io directly from this browser to copy your installed addons (and their debrid config). Your password is not stored, only the session key.'),
      h('form', { class: 'stack', onsubmit: async (e) => {
        e.preventDefault();
        try { await stremioLogin(email.value, pw.value); const urls = await importAccountAddons(); toast(`Signed in, imported ${urls.length} addons`); viewSettings(); }
        catch (err) { toast(err.message); }
      } }, email, pw, h('button', { class: 'btn primary' }, 'Sign in & import addons')));
  }

  const addonList = h('div', { class: 'addonlist' }, h('div', { class: 'loading' }, 'Loading…'));
  const addUrl = h('input', { class: 'bigin', placeholder: 'https://…/manifest.json' });
  const addonBox = h('section', { class: 'panel' }, h('h2', {}, 'Addons'), addonList,
    h('form', { class: 'searchbar', onsubmit: async (e) => {
      e.preventDefault();
      try { const m = await addons.add(addUrl.value); toast(`Added ${m.name}`); viewSettings(); } catch (err) { toast(err.message); }
    } }, addUrl, h('button', { class: 'btn primary' }, 'Add')),
    h('p', { class: 'hint' }, 'Tip: configure Torrentio (or similar) with your debrid service on your phone, copy the manifest URL, and paste it here. Torrent-only streams cannot play without a streaming server.'));

  const langIn = h('input', { class: 'bigin', value: st.audioLangs.join(', ') });
  const subIn = h('input', { class: 'bigin', value: st.subLangs.join(', ') });
  const prefBox = h('section', { class: 'panel' }, h('h2', {}, 'Playback'),
    h('label', { class: 'field' }, 'Preferred audio languages (ISO codes, in order)', langIn),
    h('label', { class: 'field' }, 'Preferred subtitle languages', subIn),
    toggle('Turn on subtitles automatically', st.subsOnByDefault, (v) => settings.set({ subsOnByDefault: v })),
    h('button', { class: 'btn primary', onclick: () => {
      const split = (s) => s.split(/[,\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
      settings.set({ audioLangs: split(langIn.value), subLangs: split(subIn.value) });
      toast('Saved');
    } }, 'Save'));

  const relayIn = h('input', { class: 'bigin', value: st.relayUrl, placeholder: 'https://tesla-stremio-relay.you.workers.dev/?token=…' });
  const relayOut = h('p', { class: 'hint' });
  const relayBox = h('section', { class: 'panel' }, h('h2', {}, 'Stream relay (optional)'),
    h('p', { class: 'hint' }, 'Debrid links often block in-browser reading (no CORS), which leaves AC3/DTS streams silent and audio switching off. A small relay you deploy for free on Cloudflare fixes that. It is only used for links that need it. Setup: relay/README.md in the repo.'),
    relayIn,
    h('div', { class: 'btnrow', style: { marginTop: '12px' } },
      h('button', { class: 'btn primary', onclick: () => { settings.set({ relayUrl: relayIn.value.trim() }); toast('Saved'); } }, 'Save'),
      h('button', { class: 'btn', onclick: async () => {
        relayOut.textContent = 'Testing…';
        try {
          const u = new URL(relayIn.value.trim()); u.searchParams.set('ping', '1');
          const r = await fetch(u); relayOut.textContent = r.ok ? 'Relay works.' : `Relay answered ${r.status}: ${await r.text()}`;
        } catch (e) { relayOut.textContent = 'Could not reach relay: ' + e.message; }
      } }, 'Test relay')),
    relayOut);

  const diagBox = h('section', { class: 'panel' }, h('h2', {}, 'Diagnostics'),
    h('p', { class: 'hint' }, 'Run this in the car to see which codecs its browser supports, and to test if a stream link allows in-browser playback.'),
    h('button', { class: 'btn', onclick: () => go('#/diag') }, 'Open diagnostics'));

  app.replaceChildren(...shell('settings', accountBox, addonBox, prefBox, relayBox, diagBox));

  const all = await addons.all();
  addonList.replaceChildren(...all.map((ad) => h('div', { class: 'addon' },
    ad.manifest?.logo ? h('img', { src: ad.manifest.logo, alt: '' }) : h('div', { class: 'nologo' }),
    h('div', { class: 'aname' }, ad.manifest?.name || ad.url, h('small', {}, ad.error ? `Error: ${ad.error}` : (ad.manifest.resources || []).map((r) => r.name || r).join(', '))),
    h('button', { class: 'btn small', onclick: () => { addons.move(ad.url, -1); viewSettings(); } }, icon('up', 26)),
    h('button', { class: 'btn small', onclick: () => { addons.move(ad.url, 1); viewSettings(); } }, icon('down', 26)),
    h('button', { class: 'btn small danger', onclick: () => { addons.remove(ad.url); viewSettings(); } }, 'Remove'))));
}

async function viewDiag() {
  const out = h('pre', { class: 'diag' }, 'Running…');
  const urlIn = h('input', { class: 'bigin', placeholder: 'Paste a stream URL to test' });
  const testOut = h('pre', { class: 'diag' });
  app.replaceChildren(...shell('settings', h('h1', {}, 'Diagnostics'), out,
    h('h2', {}, 'Test a stream link'),
    h('form', { class: 'searchbar', onsubmit: async (e) => { e.preventDefault(); testOut.textContent = 'Testing…'; testOut.textContent = await testStreamUrl(urlIn.value.trim());
      const relay = settings.get().relayUrl;
      if (relay) testOut.textContent += '\n\n--- Through your relay ---\n' + await testStreamUrl(relayed(relay, urlIn.value.trim()));
    } },
      urlIn, h('button', { class: 'btn primary' }, 'Test')),
    testOut));
  out.textContent = await runDiagnostics();
}

// ---------- router ----------
async function route() {
  if (activeEngine) { activeEngine.destroy(); activeEngine = null; }
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  window.scrollTo(0, 0);
  const hash = location.hash.slice(1) || '/';
  const [path, qs] = hash.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const q = new URLSearchParams(qs || '');
  try {
    if (!parts.length) return await viewHome();
    switch (parts[0]) {
      case 'search': return await viewSearch(q.get('q'));
      case 'detail': return await viewDetail(parts[1], parts[2]);
      case 'streams': return await viewStreams(parts[1], parts[2]);
      case 'play': return await viewPlayer();
      case 'settings': return await viewSettings();
      case 'diag': return await viewDiag();
      default: return await viewHome();
    }
  } catch (e) {
    console.error(e);
    app.append(h('p', { class: 'err' }, String(e.message || e)));
  }
}
window.addEventListener('hashchange', route);
route();
