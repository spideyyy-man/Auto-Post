from pathlib import Path
p=Path(__file__).with_name('test_browser.mjs')
s=p.read_text(encoding='utf-8')
a="fs.writeFileSync(path.join(root,'brain','week.md'),'# Browser fixture\\n');"
assert s.count(a)==1
s=s.replace(a,"fs.writeFileSync(path.join(root,'brain','week.md'),'# Browser fixture\\n\\n## Post 7 · Wed 2020-01-01 19:00 IST · test · Past draft fixture   [status: drafted]\\nWhy: test\\nMedia: none\\n\\nOld draft.\\n');")
a=" await until(()=>has('Next posts'));"
assert s.count(a)==1
s=s.replace(a,a+"""
 await until(()=>has('Missed drafts — reschedule'));
 assert.equal(await ev('document.querySelector("#slot-7").dataset.g'),'missed');
 assert.equal(await ev('document.querySelector("#slot-7").closest(".schedule-section").querySelector("h2").textContent'),'Missed drafts — reschedule');
 assert.equal(await ev('document.querySelector("#slot-7").querySelector("textarea").value'),'Old draft.');
 assert.ok(await click('Missed drafts'));assert.equal(await ev('document.querySelector("#slot-7").hidden'),false);
 assert.ok(await click('Waiting for you'));assert.equal(await ev('document.querySelector("#slot-7").hidden'),true);
 assert.ok(await click('All'));assert.equal(await ev('document.querySelector("#slot-7").hidden'),false);
 console.log('PASS: overdue draft categorized as missed, remains editable, and is excluded by the upcoming filter.');
""")
# new draft created after test fixture will be first actual future draft; ensure upload refers to it
p.write_text(s,encoding='utf-8')
print('Added browser regression test for overdue posts')
