// Tesla Stremio stream relay.
//
// Debrid CDNs usually don't send CORS headers, so the browser app can't read the
// bytes it needs to switch audio tracks or convert AC3/DTS. This relay fetches the
// stream for the app (forwarding the Range header) and adds CORS headers.
// Video flows debrid → this relay → car. Nothing goes through your home connection.
//
// Works as a Cloudflare Worker, and on any runtime with a standard fetch handler
// (Deno Deploy, Bun, Vercel Edge…).
//
// Set a secret TOKEN (wrangler secret put TOKEN) so it isn't an open proxy.
// Optionally set ALLOWED_ORIGIN, e.g. https://exos9.github.io

const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];

function corsHeaders(env, req) {
  const origin = req.headers.get('Origin') || '*';
  const allowed = env.ALLOWED_ORIGIN || '*';
  return {
    'Access-Control-Allow-Origin': allowed === '*' ? '*' : (origin === allowed ? origin : allowed),
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range',
    'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges, Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

export default {
  async fetch(req, env = {}) {
    const cors = corsHeaders(env, req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('method not allowed', { status: 405, headers: cors });

    const u = new URL(req.url);
    if (!env.TOKEN) return new Response('relay not configured: set the TOKEN secret', { status: 500, headers: cors });
    if (u.searchParams.get('token') !== env.TOKEN) return new Response('forbidden', { status: 403, headers: cors });
    if (u.searchParams.has('ping')) return new Response('ok', { headers: cors });

    const target = u.searchParams.get('url');
    let tu;
    try { tu = new URL(target); } catch { return new Response('bad url', { status: 400, headers: cors }); }
    if (tu.protocol !== 'https:' && tu.protocol !== 'http:') return new Response('bad url', { status: 400, headers: cors });

    const h = new Headers();
    const range = req.headers.get('Range');
    if (range) h.set('Range', range);
    h.set('User-Agent', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36');

    const upstream = await fetch(tu.toString(), { method: req.method, headers: h, redirect: 'follow' });
    const out = new Headers(cors);
    for (const k of PASS_HEADERS) { const v = upstream.headers.get(k); if (v) out.set(k, v); }
    return new Response(req.method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers: out });
  },
};
