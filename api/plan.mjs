// POST /api/plan  { prompt, provider } -> { ok, city, registry, model }
// Drafts a whole custom city with the model. No auth: the plan is returned
// to the browser, which saves it locally — the server keeps nothing.
import { aiPlanCity, badProvider } from '../core.mjs';
import { readJson, sendJson } from '../httputil.mjs';

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST only' });
  let body;
  try { body = await readJson(req); } catch { return sendJson(res, 400, { ok: false, error: 'invalid JSON body' }); }
  const text = String(body.prompt || '').trim();
  if (!text || text.length > 1200) return sendJson(res, 400, { ok: false, error: 'prompt must be 1-1200 characters' });
  const perr = badProvider(body.provider);
  if (perr) return sendJson(res, 400, { ok: false, error: perr });
  try {
    return sendJson(res, 200, { ok: true, ...(await aiPlanCity(text, body.provider)) });
  } catch (err) {
    return sendJson(res, 502, { ok: false, error: String(err.message || err).slice(0, 500) });
  }
}
