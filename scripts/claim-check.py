from pathlib import Path
p=Path(__file__).with_name('upgrade-core.mjs')
s=p.read_text(encoding='utf-8')
a="Do not infer missing details. Do not add dates"
assert s.count(a)==1
s=s.replace(a,"Do not infer missing details, benefits or consequences. Local storage alone does not establish privacy, security, offline operation or the absence of cloud services. Do not add persuasive claims. Do not add dates")
a="      event('generation',name+' success');return {provider:name,text:result};"
assert s.count(a)==1
s=s.replace(a,"""      const claimWords=['privacy','private','secure','security','encrypt','offline','cloud','backend','guarantee','performance','production-ready','real-time','automated','scalable'];
      const lower=result.toLowerCase(),source=facts.toLowerCase();
      const unsupported=claimWords.filter(word=>lower.includes(word)&&!source.includes(word));
      if(unsupported.length){const e=new Error('Draft included unsupported claims: '+unsupported.join(', '));e.code='UNSUPPORTED_CLAIM';throw e;}
      event('generation',name+' success');return {provider:name,text:result};""")
a="const reason=quota?'account credits exhausted (429)':e.name"
assert s.count(a)==1
s=s.replace(a,"const reason=e.code==='UNSUPPORTED_CLAIM'?e.message:quota?'account credits exhausted (429)':e.name")
p.write_text(s,encoding='utf-8')
print('Added conservative unsupported-claim guard')
