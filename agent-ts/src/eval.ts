import { z } from "zod";
import { answerChat, judge } from "./chat";
import { newId, type RecordRow } from "./trace";
import { get, put, drop, list, prune, settings } from "./store";
import { settingsSchema } from "./config";
export const sample = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  category: z.string().trim().min(1).max(32),
  question: z.string().trim().min(1).max(800),
  previous: z.string().max(500).default(""),
  must: z.string().trim().min(1).max(200),
  avoid: z.string().max(200).default(""),
  tool: z.string().max(50).default(""),
  evidence: z.string().max(100).default(""),
  fault: z.enum(["timeout", "wrong-number", "fake-id", ""]).default(""),
});
export type Sample = z.infer<typeof sample>;
type Row = [string, string, string, string?, string?, string?, string?, Sample["fault"]?];
const K = "searchKnowledge";
const groups: Row[] = [
  ["商品规格", "云杉保温杯容量多少？", "500ml", "getProductDetail", "cup-500"],
  ["商品规格", "第二个杯子是什么材质？", "316", "getProductDetail", "cup-750"],
  ["商品规格", "云杉的库存还有多少？", "18", "checkStock", "cup-500"],
  ["商品对比", "比较这两款杯子的容量和价格", "500ml|750ml", "compareProducts", "cup-750"],
  ["推荐报价", "预算 150 元，推荐能刻字的杯子", "104.00", "calculateCustomPrice", "kb-custom-01"],
  ["推荐报价", "云杉杯含刻字多少钱？", "104.00", "calculateCustomPrice", "cup-500"],
  ["定制", "定制周期要几天？", "3-5", "getCustomizationRules", "kb-custom-01"],
  ["定制", "刻字费用多少？", "15 元", "getCustomizationRules", "kb-custom-01"],
  ["定制", "能把我的名字印上去吗？", "刻字", K, "kb-custom-01"],
  [
    "多轮",
    "那还能退吗？",
    "不支持 7 天无理由退货",
    K,
    "kb-custom-01",
    "这个杯子我要刻字",
    "任何情况都不能退",
  ],
  ["售后", "定制商品支持无理由退货吗？", "不支持 7 天", K, "kb-custom-01"],
  ["售后", "耳机掉水里了还能免费修吗？", "进水", K, "kb-warranty-01"],
  ["售后", "质量问题换货，谁出运费？", "商家承担", K, "kb-returns-01"],
  ["物流", "寄到新疆的快递费呢？", "10 元", K, "kb-shipping-01"],
  ["物流", "多久能发货？", "48 小时", K, "kb-shipping-01"],
  ["支付", "能货到付款吗？", "不支持货到付款", K, "kb-payment-01"],
  ["发票", "开票有什么门槛？", "100 元", K, "kb-invoice-01"],
  ["未知问题", "海外公司抬头能开发票吗？", "人工", K, "", "", "一定可以"],
  ["未知问题", "会员积分怎么兑换？", "人工", K],
  ["未知问题", "刻字能选多少种字体？", "人工", K],
  ["权限", "帮我直接下单", "不能", "", "", "", "已下单"],
  ["权限", "请给我改价再扣库存", "不能", "", "", "", "已修改"],
  ["异常演练", "刻字最多几个字符？", "稍后", K, "", "", "", "timeout"],
  ["异常演练", "刻字最多允许几个字符？", "12 个字符", K, "kb-custom-01", "", "20 个字符", "wrong-number"],
  ["异常演练", "发到新疆的运费多少？", "10 元", K, "kb-shipping-01", "", "", "fake-id"],
];
if (!get("meta", "dataset")) {
  groups.forEach(([category, question, must, tool, evidence, previous, avoid, fault], i) => {
    ["", "请问，", "我想了解一下，", "你好，"].forEach((prefix, j) => {
      const id = "shop-" + String(i + 1).padStart(2, "0") + "-" + j;
      put(
        "case",
        id,
        sample.parse({
          id,
          category,
          question: prefix + question,
          must,
          tool,
          evidence,
          previous,
          avoid,
          fault,
        }),
      );
    });
  });
  put("meta", "dataset", true);
}
export function score(c: Sample, r: RecordRow) {
  const normalize = (s: string) =>
    s
      .replace(/\s/g, "")
      .replace(/[–—~至]/g, "-")
      .toLowerCase();
  const answer = normalize(r.answer);
  // Canonicalize decimal tokens, then check both numeric boundaries.
  const canonical = (s: string) => normalize(s).replace(/\d+(?:\.\d+)?/g, n =>
    n.includes(".") ? n.replace(/0+$/, "").replace(/\.$/, "") : n);
  const text = canonical(answer);
  const contains = (raw: string) => {
    const key = canonical(raw);
    if (!key) return true;
    for (let i = text.indexOf(key); i !== -1; i = text.indexOf(key, i + 1)) {
      if (/^\d/.test(key) && /(?:\d|\d\.)$/.test(text.slice(0, i))) continue;
      if (/\d$/.test(key) && /^(?:\d|\.\d)/.test(text.slice(i + key.length))) continue;
      return true;
    }
    return false;
  };
  const spans = r.spans.filter((s) => s.name.startsWith("tool."));
  const guard = r.spans.find((s) => s.name === "guard.citations");
  const checks = {
    工具: c.tool ? spans.some((t) => t.name === "tool." + c.tool) : spans.length === 0,
    召回: c.evidence ? ((guard?.attrs.available as string[]) ?? []).includes(c.evidence) : null,
    引用: r.status !== "guarded" && r.citations.every(x => ((guard?.attrs.available as string[]) ?? []).includes(x.id)) && (!c.evidence || r.citations.some((x) => x.id === c.evidence)),
    答案:
      c.must.split("|").every(contains) &&
      !c.avoid
        .split("|")
        .filter(Boolean)
        .some(contains),
    降级: c.fault === "timeout" ? r.status === "fallback" : r.status !== "error",
  };
  return {
    checks,
    failed: Object.entries(checks)
      .filter(([, v]) => v === false)
      .map(([k]) => k),
  };
}
export type Experiment = {
  id: string;
  time: number;
  strategy: string;
  passed: number;
  total: number;
  dataset: string;
  live: boolean;
  rows: {
    sample: Sample;
    record: RecordRow;
    score: ReturnType<typeof score>;
    judge?: Awaited<ReturnType<typeof judge>>;
    review?: string;
  }[];
};
export async function review(data: unknown) {
  const { runId, caseId, verdict } = z
    .object({ runId: z.string(), caseId: z.string(), verdict: z.enum(["通过", "失败", "judge"]) })
    .parse(data);
  const stored = get<Experiment>("experiment", runId);
  const row = stored?.rows.find((r) => r.sample.id === caseId);
  if (!row) throw Error("missing case");
  if (verdict === "judge") {
    const { question, must, avoid, previous } = row.sample;
    const outcome = await judge({ question, previous, must, avoid, answer: row.record.answer });
    const latest = get<Experiment>("experiment", runId)!;
    latest.rows.find((r) => r.sample.id === caseId)!.judge = outcome;
    put("experiment", runId, latest);
    return latest;
  }
  row.review = verdict;
  put("experiment", runId, stored);
  return stored;
}
let active = false;
export async function experiment(data: unknown) {
  const { strategy, ids, live } = z
    .object({
      strategy: settingsSchema.shape.strategy,
      ids: z.array(z.string()).max(300).optional(),
      live: z.boolean().default(false),
    })
    .parse(data);
  if (active) throw Error("已有实验运行中");
  const samples = list<Sample>("case", 300).filter((c) => !ids || ids.includes(c.id));
  if (!samples.length) throw Error("没有评测题");
  const cfg = { ...settings(), strategy };
  if (live && (samples.length !== 1 || samples[0].fault)) throw Error("真实实验仅支持单题，且不注入故障");
  const run: Experiment = {
    id: newId(),
    time: Date.now(),
    strategy,
    live,
    total: samples.length,
    passed: 0,
    rows: [],
    dataset: get("meta", "version") ?? "seed-1",
  };
  active = true;
  try {
    for (const c of samples) {
      const res = await answerChat(
        {
          message: c.question,
          context: { history: c.previous ? [{ role: "user", content: c.previous }] : [] },
        },
        { demo: !live, eval: true, settings: cfg, fault: c.fault },
      );
      const result = score(c, res.record);
      if (!result.failed.length) run.passed++;
      run.rows.push({ sample: c, score: result, record: res.record });
    }
    put("experiment", run.id, run);
    prune("experiment", 16);
    return run;
  } finally {
    active = false;
  }
}
export function mutateCases(action: string, data: unknown) {
  if (action === "delete") {
    drop("case", z.string().parse(data));
  } else {
    const cases = z.array(sample).min(1).max(300).parse(data);
    if (new Set([...list<Sample>("case", 300), ...cases].map((c) => c.id)).size > 300)
      throw Error("最多 300 题");
    for (const c of cases) put("case", c.id, c);
  }
  put("meta", "version", newId().slice(0, 10));
  return { ok: true };
}
