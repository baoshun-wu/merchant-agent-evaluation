import {answerChat,save} from './init.mjs';
import {cases} from './cases.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
assert.equal(cases.length,120);
assert.equal(new Set(cases.map(x=>JSON.stringify([x.first,x.question]))).size,120);
function checkValue(answer,expected){
 const clean=s=>s.replace(/(\d+)\.00(?=\s*元|$)/g,'$1').replace(/\s/g,'');
 const text=clean(answer),key=clean(expected);
 let i=text.indexOf(key);
 while(i>=0){
   if(!(/^\d/.test(key)&&/[\d.]/.test(text[i-1]||''))&&!(/\d$/.test(key)&&/[\d.]/.test(text[i+key.length]||'')))return true;
   i=text.indexOf(key,i+1);
 }
 return false;
}
assert.equal(checkValue('1104.00 元','104 元'),false);
assert.equal(checkValue('104.00 元','104 元'),true);
const ids=['规划','工具','参数','记忆','证据','答案','降级'];
const tips=['复核任务路由','检查工具选择和权限','核对参数与工具契约','检查历史字段的覆盖与继承','检查召回和引用来源','复核数值与政策原文','检查超时和人工接管'];
async function run(tag,strict){
 const rows=[];
 for(const [index,c] of cases.entries()){
 const session_id=tag+'-'+index;
 if(c.first)await answerChat({session_id,message:'云杉买'+c.first+'件含刻字合计多少钱？',context:{product_id:'cup-500'}},{demo:true});
 const {record:r}=await answerChat({session_id,message:c.question,context:{product_id:c.id}},{demo:true,fault:c.fault,strictFacts:strict});
 const sp=name=>r.spans.find(s=>s.name===name);
 const tools=r.spans.filter(x=>x.name.startsWith('tool.')).map(x=>x.name.slice(5));
 const arg=sp('contract.'+c.tool)?.attrs;
 const load=sp('context.load')?.attrs;
 const checks={
  规划:sp('supervisor.plan')?.attrs.route===(/对比|比较|推荐|预算/.test(c.question)?'comparison':'consult'),
  工具:c.tool?tools.includes(c.tool):!tools.length,
  参数:!c.id&&!c.n?null:!!arg&&(!c.id||arg.product===c.id)&&(!c.n||arg.quantity===c.n),
  记忆:c.first?load?.cart_quantity===c.n&&load.cart_custom===!c.question.includes('不刻字'):null,
  证据:c.source?r.citations.some(x=>x.id===c.source):null,
  答案:c.expect.split('|').every(s=>checkValue(r.answer,s))&&!(c.n>=50&&r.answer.includes('合计'))&&!/最多\s*20\s*个字符/.test(r.answer),
  降级:c.fault==='timeout'?r.status==='fallback':c.fault==='fake-id'?r.status==='guarded':r.status==='ok'
 };
 const failed=ids.filter(k=>checks[k]===false);
 const hint=failed.length?tips[ids.indexOf(failed[0])]:'';
 rows.push({index,...c,checks,failed,hint,tools,answer:r.answer,status:r.status,ms:r.ms,spans:r.spans,usage:r.usage,trace:r.id,correct:!failed.length});
 }
 return rows;
}
const before=await run('base',false);
const strict=before.some(x=>x.failed.includes('答案')&&/最多\s*\d+\s*个字符/.test(x.answer));
const after=await run('candidate',strict);
const regressions=after.filter((x,i)=>before[i].correct&&!x.correct).map(x=>x.index);
const blocked=after.filter(x=>!x.correct);
const signature=createHash('sha256').update(JSON.stringify(cases)+String(strict));
for(const dir of ['src','lab'])for(const file of fs.readdirSync(dir).sort())if(/\.(ts|mjs|json)$/.test(file))signature.update(fs.readFileSync(dir+'/'+file));
const revision=signature.digest('hex').slice(0,12);
const summary={revision,strict,before:before.filter(r=>r.correct).length,after:120-blocked.length,regressions,
 status:blocked.length||regressions.length?'BLOCK':'REVIEW',suggestions:[...new Set(before.filter(x=>x.hint).map(x=>x.hint))],
 failures:blocked.map(x=>x.index)};
save('initial',before);save('candidate',after);save('gate',summary);
console.log(summary);
for(const r of blocked.slice(0,12))console.log(r.index,r.question,r.failed,r.answer.slice(0,50));
if(process.argv.includes('--gate')&&summary.status==='BLOCK')process.exitCode=1;
