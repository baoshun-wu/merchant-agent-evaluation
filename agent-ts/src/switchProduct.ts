import type { Catalog } from "./mall";

export function switchTarget(q: string, pending = false): string | undefined {
  const verb = /(?:^|[\s，,。]|我想|我要|那就|那|请|帮我|给我)(?:换成|改买|换到|改成|换为|换一款|换个商品|换款)/.exec(q);
  if (!verb && !pending) return;
  const rest = verb ? q.slice(verb.index + verb[0].length) : q;
  const name = rest.split(/[，,。！!？?\s]|含刻字|的(?:库存|单价|价格|材质|容量)|多少钱|合计|能刻字/)[0];
  // A quantity edit must never be interpreted as a new SKU.
  if (/^(?:\d+|[一二两三四五六七八九十]+)(?:个|件|套|只|元|字符|字|毫升|ml|$)|^(?:不刻|刻字|预算|不定制)/i.test(name))
    return pending ? "" : undefined;
  return name.replace(/^(?:另外一款|另一款|另一个|那款|这款)/, "");
}

export async function resolveProduct(name: string, catalog: Catalog) {
  if (name.length < 2) return;
  const rows = await catalog.search(name.slice(0, 2), 2147483647, false);
  // The Java endpoint caps results at 12. A truncated list cannot prove uniqueness.
  if (rows.length >= 12) return;
  const matches = rows.filter(p => {
    const key = p.name.toLowerCase(), wanted = name.toLowerCase();
    if (key.includes(wanted)) return true;
    // Accept abbreviated product names that retain a distinctive prefix and suffix.
    for (let n = 2; n < wanted.length; n++)
      if (key.startsWith(wanted.slice(0,n)) && key.endsWith(wanted.slice(n))) return true;
    return false;
  });
  return matches.length === 1 ? matches[0] : undefined;
}
