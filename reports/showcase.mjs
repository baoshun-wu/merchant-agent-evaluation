import fs from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const read=name=>fs.readFileSync(new URL(name,import.meta.url),'utf8');
const data=JSON.parse(read('holdout-v1.json'));
data.replay=JSON.parse(read('replay.json'));
const raw=read('../agent-ts/holdout/v1.txt').replaceAll('\r','').trim();
assert.equal(data.digest,createHash('sha256').update(raw).digest('hex'));
const cases=raw.split('\n').slice(1);
for(const r of data.rows){
 const [,first,message,must,avoid]=cases[r.i].split(/\|(?![^()|]*\))/);
 assert.equal(r.message,message);
 Object.assign(r,{first,must,avoid});
}
const html=read('showcase.html').replace('__JSON__',()=>JSON.stringify(data).replaceAll('<','\\u003c'));
fs.writeFileSync(new URL('../docs/index.html',import.meta.url),html);
