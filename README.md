# Tesla Stremio

Live app: https://exos9.github.io/tesla-stremio/ (deployed by GitHub Actions on every push to `main`)

A Stremio-style web app built for the Tesla in-car browser. It runs entirely in the
browser: no streaming server and no home upload needed.

## What it does

- Uses normal Stremio addons (Cinemeta, Torrentio with debrid, OpenSubtitles…).
  Sign in with your Stremio account to import your installed addons, or paste manifest URLs.
- Catalog rows, search, movie and series pages with season and episode pickers, continue watching.
- **Audio language switching without a streaming server.** The player reads the
  MKV/MP4 over HTTP range requests with [Mediabunny](https://mediabunny.dev), copies the
  video as-is into fragmented MP4, and feeds it to Media Source Extensions with the audio
  track you choose.
- **AC-3, E-AC-3, DTS and TrueHD audio** are decoded in WebAssembly (FFmpeg-based
  `@mediabunny/*` decoders), downmixed to stereo and re-encoded to Opus in the browser.
  Video is never re-encoded, so CPU cost stays low.
- Subtitles from subtitle addons (SRT converted to WebVTT in the browser).
- A Diagnostics page (Settings → Diagnostics) to run in the car: shows which video and
  audio codecs its browser supports and tests whether a stream link allows in-browser reading.

## Limits (honest version)

- **Torrent streams cannot play.** Browsers can't join normal BitTorrent swarms. Use an
  addon configured with a debrid service (Real-Debrid, AllDebrid, TorBox, Premiumize…) so
  streams are plain HTTPS links.
- **CORS:** the remux and audio-conversion path needs the stream server to allow
  cross-origin reads. If it doesn't, the app falls back to a plain `<video>` tag, which
  plays only the default audio track and stays silent for AC-3/DTS. Use the Diagnostics
  link tester to check your debrid provider's links.
- **Video codec:** video is passed through, so the car must decode it. H.264 is the safe
  choice. HEVC, HDR and Dolby Vision depend on the car's hardware and may not play; the
  stream list flags them and can hide them.
- The front screen browser only plays video while parked.

## Run locally

```bash
npm install
npm run dev      # http://<your-mac-ip>:5173
npm run build    # static site in dist/
```

`dist/` is a static site (relative paths). Host it anywhere with HTTPS, e.g. GitHub Pages
or Cloudflare Pages, and open it in the car's browser.

## Code map

- `src/addons.js` Stremio addon protocol client, account import, local storage
- `src/engine.js` playback engine (remux, audio conversion, MSE, native fallback)
- `src/main.js` UI views and router
- `src/subs.js` subtitle loading and SRT→VTT
- `src/diagnostics.js` in-car capability report and stream link tester

Licenses: Mediabunny and its extensions are MPL-2.0; the bundled decoders are built from FFmpeg (LGPL).
