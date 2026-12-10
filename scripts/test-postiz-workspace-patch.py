from pathlib import Path
p=Path(__file__).parent/'test_gallery.mjs'
s=p.read_text(encoding='utf8')
anchor=" const versions=await call('/api/gallery/versions?id='+p.id);"
assert s.count(anchor)==1
s=s.replace(anchor,""" const planned=(await call('/api/postiz-workspace/channel',{platform:'linkedin',label:'Fixture channel'})).channel;
 const samePlan=(await call('/api/postiz-workspace/channel',{platform:'linkedin',label:'Fixture channel'})).channel;assert.equal(planned.id,samePlan.id);
 const other=(await call('/api/postiz-workspace/channel',{platform:'instagram',label:'Fixture Instagram'})).channel;
 const previewArgs={sourceId:dupe.id,revision:dupe.revision,channelId:planned.id,date:'2099-07-01',time:'11:00'};
 await call('/api/postiz-workspace/preview',{...previewArgs,channelId:other.id},400);
 await call('/api/postiz-workspace/preview',{...previewArgs,revision:dupe.revision-1},409);
 await call('/api/postiz-workspace/preview',{...previewArgs,date:'2099-02-30'},400);
 const preview=(await call('/api/postiz-workspace/preview',previewArgs)).preview;
 assert.equal(preview.state,'preview');assert.equal(preview.stale,false);assert.equal(preview.payload.body,dupe.body);
 await call('/api/postiz-workspace/preview',previewArgs,409);
 let pw=await call('/api/postiz-workspace');assert.equal(pw.mode,'offline-planning');assert.equal(pw.publishing,false);assert.equal(pw.previews.length,1);
 const updated=(await call('/api/gallery/save',{id:dupe.id,revision:dupe.revision,platform:'linkedin',title:dupe.title,body:'Modified fixture after preview',assets:dupe.assets.map(a=>a.id),state:'ready'})).post;
 assert.ok(updated.revision>dupe.revision);
 pw=await call('/api/postiz-workspace');assert.equal(pw.previews[0].stale,true);assert.equal(pw.previews[0].payload.body,dupe.body);
 await call('/api/postiz-workspace/archive',{id:preview.id});
 pw=await call('/api/postiz-workspace');assert.equal(pw.previews[0].state,'archived');assert.equal((await call('/api/posts')).schedule.jobs.length,0);
 console.log('PASS: offline Postiz channel plans, matching platform, exact revision snapshot, invalid date rejection, duplicate prevention, stale preview detection, archive and zero publishing jobs.');
"""+anchor)
p.write_text(s,encoding='utf8')
print('Postiz offline HTTP acceptance tests integrated.')
