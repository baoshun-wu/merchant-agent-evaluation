import { config } from "./config";
import type { Chain } from "./trace";
export type Product = {
  id: string;
  name: string;
  price_cents: number;
  category: string;
  available: number;
  is_custom: boolean | number;
  attributes?: Record<string, unknown>;
  description?: string;
};
export type Knowledge = {
  id: string;
  category: string;
  title: string;
  keywords?: string;
  content: string;
  score?: number;
};
export type Catalog = {
  product: (id: string) => Promise<Product | null>;
  search: (q: string, budget: number, custom: boolean) => Promise<Product[]>;
  policies: (query?: string) => Promise<Knowledge[]>;
};
export function javaCatalog(signal: AbortSignal, chain: Chain): Catalog {
  async function read<T>(path: string, nullable = false): Promise<T> {
    for (let i = 0; i < 2; i++) {
      const route = path.startsWith("products/") ? "product" : path.split("?")[0];
      const span = chain.start("java." + route, chain.scope.getStore() ?? chain.root, { attempt: i + 1 });
      try {
        const r = await fetch(config.javaBaseUrl + "/internal/v1/" + path, {
          redirect: "error",
          headers: { "X-Internal-Token": config.internalToken, traceparent: chain.header(span) },
          signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
        });
        if (r.status === 404 && nullable) {
          chain.end(span, { status: 404 });
          return null as T;
        }
        if (!r.ok) {
          chain.end(span, { status: r.status }, true);
          if ((r.status === 429 || r.status >= 500) && !i) continue;
          throw Error("catalog " + r.status);
        }
        const result = (await r.json()) as T;
        chain.end(span, { status: r.status });
        return result;
      } catch (error) {
        chain.end(span, {}, true);
        if (!i && !signal.aborted && /TimeoutError|fetch failed|ECONN/.test(String(error))) continue;
        throw error;
      }
    }
    throw Error("catalog unavailable");
  }
  return {
    async product(id) {
      if (!/^[\w-]{1,128}$/.test(id)) return null;
      const row = await read<Product & { stock: number }>("products/" + encodeURIComponent(id), true);
      if (!row) return null;
      const { name, category, attributes, is_custom, stock, price_cents, description } = row;
      return {
        id,
        name,
        category,
        attributes,
        is_custom,
        available: stock,
        price_cents,
        description: description?.slice(0, 600),
      };
    },
    async search(q, budget, custom) {
      const query = new URLSearchParams({ q, budget: String(budget), custom: String(custom) });
      return (await read<{ items: Product[] }>("products?" + query)).items;
    },
    async policies(q = "") {
      return (
        await read<{ items: Knowledge[] }>("knowledge?limit=" + (q ? 8 : 500) + "&q=" + encodeURIComponent(q))
      ).items;
    },
  };
}
