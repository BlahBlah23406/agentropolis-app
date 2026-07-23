// POST /api/mission  { text, provider, city? } -> { ok, reply, events }
import { runMission, badProvider } from '../core.mjs';
import { readJson, sendJson } from '../httputil.mjs';

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST only' });
  let body;
  try { body = await readJson(req); } catch { return sendJson(res, 400, { ok: false, error: 'invalid JSON body' }); }
  const text = String(body.text || '').trim();
  if (!text || text.length > 2000) return sendJson(res, 400, { ok: false, error: 'mission text must be 1-2000 characters' });
  const perr = badProvider(body.provider);
  if (perr) return sendJson(res, 400, { ok: false, error: perr });
  try {
    const { reply, events, error } = await runMission(text, body.provider, body.city);
    if (error) return sendJson(res, 502, { ok: false, error: String(error).slice(0, 500), events });
    return sendJson(res, 200, { ok: true, reply: String(reply).slice(0, 4000), events });
  } catch (err) {
    return sendJson(res, 502, { ok: false, error: String(err.message || err).slice(0, 500) });
  }
}
