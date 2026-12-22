-- Disposable database only, after cos-preview-publisher.sql. Rolls back everything it writes.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('af11baf1-0303-4311-8111-012345678903'),('af11baf1-0404-4311-8111-012345678904');
update cos_preview_private.write_config set capability_digest=pg_catalog.sha256(pg_catalog.convert_to(repeat('a',64),'UTF8')) where singleton;
set local role authenticated;
select set_config('request.jwt.claim.sub','af11baf1-0303-4311-8111-012345678903',true);
select set_config('request.headers',jsonb_build_object('x-cos-preview-proof',repeat('a',64))::text,true);
do $$
declare v jsonb;
begin
 perform public.cos_preview_publisher('set-key','{"key":"cipher-a"}');
 perform public.cos_preview_publisher('map','{"account":"acc","channel":"chan"}');
 perform public.cos_preview_publisher('alerts','{"telegram":"12345","email":true}');
 v:=public.cos_preview_publisher('get','{}');
 if v->>'key' is distinct from 'cipher-a' or v->'channels'->>'acc' is distinct from 'chan' or v->>'telegram' is distinct from '12345' then raise exception 'Settings not saved'; end if;
 if public.cos_preview_publisher('claim','{"key":"k1"}') is distinct from 'true'::jsonb then raise exception 'First claim refused'; end if;
 if public.cos_preview_publisher('claim','{"key":"k1"}') is distinct from 'false'::jsonb then raise exception 'Second claim accepted'; end if;
 perform public.cos_preview_publisher('finish','{"key":"k1","postId":"post-1"}');
 perform public.cos_preview_publisher('release','{"key":"k1"}');
 if public.cos_preview_publisher('lookup','{"key":"k1"}')->>'state' is distinct from 'accepted' then raise exception 'Accepted record lost'; end if;
 begin perform key_cipher from cos_preview_private.publisher_settings; raise exception 'Direct read accepted'; exception when insufficient_privilege then null; end;
 begin delete from cos_preview_private.publish_ledger; raise exception 'Direct delete accepted'; exception when insufficient_privilege then null; end;

 perform set_config('request.jwt.claim.sub','af11baf1-0404-4311-8111-012345678904',true);
 if public.cos_preview_publisher('get','{}') is not null then raise exception 'Cross-tenant settings read'; end if;
 if public.cos_preview_publisher('lookup','{"key":"k1"}') is not null then raise exception 'Cross-tenant ledger read'; end if;
 perform public.cos_preview_publisher('set-key','{"key":"cipher-b"}');
 perform public.cos_preview_publisher('claim','{"key":"k1"}');
 perform public.cos_preview_publisher('release','{"key":"k1"}');

 perform set_config('request.jwt.claim.sub','af11baf1-0303-4311-8111-012345678903',true);
 if public.cos_preview_publisher('get','{}')->>'key' is distinct from 'cipher-a' then raise exception 'Cross-tenant write'; end if;
 if public.cos_preview_publisher('lookup','{"key":"k1"}')->>'postId' is distinct from 'post-1' then raise exception 'Cross-tenant ledger write'; end if;
 perform set_config('request.headers','{}',true);
 begin perform public.cos_preview_publisher('get','{}'); raise exception 'Missing proof accepted'; exception when insufficient_privilege then null; end;
end $$;
set local role anon;
do $$ begin
 begin perform public.cos_preview_publisher('get','{}'); raise exception 'Anonymous accepted'; exception when insufficient_privilege then null; end;
end $$;
rollback;
