import {answerChat,defaults,save,live,requestCount} from './init.mjs';
if(!live)throw Error('Explicit --paid required');
const tasks=[
 ['云杉杯买3个含刻字合计多少钱？','cup-500',/合计 312\.00 元/,'calculateCustomPrice','kb-custom-01'],
 ['云杉杯买50个含刻字合计多少钱？','cup-500',/单独询价.*差 32 件/,'calculateCustomPrice','kb-custom-01'],
 ['寄往新疆要补多少运费？','',/10\s*元/,'searchKnowledge','kb-shipping-01'],
 ['远山杯的容量是多少？','cup-750',/750\s*(ml|毫升)/i,'getProductDetail','cup-750'],
 ['这个杯子能无理由退货吗？','cup-500',/不支持|不可|不能|不适用/,'searchKnowledge','kb-custom-01','这个杯子要刻字'],
 ['买3个云杉杯含刻字合计多少钱？','cup-500',/312\.00/,'calculateCustomPrice','kb-custom-01','总预算300元']
];
const rows=[];
for(const [i,[message,product_id,re,tool,source,previous]] of tasks.entries()){
 for(const model of ['deepseek-flash','deepseek-v4-pro']){
 const s=performance.now(), {record:r}=await answerChat({message,context:{product_id,history:previous?[{role:'user',content:previous}]:[]}},{eval:true,fixtureCatalog:true,settings:{...defaults,model,maxTurns:3,timeout:40}});
 const tools=r.spans.filter(x=>x.name.startsWith('tool.')).map(x=>x.name.slice(5));
 const ids=r.citations.map(c=>c.id);
 const correct=r.status==='ok'&&re.test(r.answer)&&ids.includes(source)&&(i!==5||/超出预算.*12/.test(r.answer));
 rows.push({i,model,actual:r.model,message,previous,answer:r.answer,status:r.status,correct,toolHit:tools.includes(tool),tools,ids,usage:r.usage,ms:Math.round(performance.now()-s),spans:r.spans});
 console.log(model,i,r.status,correct,r.answer.slice(0,80));save('models',rows);
 if(requestCount()>=36)process.exit(1);
 }
}
