import {save,live,answerChat,defaults,requestCount} from './init.mjs';
if(!live || process.env.SHOP_PROCESS_MODEL_LIMIT!=='4')throw Error('requires --paid and 4-call limit');
const rows=[];
for(const [region,message] of [['新疆','寄往新疆要补多少运费？'],['西藏','快递到西藏会收多少附加费？']]){
 for(const model of ['deepseek-flash','deepseek-v4-pro']){
 if((region==='西藏')!==(model==='deepseek-v4-pro'))continue;
 if(requestCount()>=4)throw Error('limit');
 const {record:r}=await answerChat({message},{fixtureCatalog:true,eval:true,strictFacts:true,settings:{...defaults,model,maxTurns:3}});
 const correct=r.status==='ok'&&r.answer.includes(region)&&/10\s*元/.test(r.answer)&&r.citations.some(c=>c.id==='kb-shipping-01')&&!/(?:其余|其他)地区(?:默认|全部|全国|均)*包邮/.test(r.answer);
 rows.push({model,actual:r.model,region,message,correct,answer:r.answer,ids:r.citations.map(c=>c.id),status:r.status,ms:r.ms,usage:r.usage,corrected:r.events.some(x=>x.name==='guard.fact_conflict'),spans:r.spans});
 save('target',rows);console.log(model,region,correct,r.answer.slice(0,80));
 }
}
