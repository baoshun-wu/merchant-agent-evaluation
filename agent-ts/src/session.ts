import { createHash } from "node:crypto";
import { createClient } from "redis";
import { config } from "./config";
import type { State, Turn } from "./compact";
import { get, put, prune } from "./store";
const pending = new Map<string, Promise<unknown>>();
const ttl = 86400;
const cache = config.redis
  ? createClient({
      url: config.redis,
      socket: { reconnectStrategy: false, connectTimeout: 1200 },
      disableOfflineQueue: true,
    })
  : null;
if (cache) {
  cache.on("error", () => console.warn("Redis 不可用，使用 SQLite"));
  void cache.connect().catch(() => {});
}
export function sessionKey(agent: string, id: string) {
  return (
    "shop:" +
    createHash("sha256")
      .update(JSON.stringify([agent, id]))
      .digest("hex")
  );
}
export async function serial<T>(key: string, work: () => Promise<T>) {
  const task = (pending.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
  pending.set(key, task);
  try {
    return await task;
  } finally {
    if (pending.get(key) === task) pending.delete(key);
  }
}
export async function load(key: string, history: Turn[]): Promise<State> {
  let state: State | undefined;
  if (cache?.isReady) {
    try {
      state = JSON.parse((await cache.get(key)) || "null");
    } catch {}
  }
  state ??= get<State>("session", key);
  if (state && state.expires > Date.now()) return state;
  return { summary: "", messages: history.slice(-20), seen: [], expires: 0 };
}
export async function save(key: string, state: State) {
  state.expires = Date.now() + ttl * 1000;
  put("session", key, state);
  prune("session", 2000);
  if (cache?.isReady) await cache.set(key, JSON.stringify(state), { EX: ttl }).catch(() => {});
}
