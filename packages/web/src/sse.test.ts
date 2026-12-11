import assert from "node:assert/strict";
import { test } from "node:test";
import { readSse, type SseMessage } from "./sse.ts";

function streamOf(...chunks: string[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(new TextEncoder().encode(c));
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>) {
  const out: SseMessage[] = [];
  for await (const m of readSse(stream)) out.push(m);
  return out;
}

test("events split across chunks are reassembled", async () => {
  const out = await collect(streamOf('event: progress\ndata: {"tool":"get_q', 'uote"}\n\nevent: brief', "ing\ndata: {}\n\n"));
  assert.deepEqual(out, [
    { event: "progress", data: '{"tool":"get_quote"}' },
    { event: "briefing", data: "{}" },
  ]);
});

test("multi-line data, CRLF, comments and a final event without a blank line", async () => {
  const out = await collect(streamOf(": keep-alive\r\n\r\ndata: a\r\ndata: b\r\n\r\nevent: error\ndata: x"));
  assert.deepEqual(out, [
    { event: "message", data: "a\nb" },
    { event: "error", data: "x" },
  ]);
});

test("a multi-byte character split across chunks survives", async () => {
  const bytes = new TextEncoder().encode("data: “quoted”\n\n");
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, 7)); // splits the 3-byte “
      controller.enqueue(bytes.slice(7));
      controller.close();
    },
  });
  assert.deepEqual(await collect(stream), [{ event: "message", data: "“quoted”" }]);
});
