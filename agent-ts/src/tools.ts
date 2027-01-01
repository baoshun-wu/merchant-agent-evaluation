import { guardTool,breaker,versions } from "./govern";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { z } from "zod";
import type { Catalog, Product } from "./mall";
import type { Settings } from "./config";
import type { Chain } from "./trace";
import type { Citation } from "./prompt";
import { retrieve } from "./rag";

export type Quote = {
  id: string;
  policy: string;
  name: string;
  price: number;
  fee: number;
  total: number;
  max: number;
  stock: number;
  quantity?: number;
  bulk?: boolean;
};
export type Context = {
  catalog: Catalog;
  chain: Chain;
  signal: AbortSignal;
  strategy: Settings["strategy"];
  history: string;
  question?: string;
  facts?:Map<string,string>;
  cart?:import("./cartMemory").Cart;
  quotes?: Map<string, Quote>;
  evidence: Map<string, Citation>;
  parents: Map<string, string>;
  offline: boolean;
  seen: string[];
};
const productId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
export function registry(ctx: Context) {
  const { catalog, chain, evidence, parents, history, signal, offline, strategy } = ctx;
  const runGuard=offline?breaker():guardTool; 
  function summarize(p: Product) {
    evidence.set(p.id, { id: p.id, title: p.name, type: "product" });
    return { ...p, price_yuan: (p.price_cents / 100).toFixed(2), is_custom: !!p.is_custom };
  }
  async function product(id: string) {
    const p = await catalog.product(id);
    if (!p) throw Error("商品不可用");
    return summarize(p);
  }
  async function policy(q: string, parent: string) {
    const rows = await retrieve(catalog, q, history, strategy, chain, parent, signal, offline);
    return rows.map((d) => {
      ctx.facts?.set(d.id,d.content);
      evidence.set(d.id, { id: d.id, title: d.title, type: "knowledge" });
      return { id: d.id, title: d.title, content: d.content.slice(0, 1200) };
    });
  }
  function define<T extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: T,
    fn: (args: z.infer<z.ZodObject<T>>, parent: string) => Promise<unknown>,
  ) {
    const parser = z.strictObject(shape);
    const call = async (args: unknown, callId: string) => {
      signal.throwIfAborted();
      const parent = parents.get(callId) ?? chain.root;
      if (!Object.hasOwn(versions,name))throw Error("permission denied");
      const parsed=parser.parse(args);
      const version=versions[name as keyof typeof versions];
      const span=chain.start("contract."+name,parent,{version});
      try{
        const output=await runGuard((offline?"demo:":"live:")+name,()=>chain.scope.run(parent,async()=>fn(parsed,parent)));
        const p=parsed as Record<string,unknown>;
        const product=typeof p.id==="string"?p.id:"";
        chain.end(span,{product,quantity:ctx.quotes?.get(product)?.quantity??Number(p.quantity??0)});
        return output;
      }catch(e){chain.end(span,{cause:/circuit/.test(String(e))?"open":"failed"},true);throw e}
    };
    const tool: AgentTool = {
      name,
      label: name,
      description,
      parameters: z.toJSONSchema(parser, { target: "draft-7" }),
      async execute(id, args) {
        const result = await call(args, id);
        return { content: [{ type: "text", text: JSON.stringify(result).slice(0, 6800) }], details: {} };
      },
    };
    return { tool, call };
  }
  const items = [
    define(
      "searchKnowledge",
      "查询物流、售后、保修、发票等商家政策。请用完整问题。",
      { query: z.string().trim().min(1).max(2000) },
      (a, p) => policy(a.query, p),
    ),
    define(
      "searchProducts",
      "按品类或名称关键词搜索在售商品，空词查全部。预算单位元。",
      {
        query: z.string().max(80),
        budget: z.number().min(0).max(10000000).optional(),
        custom: z.boolean().optional(),
      },
      async (a) => {
        const rows = await catalog.search(
          a.query,
          Math.round((a.budget ?? 10000000) * 100),
          a.custom ?? false,
        );
        return rows
          .filter((p) => p.available > 0)
          .slice(0, 6)
          .map(summarize);
      },
    ),
    define("getProductDetail", "查在售商品实时规格和价格。", { id: productId }, (a) => product(a.id)),
    define(
      "compareProducts",
      "并行对比 2 至 4 个在售商品。",
      { ids: z.array(productId).min(2).max(4) },
      (a) => Promise.all([...new Set(a.ids)].map(product)),
    ),
    define("checkStock", "查询可售库存，不会占用库存。", { id: productId }, async (a) => {
      const p = await product(a.id);
      return { id: p.id, name: p.name, available: p.available };
    }),
    define("getCustomizationRules", "查询刻字费用、长度限制、周期以及定制退货例外。", {}, (_, p) =>
      policy("刻字定制 费用 周期 无理由退货", p),
    ),
    define(
      "calculateCustomPrice",
      "查询商品和实时定制政策，按购买件数 quantity 计算刻字总价，数量变更以最新要求为准。没有提供字数时不要猜测，省略 characters。",
      { id: productId, quantity: z.number().int().positive().max(99999).optional(), characters: z.number().int().min(1).max(200).optional() },
      async (a, p) => {
        const memory=!ctx.cart?.product||ctx.cart.product===a.id?ctx.cart:undefined;
        if(memory?.custom===false && !memory.quantity) return {quoted:false,reason:"请确认购买数量"};
        if(memory?.custom===false && memory.quantity){
          const item=await product(a.id);
          const quantity=memory.quantity??a.quantity??1;
          const quote={id:item.id,quantity,policy:"",price:item.price_cents,name:item.name,fee:0,total:item.price_cents*quantity,stock:item.available,max:0};
          ctx.quotes?.set(a.id,quote);
          return {id:a.id,quantity,quoted:true,total_yuan:(quote.total/100).toFixed(2)};
        }
        const [item, docs] = await Promise.all([product(a.id), policy("刻字定制 加收 字符", p)]);
        const d = docs.find((r) => r.content.includes("刻字"));
        const fee = d?.content.match(/每件加收\s*(\d+(?:\.\d{1,2})?)\s*元/);
        const max = d?.content.match(/最多\s*(\d+)\s*个字符/);
        if (!item.is_custom || !fee || !max || (memory?.chars ?? a.characters ?? 1) > Number(max[1])) {
          ctx.quotes?.delete(a.id);
          return {
            id: a.id,
            quoted: false,
            reason: "不支持或缺少可核实的报价依据，请确认刻字长度和定制范围",
          };
        }
        const cents = Math.round(Number(fee[1]) * 100);
        // Explicit item counts override stale model arguments. Never read character counts as units.
        const counts = [...(ctx.question ?? "").matchAll(/(-?\d+(?:\.\d+)?)\s*(?:件|只|个|套)(?!\s*字)/g)];
        const quantity = Number(counts.at(-1)?.[1] ?? memory?.quantity ?? a.quantity ?? 1);
        if (counts.length > 1 || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99999) {
          ctx.quotes?.delete(a.id);
          return { quoted: false, reason: "请确认单一商品的购买件数" };
        }
        const threshold = d!.content.match(/批量定制\s*(\d+)\s*件起/);
        const bulk = !!threshold && quantity >= Number(threshold[1]);
        const quote = {
          quantity, bulk,
          id: a.id,
          policy: d!.id,
          name: item.name,
          price: item.price_cents,
          fee: cents,
          total: (item.price_cents + cents) * quantity,
          max: Number(max[1]),
          stock: item.available,
        };
        ctx.quotes?.set(a.id, quote);
        return {
          id: a.id,
          policy: d!.id,
          quantity, available: quote.stock,
          ...(bulk ? { reason: "批量定制需单独询价" } : {}),
          quoted: !bulk,
          total_yuan: bulk ? undefined : (quote.total / 100).toFixed(2),
          max_characters: quote.max,
          charge_unit: "件",
        };
      },
    ),
  ];
  const allowed=process.env.SHOP_ALLOWED_TOOLS;
  if(allowed===undefined)return items;
  const enabled=new Set(allowed.split(",").map(t=>t.trim()));
  return items.filter(i=>enabled.has(i.tool.name));
}
export type Registry = ReturnType<typeof registry>;

