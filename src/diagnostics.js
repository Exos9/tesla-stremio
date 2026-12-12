// Capability report, meant to be run inside the car's browser.

const VIDEO = {
  'H.264 High (avc1.640028)': 'video/mp4; codecs="avc1.640028"',
  'H.264 High 5.1 (avc1.640033)': 'video/mp4; codecs="avc1.640033"',
  'HEVC Main (hvc1.1.6.L120.90)': 'video/mp4; codecs="hvc1.1.6.L120.90"',
  'HEVC Main10 (hvc1.2.4.L150.90)': 'video/mp4; codecs="hvc1.2.4.L150.90"',
  'VP9 (vp09.00.40.08)': 'video/mp4; codecs="vp09.00.40.08"',
  'AV1 Main 8-bit (av01.0.08M.08)': 'video/mp4; codecs="av01.0.08M.08"',
  'AV1 Main 10-bit (av01.0.12M.10)': 'video/mp4; codecs="av01.0.12M.10"',
  'Dolby Vision (dvh1.05.06)': 'video/mp4; codecs="dvh1.05.06"',
};
const AUDIO = {
  'AAC-LC': 'audio/mp4; codecs="mp4a.40.2"',
  'Opus': 'audio/mp4; codecs="opus"',
  'MP3': 'audio/mp4; codecs="mp3"',
  'FLAC': 'audio/mp4; codecs="flac"',
  'AC-3 (Dolby Digital)': 'audio/mp4; codecs="ac-3"',
  'E-AC-3 (Dolby Digital+)': 'audio/mp4; codecs="ec-3"',
  'DTS': 'audio/mp4; codecs="dtsc"',
};

export async function runDiagnostics() {
  const L = [];
  const yes = (b) => (b ? 'yes' : 'NO');
  L.push(`User agent: ${navigator.userAgent}`);
  L.push(`Screen: ${screen.width}x${screen.height} @${devicePixelRatio}x, viewport ${innerWidth}x${innerHeight}`);
  L.push(`MediaSource: ${yes(!!window.MediaSource)}   WebCodecs: ${yes(!!window.VideoDecoder)}   WebAssembly: ${yes(!!window.WebAssembly)}   Workers: ${yes(!!window.Worker)}`);
  L.push(`Hardware threads: ${navigator.hardwareConcurrency}   Memory (GB, approx): ${navigator.deviceMemory ?? '?'}`);
  L.push('');
  L.push('MSE video (fMP4):');
  for (const [k, v] of Object.entries(VIDEO)) L.push(`  ${yes(MediaSource.isTypeSupported(v)).padEnd(4)} ${k}`);
  L.push('MSE audio (fMP4):');
  for (const [k, v] of Object.entries(AUDIO)) L.push(`  ${yes(MediaSource.isTypeSupported(v)).padEnd(4)} ${k}`);

  const v = document.createElement('video');
  L.push('Native <video> canPlayType:');
  for (const t of ['video/x-matroska', 'video/webm', 'video/mp4; codecs="avc1.640028, ac-3"', 'video/mp4; codecs="avc1.640028, ec-3"'])
    L.push(`  ${(v.canPlayType(t) || 'no').padEnd(8)} ${t}`);
  L.push(`Native multi-audio API (video.audioTracks): ${yes('audioTracks' in v)}`);

  if (window.AudioEncoder) {
    L.push('WebCodecs AudioEncoder (used to convert AC3/DTS):');
    for (const [name, codec] of [['Opus', 'opus'], ['AAC', 'mp4a.40.2']]) {
      try {
        const r = await AudioEncoder.isConfigSupported({ codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 });
        L.push(`  ${yes(r.supported).padEnd(4)} ${name}`);
      } catch (e) { L.push(`  NO   ${name} (${e.message})`); }
    }
  }
  if (window.AudioDecoder) {
    L.push('WebCodecs AudioDecoder (native, before WASM fallback):');
    for (const [name, codec] of [['AC-3', 'ac-3'], ['E-AC-3', 'ec-3'], ['AAC', 'mp4a.40.2'], ['Opus', 'opus']]) {
      try {
        const r = await AudioDecoder.isConfigSupported({ codec, sampleRate: 48000, numberOfChannels: 2 });
        L.push(`  ${yes(r.supported).padEnd(4)} ${name}`);
      } catch (e) { L.push(`  NO   ${name}`); }
    }
  }
  L.push('');
  L.push('Note: AC-3/E-AC-3/DTS/TrueHD are decoded in WebAssembly by this app, so "NO" there is expected and fine.');
  return L.join('\n');
}

// Checks whether a stream URL can be read from JavaScript (CORS + Range),
// which the in-browser remux/convert path needs.
export async function testStreamUrl(url) {
  if (!url) return 'Enter a URL';
  const L = [];
  try {
    const r = await fetch(url, { headers: { Range: 'bytes=0-65535' } });
    L.push(`OK: readable from the browser (CORS allowed). HTTP ${r.status}`);
    L.push(`Final URL host: ${new URL(r.url).host}${r.redirected ? ' (after redirect)' : ''}`);
    L.push(`Content-Type: ${r.headers.get('content-type')}`);
    L.push(`Content-Range: ${r.headers.get('content-range') ?? '(not exposed or missing)'}`);
    L.push(`Range support: ${r.status === 206 ? 'yes' : 'unclear (status ' + r.status + ')'}`);
    const buf = new Uint8Array(await r.arrayBuffer());
    const magic = [...buf.slice(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join(' ');
    const kind = magic === '1a 45 df a3' ? 'Matroska/WebM' : String.fromCharCode(...buf.slice(4, 8)) === 'ftyp' ? 'MP4' : 'unknown';
    L.push(`First bytes: ${magic} → ${kind}`);
    L.push('');
    L.push('Result: in-browser audio switching and AC3/DTS conversion should work for this link.');
  } catch (e) {
    L.push(`BLOCKED: ${e.message}`);
    L.push('The server (or a redirect target) does not send CORS headers, so the app can only play it with a plain <video> tag:');
    L.push('no audio track switching, and AC3/DTS audio will be silent.');
  }
  return L.join('\n');
}
