import fs from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {answerChat,save,requestCount} from '../lab/init.mjs';
import {cases} from '../lab/cases.mjs';
const raw=fs.readFileSync(new URL('v1.txt',import.meta.url),'utf8').replaceAll('\r','').trim();
const lines=raw.split('\n').filter(x=>!x.startsWith('#'));
const normalize=q=>q.replace(/[，。？！、\s]/g,'');
assert.equal(lines.length,80);
const known=new Set(cases.map(x=>normalize(x.question)));
const rows=[],stats={};
for(const [i,line] of lines.entries()){
 const [group,first,message,must,avoid,source,fault]=line.split(/\|(?![^()|]*\))/);
 assert(!known.has(normalize(message)),message);
 known.add(normalize(message));
 const ask=(message,fault)=>answerChat({message,session_id:'frozen-'+i},{demo:true,strictFacts:true,fault});
 if(first)await ask(first);
 if(group==='长对话')for(let j=0;j<12;j++)await ask('看一下当前商品的容量');
 const {answer,citations,record}=await ask(message,fault);
 const ids=citations.map(c=>c.id);
 const text=answer.replace(/\s/g,'');
 const status=fault==='timeout'?'fallback':fault==='fake-id'?'guarded':'ok';
 const pass=record.status===status && new RegExp(must).test(text)&&(!avoid||!new RegExp(avoid).test(text))&&(!source||ids.includes(source));
 const s=stats[group]??={pass:0,n:0};
 s.n++;if(pass)s.pass++;
 rows.push({i,group,message,answer,ids,status:record.status,pass});
}
assert.equal(requestCount(),0);
const digest=createHash('sha256').update(raw).digest('hex');
const passed=rows.filter(x=>x.pass).length;
console.table(stats);console.log({digest,passed,total:rows.length});
save('holdout',{digest,passed,stats,rows});

