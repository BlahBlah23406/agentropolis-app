# Agentropolis

**Build your own city of AI agents.** Agentropolis is an isometric sim-city where
every building is an AI department. Issue an order to the Governor's Office and
watch it get routed to a department, answered, and delivered back — as data
trucks driving real dispatches across the map. Then switch to **Build** mode and
design your own city: place buildings, rename ministries, or ask the built-in AI
planner to draft a whole themed city for you.

The department "agents" **use real tools** — they search the web, read pages,
and compute — then answer grounded in what they found, and every tool call is
drawn as an action on that department's desk and in the mission trace. There is
no cross-session memory or long-running task execution yet (that's the next
milestone), but this is a working, tool-using agent city rather than a chatbot
behind a map.

## What the agents can actually do

Each order is routed to a department whose minister may call these **keyless**
tools before answering (no extra API keys, nothing stored server-side):

| tool | what it does |
|------|--------------|
| `web_search` | keyless lookup via Wikipedia (full-text + summary), DuckDuckGo fallback |
| `web_fetch`  | reads the text of a public `http(s)` page (private/loopback hosts are blocked) |
| `calc`       | exact arithmetic (`+ - * / % ^`, parentheses) — no code execution |
| `datetime`   | the current UTC date & time |

The tool loop is **budget-bounded** to fit serverless limits: the common path is
~2 model calls, so a slow model runs one tool round while a fast one
(e.g. `gpt-4o-mini`) chains several — it never starts a call that would blow the
60 s function cap.

## Bring your own model (nothing is stored server-side)

Agentropolis has **no built-in API key**. On first load you pick a model
provider — any **OpenAI-compatible chat endpoint** works:

| Provider     | Base URL                     | Example model        |
|--------------|------------------------------|----------------------|
| Ollama cloud | `https://ollama.com/v1`      | `gemma4:31b-cloud`   |
| OpenAI       | `https://api.openai.com/v1`  | `gpt-4o-mini`        |
| Local / vLLM | `http://127.0.0.1:11434/v1`  | *(your model)*       |

Your key is saved **only in your browser** (localStorage) and is sent with each
request straight to your chosen provider. The server (or Vercel function) uses
it for exactly one outbound call and never writes it to disk, logs it, or echoes
it back. Your custom city is likewise saved only in your browser.

> Using Ollama cloud (`gemma4:31b-cloud`) requires **your own** Ollama API key
> from <https://ollama.com>. Each visitor brings their own key — that keeps the
> public deployment free to host and impossible to run up someone else's bill.

## Run locally

```bash
npm start           # → http://127.0.0.1:8351
```

No dependencies to install — it is plain Node (>=18) and vanilla browser JS.

## Deploy to Vercel

The repo is Vercel-ready with zero configuration:

- The root static files (`index.html`, `city.js`, `defaults.mjs`, `citypure.mjs`)
  are served as-is.
- `api/mission.mjs`, `api/plan.mjs`, and `api/provider-check.mjs` become
  serverless functions (they proxy the one model call, since browsers cannot
  call most model APIs directly because of CORS).

```bash
npm i -g vercel
vercel            # first run links/creates the project
vercel --prod     # promote to production
```

There are **no environment variables to set** — keys come from each visitor's
browser at request time.

## How it stays stateless (why it runs on serverless)

There is no shared server database or event bus. Each order is one HTTP call to
`/api/mission`, which returns its own event trace (`order_in → route → dispatch
→ thinking → result → deliver_out`) with real timestamps; the browser animates
that trace. All persistence — your provider config and your custom city — lives
in your browser's localStorage. This is what lets the same code run locally and
on Vercel's read-only, ephemeral serverless runtime.

## Project layout

```
index.html            the app shell + styles
city.js               the isometric renderer, builder, and order flow (browser)
defaults.mjs          the default city + prefab palette (shared browser/server)
citypure.mjs          city merge/validate rules (shared browser/server)
core.mjs              the agent logic: route + answer + plan (server-side)
httputil.mjs          request/response helpers for the functions
api/*.mjs             Vercel serverless functions (thin wrappers over core.mjs)
server.js             local dev server (mirrors the functions; not used on Vercel)
```

## License

MIT.
