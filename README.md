# Portfolio News Briefing

An agent that reads the news for a watchlist and tells a portfolio manager what is material, with a verified quote from the source for every claim.

Built with the OpenAI Agents SDK (Responses API) calling tools on an MCP server, a React front end, and an eval suite that gates changes.

```
React (Vite) ──► Agent API (Hono) ──► OpenAI Agents SDK ──► Responses API
                      │                      │
                      │                      └─ MCP tools: get_quote, search_news, get_article
                      │                                         │
                      └─ verifies every citation ──────────────►┤
                                                                ▼
                                                 market-news MCP server
                                           (fictional demo market | Finnhub)
```

## What it does

For each ticker the agent gets a quote, searches the last 7 days of news, reads the full text of anything that might matter, and returns a structured briefing. Each flagged story has an impact (positive, negative, mixed), a materiality rating, a short explanation and an evidence quote.

The model is not trusted with links or citations. After the run, the API fetches each cited article from the MCP server itself, checks that the evidence quote appears verbatim, and takes the URL and source from the article rather than the model. The UI shows which quotes were verified and lists every tool call the agent made.

## Packages

| Package | What it is |
| --- | --- |
| `packages/news-mcp` | MCP server (TypeScript SDK v2) with read-only tools, served over stdio or Streamable HTTP. Data comes from a fictional fixture market or Finnhub. |
| `packages/agent` | The briefing agent and the HTTP API the front end calls. |
| `packages/web` | React front end. |
| `packages/evals` | Eval cases, ground-truth labels, scoring and a model-graded judge. |

## Running it

Needs Node 22+ and an OpenAI API key.

```sh
npm install
cp .env.example .env        # add OPENAI_API_KEY
npm run dev                 # API on :8788, UI on http://localhost:5173
```

By default the agent uses the fictional demo market, so no other keys are needed. For real data, set `NEWS_MODE=live` and `FINNHUB_API_KEY` (free tier).

### How the agent reaches the MCP server

`MCP_TRANSPORT` in `.env` picks one of three:

- `stdio` (default): the API spawns the MCP server as a child process.
- `http`: run `npm run mcp:http` and the agent connects to `MCP_URL` over Streamable HTTP.
- `hosted`: OpenAI's Responses API calls the MCP server directly. `MCP_URL` must be reachable from the internet, e.g. through a `cloudflared` tunnel. The API still connects to it itself to verify citations.

## Evals

```sh
npm run evals                               # every case once, with the judge
npm run evals -- --repeats 3                # the agent isn't deterministic, so run it more than once
npm run evals -- --case quiet-name --no-judge
```

Evals always run against the fictional market (`packages/news-mcp/fixtures/market.json`), where ground truth is known (`packages/evals/cases/labels.json`). The market includes deliberate traps: a park that shares the company's name, two articles on the same recall, a listicle that mentions a company in passing, a company with only routine news, and an unknown ticker.

Each run is scored on:

| Check | How |
| --- | --- |
| Material recall | Every material story for the tickers is flagged |
| Noise | Nothing labelled as noise is flagged |
| Duplicates | Each story is flagged once, even when several articles cover it |
| Impact | Direction matches the label |
| Citations | The evidence is a verbatim quote from the cited article (checked in code) |
| Unknown tickers | Reported as unknown, not guessed |
| Grounding | A model judge checks the explanation adds no facts that aren't in the article |

A run passes only if every check passes. The command exits non-zero on any failure, so it can gate CI. Full results are written to `packages/evals/results/`.

OpenAI shut down its hosted Evals API in November 2026, so the harness runs locally and uses the Responses API with structured outputs for the judge.

## Tests

```sh
npm test         # MCP server over stdio, fixture search, citation check, scoring
npm run typecheck
```

These need no API key.

## Status

- [x] MCP server, agent, citation verification, UI, eval harness
- [ ] Run the evals against the current models and record a baseline
- [ ] Stream progress to the UI while the agent works
- [ ] Deploy with the hosted MCP transport
