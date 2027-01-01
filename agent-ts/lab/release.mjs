import {out,save} from './init.mjs';
import fs from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
const {correctFact}=await import('../src/checkFacts.ts');
const read=name=>JSON.parse(fs.readFileSync(resolve(out,name+'.json')));
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const gate=read('gate'),candidate=read('candidate'),models=read('models');
const docs=JSON.parse(fs.readFileSync('src/fixtures.json','utf8'));
const replay=models.map(r=>{
 const correction=r.ids.map(id=>correctFact(r.answer,docs.find(d=>d.id===id)?.content??'')).find(Boolean);
 return {model:r.model,i:r.i,flagged:!!correction,answer:correction||r.answer};
});
const version=hash([gate,candidate,models,replay]).slice(0,16);
const testForms=new Set(models.map(x=>x.model+':'+x.i));
const pairs=['deepseek-flash','deepseek-v4-pro'].flatMap(m=>Array.from({length:6},(_,i)=>m+':'+i));
const blocked=pairs.some(k=>!testForms.has(k))||models.length!==12||gate.status!=='REVIEW'||candidate.length!==120||candidate.some(x=>!x.correct)||new Set(models.map(x=>x.model+':'+x.i)).size!==12||models.some(x=>!x.correct||!x.toolHit||x.status!=='ok')||replay.some(r=>r.flagged);
const status=blocked?'BLOCK':'REVIEW';
save('release',{version,status,replay,needsHumanApproval:true});
console.log(version,status);
if(process.argv.includes('--approve')){
 if(blocked||process.argv.at(-1)!==version) throw Error('Blocked or approval version mismatch');
 save('approved-'+version,{version,strictFacts:gate.strict,approvedAt:new Date().toISOString()});
}
if(blocked&&process.argv.includes('--gate'))process.exitCode=1;
