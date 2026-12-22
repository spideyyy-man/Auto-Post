begin;
insert into auth.users(id) values ('af11baf1-0101-4311-8111-012345678901'),('af11baf1-0202-4311-8111-012345678902');
update cos_preview_private.write_config set capability_digest=pg_catalog.sha256(pg_catalog.convert_to(repeat('a',64),'UTF8')) where singleton;
set local role authenticated;
select set_config('request.jwt.claim.sub','af11baf1-0101-4311-8111-012345678901',true);
select set_config('request.jwt.claims','{"sub":"af11baf1-0101-4311-8111-012345678901","role":"authenticated"}',true);
select set_config('request.headers',jsonb_build_object('x-cos-preview-proof',repeat('a',64))::text,true);
do $$
declare v jsonb; s jsonb;
begin
 v:=public.cos_preview_write(null,null);
 if v->>'version' is distinct from '0' then raise exception 'Initialization failed'; end if;
 s:=jsonb_set(v->'payload','{prefs,timezone}','"Synthetic A"'::jsonb);
 v:=public.cos_preview_write(0,s);
 if v->>'version' is distinct from '1' then raise exception 'CAS failed'; end if;
 if public.cos_preview_write(0,s) is not null then raise exception 'Stale update accepted'; end if;
 perform set_config('request.headers','{}',true);
 begin
   perform public.cos_preview_write(1,s);
   raise exception 'Missing proof accepted';
 exception when insufficient_privilege then null;
 end;
 perform set_config('request.headers',jsonb_build_object('x-cos-preview-proof',repeat('a',64))::text,true);
 perform set_config('request.jwt.claim.sub','af11baf1-0202-4311-8111-012345678902',true);
 perform set_config('request.jwt.claims','{"sub":"af11baf1-0202-4311-8111-012345678902","role":"authenticated"}',true);
 if exists(select 1 from public.cos_studio_state where owner_id='af11baf1-0101-4311-8111-012345678901') then raise exception 'Cross-tenant read'; end if;
 v:=public.cos_preview_write(null,null);
 if v->>'version' is distinct from '0' or v->'payload'->'prefs'->>'timezone'='Synthetic A' then raise exception 'Cross-tenant initialization'; end if;
end $$;
rollback;
