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
