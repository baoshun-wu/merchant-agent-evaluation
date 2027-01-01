import test from "node:test";
import assert from "node:assert/strict";
import {updateCart} from "../src/cartMemory";
import {breaker,versions} from "../src/govern";
Object.assign(process.env,{SHOP_AGENT_DB:":memory:",SHOP_PROCESS_MODEL_LIMIT:"0",SHOP_LLM_API_KEY:"",SHOP_OTLP_TRACES:"",SHOP_REDIS_URL:"",SHOP_PGVECTOR_URL:"",SHOP_EMBEDDING_ENDPOINT:""});
const {answerChat}=await import("../src/chat");
const {load,sessionKey}=await import("../src/session");
test("跨轮继承、数量覆盖、撤销、商品切换与清空",()=>{
 const cart=updateCart({},"我要三个杯子","cup-500");
 const custom=updateCart(cart,"每个都要刻字，预算是300元");
 assert.equal(custom.quantity,3);
 assert.equal(custom.budget,300);
 assert.equal(updateCart(custom,"那换成五个呢").quantity,5);
 assert.equal(updateCart(custom,"不刻字了").custom,false);
 assert.equal(updateCart(custom,"取消预算").budget,undefined);
 assert.deepEqual(updateCart(custom,"换远山","cup-750"),{product:"cup-750"});
 assert.deepEqual(updateCart(custom,"清空"),{});
 assert.equal(updateCart(custom,"刻字12个字符").quantity,3);
});
test("真实会话存储在多次压缩后仍保留数量和总预算",async()=>{
 const ask=async(message:string)=>answerChat({agent_id:"mem",session_id:"a",message,context:{product_id:"cup-500"}},{demo:true});
 await ask("买三个杯子");await ask("每个都要刻字");await ask("预算是300元");
 for(let i=0;i<12;i++)await ask("这个杯子的容量是多少");
 assert.match((await ask("那换成五个呢")).answer,/超出预算 220.00.*520.00/);
 assert.match((await ask("如果不刻字呢")).answer,/445.00/);
 const state=await load(sessionKey("demo:mem","a"),[]);
 assert.ok(state.summary);
 assert.equal(state.cart?.quantity,5);
 assert.equal((await load(sessionKey("demo:mem","b"),[])).cart,undefined);
});
test("只读版本表，熔断后探测恢复与超时",async()=>{
 assert.equal(Object.keys(versions).length,7);
 let now=1;
 const run=breaker(2,10,()=>now);
 for(let i=0;i<2;i++)await assert.rejects(run("stock",async()=>{throw Error("catalog 503")}));
 await assert.rejects(run("stock",async()=>1),/open/);
 assert.equal(await run("other",async()=>1),1);
 now=12;
 assert.equal(await run("stock",async()=>2),2);
 await assert.rejects(run("slow",()=>new Promise(()=>{}),5),/timeout/);
});
test("候选规则只按本轮真实政策修正刻字长度",async()=>{
 const res=await answerChat({message:"刻字限制是几字符？"},{demo:true,strictFacts:true,fault:"wrong-number"});
 assert.match(res.answer,/12 个字符/);
 assert.ok(res.record.events.some(e=>e.name==="guard.fact_conflict"));
});

test("新增保留样本及错误运费外推",async()=>{
 const {correctFact}=await import("../src/checkFacts");
 assert.equal(correctFact("最多 40 个字符。","最多 8 个字符"),"刻字最多 8 个字符。");
 assert.equal(correctFact("最多 12 个字符。","最多 12 个字符"),null);
 assert.equal(correctFact("最多 20 个字符。","无关资料"),null);
 const terms="新疆、西藏、内蒙古需补运费10元。";
 assert.equal(correctFact("新疆补10元，其余地区全国包邮。",terms),terms);
});
test("权限白名单对直接注册与 MCP 发现生效",async()=>{
 const {registry}=await import("../src/tools");
 const {connectMcp}=await import("../src/mcp");
 const {demoCatalog}=await import("../src/demo");
 const {Chain}=await import("../src/trace");
 const chain=new Chain("test","库存","demo");
 const prev=process.env.SHOP_ALLOWED_TOOLS;
 try{
  process.env.SHOP_ALLOWED_TOOLS="checkStock";
  const items=registry({catalog:demoCatalog(),chain,signal:new AbortController().signal,offline:true,strategy:"agent",history:"",seen:[],parents:new Map(),evidence:new Map()});
  assert.deepEqual(items.map(i=>i.tool.name),["checkStock"]);
  const mcp=await connectMcp(items);
  try{assert.deepEqual(mcp.tools.map(i=>i.name),["checkStock"])}finally{await mcp.close()}
 }finally{
  if(prev===undefined)delete process.env.SHOP_ALLOWED_TOOLS;else process.env.SHOP_ALLOWED_TOOLS=prev;
  chain.finish("ok","",[],false);
 }
});
test("只读请求仅对瞬时错误有限重试",async()=>{
 const {javaCatalog}=await import("../src/mall");
 const {Chain}=await import("../src/trace");
 const original=globalThis.fetch;
 try{
  for(const [status,expected] of [[429,2],[503,2],[400,1],[401,1]]){
   let calls=0;
   globalThis.fetch=async()=>{calls++;return new Response("{}",{status})};
   const chain=new Chain("retry","查询","demo");
   await assert.rejects(javaCatalog(new AbortController().signal,chain).policies());
   assert.equal(calls,expected);chain.finish("error","",[],false);
  }
 }finally{globalThis.fetch=original}
});
