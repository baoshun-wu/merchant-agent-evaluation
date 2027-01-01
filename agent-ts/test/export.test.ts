import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";

// 用回环接收器验证 OTLP/HTTP 编码，不向任何外部追踪服务发数据。
test("OTLP 导出保留节点和 trace ID，排除原始问答", async () => {
  const bodies: Buffer[] = [];
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const piece of req) parts.push(piece);
    if (
      req.method === "POST" &&
      req.url === "/v1/traces" &&
      req.headers["content-type"] === "application/json"
    )
      bodies.push(Buffer.concat(parts));
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    Object.assign(process.env, {
      SHOP_AGENT_DB: ":memory:",
      SHOP_LLM_API_KEY: "",
      SHOP_PROCESS_MODEL_LIMIT: "0",
      LANGFUSE_PUBLIC_KEY: "",
      LANGFUSE_SECRET_KEY: "",
      SHOP_OTLP_TRACES: "http://127.0.0.1:" + addr.port + "/v1/traces",
    });
    const { Chain, flushTraces } = await import("../src/trace");
    const chain = new Chain("demo", "PRIVATE_QUESTION", "demo");
    const child = chain.start("rag.retrieve");
    chain.end(child, { corpus: 10 });
    chain.finish("ok", "PRIVATE_ANSWER", [], false);
    await flushTraces();
    const exported = Buffer.concat(bodies);
    assert.equal(bodies.length, 1);
    const spans = JSON.parse(exported.toString()).resourceSpans[0].scopeSpans[0].spans;
    assert.equal(spans.length, 2);
    assert.equal(spans.find((s: { name: string }) => s.name === "rag.retrieve").parentSpanId, chain.root);
    for (const span of spans) assert.equal(span.traceId, chain.row.id);
    assert.ok(exported.includes("merchant.chat"));
    assert.ok(exported.includes("rag.retrieve"));
    assert.ok(!exported.includes("PRIVATE_"));
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
