import test from "node:test";
import assert from "node:assert/strict";
Object.assign(process.env, {
  SHOP_AGENT_DB: ":memory:", SHOP_PROCESS_MODEL_LIMIT: "0", SHOP_LLM_API_KEY: "",
  SHOP_REDIS_URL: "", SHOP_PGVECTOR_URL: "", SHOP_OTLP_TRACES: "", SHOP_EMBEDDING_ENDPOINT: "",
});
const { answerChat, requestCount } = await import("../src/chat");
const { score, sample } = await import("../src/eval");
test("多轮改量、预算、库存及批量定制边界", async () => {
  for (const [count, expect] of [
    [1, /合计 104\.00 元/], [3, /超出预算 12\.00 元.*合计 312\.00 元/],
    [18, /合计 1872\.00 元/], [19, /库存不足，差 1 件/],
    [49, /合计 5096\.00 元/], [50, /单独询价.*差 32 件/],
  ] as const) {
    const message = (count === 3 ? "预算300元，" : "") + "改成" + count + "个，含刻字合计多少钱？";
    const res = await answerChat({ session_id: "quote-regression", message,
      context: { product_id: "cup-500" } }, {demo:true});
    assert.match(res.answer, expect);
    if (count === 50) assert.doesNotMatch(res.answer, /合计|5200/);
  }
  assert.equal(requestCount(), 0);
});
test("正确金额的数字边界与额外伪造引用", async () => {
  const {record} = await answerChat({message:"云杉杯含刻字多少钱？"},{demo:true});
  const c = sample.parse({id:"quote",category:"报价",question:"价格？",must:"104.00",evidence:"cup-500"});
  for (const answer of ["1104.00 元","104.01 元","104.001 元","0.104 元"])
    assert.equal(score(c,{...record,answer}).checks.答案,false);
  assert.equal(score(c,{...record,answer:"104 元"}).checks.答案,true);
  assert.equal(score(c,{...record,citations:[...record.citations,{type:"product",id:"fake",title:"fake"}]}).checks.引用,false);
});
test("自然语言换款优先于历史及旧页面商品，拒绝错报刻字价", async () => {
  const ask = (message: string, id?: string) => answerChat({
    message, session_id:"natural-switch", context:{product_id:id}
  }, {demo:true});
  assert.match((await ask("买3个云杉杯含刻字合计多少钱？")).answer,/312\.00/);
  const changed = await ask("换成远山杯，含刻字合计多少钱？");
  assert.match(changed.answer,/远山.*不支持.*刻字/);
  assert.doesNotMatch(changed.answer,/云杉|312|104/);
  assert.deepEqual(changed.citations.map(c=>c.id),["cup-750"]);
  assert.match((await ask("它的容量呢？")).answer,/750ml/);
  assert.match((await ask("换成云杉杯，买2个含刻字合计多少钱？","cup-750")).answer,/208\.00/);
  assert.match((await ask("换成远山杯，含刻字合计多少钱？","cup-500")).answer,/不支持/);
  assert.match((await ask("它的容量呢？","cup-500")).answer,/750ml/);
  assert.equal(requestCount(),0);
});
test("无法唯一确定换款对象时澄清，不能回退到旧报价",async()=>{
  for(const name of ["不存在的杯子","杯子"]){
    const ask=(message:string)=>answerChat({session_id:"unknown-"+name,message},{demo:true});
    await ask("云杉杯买3件含刻字合计多少钱？");
    const r=await ask("换成"+name+"，含刻字合计多少钱？");
    assert.match(r.answer,/请确认|请提供/);
    assert.equal(r.citations.length,0);
    assert.doesNotMatch((await ask("那合计多少？")).answer,/312/);
  }
});
