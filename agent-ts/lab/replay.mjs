import {answerChat, requestCount, save} from './init.mjs';
import assert from 'node:assert/strict';
assert(!process.argv.includes('--paid'));
const scripts=[
 ['换款与追问','买3个云杉杯含刻字合计多少钱？','换成远山杯，含刻字合计多少钱？','它的容量呢？'],
 ['数量与预算','买三个云杉杯含刻字合计多少钱？','预算改成300元','改成5件呢？','如果不刻字呢？'],
 ['批量与库存','云杉杯买18件含刻字合计多少钱？','改成19件含刻字合计多少钱？','改成50件含刻字合计多少钱？']
];
const runs=[];
for(const [title,...questions] of scripts){
 const turns=[];
 for(const message of questions){
  const {record:r}=await answerChat({message,session_id:title},{demo:true});
  turns.push({message,answer:r.answer,ids:r.citations.map(x=>x.id),steps:r.spans.map(x=>x.name)});
 }
 runs.push({title,turns});
}
assert.equal(requestCount(),0);
assert.match(runs[0].turns[1].answer,/不支持刻字/);
save('replay',runs);
