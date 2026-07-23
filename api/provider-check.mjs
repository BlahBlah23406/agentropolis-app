// POST /api/provider-check  { provider } -> { ok, error? }
// Server-side reachability probe (browsers can't call most model APIs
// directly because of CORS). The key is used once and never stored.
import { providerReachable } from '../core.mjs';
import { readJson, sendJson } from '../httputil.mjs';

export const config = { maxDuration: 15 };

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST only' });
  let body;
  try { body = await readJson(req); } catch { return sendJson(res, 400, { ok: false, error: 'invalid JSON body' }); }
  return sendJson(res, 200, await providerReachable(body.provider));
}
