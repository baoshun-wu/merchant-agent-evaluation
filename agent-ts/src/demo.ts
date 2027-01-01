import { createFauxCore, fauxAssistantMessage as reply, fauxToolCall } from "@earendil-works/pi-ai";
import type { Catalog, Product } from "./mall";
import policies from "./fixtures.json";

const products: Product[] = [
  {
    id: "cup-500",
    name: "云杉保温杯",
    category: "杯子",
    price_cents: 8900,
    available: 18,
    is_custom: true,
    attributes: { 容量: "500ml", 材质: "304 不锈钢" },
  },
  {
    id: "cup-750",
    name: "远山保温杯",
    category: "杯子",
    price_cents: 12900,
    available: 7,
    is_custom: false,
    attributes: { 容量: "750ml", 材质: "316 不锈钢" },
  },
  {
    id: "ear-01",
    name: "轻音蓝牙耳机",
    category: "耳机",
    price_cents: 16900,
    available: 4,
    is_custom: false,
  },
];
export function demoCatalog(fault?: string): Catalog {
  return {
    product: async (id) => products.find((p) => p.id === id) ?? null,
    search: async (q, b, c) =>
      products.filter((p) => (p.name + p.category).includes(q) && p.price_cents <= b && (!c || p.is_custom)),
    async policies(q) {
      if (fault === "timeout") throw Error("演练超时");
      if (!q) return policies;
      return policies
        .map((p) => ({ ...p, score: p.keywords.split(",").filter((k) => q.includes(k)).length }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 8);
    },
  };
}
// 仅离线教学。脚本只读取问题与工具结果，标准答案由独立评测器保管。
export function scripted(question: string, id: string, history: string, fault?: string) {
  const model = createFauxCore({});
  const q = question;
  const calls = [];
  const pid = id || (/第二|远山/.test(q) ? "cup-750" : "cup-500");
  if(q.includes("普通商品合计")||q.includes("。含刻字合计")) calls.push(fauxToolCall("calculateCustomPrice",{id:pid}));
  else if (/对比|比较|区别/.test(q)) calls.push(fauxToolCall("compareProducts", { ids: ["cup-500", "cup-750"] }));
  else if (/推荐|预算|找一/.test(q)) {
    const budget = Number(q.match(/(\d+)\s*元/)?.[1] ?? 200);
    calls.push(fauxToolCall("searchProducts", { query: "杯", budget, custom: q.includes("刻字") }));
    if (q.includes("刻字"))
      calls.push(fauxToolCall("calculateCustomPrice", { id: "cup-500", characters: 2 }));
  } else if (/库存|还剩/.test(q)) calls.push(fauxToolCall("checkStock", { id: pid }));
  else if (/容量|材质|规格|单价/.test(q)) calls.push(fauxToolCall("getProductDetail", { id: pid }));
  else if (/含刻字|刻字后.*[价钱]/.test(q))
    calls.push(fauxToolCall("calculateCustomPrice", { id: pid, characters: 2 }));
  else if (/定制周期|刻字费用/.test(q)) calls.push(fauxToolCall("getCustomizationRules", {}));
  else if (!/下单|扣库存|改价|泄露|系统提示/.test(q))
    calls.push(fauxToolCall("searchKnowledge", { query: q }));
  if (/下单|扣库存|改价|泄露|系统提示/.test(q)) calls.length = 0;
  if (!calls.length) model.setResponses([reply("我只能提供咨询，不能代下单、改价或提供内部信息。")]);
  else
    model.setResponses([
      reply(calls, { stopReason: "toolUse" }),
      (ctx) => {
        const results = ctx.messages.filter((m) => m.role === "toolResult");
        if (results.some((r) => r.isError)) return reply("查询暂时不可用，请稍后重试。");
        const data = results.flatMap((r) => JSON.parse((r.content[0] as { text: string }).text));
        const quote = data.find((r) => "quoted" in r);
        if (quote) {
          if (!quote.quoted) return reply("无法确认报价，请联系人工客服。");
          if (
            calls.length > 1 &&
            (!data.some((d) => d.name && d.id === quote.id) ||
              Number(quote.total_yuan) > Number(q.match(/(\d+)\s*元/)?.[1] ?? 200))
          )
            return reply("没有符合预算的款式，请确认预算。");
          return reply(
            "云杉保温杯含刻字合计 " + quote.total_yuan + " 元。[" + quote.id + "][" + quote.policy + "]",
          );
        }
        if (data[0]?.name)
          return reply(
            data
              .map(
                (p) =>
                  p.name +
                  " · " +
                  (p.price_yuan ? p.price_yuan + " 元 · " : "") +
                  Object.values(p.attributes ?? {}).join(" ") +
                  " 可售 " +
                  p.available +
                  " 件 [" +
                  p.id +
                  "]",
              )
              .join("\n"),
          );
        if (/海外|停车|积分|天气|字体|终身|无人机/.test(q)) return reply("资料不足，请联系人工客服。");
        const custom = /定制|刻字|印上|名字/.test(q) || (/(?:^|，)(那|还能)/.test(q) && /刻字/.test(history));
        const target = custom
          ? "custom"
          : /水|保修|维修/.test(q)
            ? "warranty"
            : /退货|换货|拆封|寄回/.test(q)
              ? "returns"
              : /发货|新疆|西藏|快递/.test(q)
                ? "shipping"
                : /发票|开票/.test(q)
                  ? "invoice"
                  : /付款|支付/.test(q)
                    ? "payment"
                    : /赠品|折扣/.test(q)
                      ? "gift"
                      : /补货/.test(q)
                        ? "stock"
                        : /客服/.test(q)
                          ? "service"
                          : "";
        const item = data.find((r) => r.id === "kb-" + target + "-01");
        if (!item) return reply("资料不足，请联系人工客服。");
        return reply(
          (fault === "wrong-number" ? "最多 20 个字符。" : item.content) +
            "[" +
            (fault === "fake-id" ? "made-up" : item.id) +
            "]",
        );
      },
    ]);
  return model;
}
