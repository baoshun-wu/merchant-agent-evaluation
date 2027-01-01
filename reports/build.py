import json,pathlib
p=pathlib.Path
data={k:json.loads(p(k+'.json').read_text('utf8')) for k in ('models','gate','release','initial','candidate','dense','recheck','target')}
data['dense']=data['dense']['metrics']
for r in data['models']+data['recheck']+data['target']:
 a,b,c=(1.32,3.96,.044) if r['model'].endswith('pro') else (.3,1.2,.006)
 u=r['usage']
 r['cost']=(a*u['input']+b*u['output']+c*u['cached'])/1e6
 r['tokens']=u['input']+u['cached']+u['output']
for model in sorted(set(r['model'] for r in data['models'])):
 rows=[r for r in data['models'] if r['model']==model]
 print(model,sum(r['tokens'] for r in rows),sum(r['cost'] for r in rows),sum(r['ms'] for r in rows)/len(rows))
s=p('dashboard.html').read_text('utf8').replace('__DATA__',json.dumps(data,ensure_ascii=False,separators=(',',':')).replace('<',r'\u003c'))
p('运行与评测.html').write_text(s,encoding='utf8')
p('check.js').write_text(s.split('<script>')[1].split('</script>')[0],encoding='utf8')
