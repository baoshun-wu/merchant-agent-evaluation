import {mkdirSync, mkdtempSync, readFileSync, writeFileSync, unlinkSync, rmdirSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const root = fileURLToPath(new URL('../agent-ts/', import.meta.url));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  /^(path|systemroot|windir|comspec|pathext|temp|tmp|home|userprofile|localappdata|appdata|lang)$/i.test(k)));
Object.assign(env, {SHOP_AGENT_DB: ':memory:', SHOP_PROCESS_MODEL_LIMIT:'0', SHOP_LLM_API_KEY:''});
const dir = mkdtempSync(join(root, '.verify-'));
function run(args, probe=false) {
  const r = spawnSync(process.execPath,args,{cwd:dir,env,encoding:'utf8',timeout:120000,stdio:probe?'pipe':'inherit'});
  if(r.error) throw r.error;
  if(!probe && r.status!==0) throw Error('Verification failed: '+args.join(' '));
  return r;
}
function copyTree(rel) {
  mkdirSync(join(dir,rel));
  for(const entry of readdirSync(join(root,rel),{withFileTypes:true})){
    const path=join(rel,entry.name);
    if(entry.isDirectory()) copyTree(path);
    else if(entry.isFile()) writeFileSync(join(dir,path),readFileSync(join(root,path)));
    else throw Error('Unsupported input: '+path);
  }
}
try {
  for(const f of ['src','test']) copyTree(f);
  for(const f of ['package.json','tsconfig.json']) writeFileSync(join(dir,f),readFileSync(join(root,f)));
  run([join(root,'node_modules/typescript/bin/tsc'),'--noEmit']);
  const tests = readdirSync(join(dir,'test')).filter(f=>f.endsWith('.test.ts')).sort();
  if(!tests.includes('quote.test.ts')) throw Error('Missing quote tests');
  const args=['--import','tsx','--test','--test-reporter=tap'];
  run([...args,...tests.map(t=>join('test',t))]);
  if(process.argv.includes('--probes')){
    const file=join(dir,'src/eval.ts');
    const original=readFileSync(file,'utf8');
    for(const [label,from,to] of [
      ['amount','c.must.split("|").every(contains)','true'],
      ['citation','r.citations.every(', 'r.citations.some(']
    ]){
      if(original.split(from).length!==2) throw Error('Review stale probe: '+label);
      writeFileSync(file,original.replace(from,to));
      const r=run([...args,'test/quote.test.ts'],true);
      if(r.status!==1 || !/not ok \d+ - 正确金额/.test(r.stdout) || !r.stdout.includes('ERR_ASSERTION') ||
          !/true !== false/.test(r.stdout) || !/# fail 1\b/.test(r.stdout))
        throw Error('Probe not confirmed: '+label+' '+r.stdout.slice(-600));
      console.log('Detected intentional defect: '+label);
    }
  }
} finally {
  function clean(folder){
    for(const item of readdirSync(folder,{withFileTypes:true})){
      const child=join(folder,item.name);
      if(item.isDirectory()) clean(child);
      else unlinkSync(child);
    }
    rmdirSync(folder);
  }
  clean(dir);
}
console.log('PASS: offline agent-ts only');
