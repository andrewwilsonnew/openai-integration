import { useEffect, useState, type FormEvent } from "react";
import type { BriefingResponse, ProgressEvent, ToolCallTrace, VerifiedFlag, VerifiedHolding } from "@oi/agent/types";
import { readSse } from "./sse.ts";

const REPO_URL = "https://github.com/andrewwilsonnew/openai-integration";

interface ServerConfig {
  model: string;
  newsMode: "fixtures" | "live";
  mcpTransport: string;
  hasApiKey: boolean;
}

const DEMO_TICKERS = ["HLVN", "MRDW", "QBRK", "CRVT"];
const LIVE_TICKERS = ["AAPL", "MSFT", "NVDA", "JPM"];

export function App() {
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [tickers, setTickers] = useState<string[]>(DEMO_TICKERS);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [briefing, setBriefing] = useState<BriefingResponse | null>(null);
  const [progress, setProgress] = useState<ProgressEvent[]>([]);

  useEffect(() => {
    fetch("/api/config")
      .then((r) => r.json())
      .then((c: ServerConfig) => {
        setConfig(c);
        if (c.newsMode === "live") setTickers(LIVE_TICKERS);
      })
      .catch(() => setError("Can't reach the API. Is `npm run dev` running?"));
  }, []);

  function addTicker(e: FormEvent) {
    e.preventDefault();
    const t = draft.trim().toUpperCase();
    if (/^[A-Z.]{1,8}$/.test(t) && !tickers.includes(t) && tickers.length < 8) setTickers([...tickers, t]);
    setDraft("");
  }

  async function generate() {
    setLoading(true);
    setError(null);
    setProgress([]);
    try {
      const res = await fetch("/api/briefing/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tickers }),
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `Request failed (${res.status})`);
      }
      let finished = false;
      for await (const message of readSse(res.body)) {
        const data = JSON.parse(message.data);
        if (message.event === "progress") setProgress((p) => [...p, data as ProgressEvent]);
        else if (message.event === "briefing") {
          setBriefing(data as BriefingResponse);
          finished = true;
        } else if (message.event === "error") throw new Error(data.error);
      }
      if (!finished) throw new Error("The connection closed before the briefing arrived");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="page">
      <header className="masthead">
        <div>
          <h1>Portfolio News Briefing</h1>
          <p className="sub">What in today's news matters to your holdings, with the evidence.</p>
          <p className="source">
            <a href={REPO_URL}>Source code, evals and how it works on GitHub</a>
          </p>
        </div>
        {config && (
          <dl className="meta">
            <div>
              <dt>Model</dt>
              <dd>{config.model}</dd>
            </div>
            <div>
              <dt>Data</dt>
              <dd>{config.newsMode === "fixtures" ? "Demo market (fictional)" : "Live (Finnhub)"}</dd>
            </div>
            <div>
              <dt>MCP</dt>
              <dd>{config.mcpTransport}</dd>
            </div>
          </dl>
        )}
      </header>

      {config && !config.hasApiKey && (
        <p className="banner warn">
          OPENAI_API_KEY isn't set on the server. Add it to <code>.env</code> and restart.
        </p>
      )}

      <section className="watchlist" aria-label="Watchlist">
        <ul className="chips">
          {tickers.map((t) => (
            <li key={t}>
              {t}
              <button type="button" aria-label={`Remove ${t}`} onClick={() => setTickers(tickers.filter((x) => x !== t))}>
                ×
              </button>
            </li>
          ))}
        </ul>
        <form onSubmit={addTicker}>
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add ticker" aria-label="Add ticker" maxLength={8} />
        </form>
        <button type="button" className="primary" disabled={loading || tickers.length === 0} onClick={generate}>
          {loading ? "Reading the news…" : "Generate briefing"}
        </button>
      </section>

      {error && <p className="banner error">{error}</p>}
      {loading && <Progress events={progress} />}

      {briefing && !loading && (
        <>
          <p className="status">
            {briefing.holdings.reduce((n, h) => n + h.flags.length, 0)} material stories · {briefing.trace.length} tool calls ·{" "}
            {(briefing.elapsedMs / 1000).toFixed(1)}s
          </p>
          <div className="holdings">
            {briefing.holdings.map((h) => (
              <HoldingCard key={h.ticker} holding={h} />
            ))}
          </div>
          <Trace trace={briefing.trace} />
        </>
      )}
    </div>
  );
}

function Progress({ events }: { events: ProgressEvent[] }) {
  return (
    <section className="progress" aria-live="polite" aria-label="What the agent is doing">
      <p className="status">
        {events.length === 0 ? "Starting the agent…" : `${events.length} tool call${events.length === 1 ? "" : "s"} so far`}
      </p>
      <ol>
        {events.map((e, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the feed only grows, and the same call can appear twice
          <li key={i} className={i === events.length - 1 ? "current" : ""}>
            <code>{e.tool}</code> {e.label}
          </li>
        ))}
      </ol>
    </section>
  );
}

function HoldingCard({ holding: h }: { holding: VerifiedHolding }) {
  const change = h.changePct ?? 0;
  return (
    <article className="holding">
      <header>
        <div>
          <h2>{h.ticker}</h2>
          <span className="name">{h.name ?? "Unknown ticker"}</span>
        </div>
        {h.price !== null && (
          <div className="price">
            {h.price.toFixed(2)}
            <span className={change < 0 ? "down" : change > 0 ? "up" : ""}>
              {change > 0 ? "+" : ""}
              {change.toFixed(1)}%
            </span>
          </div>
        )}
      </header>
      <p className="summary">{h.summary}</p>
      {h.flags.length === 0 ? <p className="quiet">Nothing material.</p> : h.flags.map((f) => <FlagView key={f.articleId} flag={f} />)}
    </article>
  );
}

function FlagView({ flag: f }: { flag: VerifiedFlag }) {
  return (
    <section className="flag">
      <div className="tags">
        <span className={`impact ${f.impact}`}>{f.impact}</span>
        <span className="materiality">{f.materiality}</span>
      </div>
      <h3>
        {f.url ? (
          <a href={f.url} target="_blank" rel="noreferrer">
            {f.headline}
          </a>
        ) : (
          f.headline
        )}
      </h3>
      <p>{f.why}</p>
      <blockquote>{f.evidence}</blockquote>
      <p className={`check ${f.verified ? "ok" : "bad"}`}>
        {f.verified ? "✓ Quote verified against the source" : `✗ ${f.verificationNote}`}
        {f.source && <> · {f.source}</>}
        {f.publishedAt && <> · {new Date(f.publishedAt).toLocaleString()}</>}
      </p>
    </section>
  );
}

function Trace({ trace }: { trace: ToolCallTrace[] }) {
  return (
    <details className="trace">
      <summary>Tool calls ({trace.length})</summary>
      <ol>
        {trace.map((t, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a response's trace never changes, and the same call can appear twice
          <li key={i}>
            <code>
              {t.name}({t.arguments})
            </code>
            {t.output && <pre>{t.output.length > 600 ? `${t.output.slice(0, 600)}…` : t.output}</pre>}
          </li>
        ))}
      </ol>
    </details>
  );
}
