# Stream relay (optional)

Needed when your debrid links don't send CORS headers (Diagnostics says "BLOCKED").
Without it the app can only play those links directly: no audio switching, and no sound
for AC3/E-AC3/DTS tracks.

The relay runs on Cloudflare's network, not at home. Video goes debrid → Cloudflare → car.

## Deploy on Cloudflare (free plan)

Easiest, from your Mac:

```bash
cd relay
npx wrangler login
npx wrangler deploy
npx wrangler secret put TOKEN     # paste a long random string, e.g. from: openssl rand -hex 24
```

Or in the dashboard: Workers & Pages → Create → Worker → paste `worker.js` → Deploy, then
Settings → Variables and Secrets → add secret `TOKEN` (and optionally `ALLOWED_ORIGIN`).

Then in the app: Settings → Stream relay, paste

```
https://tesla-stremio-relay.<your-subdomain>.workers.dev/?token=<your TOKEN>
```

and press "Test relay".

## Notes

- Free plan allows 100,000 requests a day. A movie is usually a few hundred range requests.
- Cloudflare's terms discourage using its free plans mainly to serve video. Light personal use
  is generally fine, but it's a grey area. The same `worker.js` also runs on Deno Deploy or any
  small VPS if you prefer.
- Some debrid services tie links to the IP that created them. If a stream works directly but
  fails through the relay, that's why.
