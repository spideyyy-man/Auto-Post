from pathlib import Path
p=Path(__file__).parent/'test_gallery.mjs'
s=p.read_text(encoding='utf8')
anchor=" const versions=await call('/api/gallery/versions?id='+p.id);"
assert s.count(anchor)==1
s=s.replace(anchor,""" const meta=(await call('/api/gallery/meta',{id:dupe.id,revision:dupe.revision,tags:['Testing','testing','Release'],collection:'Fixture collection',priority:2})).meta;
 assert.deepEqual(meta.tags,['testing','release']);assert.equal(meta.priority,2);
 assert.equal((await call('/api/gallery')).posts.find(x=>x.id===dupe.id).meta.collection,'Fixture collection');
 await call('/api/gallery/meta',{id:dupe.id,revision:dupe.revision-1,tags:[],collection:'',priority:0},409);
 const variant=(await call('/api/gallery/variant',{id:dupe.id,revision:dupe.revision,platform:'instagram',title:'Fixture caption',text:'Synthetic platform variation',assets:[a.id]})).post;
 assert.equal(variant.platform,'instagram');assert.equal(variant.state,'draft');assert.equal(variant.meta.sourceId,dupe.id);assert.equal(variant.assets.length,1);
 await call('/api/gallery/variant',{id:dupe.id,revision:dupe.revision,platform:'x',title:'Too long',text:'x'.repeat(281),assets:[]},400);
 await call('/api/gallery/variant',{id:dupe.id,revision:dupe.revision,platform:'youtube',title:'Invalid image',text:'Fixture',assets:[a.id]},400);
 await call('/api/gallery/remember',{id:variant.id,revision:variant.revision});
 const quality=await call('/api/intelligence/review',{id:variant.id,text:variant.body,platform:'instagram'});
 assert.ok(quality.score>=0&&quality.score<=100);assert.ok(quality.checks.some(x=>x.label==='Required media'&&x.pass));
 const intel=await call('/api/intelligence');assert.equal(intel.style.count,1);assert.equal(intel.style.style,'');assert.equal(intel.schedule.future,1);assert.equal(intel.performance.available,false);
 const exportResult=await call('/api/gallery/export',{id:variant.id,revision:variant.revision});assert.equal(exportResult.files,5);
 assert.equal(JSON.parse(fs.readFileSync(path.join(exportResult.folder,'manifest.json'),'utf8')).platform,'instagram');
 assert.equal((await call('/api/posts')).schedule.jobs.length,0);
 console.log('PASS: gallery metadata, platform variant lineage, safe workspace limits, selected writing examples, editorial score, intelligence audit and manual export; no external action.');
"""+anchor)
p.write_text(s,encoding='utf8')
print('Extended isolated HTTP acceptance tests.')
