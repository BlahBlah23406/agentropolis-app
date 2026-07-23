// tools.mjs — the real tools a minister can use, shared by the local dev
// server and the Vercel functions (imported by core.mjs).
//
// STATELESS & KEYLESS BY DESIGN. Every tool here runs with no API key and no
// server secret: they hit public, keyless endpoints or compute locally. That
// keeps the deploy free to host and impossible to run up someone's bill —
// the same principle as the BYO-model provider. Nothing is written to disk.
//
// A tool returns { ok, summary, detail }:
//   summary  ≤200 chars — the one-liner shown on the department's desk (the
//            `action` event the city animates).
//   detail   ≤~4 KB     — the observation fed back to the model for grounding.
// A failing tool still returns ok:false (never throws) so the minister can
// apologise or answer from knowledge instead of the whole mission dying.

const DETAIL_CAP = 4000;
const SUMMARY_CAP = 200;

function clip(s, n) {
  s = String(s ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

// TOOL_SPECS drives the minister prompt. We describe tools in plain text (not
// an OpenAI `tools` schema) because BYO providers support native function
// calling inconsistently; the JSON-in-content protocol is the path this
// codebase already proves (routing + the AI planner).
export const TOOL_SPECS = [
  { name: 'web_search',
    when: 'look up a fact, person, place, org, or current-ish knowledge you are unsure about',
    args: '{ "query": "<what to look up>" }' },
  { name: 'web_fetch',
    when: 'read the actual text of a specific public web page (http/https URL)',
    args: '{ "url": "https://…" }' },
  { name: 'calc',
    when: 'do exact arithmetic (+ - * / % ^, parentheses) instead of guessing',
    args: '{ "expression": "2 + 2 * 3" }' },
  { name: 'datetime',
    when: 'get the current date and time (UTC) — you have no clock otherwise',
    args: '{}' },
];
const TOOL_NAMES = new Set(TOOL_SPECS.map((t) => t.name));
export const isToolName = (n) => TOOL_NAMES.has(n);

// --------------------------------------------------------------- dispatch ---
export async function runTool(name, args = {}, { signal } = {}) {
  try {
    switch (name) {
      case 'web_search': return await webSearch(args, signal);
      case 'web_fetch': return await webFetch(args, signal);
      case 'calc': return calc(args);
      case 'datetime': return datetime();
      default: return { ok: false, summary: `unknown tool "${clip(name, 40)}"`, detail: `No such tool: ${name}. Available: ${[...TOOL_NAMES].join(', ')}.` };
    }
  } catch (err) {
    const msg = clip(err?.message || String(err), 160);
    return { ok: false, summary: `${name} failed: ${msg}`, detail: `Tool ${name} errored: ${msg}` };
  }
}

// --------------------------------------------------------------- datetime ---
function datetime() {
  const now = new Date();
  const iso = now.toISOString();
  const human = now.toUTCString();
  return { ok: true, summary: `datetime → ${iso}`, detail: `Current time is ${iso} (${human}). This is UTC; the user's local time zone is unknown.` };
}

// ------------------------------------------------------------------- calc ---
// A tiny shunting-yard evaluator. NO eval / Function — only numbers and the
// operators + - * / % ^ and parentheses are accepted; anything else is a hard
// error, so a hostile "expression" can never execute code.
function calc({ expression } = {}) {
  const src = String(expression ?? '').trim();
  if (!src) return { ok: false, summary: 'calc: empty expression', detail: 'calc needs an "expression".' };
  if (!/^[\d\s.+\-*/%^()]+$/.test(src)) {
    return { ok: false, summary: 'calc: only numbers and + - * / % ^ ( ) allowed', detail: `Rejected "${clip(src, 80)}": calc evaluates arithmetic only.` };
  }
  const val = evalArithmetic(src);
  if (val === null || !Number.isFinite(val)) {
    return { ok: false, summary: `calc: could not evaluate "${clip(src, 60)}"`, detail: `calc could not evaluate "${clip(src, 120)}".` };
  }
  const out = Number.isInteger(val) ? String(val) : String(Number(val.toPrecision(12)));
  return { ok: true, summary: `calc: ${clip(src, 60)} = ${out}`, detail: `${src} = ${out}` };
}

function evalArithmetic(src) {
  const toks = src.match(/\d+\.?\d*|\.\d+|[+\-*/%^()]/g);
  if (!toks) return null;
  const prec = { '+': 1, '-': 1, '*': 2, '/': 2, '%': 2, '^': 3 };
  const rightAssoc = { '^': true };
  const out = [], ops = [];
  let prevWasValue = false; // to distinguish unary minus from subtraction
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (/^[\d.]/.test(t)) { out.push(parseFloat(t)); prevWasValue = true; continue; }
    if (t === '(') { ops.push(t); prevWasValue = false; continue; }
    if (t === ')') {
      while (ops.length && ops[ops.length - 1] !== '(') out.push(ops.pop());
      if (!ops.length) return null; // unbalanced
      ops.pop();
      prevWasValue = true;
      continue;
    }
    // operator
    let op = t;
    if ((op === '-' || op === '+') && !prevWasValue) op = op === '-' ? 'u-' : 'u+'; // unary
    if (op === 'u+' ) { prevWasValue = false; continue; } // unary plus is a no-op
    if (op === 'u-') { ops.push('u-'); prevWasValue = false; continue; }
    while (ops.length) {
      const top = ops[ops.length - 1];
      if (top === '(') break;
      const pt = top === 'u-' ? 4 : prec[top];
      const pc = prec[op];
      if (pt > pc || (pt === pc && !rightAssoc[op])) out.push(ops.pop());
      else break;
    }
    ops.push(op);
    prevWasValue = false;
  }
  while (ops.length) { const o = ops.pop(); if (o === '(') return null; out.push(o); }
  // evaluate RPN
  const st = [];
  for (const t of out) {
    if (typeof t === 'number') { st.push(t); continue; }
    if (t === 'u-') { if (!st.length) return null; st.push(-st.pop()); continue; }
    if (st.length < 2) return null;
    const b = st.pop(), a = st.pop();
    let r;
    switch (t) {
      case '+': r = a + b; break;
      case '-': r = a - b; break;
      case '*': r = a * b; break;
      case '/': r = b === 0 ? NaN : a / b; break;
      case '%': r = b === 0 ? NaN : a % b; break;
      case '^': r = Math.pow(a, b); break;
      default: return null;
    }
    st.push(r);
  }
  return st.length === 1 ? st[0] : null;
}

// -------------------------------------------------------------- web_fetch ---
// SSRF guard: server-side fetch must never be tricked into reaching private,
// loopback, link-local, or cloud-metadata hosts. Reject by scheme and host
// BEFORE any network call.
const PRIVATE_HOST = /^(localhost|.*\.local|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/i;
function isBlockedHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === '::1' || h === '::' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) return true; // v6 loopback/link-local/ULA
  if (h === 'metadata.google.internal') return true;
  return PRIVATE_HOST.test(h);
}

function assertPublicUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('not a valid URL'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('only http/https URLs are allowed');
  if (!u.hostname || isBlockedHost(u.hostname)) throw new Error('that host is not reachable (private/loopback blocked)');
  return u;
}

function stripHtml(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    .replace(/[ \t ]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

async function webFetch({ url } = {}, signal) {
  if (!url) return { ok: false, summary: 'web_fetch: no url', detail: 'web_fetch needs a "url".' };
  const u = assertPublicUrl(url);
  const res = await fetch(u.href, {
    redirect: 'follow',
    signal: signal || AbortSignal.timeout(8000),
    headers: { 'user-agent': 'AgentropolisBot/1.0 (+https://github.com/BlahBlah23406/agentropolis-app)', accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.5' },
  });
  if (!res.ok) return { ok: false, summary: `web_fetch ${u.hostname} → ${res.status}`, detail: `GET ${u.href} returned HTTP ${res.status}.` };
  const ctype = res.headers.get('content-type') || '';
  const raw = await res.text();
  const text = /html/i.test(ctype) ? stripHtml(raw) : raw.trim();
  const body = clip(text, DETAIL_CAP);
  if (!body) return { ok: false, summary: `web_fetch ${u.hostname}: empty`, detail: `GET ${u.href} returned no readable text.` };
  return { ok: true, summary: clip(`web_fetch ${u.hostname} (${body.length} chars)`, SUMMARY_CAP), detail: `Fetched ${u.href}:\n\n${body}` };
}

// ------------------------------------------------------------- web_search ---
// Keyless search. Primary: Wikipedia (OpenSearch for candidates + REST summary
// for the top hit) — reliable and needs no key. Secondary: DuckDuckGo Instant
// Answer API (also keyless) for an abstract when Wikipedia is thin. We do NOT
// scrape DuckDuckGo HTML (bot-challenged).
async function webSearch({ query } = {}, signal) {
  const q = String(query ?? '').trim();
  if (!q) return { ok: false, summary: 'web_search: empty query', detail: 'web_search needs a "query".' };
  const sig = signal || AbortSignal.timeout(8000);
  const parts = [];
  let topTitle = '';

  // Wikipedia full-text search — matches article CONTENT, so natural-language
  // queries ("current population of Tokyo") resolve, not just exact titles.
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srlimit=5&srprop=snippet&format=json&origin=*&srsearch=${encodeURIComponent(q)}`;
    const r = await fetch(url, { signal, headers: { 'user-agent': 'AgentropolisBot/1.0' } });
    if (r.ok) {
      const hits = (await r.json())?.query?.search || [];
      topTitle = hits[0]?.title || '';
      if (hits.length) {
        parts.push('Wikipedia results:');
        for (const h of hits) parts.push(`- ${h.title}: ${stripHtml(h.snippet || '')}`);
      }
    }
  } catch { /* fall through to opensearch / DDG */ }

  // OpenSearch as a secondary (good for exact entity names)
  if (!topTitle) {
    try {
      const url = `https://en.wikipedia.org/w/api.php?action=opensearch&limit=5&namespace=0&format=json&search=${encodeURIComponent(q)}`;
      const r = await fetch(url, { signal, headers: { 'user-agent': 'AgentropolisBot/1.0' } });
      if (r.ok) {
        const data = await r.json(); // [term, [titles], [descs], [urls]]
        const titles = Array.isArray(data?.[1]) ? data[1] : [];
        topTitle = titles[0] || '';
        if (titles.length) { parts.push('Related articles:'); titles.forEach((t) => parts.push(`- ${t}`)); }
      }
    } catch { /* fall through to DDG */ }
  }

  // Wikipedia REST summary of the best title
  if (topTitle) {
    try {
      const r = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topTitle)}`, { signal, headers: { 'user-agent': 'AgentropolisBot/1.0' } });
      if (r.ok) {
        const s = await r.json();
        if (s?.extract) parts.push(`\nSummary of "${s.title || topTitle}":\n${s.extract}`);
      }
    } catch { /* ignore */ }
  }

  // DuckDuckGo Instant Answer as a fallback abstract
  if (!parts.length) {
    try {
      const r = await fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&no_redirect=1`, { signal: sig, headers: { 'user-agent': 'AgentropolisBot/1.0' } });
      if (r.ok) {
        const d = await r.json();
        if (d?.AbstractText) parts.push(`${d.Heading || q}: ${d.AbstractText}${d.AbstractURL ? ` (${d.AbstractURL})` : ''}`);
        else if (Array.isArray(d?.RelatedTopics)) {
          const tops = d.RelatedTopics.map((t) => t?.Text).filter(Boolean).slice(0, 5);
          if (tops.length) parts.push('Related:\n' + tops.map((t) => `- ${t}`).join('\n'));
        }
      }
    } catch { /* ignore */ }
  }

  if (!parts.length) return { ok: false, summary: `web_search "${clip(q, 60)}": no results`, detail: `web_search found nothing for "${q}". Answer from your own knowledge and say it is unverified.` };
  const detail = clip(parts.join('\n'), DETAIL_CAP);
  return { ok: true, summary: clip(`web_search "${q}" → ${topTitle || 'results'}`, SUMMARY_CAP), detail: `Search results for "${q}":\n\n${detail}` };
}
