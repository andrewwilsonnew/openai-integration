import {
  Agent,
  MCPServerStdio,
  MCPServerStreamableHttp,
  RunToolCallItem,
  RunToolCallOutputItem,
  hostedMcpTool,
  run,
  type RunItem,
} from "@openai/agents";
import { fileURLToPath } from "node:url";
import { config } from "./config.ts";
import { Briefing, type BriefingResponse, type ToolCallTrace, type VerifiedFlag } from "./types.ts";

const INSTRUCTIONS = `You are a buy-side analyst writing a morning briefing for a portfolio manager.

For every ticker you are given:
1. Call get_quote. If it fails, the ticker is unknown: return name, price and changePct as null, no flags, and say so in the summary.
2. Call search_news with the ticker and days=7.
3. Decide which results could be material to someone holding the stock: earnings and guidance, regulatory action, fines, product recalls, large contracts, export or licence changes, management departures under pressure. Ignore routine items (sponsorships, conference talks, minor hires), listicles that only mention the company in passing, and stories that are not about this company at all (keyword search returns some).
4. Call get_article for each story you might flag. Never flag a story you have not read in full.
5. If two articles cover the same event, flag it once, citing the most informative article.

For each flag, quote the evidence exactly as it appears in the article body. Do not paraphrase inside the evidence field.
Be calibrated: an empty flags list is the right answer when nothing material happened. Never invent facts or numbers that are not in the articles.`;

type McpClient = MCPServerStdio | MCPServerStreamableHttp;
let client: Promise<McpClient> | undefined;

/**
 * The MCP connection used for the agent's tools (stdio/http) and for verifying citations.
 * In hosted mode OpenAI calls the MCP server, so this connection is only used for verification.
 */
function mcpClient(): Promise<McpClient> {
  client ??= (async () => {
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
        : new MCPServerStreamableHttp({ name: "market-news", url: config.mcpUrl, cacheToolsList: true });
    await server.connect();
    return server;
  })().catch((err) => {
    client = undefined;
    throw err;
  });
  return client;
}

export async function closeMcp() {
  const c = client;
  client = undefined;
  await (await c)?.close();
}

function createAgent(mcp: McpClient, model: string) {
  const base = { name: "Portfolio news analyst", instructions: INSTRUCTIONS, model, outputType: Briefing };
  return config.mcpTransport === "hosted"
    ? new Agent({ ...base, tools: [hostedMcpTool({ serverLabel: "market_news", serverUrl: config.mcpUrl, requireApproval: "never" })] })
    : new Agent({ ...base, mcpServers: [mcp] });
}

export async function generateBriefing(tickers: string[], opts: { model?: string } = {}): Promise<BriefingResponse> {
  const started = Date.now();
  const model = opts.model ?? config.model;
  const mcp = await mcpClient();
  const result = await run(createAgent(mcp, model), `Tickers: ${tickers.join(", ")}`, { maxTurns: 40 });
  const briefing = result.finalOutput;
  if (!briefing) throw new Error("The agent finished without a briefing");

  const holdings = await Promise.all(
    briefing.holdings.map(async (h) => ({ ...h, flags: await Promise.all(h.flags.map((f) => verifyFlag(mcp, f))) })),
  );
  return {
    holdings,
    trace: toTrace(result.newItems),
    model,
    newsMode: config.newsMode,
    mcpTransport: config.mcpTransport,
    elapsedMs: Date.now() - started,
  };
}

/** Check a citation against the MCP server's copy of the article. URLs come from the source, never from the model. */
async function verifyFlag(mcp: McpClient, flag: Briefing["holdings"][number]["flags"][number]): Promise<VerifiedFlag> {
  const res = await mcp.callToolResult("get_article", { id: flag.articleId });
  const article = res.isError ? null : (res.structuredContent as { body: string; url: string; source: string; publishedAt: string } | undefined);
  if (!article) {
    return { ...flag, url: null, source: null, publishedAt: null, verified: false, verificationNote: "Cited article does not exist" };
  }
  const quoted = evidenceInText(flag.evidence, article.body);
  return {
    ...flag,
    url: article.url,
    source: article.source,
    publishedAt: article.publishedAt,
    verified: quoted,
    verificationNote: quoted ? null : "Evidence is not a verbatim quote from the article",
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

export function evidenceInText(evidence: string, text: string): boolean {
  const e = normalise(evidence);
  return e.length >= 12 && normalise(text).includes(e);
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
    const raw = item.rawItem;
    if (raw.type === "function_call") {
      trace.push({ name: raw.name, arguments: raw.arguments, output: outputs.get(raw.callId) ?? null });
    } else if (raw.type === "hosted_tool_call") {
      trace.push({ name: raw.name, arguments: raw.arguments ?? "", output: raw.output ?? null });
    }
  }
  return trace;
}
