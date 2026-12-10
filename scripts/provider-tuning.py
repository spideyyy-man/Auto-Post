from pathlib import Path
p=Path(__file__).with_name('upgrade-core.mjs')
s=p.read_text(encoding='utf-8')
def rep(a,b):
    global s
    if s.count(a)!=1: raise RuntimeError(f'Expected one match: {a[:100]}')
    s=s.replace(a,b,1)
rep("const order=provider==='auto'?['agy','ollama']: [provider];","""const order=provider==='auto'?['agy','ollama']: [provider];
  const localModel=process.env.LINKEDIN_OLLAMA_MODEL||'qwen3:4b-instruct-2507-q4_K_M';
  const localTimeout=180000;
  const ollamaBody=JSON.stringify({model:localModel,prompt,stream:false,think:false,keep_alive:'2m',options:{num_predict:400,num_ctx:4096}});""")
a="body:JSON.stringify({model:'qwen3:4b-instruct-2507-q4_K_M',prompt,stream:false,options:{num_predict:700}}),signal:AbortSignal.timeout(90000)"
assert s.count(a)==2
s=s.replace(a,"body:ollamaBody,signal:AbortSignal.timeout(localTimeout)")
rep("['--mode','plan','--sandbox','--disable-slash-commands','--print-timeout','60s','-p',prompt]","['--mode','plan','--sandbox','--print-timeout','120s','-p',prompt]")
rep("timeout:70000,maxBuffer:","timeout:130000,maxBuffer:")
rep("errors.push(name+': '+(e.code||e.name||'failed'));event('generation-failed',errors.at(-1));","""const reason=e.name==='TimeoutError'||e.killed||String(e.stderr||'').includes('DEADLINE_EXCEEDED')?'generation timed out':e.cause?.code==='ECONNREFUSED'?'local server unavailable':e.code==='ENOENT'?'executable not found':e.name==='AbortError'?'request aborted':'generation failed ('+(e.code||e.name||'unknown')+')';
      errors.push(name+': '+reason);event('generation-failed',errors.at(-1));""")
p.write_text(s,encoding='utf-8')
print('Provider timeout and error handling updated')
