import { createHash } from "node:crypto";
import { Pool } from "pg";
import { config, type Settings } from "./config";
import type { Catalog, Knowledge } from "./mall";
import type { Chain } from "./trace";

const pool = config.pg
  ? new Pool({ connectionString: config.pg, max: 3, connectionTimeoutMillis: 2000, statement_timeout: 4000 })
  : null;
const phrases: [RegExp, string][] = [
  [/掉水|泡水|淋湿|进液|浸水|泡过/, "进水 保修"],
  [/印上|名字|刻名|刻字|个性化|刻上/, "刻字 定制"],
  [/寄回|不喜欢|不想要|退吗|能退|退掉/, "退货"],
  [/邮费|邮资|包邮|附加费/, "运费"],
  [/返修|修理|免费修|修吗/, "维修 保修"],
  [/票据|开票/, "发票"],
  [/送到|到货|寄到/, "快递 配送"],
  [/降价|打折|赠送/, "优惠 赠品"],
  [/修多久|保多久/, "保修期"],
  [/刻几个|加名字/, "刻字 字符"],
];
export function rewrite(q: string, history: string) {
  const follow = /(?:^|，)(那|这个|它|还能|能退|如果|多久|多少|第二|可以吗)/.test(q);
  const previous = follow ? history.slice(-260) : "";
  const terms = phrases.filter(([p]) => p.test(previous + q)).map(([, word]) => word);
  if (follow && /定制|刻字/.test(previous) && !/普通|未定制|换个/.test(q)) terms.push("定制商品");
  return [q, ...new Set(terms)].join(" ");
}
function tokens(text: string) {
  const terms: string[] = [];
  for (const s of text.toLowerCase().match(/[\u4e00-\u9fff]+|[a-z0-9]+/g) ?? []) {
    if (/^[a-z0-9]/.test(s)) terms.push(s);
    else for (let i = 1; i < s.length; i++) terms.push(s.slice(i - 1, i + 1));
  }
  return terms;
}
export function bm25(query: string, texts: string[]) {
  const docs = texts.map(tokens),
    avg = docs.reduce((s, a) => s + a.length, 0) / docs.length || 1;
  const words = [...new Set(tokens(query))].slice(0, 100);
  const freq = docs.map((doc) => {
    const m = new Map<string, number>();
    for (const t of doc) m.set(t, (m.get(t) ?? 0) + 1);
    return m;
  });
  const idf = words.map((w) => Math.log((docs.length + 1) / (0.5 + freq.filter((m) => m.has(w)).length)));
  return docs.map((doc, i) =>
    words.reduce((s, w, k) => {
      const tf = freq[i].get(w) ?? 0;
      return s + (idf[k] * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * doc.length) / avg));
    }, 0),
  );
}
const vecCache = new Map<string, number[]>();
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
function local(text: string) {
  // 可离线复现的词项哈希向量，不能等同于神经网络 Embedding。
  const v = new Array(512).fill(0);
  for (const t of tokens(text)) {
    let h = 0;
    for (const c of t) h = (h * 131 + c.charCodeAt(0)) >>> 0;
    v[h % 512] += (h >>> 9) & 1 ? 1 : -1;
  }
  return v;
}
async function vectors(texts: string[], signal: AbortSignal, offline: boolean) {
  if (offline || !config.embedding) return texts.map(local);
  const missing = texts.filter((t) => !vecCache.has(t));
  const out = new Map(vecCache);
  for (let i = 0; i < missing.length; i += 32) {
    const input = missing.slice(i, i + 32);
    const res = await fetch(config.embedding, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(process.env.SHOP_EMBEDDING_KEY
          ? { Authorization: "Bearer " + process.env.SHOP_EMBEDDING_KEY }
          : {}),
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
      body: JSON.stringify({ model: process.env.SHOP_EMBEDDING_MODEL, input }),
    });
    if (!res.ok) throw Error("embedding unavailable");
    const data = ((await res.json()) as { data: { index: number; embedding: number[] }[] }).data;
    for (const row of data) out.set(input[row.index], row.embedding);
  }
  const result = texts.map((t) => out.get(t)!);
  if (result.some((v) => !v?.length || v.length !== result[0].length || !v.every(Number.isFinite)))
    throw Error("embedding format");
  if (vecCache.size > 1200) vecCache.clear();
  texts.slice(1).forEach((t, i) => vecCache.set(t, result[i + 1]));
  return result;
}
async function similarities(query: string, texts: string[], signal: AbortSignal, offline: boolean) {
  const [q, ...vs] = await vectors([query, ...texts], signal, offline);
  if (pool && !offline) {
    const keys = texts.map((t, i) => digest(t + JSON.stringify(vs[i])));
    await pool.query(
      "CREATE TABLE IF NOT EXISTS shop_vectors (id text PRIMARY KEY, embedding vector NOT NULL)",
    );
    const rows = await pool.query("SELECT id FROM shop_vectors WHERE id=ANY($1)", [keys]);
    const stored = new Set(rows.rows.map((row) => row.id));
    for (const [i, key] of keys.entries())
      if (!stored.has(key))
        await pool.query("INSERT INTO shop_vectors VALUES($1,$2::vector) ON CONFLICT DO NOTHING", [
          key,
          JSON.stringify(vs[i]),
        ]);
    const result = await pool.query(
      "SELECT id,1-(embedding <=> $1::vector) AS similarity FROM shop_vectors WHERE id=ANY($2)",
      [JSON.stringify(q), keys],
    );
    const scores = new Map(result.rows.map((r) => [r.id, Number(r.similarity)]));
    return keys.map((k) => scores.get(k) || 0);
  }
  const norm = (a: number[]) => Math.sqrt(a.reduce((n, x) => n + x * x, 0)) || 1;
  return vs.map((v) => v.reduce((s, x, i) => s + x * q[i], 0) / norm(v) / norm(q));
}
export async function retrieve(
  catalog: Catalog,
  q: string,
  history: string,
  strategy: Settings["strategy"],
  chain: Chain,
  parent: string,
  signal: AbortSignal,
  offline = false,
  channel: "auto"|"bm25"|"dense" = "auto",
) {
  const query = ["agent", "rewrite"].includes(strategy) ? rewrite(q, history) : q;
  const span = chain.start("rag.retrieve", parent, { strategy, rewritten: q !== query });
  try {
    if (strategy === "baseline") {
      const docs = await chain.scope.run(span, () => catalog.policies(q));
      chain.end(span, { ids: docs.map((d) => d.id), algorithm: offline ? "keyword demo" : "TF-IDF" });
      return docs;
    }
    const docs = (await chain.scope.run(span, () => catalog.policies())).filter(
      (d) => d.id !== "kb-unknown-01",
    );
    const texts = docs.map((d) => [d.title, d.keywords, d.title, d.content].join(" "));
    const bm = bm25(query, texts);
    let vec: number[] = [];
    try {
      if(channel!=="bm25")vec = await similarities(query, texts, signal, offline);
    } catch {
      chain.event("vector.fallback", span);
    }
    const ranks = (scores: number[], threshold: number) => {
      const sorted = scores
        .map((v, i) => ({ i, v }))
        .filter((x) => x.v > threshold)
        .sort((a, b) => b.v - a.v);
      return new Map(sorted.map((x, j) => [x.i, 1 / (61 + j)]));
    };
    const a = ranks(channel==="dense"?[]:bm, 0),
      b = ranks(vec, offline || !config.embedding ? 0.08 : 0.3);
    const scored = docs
      .map((doc, i) => {
        const rrf = (a.get(i) ?? 0) + (b.get(i) ?? 0);
        const keywords = (doc.keywords || "").split(/[,，、\s]+/).filter((k) => k && query.includes(k));
        const specific = doc.category === "custom" && /定制|刻字/.test(query) ? 0.1 : 0;
        const boost =
          strategy === "hybrid"
            ? 0
            : Math.min(0.05, keywords.length * 0.009) + specific + Math.min(0.02, bm[i] / 1000);
        return { ...doc, score: rrf ? rrf + boost : 0 };
      })
      .filter((d) => d.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    chain.end(span, {
      corpus: docs.length,
      ids: scored.map((d) => d.id),
      scores: scored.map((d) => +d.score.toFixed(5)),
      lexical: a.size,
      vector: b.size,
      encoder: channel==="bm25"?"none":!vec.length?"fallback":offline || !config.embedding ? "hash" : "embedding",
      reranked: strategy !== "hybrid",
    });
    return scored as Knowledge[];
  } catch (e) {
    chain.end(span, {}, true);
    throw e;
  }
}
