// Stremio addon protocol client + local settings storage.
// Protocol: https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/protocol.md

const LS_ADDONS = 'ts.addons';
const LS_SETTINGS = 'ts.settings';
const LS_AUTH = 'ts.auth';
const LS_PROGRESS = 'ts.progress';

export const DEFAULT_ADDONS = [
  'https://v3-cinemeta.strem.io/manifest.json',
  'https://opensubtitles-v3.strem.io/manifest.json',
];

export const DEFAULT_SETTINGS = {
  audioLangs: ['en'],
  subLangs: ['en'],
  subsOnByDefault: false,
  hideTorrents: false,
  hideIncompatible: false, // HEVC / HDR / Dolby Vision hints in stream titles
  relayUrl: '',            // e.g. https://tesla-stremio-relay.x.workers.dev/?token=abc (see relay/README.md)
};

export function relayed(relayUrl, url) {
  const r = new URL(relayUrl);
  r.searchParams.set('url', url);
  return r.toString();
}

const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

export const settings = {
  get() { return { ...DEFAULT_SETTINGS, ...load(LS_SETTINGS, {}) }; },
  set(patch) { save(LS_SETTINGS, { ...this.get(), ...patch }); },
};

export const auth = {
  get() { return load(LS_AUTH, null); },
  set(v) { v ? save(LS_AUTH, v) : localStorage.removeItem(LS_AUTH); },
};

export const progress = {
  all() { return load(LS_PROGRESS, {}); },
  get(videoId) { return this.all()[videoId] || null; },
  set(videoId, entry) {
    const all = this.all();
    all[videoId] = { ...entry, updated: Date.now() };
    // keep the 60 most recent
    const keys = Object.keys(all).sort((a, b) => all[b].updated - all[a].updated);
    for (const k of keys.slice(60)) delete all[k];
    save(LS_PROGRESS, all);
  },
  remove(videoId) { const all = this.all(); delete all[videoId]; save(LS_PROGRESS, all); },
};

// ---------- addons ----------

function baseOf(transportUrl) {
  return transportUrl.replace(/\/manifest\.json(\?.*)?$/, '');
}

export function normalizeManifestUrl(u) {
  u = u.trim();
  if (u.startsWith('stremio://')) u = 'https://' + u.slice('stremio://'.length);
  if (!/manifest\.json(\?.*)?$/.test(u)) u = u.replace(/\/$/, '') + '/manifest.json';
  return u;
}

async function getJson(url, init) {
  const r = await fetch(url, init);
  if (!r.ok) throw new Error(`${r.status} from ${new URL(url).host}`);
  return r.json();
}

let addonCache = null;

export const addons = {
  urls() { return load(LS_ADDONS, DEFAULT_ADDONS); },
  setUrls(list) { save(LS_ADDONS, list); addonCache = null; },
  async add(url) {
    url = normalizeManifestUrl(url);
    const m = await getJson(url); // validate
    if (!m.id || !m.resources) throw new Error('Not a Stremio addon manifest');
    const list = this.urls().filter((u) => u !== url);
    list.push(url);
    this.setUrls(list);
    return m;
  },
  remove(url) { this.setUrls(this.urls().filter((u) => u !== url)); },
  move(url, dir) {
    const list = this.urls();
    const i = list.indexOf(url), j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.setUrls(list);
  },
  async all() {
    if (addonCache) return addonCache;
    const urls = this.urls();
    const res = await Promise.all(urls.map(async (url) => {
      try { return { url, base: baseOf(url), manifest: await getJson(url) }; }
      catch (e) { return { url, base: baseOf(url), error: String(e.message || e) }; }
    }));
    addonCache = res;
    return res;
  },
};

function resourceSupports(manifest, resource, type, id) {
  for (const r of manifest.resources || []) {
    const name = typeof r === 'string' ? r : r.name;
    if (name !== resource) continue;
    const types = (typeof r === 'object' && r.types) || manifest.types || [];
    if (type && !types.includes(type)) continue;
    const prefixes = (typeof r === 'object' && r.idPrefixes) || manifest.idPrefixes;
    if (id && prefixes && prefixes.length && !prefixes.some((p) => id.startsWith(p))) continue;
    return true;
  }
  return false;
}

function resourceUrl(base, resource, type, id, extra) {
  let u = `${base}/${resource}/${type}/${encodeURIComponent(id)}`;
  const e = extra && Object.entries(extra).filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (e && e.length) u += '/' + e.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return u + '.json';
}

export async function homeCatalogs() {
  const out = [];
  for (const a of await addons.all()) {
    if (!a.manifest) continue;
    for (const c of a.manifest.catalogs || []) {
      const required = (c.extra || []).filter((e) => e.isRequired).map((e) => e.name)
        .concat(c.extraRequired || []);
      if (required.length) continue;
      out.push({ addon: a, catalog: c });
    }
  }
  return out;
}

export async function fetchCatalog({ addon, catalog }, extra) {
  const j = await getJson(resourceUrl(addon.base, 'catalog', catalog.type, catalog.id, extra));
  return j.metas || [];
}

export async function search(query) {
  const jobs = [];
  for (const a of await addons.all()) {
    if (!a.manifest) continue;
    for (const c of a.manifest.catalogs || []) {
      const names = (c.extra || []).map((e) => e.name).concat(c.extraSupported || []);
      if (!names.includes('search')) continue;
      jobs.push(fetchCatalog({ addon: a, catalog: c }, { search: query })
        .then((metas) => ({ addon: a, catalog: c, metas }))
        .catch(() => null));
    }
  }
  return (await Promise.all(jobs)).filter((r) => r && r.metas.length);
}

export async function fetchMeta(type, id) {
  for (const a of await addons.all()) {
    if (!a.manifest || !resourceSupports(a.manifest, 'meta', type, id)) continue;
    try {
      const j = await getJson(resourceUrl(a.base, 'meta', type, id));
      if (j.meta) return j.meta;
    } catch { /* try next addon */ }
  }
  return null;
}

// Calls onResult(addon, streams|error) as each addon answers.
export async function fetchStreams(type, id, onResult) {
  const list = (await addons.all()).filter((a) => a.manifest && resourceSupports(a.manifest, 'stream', type, id));
  await Promise.all(list.map(async (a) => {
    try {
      const j = await getJson(resourceUrl(a.base, 'stream', type, id));
      onResult(a, j.streams || []);
    } catch (e) { onResult(a, null, e); }
  }));
  return list.length;
}

export async function fetchSubtitles(type, id, extra) {
  const list = (await addons.all()).filter((a) => a.manifest && resourceSupports(a.manifest, 'subtitles', type, id));
  const res = await Promise.all(list.map((a) => getJson(resourceUrl(a.base, 'subtitles', type, id, extra))
    .then((j) => (j.subtitles || []).map((s) => ({ ...s, addon: a.manifest.name }))).catch(() => [])));
  return res.flat();
}

// ---------- Stremio account (api.strem.io) ----------

const API = 'https://api.strem.io/api/';

async function api(method, body) {
  const j = await getJson(API + method, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (j.error) throw new Error(j.error.message || 'Stremio API error');
  return j.result;
}

export async function stremioLogin(email, password) {
  const r = await api('login', { type: 'Login', email, password, facebook: false });
  auth.set({ authKey: r.authKey, email: r.user?.email || email });
  return r;
}

export async function stremioLogout() {
  const a = auth.get();
  if (a) api('logout', { type: 'Logout', authKey: a.authKey }).catch(() => {});
  auth.set(null);
}

// Replaces the local addon list with the account's installed addons.
export async function importAccountAddons() {
  const a = auth.get();
  if (!a) throw new Error('Not logged in');
  const r = await api('addonCollectionGet', { type: 'AddonCollectionGet', authKey: a.authKey, update: true });
  const urls = (r.addons || []).map((x) => x.transportUrl).filter(Boolean);
  if (!urls.length) throw new Error('No addons found on account');
  addons.setUrls(urls);
  return urls;
}

// ---------- stream helpers ----------

export function classifyStream(s) {
  const text = `${s.name || ''} ${s.title || ''} ${s.description || ''} ${s.behaviorHints?.filename || ''}`;
  const tags = [];
  const res = text.match(/\b(2160p|4k|1080p|720p|480p)\b/i);
  if (res) tags.push(res[1].toLowerCase() === '4k' ? '2160p' : res[1].toLowerCase());
  const hevc = /\b(x265|h\.?265|hevc)\b/i.test(text);
  const hdr = /\b(hdr10\+?|hdr|dv|dovi|dolby ?vision)\b/i.test(text);
  const av1 = /\bav1\b/i.test(text);
  if (hevc) tags.push('HEVC');
  if (av1) tags.push('AV1');
  if (hdr) tags.push('HDR/DV');
  if (/\b(x264|h\.?264|avc)\b/i.test(text)) tags.push('H.264');
  const audio = text.match(/\b(atmos|truehd|dts-?hd|dts|ddp|dd\+|eac3|e-ac-3|ac3|dd5\.1|aac|opus)\b/i);
  if (audio) tags.push(audio[1].toUpperCase());
  const multi = /\bmulti\b|dual audio|\b[A-Z]{2}\/[A-Z]{2}/i.test(text);
  if (multi) tags.push('Multi-audio');
  const size = text.match(/(\d+(?:\.\d+)?)\s?(GB|MB)/i);

  let kind = 'http';
  if (s.url) kind = 'http';
  else if (s.infoHash) kind = 'torrent';
  else if (s.ytId) kind = 'youtube';
  else if (s.externalUrl) kind = 'external';

  // A torrentio-style debrid link is still an http url, which is what we want.
  const risky = hevc || hdr; // may not decode in Tesla Chromium (GUESS, depends on car hardware)
  return { kind, tags, risky, size: size ? `${size[1]} ${size[2].toUpperCase()}` : null };
}
