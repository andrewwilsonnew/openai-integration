import {
  Agent,
  MCPServerStdio,
  MCPServerStreamableHttp,
  RunToolCallItem,
  RunToolCallOutputItem,
  hostedMcpTool,
  run,
  type Model,
  type RunItem,
} from "@openai/agents";
import { fileURLToPath } from "node:url";
import { config } from "./config.ts";
import { Briefing, type BriefingResponse, type ProgressEvent, type ToolCallTrace, type VerifiedFlag } from "./types.ts";

const INSTRUCTIONS = `You are a buy-side analyst writing a morning briefing for a portfolio manager.

For every ticker you are given:
1. Call get_quote. If it fails, the ticker is unknown: return name, price and changePct as null, no flags, and say so in the summary.
2. Call search_news with the ticker and days=7.
3. Decide which results could be material to someone holding the stock: earnings and guidance, regulatory action, fines, product recalls, large contracts, export or licence changes, management departures under pressure. Ignore routine items (sponsorships, conference talks, minor hires), listicles that only mention the company in passing, and stories that are not about this company at all (keyword search returns some).
4. Call get_article for each story you might flag. Never flag a story you have not read in full.
5. If two articles cover the same event, flag it once, citing the most informative article.

Unconfirmed reports (stories resting on anonymous sources, "people familiar with the matter" or "sources say") are not facts. Do not flag one on its own. If a later article confirms or denies it, judge the story by the later article and cite that one.

When articles disagree on a figure: if one corrects the other, use the corrected figure. If nothing settles which is right, the why must give every figure, say where each came from and that they conflict. Never present one of them as the fact.

For each flag, the evidence is the one sentence (two at most, under 300 characters) from the article body that best supports the why, copied exactly as one continuous passage. Do not paraphrase, join separate sentences, leave words out or quote whole paragraphs.
Be calibrated: an empty flags list is the right answer when nothing material happened. Never invent facts or numbers that are not in the articles.`;

type McpClient = MCPServerStdio | MCPServerStreamableHttp;
let client: Promise<McpClient> | undefined;

/**
 * The MCP connection used for the agent's tools (stdio/http) and for verifying citations.
 * In hosted mode OpenAI calls the MCP server, so this connection is only used for verification.
 */
function mcpClient(): Promise<McpClient> {
  client ??= connectMcp().catch((err) => {
    client = undefined;
    throw err;
  });
  return client;
}

async function connectMcp(): Promise<McpClient> {
  const server: McpClient =
    config.mcpTransport === "stdio"
      ? new MCPServerStdio({
          name: "market-news",
          command: process.execPath,
          args: ["--import", "tsx", fileURLToPath(new URL("../../news-mcp/src/stdio.ts", import.meta.url))],
          cwd: fileURLToPath(new URL("../../news-mcp/", import.meta.url)),
          env: { ...process.env } as Record<string, string>,
          cacheToolsList: true,
        })
      : new MCPServerStreamableHttp({
          name: "market-news",
          url: config.mcpUrl,
          cacheToolsList: true,
          requestInit: config.mcpToken ? { headers: { Authorization: `Bearer ${config.mcpToken}` } } : undefined,
          fetch: config.mcpFetch,
        });
  await server.connect();
  return server;
}

export async function closeMcp() {
  const c = client;
  client = undefined;
  await (await c)?.close();
}

function createAgent(mcp: McpClient, model: string | Model) {
  const base = { name: "Portfolio news analyst", instructions: INSTRUCTIONS, model, outputType: Briefing };
  if (config.mcpTransport !== "hosted") return new Agent({ ...base, mcpServers: [mcp] });
  const hosted = hostedMcpTool({
    serverLabel: "market_news",
    serverUrl: config.mcpUrl,
    requireApproval: "never",
    ...(config.mcpToken && { authorization: config.mcpToken }),
  });
  return new Agent({ ...base, tools: [hosted] });
}

export async function generateBriefing(
  tickers: string[],
  /** `model` is a model name, or a Model object (another provider, or a scripted model in tests). */
  opts: { model?: string | Model; onProgress?: (event: ProgressEvent) => void } = {},
): Promise<BriefingResponse> {
  const started = Date.now();
  const model = opts.model ?? config.model;
  const mcp = config.mcpPerRun ? await connectMcp() : await mcpClient();
  try {
    return await runBriefing(mcp, tickers, model, started, opts.onProgress);
  } finally {
    if (config.mcpPerRun) await mcp.close();
  }
}

async function runBriefing(
  mcp: McpClient,
  tickers: string[],
  model: string | Model,
  started: number,
  onProgress?: (event: ProgressEvent) => void,
): Promise<BriefingResponse> {
  const result = await run(createAgent(mcp, model), `Tickers: ${tickers.join(", ")}`, { maxTurns: 40, stream: true });

  // Headlines seen in search results, so "get_article(hlvn-001)" can be shown as the story's headline.
  const headlines = new Map<string, string>();
  for await (const event of result) {
    if (event.type !== "run_item_stream_event") continue;
    if (event.name === "tool_output" && event.item instanceof RunToolCallOutputItem) {
      rememberHeadlines(event.item.output, headlines);
    } else if (event.name === "tool_called" && event.item instanceof RunToolCallItem) {
      const call = toolCallOf(event.item.rawItem);
      if (!call) continue;
      onProgress?.({ tool: call.name, label: describeToolCall(call.name, call.arguments, headlines) });
      // Hosted MCP calls arrive with their output and have no separate tool_output event.
      if (call.output) rememberHeadlines(call.output, headlines);
    }
  }
  await result.completed;
  if (result.error) throw result.error;
  const briefing = result.finalOutput;
  if (!briefing) throw new Error("The agent finished without a briefing");

  const holdings = await Promise.all(
    briefing.holdings.map(async (h) => ({ ...h, flags: await Promise.all(h.flags.map((f) => verifyFlag(mcp, f))) })),
  );
  return {
    holdings,
    trace: toTrace(result.newItems),
    model: typeof model === "string" ? model : "custom",
    newsMode: config.newsMode,
    mcpTransport: config.mcpTransport,
    elapsedMs: Date.now() - started,
  };
}

/** Check a citation against the MCP server's copy of the article. URLs come from the source, never from the model. */
async function verifyFlag(mcp: McpClient, flag: Briefing["holdings"][number]["flags"][number]): Promise<VerifiedFlag> {
  const res = await mcp.callToolResult("get_article", { id: flag.articleId });
  const article = res.isError
    ? null
    : (res.structuredContent as { body: string; url: string; source: string; publishedAt: string } | undefined);
  if (!article) {
    return { ...flag, url: null, source: null, publishedAt: null, verified: false, verificationNote: "Cited article does not exist" };
  }
  const note = checkEvidence(flag.evidence, article.body);
  return {
    ...flag,
    url: article.url,
    source: article.source,
    publishedAt: article.publishedAt,
    verified: note === null,
    verificationNote: note,
  };
}

const normalise = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[\s"'.…]+|[\s"'.…]+$/g, "");

/** A quote longer than this stops pinpointing the claim; quoting a whole article would always "verify". */
export const MAX_EVIDENCE_CHARS = 300;

/** Null if the evidence is a short verbatim quote from the text, otherwise why not. */
export function checkEvidence(evidence: string, text: string): string | null {
  if (!evidenceInText(evidence, text)) return "Evidence is not a verbatim quote from the article";
  if (evidence.trim().length > MAX_EVIDENCE_CHARS)
    return `Evidence is ${evidence.trim().length} characters; the limit is ${MAX_EVIDENCE_CHARS}`;
  return null;
}

export function evidenceInText(evidence: string, text: string): boolean {
  const e = normalise(evidence);
  return e.length >= 12 && normalise(text).includes(e);
}

/** A human-readable line for a tool call, for the progress feed. */
export function describeToolCall(name: string, args: string, headlines: ReadonlyMap<string, string> = new Map()): string {
  let a: Record<string, unknown> = {};
  try {
    a = JSON.parse(args) as Record<string, unknown>;
  } catch {
    // Partial or missing arguments: fall back to the tool name.
  }
  const ellipsis = (s: string) => (s.length > 70 ? `${s.slice(0, 70).trimEnd()}…` : s);
  switch (name) {
    case "get_quote":
      return `Getting the price of ${String(a.ticker ?? "a ticker")}`;
    case "search_news":
      return `Searching ${String(a.days ?? 7)} days of news for ${String(a.query ?? "the company")}`;
    case "get_article": {
      const headline = typeof a.id === "string" ? headlines.get(a.id) : undefined;
      return headline ? `Reading “${ellipsis(headline)}”` : `Reading article ${String(a.id ?? "")}`.trimEnd();
    }
    default:
      return `Calling ${name}`;
  }
}

/**
 * Calls `onObject` for every object inside a tool output, unwrapping JSON strings, arrays, MCP text content
 * and search results' `articles`, whatever shape the SDK hands the output over in.
 */
export function visitToolOutput(output: unknown, onObject: (o: Record<string, unknown>) => void) {
  const visit = (value: unknown): void => {
    if (typeof value === "string") {
      try {
        visit(JSON.parse(value));
      } catch {
        // Not JSON: nothing inside.
      }
    } else if (Array.isArray(value)) {
      value.forEach(visit);
    } else if (value && typeof value === "object") {
      const o = value as Record<string, unknown>;
      onObject(o);
      if (o.type === "text" && typeof o.text === "string") visit(o.text); // MCP text content
      if (Array.isArray(o.articles)) visit(o.articles);
    }
  };
  visit(output);
}

/** Collect id → headline from a search_news result. */
export function rememberHeadlines(output: unknown, headlines: Map<string, string>) {
  visitToolOutput(output, (o) => {
    if (typeof o.id === "string" && typeof o.headline === "string") headlines.set(o.id, o.headline);
  });
}

function toTrace(items: RunItem[]): ToolCallTrace[] {
  const outputs = new Map<string, string>();
  for (const item of items) {
    if (item instanceof RunToolCallOutputItem && "callId" in item.rawItem) {
      outputs.set(item.rawItem.callId, typeof item.output === "string" ? item.output : JSON.stringify(item.output));
    }
  }
  const trace: ToolCallTrace[] = [];
  for (const item of items) {
    if (!(item instanceof RunToolCallItem)) continue;
    const call = toolCallOf(item.rawItem);
    if (!call) continue;
    const output = item.rawItem.type === "function_call" ? outputs.get(item.rawItem.callId) : call.output;
    trace.push({ name: call.name, arguments: call.arguments, output: output ?? null });
  }
  return trace;
}

type RawToolCall = RunToolCallItem["rawItem"];

/**
 * The MCP tool behind a tool call item. A hosted MCP call is a `hosted_tool_call` named "mcp_call",
 * with the tool's own name and arguments in the Responses API item kept as providerData.
 * Tool listing calls (mcp_list_tools) and other hosted tools return undefined.
 */
export function toolCallOf(raw: RawToolCall): { name: string; arguments: string; output?: string } | undefined {
  if (raw.type === "function_call") return { name: raw.name, arguments: raw.arguments };
  if (raw.type !== "hosted_tool_call") return undefined;
  const data = (raw.providerData ?? {}) as Record<string, unknown>;
  if (data.type !== "mcp_call" || typeof data.name !== "string") return undefined;
  return {
    name: data.name,
    arguments: typeof data.arguments === "string" ? data.arguments : "",
    output: typeof raw.output === "string" ? raw.output : undefined,
  };
}
