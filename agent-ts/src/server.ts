import Fastify from "fastify";
import { z } from "zod";
import { config, settingsSchema } from "./config";
import { answerChat, requestCount } from "./chat";
import { get, list, put, prune, settings } from "./store";
import { experiment, mutateCases, review, type Experiment, type Sample } from "./eval";
import { flushTraces, newId, type RecordRow } from "./trace";

const request = z.object({
  message: z.string().trim().min(1).max(2000),
  session_id: z.string().trim().max(128).optional(),
  agent_id: z.string().min(1).max(160).optional(),
  request_id: z.string().max(255).optional(),
  history_ms: z.number().nonnegative().optional(),
  demo: z.boolean().default(true),
  context: z
    .object({
      product_id: z.string().max(128).optional(),
      image: z.string().max(1400000).optional(),
      history: z
        .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(2000) }))
        .max(20)
        .optional(),
    })
    .optional(),
});
const failure = {
  type: "processing_error",
  code: "LLM_UNAVAILABLE",
  message: "智能体暂不可用，请检查模型配置及服务状态",
};
export function createServer() {
  const app = Fastify({
    logger: true,
    bodyLimit: 1700000,
    logController: new Fastify.LogController({ disableRequestLogging: true }),
  });
  app.addHook("onClose", async () => flushTraces());
  app.addHook("onRequest", async (req, res) => {
    if (req.url !== "/healthz" && req.headers["x-internal-token"] !== config.internalToken)
      return res.code(401).send({ code: "UNAUTHORIZED" });
  });
  app.get("/healthz", async () => ({ ok: true, service: "shop-agent-ts" }));
  app.post("/internal/v1/chat", async (req, res) => {
    const parsed = request.safeParse(req.body);
    if (!parsed.success) return res.code(400).send({ code: "INVALID_PARAMS" });
    try {
      const { record, ...out } = await answerChat(
        { ...parsed.data, agent_id: "acp:" + (parsed.data.agent_id ?? "platform") },
        { parent: String(req.headers.traceparent ?? "") },
      );
      return out;
    } catch (e) {
      req.log.warn({ type: (e as Error).name }, "agent failure");
      return res.code(502).send(failure);
    }
  });
  app.post("/internal/v1/stream", async (req, res) => {
    res.hijack();
    res.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
    });
    const stop = new AbortController();
    res.raw.on("close", () => stop.abort());
    const push = (event: string, data: unknown) => {
      if (!res.raw.destroyed) res.raw.write("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n");
    };
    try {
      const parsed = request.parse(req.body);
      const { record, ...out } = await answerChat(
        { ...parsed, agent_id: "seller" },
        { demo: parsed.demo, push, signal: stop.signal, parent: String(req.headers.traceparent ?? "") },
      );
      // 先校验引用再释放正文，实时步骤在生成期间已经发送。
      for (const chunk of out.answer.match(/.{1,14}[\n]?|\n/gu) ?? []) push("text", chunk);
      push("done", out);
    } catch {
      push("failure", failure);
    }
    res.raw.end();
  });
  app.post("/internal/v1/manage", async (req, res) => {
    try {
      const { action, data } = z.object({ action: z.string(), data: z.unknown().optional() }).parse(req.body);
      switch (action) {
        case "overview":
          return {
            requests: requestCount(),
            traces: list<RecordRow>("trace", 200),
            cases: list<Sample>("case", 300).sort((a, b) => a.id.localeCompare(b.id)),
            runs: list<Experiment>("experiment", 16).map(({ rows, ...run }) => run),
            settings: settings(),
            versions: list("version", 10),
            ready: !!config.llmApiKey,
            transport: config.mcp ? "MCP" : "Pi",
            encoder: config.embedding ? "Embedding" : "Hash",
            storage: config.pg ? "pgvector" : "Local",
            memory: config.redis ? "Redis + SQLite" : "SQLite",
            otel: !!process.env.SHOP_OTLP_TRACES,
          };
        case "experiment":
          return await experiment(data);
        case "review":
          return await review(data);
        case "detail":
          return get("experiment", z.string().parse(data)) ?? {};
        case "save":
        case "delete":
          return mutateCases(action, data);
        case "configure": {
          const cfg = settingsSchema.parse(data);
          put("version", newId(), { time: Date.now(), settings: settings() });
          prune("version", 10);
          put("config", "current", cfg);
          return { ok: true };
        }
        default:
          throw Error();
      }
    } catch (e) {
      req.log.warn({ type: (e as Error).name }, "manage request rejected");
      return res.code(400).send({ error: { message: "参数无效、实验忙或数据集超过 300 题，请检查设置。" } });
    }
  });
  return app;
}
