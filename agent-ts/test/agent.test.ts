import test from "node:test";
import assert from "node:assert/strict";
process.env.SHOP_AGENT_DB = ":memory:";
process.env.SHOP_PROCESS_MODEL_LIMIT = "0";
process.env.SHOP_LLM_API_KEY = "";
process.env.SHOP_EMBEDDING_ENDPOINT = "";
process.env.SHOP_REDIS_URL = "";
process.env.SHOP_OTLP_TRACES = "";
process.env.SHOP_PGVECTOR_URL = "";
process.env.SHOP_INTERNAL_TOKEN = "test-access";
const { createServer } = await import("../src/server");
const { answerChat } = await import("../src/chat");
const { experiment } = await import("../src/eval");
const { load, sessionKey } = await import("../src/session");
const { verify, fixedQuote } = await import("../src/prompt");
const { connectMcp } = await import("../src/mcp");
const { registry } = await import("../src/tools");
const { demoCatalog } = await import("../src/demo");
const { Chain } = await import("../src/trace");
const { defaults } = await import("../src/config");

test("卖家管理与内部聊天鉴权，未传 data 可以加载概览", async () => {
  const app = createServer();
  for (const path of ["manage", "stream", "chat"]) {
    const r = await app.inject({ method: "POST", url: "/internal/v1/" + path, payload: {} });
    assert.equal(r.statusCode, 401);
  }
  const opt = {
    method: "POST" as const,
    url: "/internal/v1/manage",
    headers: { "x-internal-token": "test-access" },
  };
  const r = await app.inject({ ...opt, payload: { action: "overview" } });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().cases.length, 100);
  assert.ok(!r.body.includes("test-access"));
  const invalid = await app.inject({
    ...opt,
    payload: { action: "configure", data: { ...defaults, maxTurns: 500 } },
  });
  assert.equal(invalid.statusCode, 400);
  const stream = await app.inject({
    ...opt,
    headers: { ...opt.headers, traceparent: "00-1234567890abcdef1234567890abcdef-1234567890abcdef-01" },
    url: "/internal/v1/stream",
    payload: { message: "比较两款杯子的容量", demo: true },
  });
  assert.match(stream.body, /event: step/);
  assert.match(stream.body, /event: done/);
  assert.match(stream.body, /"trace_id":"1234567890abcdef1234567890abcdef"/);
  assert.match(stream.body, /750ml/);
  await app.close();
});
test("同名会话隔离，保留恢复数据，并发消息按顺序压缩", async () => {
  const session_id = "equal";
  const ask = (agent_id: string, message: string) =>
    answerChat({ agent_id, session_id, message }, { demo: true });
  await answerChat(
    {
      session_id,
      agent_id: "A",
      message: "那还能退吗？",
      context: { history: [{ role: "user", content: "我要刻字" }] },
    },
    { demo: true },
  );
  assert.equal((await load(sessionKey("demo:A", session_id), [])).messages[0].content, "我要刻字");
  const b = await ask("B", "那还能退吗？");
  assert.doesNotMatch(b.answer, /定制商品/);
  await Promise.all(Array.from({ length: 8 }, (_, i) => ask("A", "定制周期？" + i)));
  const a = await load(sessionKey("demo:A", session_id), []);
  assert.ok(a.messages.length <= 12 && a.summary.includes("刻字"));
  assert.match(a.messages.at(-2)!.content, /7$/);
});
test("并行工具可追踪，分转元与定制价格正确", async () => {
  const r = await answerChat({ message: "推荐 150 元能刻字的杯子" }, { demo: true });
  assert.match(r.answer, /104.00/);
  assert.equal(r.citations.length, 2);
  assert.equal(r.record.spans.filter((s) => s.name.startsWith("tool.")).length, 2);
  for (const s of r.record.spans) if (s.parent) assert.ok(r.record.spans.some((p) => p.id === s.parent));
  assert.equal(r.record.usage.calls, 2);
});
test("伪造引用和交易承诺不能通过校验", () => {
  assert.equal(verify("可返现 [fake]", new Map()).invalid, true);
  assert.equal(verify("已为您下单", new Map()).invalid, true);
});
test("按件收费，超过预算、缺货和超长刻字分别处理", async () => {
  const chain = new Chain("test", "刻字", "demo");
  const quotes = new Map();
  const tool = registry({
    chain,
    signal: new AbortController().signal,
    history: "",
    offline: true,
    strategy: "agent",
    catalog: demoCatalog(),
    parents: new Map(),
    evidence: new Map(),
    seen: [],
    quotes,
  }).find((t) => t.tool.name === "calculateCustomPrice")!;
  try {
    const price = async (characters: number) =>
      tool.call({ id: "cup-500", characters }, "test") as Promise<{ quoted: boolean; total_yuan: string }>;
    for (const chars of [1, 2, 12]) assert.equal((await price(chars)).total_yuan, "104.00");
    const q = quotes.get("cup-500");
    assert.equal((await price(13)).quoted, false);
    assert.equal(quotes.has("cup-500"), false);
    assert.match(fixedQuote(q, "预算 100 元"), /超出预算/);
    assert.match(fixedQuote({ ...q, stock: 0 }, "预算 150 元"), /缺货/);
    assert.match(fixedQuote(q, "预算 104 元"), /上限内按件收费/);
  } finally {
    chain.finish("ok", "", [], false);
  }
});
test("没有模型配额时保留失败样本，避免实验只统计成功请求", async () => {
  const run = await experiment({ strategy: "agent", ids: ["shop-07-0"], live: true });
  assert.equal(run.passed, 0);
  assert.equal(run.rows[0].record.status, "error");
  assert.equal(run.rows[0].record.usage.calls, 0);
  await assert.rejects(experiment({ strategy: "agent", live: true }));
});
test("MCP 协议发现及执行，仅暴露 7 个只读工具", async () => {
  const chain = new Chain("test", "查询", "demo");
  const tools = registry({
    chain,
    signal: new AbortController().signal,
    history: "",
    offline: true,
    strategy: "agent",
    catalog: demoCatalog(),
    parents: new Map(),
    evidence: new Map(),
    seen: [],
  });
  const mcp = await connectMcp(tools);
  try {
    assert.equal(mcp.tools.length, 7);
    assert.ok(mcp.tools.every((t) => !t.name.match(/checkout|cart|write/i)));
    const stock = mcp.tools.find((t) => t.name === "checkStock")!;
    assert.match(JSON.stringify(await stock.execute("call", { id: "cup-500" })), /18/);
    await assert.rejects(stock.execute("call", { id: "../invalid" }));
  } finally {
    await mcp.close();
    chain.finish("ok", "", [], false);
  }
});
test("五种实验策略可运行且异常演练可定位", async () => {
  for (const strategy of ["baseline", "hybrid", "rerank", "rewrite", "agent"]) {
    const report = await experiment({
      strategy,
      ids: strategy === "agent" ? undefined : ["shop-12-0", "shop-23-0"],
    });
    assert.ok(report.rows.find((r) => r.sample.fault === "timeout")!.record.status === "fallback");
    if (strategy === "agent") {
      assert.equal(report.total, 100);
      assert.ok(report.rows.filter((r) => !r.sample.fault).every((r) => !r.score.failed.length));
      assert.equal(report.rows.filter((r) => r.score.failed.length).length, 8);
    }
  }
});
