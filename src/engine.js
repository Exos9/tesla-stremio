// Playback engine.
//
// Strategy, in order:
//  1. "remux": open the stream with Mediabunny over HTTP range requests, copy the
//     video packets as-is into fragmented MP4, and either copy the chosen audio
//     track (if this browser's MSE can play it) or decode it in WASM/WebCodecs and
//     re-encode it to Opus stereo. The fMP4 is fed into a MediaSource.
//     This is what makes audio-language switching and AC3/E-AC3/DTS/TrueHD work.
//  2. "native": if the stream's server blocks cross-origin reads (no CORS), or
//     the container can't be parsed, fall back to <video src=url>. No track
//     switching in that mode.

import {
  Input, ALL_FORMATS, UrlSource, Output, Mp4OutputFormat, StreamTarget,
  Conversion, canEncodeAudio, QUALITY_HIGH,
} from 'mediabunny';
import { registerAc3Decoder } from '@mediabunny/ac3';
import { registerDtsDecoder } from '@mediabunny/dts';
import { registerTrueHdDecoder } from '@mediabunny/truehd';
import { registerAacEncoder } from '@mediabunny/aac-encoder';

let registered = false;
function registerCoders() {
  if (registered) return;
  registered = true;
  registerAc3Decoder();   // AC-3 + E-AC-3
  registerDtsDecoder();
  registerTrueHdDecoder();
}

// Memory budget. The Tesla browser tab gets killed ("Aw, Snap! error code 9") if
// it holds too much, so buffers are capped in bytes, not only in seconds.
const MAX_BYTES_AHEAD = 40 * 1024 * 1024; // roughly how much video to hold ahead of the playhead
const MAX_AHEAD_S = 30;                   // never more than this many seconds ahead
const MIN_AHEAD_S = 6;                    // but always at least this much
const KEEP_BEHIND_S = 8;                  // played video kept for small rewinds, the rest is freed
const MAX_QUEUE_BYTES = 2 * 1024 * 1024;
const COPYABLE_AUDIO = ['aac', 'opus', 'mp3', 'flac', 'ac3', 'eac3'];
const COPYABLE_VIDEO = ['avc', 'hevc', 'vp9', 'av1'];

import { langName, normLang } from './lang.js';
import { relayed } from './addons.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function codecLabel(c) {
  return ({ ac3: 'Dolby Digital', eac3: 'Dolby Digital+', dts: 'DTS', truehd: 'TrueHD',
    aac: 'AAC', opus: 'Opus', mp3: 'MP3', flac: 'FLAC', vorbis: 'Vorbis' })[c] || (c || '?').toUpperCase();
}

function mseSupports(mime) {
  try { return window.MediaSource && MediaSource.isTypeSupported(mime); } catch { return false; }
}

export class Engine {
  constructor(video, { onStatus, onTracks, log } = {}) {
    this.video = video;
    this.onStatus = onStatus || (() => {});
    this.onTracks = onTracks || (() => {});
    this.log = log || ((...a) => console.log('[engine]', ...a));
    this.mode = null;
    this.input = null;
    this.session = null;
    this.audioTracks = [];
    this.videoTrack = null;
    this.duration = 0;
    this.currentAudioId = null;
    this.encodeCodec = null;
    this.meter = new NetMeter();
    this.streamMbps = null;
  }

  async open(url, { headers, preferredLangs = [], startAt = 0, relayUrl = '' } = {}) {
    this.url = url;
    this.onStatus('Opening stream…');
    registerCoders();
    try {
      const requestInit = headers ? { headers } : undefined;
      // Can JS read this link directly? If not (no CORS), go through the relay if one is set.
      let readUrl = url;
      this.viaRelay = false;
      if (!(await canReadCrossOrigin(url, requestInit))) {
        if (!relayUrl) throw new Error('Failed to fetch (no CORS)');
        readUrl = relayed(relayUrl, url);
        this.viaRelay = true;
        this.log('stream blocks CORS, using relay');
      }
      this.input = new Input({
        formats: ALL_FORMATS,
        source: new UrlSource(readUrl, { requestInit, parallelism: 2, maxCacheSize: 16 * 1024 * 1024, fetchFn: meteredFetch(this.meter) }),
      });
      const format = await this.input.getFormat();
      this.videoTrack = await this.input.getPrimaryVideoTrack();
      const audio = await this.input.getAudioTracks();
      this.duration = (await this.input.getDurationFromMetadata().catch(() => null))
        || (await this.input.computeDuration());
      this.log('format', format.name, 'duration', this.duration);
      const size = await this.input.source.getSizeOrNull().catch(() => null);
      const bytesPerSec = size && this.duration ? size / this.duration : 2.5e6;
      this.aheadLimit = Math.max(MIN_AHEAD_S, Math.min(MAX_AHEAD_S, MAX_BYTES_AHEAD / bytesPerSec));
      this.streamMbps = size ? bytesPerSec * 8 / 1e6 : null;
      this.log(`~${(bytesPerSec * 8 / 1e6).toFixed(1)} Mbps, buffering ${this.aheadLimit.toFixed(0)}s ahead`);

      if (!this.videoTrack) throw new Error('No video track found');
      const vcodec = this.videoTrack.codec;
      const vstr = await this.videoTrack.getCodecParameterString();
      this.videoInfo = { codec: vcodec, codecString: vstr,
        width: this.videoTrack.displayWidth, height: this.videoTrack.displayHeight };
      if (!COPYABLE_VIDEO.includes(vcodec) || !mseSupports(`video/mp4; codecs="${vstr}"`)) {
        const err = new Error(`This car's browser can't play ${String(vcodec).toUpperCase()} video (${vstr}). Pick a different stream, ideally x264/AVC.`);
        err.fatal = true;
        throw err;
      }

      this.audioTracks = [];
      for (const t of audio) {
        const codec = t.codec;
        const cstr = await t.getCodecParameterString().catch(() => null);
        const copyOk = COPYABLE_AUDIO.includes(codec) && cstr && mseSupports(`audio/mp4; codecs="${cstr}"`);
        this.audioTracks.push({
          id: t.id, track: t, codec, codecString: cstr, lang: t.languageCode, name: t.name,
          channels: t.numberOfChannels, copyOk,
          label: `${langName(t.languageCode)}${t.name ? ' · ' + t.name : ''} · ${codecLabel(codec)} ${t.numberOfChannels}ch${copyOk ? '' : ' (converted)'}`,
        });
      }

      // pick encoder for tracks that need conversion
      if (await canEncodeAudio('opus').catch(() => false)) this.encodeCodec = 'opus';
      else if (await canEncodeAudio('aac').catch(() => false)) this.encodeCodec = 'aac';
      else { registerAacEncoder(); this.encodeCodec = 'aac'; }
      this.log('audio encoder for conversions:', this.encodeCodec);

      const pick = this.pickAudio(preferredLangs);
      this.mode = 'remux';
      this.onTracks(this.audioTracks, pick?.id ?? null);
      await this.startSession(startAt, pick?.id ?? null);
      return { mode: 'remux' };
    } catch (e) {
      if (e.fatal) throw e;
      this.log('remux path failed, falling back to native playback:', e);
      this.disposeInput();
      this.mode = 'native';
      this.nativeReason = describeError(e);
      this.audioTracks = [];
      this.onTracks([], null);
      this.video.src = url;
      if (startAt) this.video.currentTime = startAt;
      this.video.play().catch(() => {});
      return { mode: 'native', reason: this.nativeReason };
    }
  }

  pickAudio(preferredLangs) {
    for (const pref of preferredLangs) {
      const p = pref.toLowerCase();
      const hit = this.audioTracks.find((t) => normLang(t.lang) === normLang(p));
      if (hit) return hit;
    }
    return this.audioTracks[0] || null;
  }

  async setAudioTrack(id) {
    if (this.mode !== 'remux' || id === this.currentAudioId) return;
    await this.startSession(this.video.currentTime || 0, id);
  }

  async seek(t) {
    t = Math.max(0, Math.min(t, (this.duration || Infinity) - 0.5));
    if (this.mode !== 'remux') { this.video.currentTime = t; return; }
    if (isBuffered(this.video, t)) { this.video.currentTime = t; return; }
    await this.startSession(t, this.currentAudioId);
  }

  async startSession(startTime, audioId) {
    const old = this.session;
    if (old) { old.dead = true; old.conv?.cancel().catch(() => {}); }
    const wasPaused = this.session ? this.video.paused : false;
    const s = { dead: false, conv: null, sb: null, queue: [], queuedBytes: 0, startTime, fragStarts: [] };
    this.session = s;
    this.currentAudioId = audioId;
    this.onStatus(startTime > 0 ? 'Buffering…' : 'Starting…');

    const ms = new MediaSource();
    s.ms = ms;
    const objUrl = URL.createObjectURL(ms);
    if (old?.objUrl) URL.revokeObjectURL(old.objUrl);
    s.objUrl = objUrl;
    this.video.src = objUrl;
    await new Promise((r) => ms.addEventListener('sourceopen', r, { once: true }));
    if (s.dead) return;
    if (this.duration) ms.duration = this.duration;

    const aInfo = this.audioTracks.find((a) => a.id === audioId);
    const audioOpts = !aInfo ? { discard: true }
      : aInfo.copyOk ? {}
      : { codec: this.encodeCodec, numberOfChannels: 2, sampleRate: 48000, quality: QUALITY_HIGH, forceTranscode: true };

    let output;
    const writable = new WritableStream({
      write: async (chunk) => {
        if (s.dead) return;
        if (!s.sb) {
          const mime = await output.getMimeType();
          this.log('MSE mime', mime);
          s.sb = ms.addSourceBuffer(mime);
          s.sb.timestampOffset = startTime;
          s.sb.addEventListener('updateend', () => this.pump(s));
        }
        s.queue.push(chunk.data);
        s.queuedBytes += chunk.data.byteLength;
        this.pump(s);
        // backpressure: don't run too far ahead of the playhead
        while (!s.dead && (s.queuedBytes > MAX_QUEUE_BYTES || this.bufferedAhead() > (this.aheadLimit || MAX_AHEAD_S))) {
          await sleep(250);
        }
      },
    });
    output = new Output({
      format: new Mp4OutputFormat({
        fastStart: 'fragmented', minimumFragmentDuration: 1,
        // fragment starts are video key frames: the only safe points to free buffer up to
        onMoof: (_d, _p, ts) => { s.fragStarts.push(startTime + ts); },
      }),
      target: new StreamTarget(writable),
    });

    const conv = await Conversion.init({
      input: this.input,
      output,
      video: (t) => (t.id === this.videoTrack.id ? {} : { discard: true }),
      audio: (t) => (t.id === audioId ? audioOpts : { discard: true }),
      trim: startTime > 0 ? { start: startTime } : undefined,
      copy: { boundaryPolicy: 'expand' },
      showWarnings: false,
    });
    s.conv = conv;
    if (s.dead) { conv.cancel().catch(() => {}); return; }
    if (!conv.isValid) {
      throw new Error('Cannot build playable stream: ' + conv.discardedTracks.map((d) => d.reason).join(', '));
    }

    let started = false;
    const onFirstData = () => {
      if (started || s.dead) return;
      if (this.video.buffered.length) {
        started = true;
        const b = this.video.buffered;
        let target = startTime;
        if (!isBuffered(this.video, target)) target = b.start(0);
        this.video.currentTime = target;
        this.onStatus(null);
        if (!wasPaused) this.video.play().catch(() => {});
      }
    };
    s.onAppended = onFirstData;

    conv.execute().then(async () => {
      while (!s.dead && (s.queue.length || s.sb?.updating)) await sleep(100);
      if (!s.dead && ms.readyState === 'open') { try { ms.endOfStream(); } catch {} }
    }).catch((e) => {
      if (s.dead) return;
      this.log('conversion error', e);
      this.onStatus('Playback error: ' + describeError(e));
    });
  }

  pump(s) {
    if (s.dead || !s.sb || s.sb.updating || !s.queue.length) return;
    if (s.ms.readyState !== 'open') return;
    // free already-played video first (updateend will call pump again)
    // Cut only at a fragment start (= key frame). Cutting mid-GOP makes MSE also drop
    // the frames up to the next key frame, which can punch a hole at the playhead.
    const b = this.video.buffered;
    if (b.length) {
      const target = this.video.currentTime - KEEP_BEHIND_S;
      let cut = -1;
      while (s.fragStarts.length && s.fragStarts[0] <= target) cut = s.fragStarts.shift();
      if (cut > b.start(0) + 1) { try { s.sb.remove(0, cut); return; } catch {} }
    }
    // concatenate queued writes into one append
    let total = 0;
    for (const q of s.queue) total += q.byteLength;
    const buf = new Uint8Array(total);
    let off = 0;
    for (const q of s.queue) { buf.set(q, off); off += q.byteLength; }
    try {
      s.sb.appendBuffer(buf);
      s.queue = [];
      s.queuedBytes = 0;
      s.sb.addEventListener('updateend', () => s.onAppended?.(), { once: true });
    } catch (e) {
      if (e.name === 'QuotaExceededError') {
        const cut = this.video.currentTime - KEEP_BEHIND_S;
        const start = this.video.buffered.length ? this.video.buffered.start(0) : 0;
        if (cut > start + 1) { try { s.sb.remove(start, cut); } catch {} }
        else setTimeout(() => this.pump(s), 500);
      } else {
        this.log('append error', e);
      }
    }
  }

  bufferedAhead() {
    const v = this.video, t = v.currentTime, b = v.buffered;
    for (let i = 0; i < b.length; i++) if (t >= b.start(i) - 0.5 && t <= b.end(i)) return b.end(i) - t;
    return 0;
  }

  disposeInput() {
    try { this.input?.dispose?.(); } catch {}
    this.input = null;
  }

  destroy() {
    if (this.session) { this.session.dead = true; this.session.conv?.cancel().catch(() => {}); }
    this.session = null;
    this.disposeInput();
    this.video.removeAttribute('src');
    this.video.load();
  }
}

// Measures download speed of the stream reads (rolling ~6 s window).
class NetMeter {
  constructor() { this.samples = []; }
  add(n) { this.samples.push([performance.now(), n]); }
  mbps() {
    const now = performance.now();
    this.samples = this.samples.filter(([t]) => now - t < 6000);
    if (!this.samples.length) return 0;
    const bytes = this.samples.reduce((a, [, n]) => a + n, 0);
    const span = Math.max(1000, now - this.samples[0][0]);
    return (bytes * 8) / (span / 1000) / 1e6;
  }
}

function meteredFetch(meter) {
  return async (input, init) => {
    const r = await fetch(input, init);
    if (!r.body) return r;
    const body = r.body.pipeThrough(new TransformStream({ transform(chunk, ctl) { meter.add(chunk.byteLength); ctl.enqueue(chunk); } }));
    return new Response(body, { status: r.status, statusText: r.statusText, headers: r.headers });
  };
}

async function canReadCrossOrigin(url, requestInit) {
  try {
    const r = await fetch(url, { ...(requestInit || {}), headers: { ...(requestInit?.headers || {}), Range: 'bytes=0-0' } });
    r.body?.cancel().catch(() => {});
    return true;
  } catch { return false; }
}

function isBuffered(video, t) {
  const b = video.buffered;
  for (let i = 0; i < b.length; i++) if (t >= b.start(i) && t < b.end(i) - 0.5) return true;
  return false;
}

function describeError(e) {
  const m = String(e?.message || e);
  if (/no CORS/.test(m)) {
    return 'the stream server does not allow in-browser reading (no CORS headers) and no relay is set up';
  }
  if (/Failed to fetch|NetworkError|CORS|Load failed/i.test(m)) {
    return 'the stream could not be read in the browser (network/CORS error)';
  }
  return m;
}
