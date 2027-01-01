export type Cart = { product?:string; quantity?:number; custom?:boolean; budget?:number; chars?:number };
function integer(s:string){
  if (/^\d+$/.test(s)) return Number(s);
  const digit=(n:string)=>n==="两"?2:"零一二三四五六七八九".indexOf(n);
  const [a,b]=s.split("十");
  return b===undefined?digit(a):(a?digit(a):1)*10+(b?digit(b):0);
}
export function updateCart(old:Cart={},q:string,product=""):Cart {
  if (/清空|重新开始|忘掉之前/.test(q)) return {};
  const switching=/换成另一|换一款|换个商品/.test(q);
  const next:Cart=switching || (product && old.product && old.product!==product)?{}:{...old};
  if(product&&!switching)next.product=product;
  const counts=[...q.matchAll(/(-?\d+(?:\.\d+)?|[一二两三四五六七八九十]+)\s*(?:件|个|套|只)(?!\s*字)/g)];
  if(counts.length) {
    const n=integer(counts[0][1]);
    if(counts.length===1&&n>0&&n<=99999)next.quantity=n;
    else delete next.quantity;
  }
  if(/不刻|不再刻|取消刻|不要刻|不定制|取消定制/.test(q)){
    next.custom=false; delete next.chars;
  } else if(/刻字|每个都刻|刻上/.test(q))next.custom=true;
  const chars=q.match(/(\d+)\s*个?字符/);
  if(chars&&next.custom)next.chars=Number(chars[1]);
  const budget=q.match(/预算(?:改成|改为|是|为)?\s*(\d+(?:\.\d{1,2})?)/);
  if(/取消预算|不限预算|不设预算/.test(q))delete next.budget;
  else if(budget)next.budget=Number(budget[1]);
  return next;
}
export function quoteQuestion(q:string,c:Cart) {
  if(c.custom===undefined||!c.product||!c.quantity||/发货|退|售后|保修|对比|比较|库存|每件预算|单件预算/.test(q))return q;
  if(!/改为|改成|换成|预算|多少钱|总价|合计|不刻|取消刻|刻字$/.test(q))return q;
  return q+"。"+(c.custom?"含刻字":"普通商品")+"合计多少钱？"+(c.budget!==undefined?"预算"+c.budget+"元":"");
}
