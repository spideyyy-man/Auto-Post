from pathlib import Path
p=Path(__file__).with_name('test_browser.mjs');s=p.read_text(encoding='utf-8')
a=" await until(()=>has('Next posts'));\n assert.ok(await click('Next posts'));"
assert s.count(a)==1
s=s.replace(a,r""" await until(()=>has('New LinkedIn post'));
 assert.ok(await click('New LinkedIn post'));await until(()=>has('Live preview'));
 const updateGallery=async(title,body)=>ev('(()=>{const a=document.querySelector("[aria-label=\\"Gallery post title\\"]"),b=document.querySelector("[aria-label=\\"Gallery post description\\"]");a.value='+JSON.stringify(title)+';b.value='+JSON.stringify(body)+';a.dispatchEvent(new Event("input"));b.dispatchEvent(new Event("input"));return true})()');
 await updateGallery('Gallery browser fixture','An unscheduled test post.');
 await until(()=>has('Saved · revision 2'));
 await cdp('DOM.enable');let gd=await cdp('DOM.getDocument');let gq=await cdp('DOM.querySelector',{nodeId:gd.root.nodeId,selector:'input[aria-label="Choose gallery media"]'});assert.ok(gq.nodeId);
 await cdp('DOM.setFileInputFiles',{nodeId:gq.nodeId,files:[png]});
 await until(()=>has('sample.png')&&has('Saved · revision 3'));
 assert.ok(await click('Mark ready'));await until(()=>has('Saved · revision 4'));
 assert.ok(await click('Back to gallery'));await until(()=>has('Ready · unscheduled'));
 assert.ok(await click('Calendar'));await until(()=>has('Ready content bank'));
 assert.ok(await click('Post gallery'));await until(()=>has('Gallery browser fixture'));
 assert.ok(await click('Edit post'));await until(()=>has('Live preview'));
 assert.equal(await ev('document.querySelector("[aria-label=\\"Gallery post description\\"]").value'),'An unscheduled test post.');
 assert.ok(await click('Version history'));await until(()=>has('Restore as new draft revision'));
 assert.ok(await click('Schedule options'));await until(()=>has('Assign slot — no publishing'));
 await ev('(()=>{document.querySelector("[aria-label=\\"Gallery schedule date\\"]").value="2099-06-03";document.querySelector("[aria-label=\\"Gallery schedule time IST\\"]").value="11:00";return true})()');
 assert.ok(await click('Assign slot — no publishing'));await until(()=>has('Gallery browser fixture')&&has('Upload selected files'));
 assert.ok(await click('All'));
 assert.ok(await click('Accounts'));await until(()=>has('Platform accounts')&&has('YouTube'));
 assert.ok(await click('Post gallery'));await until(()=>has('New YouTube video'));
 assert.ok(await click('New YouTube video'));await until(()=>has('Live preview'));assert.equal(await ev('document.querySelector("[aria-label=Platform]").value'),'youtube');
 assert.ok(await click('Back to gallery'));await until(()=>has('Draft · unscheduled'));
 console.log('PASS: actual gallery browser workflow, debounced autosave, attachment upload, ready bank, reopen, history, calendar assignment and accounts view.');
 assert.ok(await click('Next posts'));""")
p.write_text(s,encoding='utf-8')
print('Added gallery browser workflow regression')
