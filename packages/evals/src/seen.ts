import { visitToolOutput } from "@oi/agent/briefing";
import type { ToolCallTrace } from "@oi/agent/types";

export interface SearchSnippet {
  id: string;
  headline: string;
  source: string;
  publishedAt: string;
  snippet: string;
}

/** What the agent saw in a run: articles it opened in full, and everything search showed it, as the tools returned it. */
export interface Seen {
  read: string[];
  snippets: SearchSnippet[];
}

export function whatTheAgentSaw(trace: ToolCallTrace[]): Seen {
  const read = new Set<string>();
  const snippets = new Map<string, SearchSnippet>();
  for (const call of trace) {
    if (call.name === "get_article") {
      const id = parse(call.arguments)?.id;
      if (typeof id === "string") read.add(id);
    } else if (call.name === "search_news" && call.output) {
      for (const s of searchResults(call.output)) snippets.set(s.id, s);
    }
  }
  return { read: [...read], snippets: [...snippets.values()] };
}

/** Search results from a tool output, which may be raw JSON or MCP text content wrapping it. */
function searchResults(output: string): SearchSnippet[] {
  const found: SearchSnippet[] = [];
  visitToolOutput(output, (o) => {
    if (isSnippet(o)) found.push({ id: o.id, headline: o.headline, source: o.source, publishedAt: o.publishedAt, snippet: o.snippet });
  });
  return found;
}

function isSnippet(o: Record<string, unknown>): o is Record<string, unknown> & SearchSnippet {
  return ["id", "headline", "source", "publishedAt", "snippet"].every((k) => typeof o[k] === "string");
}

function parse(text: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}
