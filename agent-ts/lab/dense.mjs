import {Chain,demoCatalog,retrieve,save} from './init.mjs';
import fs from 'node:fs';
if(!process.argv.includes('--bge'))throw Error('--bge required');
const cases=JSON.parse(fs.readFileSync(new URL('questions.json',import.meta.url)));
const rows=[],metrics=[];
for(const [name,strategy,channel] of [['BM25','hybrid','bm25'],['BGE','hybrid','dense'],['RRF','hybrid','auto'],['Boost','rerank','auto'],['Rewrite','rewrite','auto']]){
 for(const {q,history,target} of cases){
 const chain=new Chain('bench',q,'demo');
 const start=performance.now();
 const docs=await retrieve(demoCatalog(),q,history,strategy,chain,chain.root,new AbortController().signal,false,channel);
 const ms=performance.now()-start;
 chain.finish('ok','',[],false);
 const encoder=chain.row.spans.find(s=>s.name==='rag.retrieve').attrs.encoder;
 if(encoder!==(channel==='bm25'?'none':'embedding'))throw Error('encoder '+encoder);
 const ids=docs.map(d=>d.id),rank=ids.indexOf('kb-'+target+'-01')+1;
 rows.push({name,q,history,target,encoder,ids,rank,ms});
 }
 const set=rows.filter(r=>r.name===name);
 metrics.push({name,n:set.length,hit:set.filter(x=>x.rank).length,mrr:set.reduce((s,x)=>s+(x.rank?1/x.rank:0),0)/set.length,ms:set.reduce((s,x)=>s+x.ms,0)/set.length});
}
console.table(metrics);save('dense',{metrics,rows});
