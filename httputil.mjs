// httputil.mjs — request/response helpers shared by the Vercel functions.
// Lives at the repo root (not inside /api) so Vercel never mistakes it for a
// route. Works whether or not the platform pre-parsed the body.
export async function readJson(req, maxBytes = 256 * 1024) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body) return JSON.parse(req.body);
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

export function sendJson(res, code, obj) {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(obj));
}
