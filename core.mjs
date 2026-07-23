// core.mjs — the agent logic, shared by the local dev server (server.js) and
// the Vercel serverless functions (api/*.mjs).
//
// STATELESS BY DESIGN. Unlike a long-running server, nothing here writes to
// disk or holds state between requests: one mission = one HTTP call that
// makes at most two model requests and RETURNS its own event trace in the
// response. The browser ingests those events to animate the city, so the
// same code works on Vercel (read-only, ephemeral) and locally.
//
// The model provider (baseUrl + apiKey + model) is supplied by the browser
// on every call and used for exactly one outbound request. It is never
// written to disk, logged, or echoed back.
import { randomUUID } from 'node:crypto';
import { DEFAULT_REGISTRY } from './defaults.mjs';
import { mergeCity, validateCityConfig, orphanDeptRefs } from './citypure.mjs';
import { TOOL_SPECS, runTool, isToolName } from './tools.mjs';

// --------------------------------------------------------- model provider ---
export function badProvider(p) {
  if (!p || typeof p !== 'object') return 'no model provider configured';
  if (typeof p.baseUrl !== 'string' || !/^https?:\/\/.+/.test(p.baseUrl)) return 'provider.baseUrl must be a http(s) URL';
  if (typeof p.apiKey !== 'string' || !p.apiKey.trim()) return 'provider.apiKey is required';
  if (typeof p.model !== 'string' || !p.model.trim()) return 'provider.model is required';
  return null;
}

async function chat(messages, { json = false, timeoutMs = 45000, temperature = 0.7, provider } = {}) {
  const err = badProvider(provider);
  if (err) throw new Error(err);
  const baseUrl = provider.baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey}` },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model: provider.model,
      stream: false,
      temperature,
      ...(json ? { response_format: { type: 'json_object' } } : {}),
      messages,
    }),
  });
  if (!res.ok) throw new Error(`${provider.model} returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return data?.choices?.[0]?.message?.content || '';
}

export async function providerReachable(provider) {
  const err = badProvider(provider);
  if (err) return { ok: false, error: err };
  try {
    const baseUrl = provider.baseUrl.replace(/\/+$/, '');
    const res = await fetch(`${baseUrl}/models`, {
      headers: { authorization: `Bearer ${provider.apiKey}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { ok: false, error: `${res.status} ${res.statusText}` };
    return { ok: true };
  } catch (e) { return { ok: false, error: e.message.slice(0, 200) }; }
}

// -------------------------------------------------------------- utilities ---
function truncate(s, n) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

// gemma-family models wrap JSON in ```json fences even with format:"json"
function parseJsonLoose(raw) {
  try { return JSON.parse(raw); } catch { /* fall through */ }
  const m = String(raw).match(/\{[\s\S]*\}/);
  if (!m) throw new Error(`model did not return JSON: ${String(raw).slice(0, 200)}`);
  return JSON.parse(m[0]);
}

// The merged registry for a request: the default city with the browser's
// optional custom city skin laid over it. Never throws.
export function registryFor(citySkin) {
  return mergeCity(DEFAULT_REGISTRY, citySkin || null);
}

// Only accept a tool the triage step named if its required args are actually
// present — otherwise let the minister choose args on its first turn instead of
// wasting a round on a guaranteed "missing argument" error.
function toolArgsReady(tool, args = {}) {
  switch (tool) {
    case 'datetime': return true;
    case 'calc': return typeof args.expression === 'string' && args.expression.trim() !== '';
    case 'web_search': return typeof args.query === 'string' && args.query.trim() !== '';
    case 'web_fetch': return typeof args.url === 'string' && /^https?:\/\//i.test(args.url.trim());
    default: return false;
  }
}

// ------------------------------------------------------------- one mission ---
// order_in -> route (the model picks a department) -> dispatch ->
// minister_start -> [action (tool call) / thinking]* -> result -> deliver_out.
// Every event carries the same missionId and a real timestamp, so the browser
// reconstructs a true waterfall trace of how the order was handled — now
// including the real tools the minister actually ran.
//
// LATENCY BUDGET (why the loop is bounded, not open-ended): gemma4:31b-cloud
// is ~20-30s/model-call and Vercel Hobby hard-caps every function at 60s. So
// the common path stays at ~2 model calls: the triage call MAY request the
// first tool, and on a slow model the minister then makes a single answering
// call. `CONTINUE_TOOLS_MS` only lets a fast provider (e.g. gpt-4o-mini) chain
// further tools; `START_DEADLINE_MS` guarantees we never begin a model call
// that could run past the 60s cap.
const MAX_ROUNDS = 4;              // hard cap on tool rounds (fast providers)
const CONTINUE_TOOLS_MS = 30000;   // only seek MORE tools while under this
const START_DEADLINE_MS = 46000;   // never START a model call after this
const TRIAGE_TIMEOUT = 25000;
const MINISTER_TIMEOUT = 25000;
const TOOL_TIMEOUT = 8000;

export async function runMission(text, provider, citySkin) {
  const missionId = randomUUID();
  const registry = registryFor(citySkin);
  const events = [];
  const t0 = Date.now();
  const emit = (type, fields = {}) => { events.push({ ts: Date.now(), type, missionId, ...fields }); };

  const deptList = registry.departments
    .map((d) => `- ${d.id}: ${d.name} — ${truncate(d.role || (d.absorbs || []).join('+'), 110)}`).join('\n');
  const toolNames = TOOL_SPECS.map((t) => t.name).join(', ');

  emit('order_in', { source: 'session_input', text: truncate(text, 220) });

  // step 1: triage — which building owns this, and does it obviously need a
  // tool first? (Folding the first tool choice in here keeps the slow-model
  // path at ~2 model calls total.)
  let dept = 'governor';
  let plan = '';
  let firstTool = null;
  try {
    const raw = await chat([
      { role: 'system', content: `You are ${registry.governor.minister || 'the Chief of Staff'} of ${registry.cityName}, a city of AI departments. Pick the ONE department best suited to an order. General questions with no clear owner go to "governor". The chosen department can use tools (${toolNames}); if the order OBVIOUSLY needs one first (a fact to look up, a page to read, arithmetic, or the current date/time), name it. Respond with ONLY JSON: {"dept": "<department id, exactly as listed>", "plan": "<one short sentence>", "tool": "<one of ${toolNames}, or omit>", "args": { }}\nDepartments (id: name — role):\n${deptList}` },
      { role: 'user', content: text },
    ], { json: true, timeoutMs: TRIAGE_TIMEOUT, temperature: 0.2, provider });
    const j = parseJsonLoose(raw);
    const want = String(j.dept || '').trim().toLowerCase();
    const hit = registry.departments.find((d) => d.id.toLowerCase() === want)
      || registry.departments.find((d) => String(d.name).toLowerCase() === want)
      || registry.departments.find((d) => want && (want.includes(d.id.toLowerCase()) || String(d.name).toLowerCase().includes(want)));
    if (hit) dept = hit.id;
    plan = truncate(j.plan, 160);
    const wantTool = String(j.tool || '').trim();
    const wantArgs = (j.args && typeof j.args === 'object') ? j.args : {};
    if (wantTool && isToolName(wantTool) && toolArgsReady(wantTool, wantArgs)) firstTool = { tool: wantTool, args: wantArgs };
  } catch { /* routing is cosmetic — the governor handles strays */ }

  emit('route', { dept, via: 'triage' });
  if (dept !== 'governor') emit('dispatch', { from: 'governor', to: dept, text: plan || truncate(text, 120) });
  emit('minister_start', { dept });

  // step 2: the department answers, using tools as needed
  const entry = registry.departments.find((d) => d.id === dept) || registry.governor;
  let reply;
  try {
    reply = await ministerAnswer({ text, dept, entry, registry, provider, emit, t0, firstTool });
  } catch (err) {
    emit('result', { dept, text: `failed: ${truncate(err.message, 140)}` });
    return { reply: null, events, error: err.message };
  }

  emit('result', { dept, text: truncate(reply, 200) });
  emit('deliver_out', { channel: 'web', text: truncate(reply, 220) });
  return { reply, events };
}

// The minister's tool-use loop. Returns the final natural-language answer and
// emits an `action` event for every tool it actually runs (that is what lights
// up the department's desk and the mission trace). Bounded by MAX_ROUNDS and
// the wall-clock guards above so it always fits the serverless budget.
async function ministerAnswer({ text, dept, entry, registry, provider, emit, t0, firstTool }) {
  const toolDoc = TOOL_SPECS.map((t) => `- ${t.name}: use to ${t.when}. args: ${t.args}`).join('\n');
  const sys = `You are ${entry.minister || 'the Minister'} of the ${entry.name} in ${registry.cityName}. Handle the Governor's order helpfully and concisely.

You may use tools to get REAL information before answering — do not guess at facts, math, live data, or the contents of a web page when a tool can get them. Tools:
${toolDoc}

Reply with ONLY a single JSON object, nothing else:
- To use a tool: {"tool": "<name>", "args": { ... }, "thought": "<optional short note on why>"}
- When ready to answer: {"final": "<your answer to the Governor — a short paragraph or a tight list>"}
Never invent tool output. Base your final answer on the observations you received.`;

  const messages = [{ role: 'system', content: sys }, { role: 'user', content: text }];
  let pending = firstTool;
  const gathered = [];

  for (let round = 0; round < MAX_ROUNDS; round++) {
    // run any pending tool first and feed the observation back
    if (pending && isToolName(pending.tool)) {
      const res = await runTool(pending.tool, pending.args || {}, { signal: AbortSignal.timeout(TOOL_TIMEOUT) });
      emit('action', { dept, tool: pending.tool, text: res.summary });
      gathered.push(res);
      messages.push({ role: 'user', content: `Observation from ${pending.tool}: ${res.detail}\n\nIf you can now answer, reply {"final": "..."}. Otherwise use another tool.` });
      pending = null;
    }

    // no time left to safely start another model call → answer from what we have
    if (Date.now() - t0 > START_DEADLINE_MS) return synthFromTools(gathered);

    const allowTools = (Date.now() - t0 < CONTINUE_TOOLS_MS) && round < MAX_ROUNDS - 1;
    const askMessages = allowTools ? messages
      : [...messages, { role: 'user', content: 'Do not use any more tools. Reply now with ONLY {"final": "<your best answer>"}.' }];

    const raw = await chat(askMessages, { json: true, timeoutMs: MINISTER_TIMEOUT, temperature: 0.4, provider });
    let j;
    try { j = parseJsonLoose(raw); } catch { j = { final: raw }; }

    const final = j && j.final != null ? String(j.final).trim() : '';
    if (final) return final;

    if (allowTools && j && j.tool && isToolName(String(j.tool).trim())) {
      if (j.thought) emit('thinking', { dept, text: truncate(j.thought, 200) });
      pending = { tool: String(j.tool).trim(), args: (j.args && typeof j.args === 'object') ? j.args : {} };
      messages.push({ role: 'assistant', content: JSON.stringify({ tool: j.tool, args: j.args || {} }) });
      continue;
    }

    // not a final and not a usable tool request → take whatever prose we got
    const salvage = (j && (j.answer || j.text || j.response)) || (typeof raw === 'string' ? raw.trim() : '');
    if (salvage) return String(salvage).trim();
  }
  return synthFromTools(gathered);
}

// Last-resort answer built WITHOUT a model call (used only when the wall-clock
// budget is spent), so a mission never dies silently or blows the 60s cap.
function synthFromTools(gathered) {
  const good = gathered.filter((g) => g && g.ok);
  if (good.length) return `Here is what I gathered:\n${good.map((g) => `• ${g.detail}`).join('\n')}`.slice(0, 1200);
  return 'I ran out of time to complete this within the response budget. Please try a more specific order, or a faster model provider.';
}

// ------------------------------------------------------------ city planner ---
function plannerSystemPrompt(registry) {
  const caps = (registry.departments || [])
    .map((d) => `- ${d.id}: ${d.name} — ${d.role || ''}`).join('\n');
  return `You are the city planner for an isometric sim city where each building is an AI department. Design a city as JSON.

HARD RULES:
- These capability ids are fixed plumbing. Every one of them must be absorbed by EXACTLY ONE building (a building may absorb several):
${caps}
- Output ONLY a JSON object, no prose, with this exact shape:
{"cityName": string, "governor": {"name": string, "minister": string}, "departments": [{"id": lowercase_slug, "name": string, "minister": string, "icon": string, "color": "#rrggbb", "absorbs": [capability ids], "pos": {"gx": 0-23, "gy": 0-23}}], "decor": [{"kind": "tree"|"park"|"water"|"plaza", "gx": 0-23, "gy": 0-23}]}
- 4 to 8 departments. Building ids are new slugs (not capability ids). Themed, fun names and ministers that match the user's request. Keep names and ministers short (a few words). Group several capabilities under one building when it fits the theme.
- icon must be one of: clocktower, postoffice, archive, factory, observatory, shield, courthouse, library, depot, belltower, hangar, capitol.
- pos: spread buildings on the 24x24 grid, keep gx+gy between 6 and 40, at least 3 tiles apart; the governor sits at the center (11,11) — do not place anything within 2 tiles of it. Exactly 6-10 decor items.
Be concise — output only the JSON, nothing else.`;
}

const isNonEmpty = (s) => typeof s === 'string' && s.trim().length > 0;

function repairPlan(plan, registry) {
  const caps = new Set((registry.departments || []).map((d) => d.id));
  const capMeta = new Map((registry.departments || []).map((d) => [d.id, d]));
  const out = { cityName: isNonEmpty(plan?.cityName) ? String(plan.cityName).slice(0, 80) : 'Agentropolis' };
  if (plan?.governor && typeof plan.governor === 'object') {
    out.governor = {
      id: 'governor',
      ...(isNonEmpty(plan.governor.name) ? { name: String(plan.governor.name).slice(0, 80) } : {}),
      ...(isNonEmpty(plan.governor.minister) ? { minister: String(plan.governor.minister).slice(0, 80) } : {}),
    };
  }
  const seen = new Set(['governor']);
  const owned = new Set();
  out.departments = [];
  for (const b of Array.isArray(plan?.departments) ? plan.departments : []) {
    if (!b || typeof b !== 'object') continue;
    let id = String(b.id || b.name || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$|^(?=[0-9])/g, 'b');
    id = id.slice(0, 40) || `bldg_${out.departments.length}`;
    while (seen.has(id) || caps.has(id)) id = `${id.slice(0, 37)}_${out.departments.length}`;
    seen.add(id);
    const absorbs = [...new Set((Array.isArray(b.absorbs) ? b.absorbs : []).map(String))]
      .filter((c) => caps.has(c) && !owned.has(c));
    for (const c of absorbs) owned.add(c);
    const first = capMeta.get(absorbs[0]);
    const gx = Number(b.pos?.gx), gy = Number(b.pos?.gy);
    out.departments.push({
      id,
      name: isNonEmpty(b.name) ? String(b.name).slice(0, 80) : (first?.name || id),
      minister: isNonEmpty(b.minister) ? String(b.minister).slice(0, 80) : undefined,
      icon: typeof b.icon === 'string' ? b.icon : first?.icon,
      color: /^#[0-9a-fA-F]{6}$/.test(String(b.color)) ? b.color : first?.color,
      absorbs,
      ...(Number.isFinite(gx) && Number.isFinite(gy)
        ? { pos: { gx: Math.max(0, Math.min(23, Math.round(gx))), gy: Math.max(0, Math.min(23, Math.round(gy))) } } : {}),
    });
  }
  out.departments = out.departments.filter((b) => b.absorbs.length > 0);
  const placed = [{ gx: 10, gy: 10, f: 3 }];
  for (const b of out.departments) {
    if (!b.pos) continue;
    const f = 2;
    const clash = placed.some((p) =>
      b.pos.gx < p.gx + p.f + 2 && b.pos.gx + f + 2 > p.gx &&
      b.pos.gy < p.gy + p.f + 2 && b.pos.gy + f + 2 > p.gy);
    if (clash) delete b.pos;
    else placed.push({ ...b.pos, f });
  }
  out.decor = (Array.isArray(plan?.decor) ? plan.decor : []).slice(0, 60)
    .map((t) => ({
      kind: ['tree', 'park', 'water', 'plaza'].includes(t?.kind) ? t.kind : 'tree',
      gx: Math.max(0, Math.min(23, Math.round(Number(t?.gx) || 0))),
      gy: Math.max(0, Math.min(23, Math.round(Number(t?.gy) || 0))),
    }));
  return out;
}

export async function aiPlanCity(promptText, provider) {
  const registry = DEFAULT_REGISTRY;
  const raw = await chat([
    { role: 'system', content: plannerSystemPrompt(registry) },
    { role: 'user', content: promptText },
  ], { json: true, temperature: 0.8, timeoutMs: 55000, provider });
  const plan = parseJsonLoose(raw);
  const city = repairPlan(plan, registry);
  const v = validateCityConfig(city, registry);
  if (!v.ok) throw new Error(`plan failed validation: ${v.errors.join('; ')}`);
  const merged = mergeCity(registry, city);
  const orphans = orphanDeptRefs(merged, []);
  if (orphans.size) throw new Error(`plan left capabilities unhosted: ${[...orphans.keys()].join(', ')}`);
  return { city, registry: merged, model: provider.model };
}
