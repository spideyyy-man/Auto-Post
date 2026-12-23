// The client review page. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context=vm.createContext({Intl,document:{addEventListener(){}}});
const {reviewPage,reviewFiles}=vm.runInContext(fs.readFileSync(new URL('./studio-cloud-review.js',import.meta.url),'utf8')+';({reviewPage,reviewFiles})',context);
const image='a'.repeat(32)+'.png',big='b'.repeat(32)+'.mp4';
const state={
 accounts:[{id:'x',platform:'X',label:'<Me>'},{id:'l',platform:'LinkedIn',label:'Page'}],
 library:[{id:'r',label:'R',text:'Hello <script>alert(1)</script>',variants:{X:'Short "one"'},link:'javascript:alert(1)',media:[{id:image,name:'"><img>.png',size:10},{id:big,name:'big.mp4',size:50*1048576}]}],
 plans:[{id:'p',at:Date.parse('2027-03-01T09:00Z'),targets:[{account:'x',reference:'r'},{account:'l',reference:'r'}]},{id:'other',at:1,targets:[{account:'x',reference:'r'}]}]
};
const page=files=>reviewPage(state,['p'],{files,zone:'UTC',now:0,brand:'A&B'});

test('the page escapes everything, runs nothing and holds only the chosen plans',()=>{
 const html=page({[image]:'data:image/png;base64,AAAA'});
 assert.ok(!/<script|javascript:|onerror=/i.test(html));
 for(const part of ['default-src \'none\'','&lt;Me&gt;','Hello &lt;script&gt;','Short &quot;one&quot;','A&amp;B','src="data:image/png;base64,AAAA"','Not included in this file: big.mp4'])assert.ok(html.includes(part),part);
 assert.equal(html.match(/<section>/g).length,1);
 assert.ok(!page({[image]:'data:image/png;base64," onload="x'}).includes('onload'));
});
test('only files within the limits are put inside the page',()=>{
 assert.deepEqual([...reviewFiles(state,['p'])],[image]);
});
