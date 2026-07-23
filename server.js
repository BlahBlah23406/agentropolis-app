// server.js — local dev server. NOT used on Vercel (there each file in /api
// is its own function and the root is served as static). This gives the same
// app on localhost: `npm start`, open http://127.0.0.1:8351.
//
// It serves the repo-root static files and mirrors the three /api routes by
// calling the exact same core.mjs the Vercel functions use, so behaviour is
// identical in both places.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runMission, aiPlanCity, providerReachable, badProvider } from './core.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8351);
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

async function readJsonBody(req, maxBytes = 256 * 1024) {
  const chunks = [];
  let len = 0;
  for await (const c of req) {
    len += c.length;
    if (len > maxBytes) throw new Error('body too large');
    chunks.push(c);
  }
  if (!len) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const json = (code, obj) => {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(obj));
  };

  try {
    if (url.pathname === '/api/mission' && req.method === 'POST') {
      let body = {};
      try { body = await readJsonBody(req); } catch { return json(400, { ok: false, error: 'invalid JSON body' }); }
      const text = String(body.text || '').trim();
      if (!text || text.length > 2000) return json(400, { ok: false, error: 'mission text must be 1-2000 characters' });
      const perr = badProvider(body.provider);
      if (perr) return json(400, { ok: false, error: perr });
      const { reply, events, error } = await runMission(text, body.provider, body.city);
      if (error) return json(502, { ok: false, error: String(error).slice(0, 500), events });
      return json(200, { ok: true, reply: String(reply).slice(0, 4000), events });
    }

    if (url.pathname === '/api/plan' && req.method === 'POST') {
      let body = {};
      try { body = await readJsonBody(req); } catch { return json(400, { ok: false, error: 'invalid JSON body' }); }
      const text = String(body.prompt || '').trim();
      if (!text || text.length > 1200) return json(400, { ok: false, error: 'prompt must be 1-1200 characters' });
      const perr = badProvider(body.provider);
      if (perr) return json(400, { ok: false, error: perr });
      try { return json(200, { ok: true, ...(await aiPlanCity(text, body.provider)) }); }
      catch (err) { return json(502, { ok: false, error: String(err.message || err).slice(0, 500) }); }
    }

    if (url.pathname === '/api/provider-check' && req.method === 'POST') {
      let body = {};
      try { body = await readJsonBody(req); } catch { return json(400, { ok: false, error: 'invalid JSON body' }); }
      return json(200, await providerReachable(body.provider));
    }

    // static files from the repo root
    let path = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    try {
      const data = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    }
  } catch (err) {
    json(500, { error: String(err.message || err) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Agentropolis (local dev) → http://${HOST}:${PORT}`);
  console.log('Model provider is chosen per-browser from the setup screen; no keys or state are stored on the server.');
});
