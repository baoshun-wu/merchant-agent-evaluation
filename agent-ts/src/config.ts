import { loadEnvFile } from "node:process";
import { z } from "zod";
try {
  loadEnvFile();
} catch (e) {
  if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
}
const env = process.env;
export const config = {
  port: Number(env.PORT ?? "7001"),
  host: env.HOST ?? "127.0.0.1",
  javaBaseUrl: (env.SHOP_API_BASE ?? "http://127.0.0.1:8000").replace(/\/+$/, ""),
  internalToken: env.SHOP_INTERNAL_TOKEN || "dev-internal-token-change-me",
  llmApiKey: env.SHOP_LLM_API_KEY ?? "",
  db: env.SHOP_AGENT_DB || "data/merchant.sqlite",
  redis: env.SHOP_REDIS_URL,
  pg: env.SHOP_PGVECTOR_URL,
  embedding: env.SHOP_EMBEDDING_ENDPOINT,
  mcp: env.SHOP_TOOL_TRANSPORT === "mcp",
};
if (!["localhost", "127.0.0.1", "::1"].includes(config.host) && !env.SHOP_INTERNAL_TOKEN)
  throw Error("非本机监听必须配置 SHOP_INTERNAL_TOKEN");
export const settingsSchema = z.object({
  specialist: z.boolean().default(false),
  model: z.enum(["auto", "deepseek-flash", "deepseek-v4-pro"]),
  strategy: z.enum(["baseline", "hybrid", "rerank", "rewrite", "agent"]),
  prompt: z.string().trim().max(1600),
  maxTurns: z.number().int().min(2).max(6),
  maxTools: z.number().int().min(1).max(10),
  timeout: z.number().int().min(5).max(45),
  tokenBudget: z.number().int().min(4000).max(64000),
  inputPrice: z.number().nonnegative().max(99999),
  outputPrice: z.number().nonnegative().max(99999),
  cachePrice: z.number().nonnegative().max(99999),
});
export type Settings = z.infer<typeof settingsSchema>;
export const defaults = settingsSchema.parse({
  model:
    env.SHOP_LLM_MODEL === "deepseek-v4-flash" ? "deepseek-flash" : env.SHOP_LLM_MODEL || "deepseek-flash",
  strategy: "agent",
  prompt: "用简洁中文回答，先说结论，再解释适用条件。",
  maxTurns: 4,
  maxTools: 6,
  timeout: 35,
  tokenBudget: 16000,
  inputPrice: 0,
  outputPrice: 0,
  cachePrice: 0,
});
