-- Preview-only tenant publishing settings and send ledger. Apply after cos-preview-write.sql.
-- Tables are unreachable directly (private schema, RLS, no grants); only the capability-gated RPC touches them.
begin;
create table cos_preview_private.publisher_settings (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 key_cipher text check (length(key_cipher) <= 2000),
 channels jsonb not null default '{}' check (pg_column_size(channels) <= 65536),
 telegram_chat text not null default '' check (length(telegram_chat) <= 32),
 email_alerts boolean not null default false
);
-- A row without post_id is an attempt whose outcome is unknown.
create table cos_preview_private.publish_ledger (
 owner_id uuid not null references auth.users(id) on delete cascade,
 idem_key text not null check (length(idem_key) <= 300),
 post_id text check (length(post_id) <= 200),
 created_at timestamptz not null default now(),
 primary key(owner_id,idem_key)
);
alter table cos_preview_private.publisher_settings enable row level security;
alter table cos_preview_private.publish_ledger enable row level security;
revoke all on cos_preview_private.publisher_settings, cos_preview_private.publish_ledger from public, anon, authenticated;

create function cos_preview_private.publisher(p_action text, p_args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 v_owner uuid := auth.uid();
 v_proof text := (nullif(current_setting('request.headers',true),'')::jsonb)->>'x-cos-preview-proof';
 v_key text := p_args->>'key';
begin
 if v_owner is null or v_proof is null or length(v_proof) <> 64
    or not exists (
      select 1 from cos_preview_private.write_config c
      where c.singleton and c.capability_digest = pg_catalog.sha256(pg_catalog.convert_to(v_proof,'UTF8'))
    ) then
   raise exception 'Preview publisher denied' using errcode='42501';
 end if;
 if p_action = 'get' then
   return (select jsonb_build_object('key',key_cipher,'channels',channels,'telegram',telegram_chat,'email',email_alerts)
     from cos_preview_private.publisher_settings where owner_id=v_owner);
 elsif p_action in ('set-key','map','alerts') then
   insert into cos_preview_private.publisher_settings(owner_id) values(v_owner) on conflict do nothing;
   if p_action = 'set-key' then
     -- Channel ids belong to the old key's Postiz organisation.
     update cos_preview_private.publisher_settings set key_cipher=v_key, channels='{}' where owner_id=v_owner;
   elsif p_action = 'map' then
     update cos_preview_private.publisher_settings set channels =
       case when p_args->>'channel' is null then channels - (p_args->>'account')
       else jsonb_set(channels, array[p_args->>'account'], p_args->'channel') end
     where owner_id=v_owner;
   else
     update cos_preview_private.publisher_settings
     set telegram_chat=coalesce(p_args->>'telegram',''), email_alerts=coalesce((p_args->>'email')::boolean,false)
     where owner_id=v_owner;
   end if;
 elsif p_action = 'lookup' then
   return (select jsonb_build_object('state',case when post_id is null then 'uncertain' else 'accepted' end,'postId',post_id)
     from cos_preview_private.publish_ledger where owner_id=v_owner and idem_key=v_key);
 elsif p_action = 'claim' then
   insert into cos_preview_private.publish_ledger(owner_id,idem_key) values(v_owner,v_key) on conflict do nothing;
   return to_jsonb(found);
 elsif p_action = 'finish' then
   update cos_preview_private.publish_ledger set post_id=p_args->>'postId' where owner_id=v_owner and idem_key=v_key;
 elsif p_action = 'release' then
   delete from cos_preview_private.publish_ledger where owner_id=v_owner and idem_key=v_key and post_id is null;
 else
   raise exception 'Unknown publisher action' using errcode='22023';
 end if;
 return 'true'::jsonb;
end;
$$;
revoke all on function cos_preview_private.publisher(text,jsonb) from public, anon, authenticated;
grant execute on function cos_preview_private.publisher(text,jsonb) to authenticated;
create function public.cos_preview_publisher(p_action text, p_args jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
 select cos_preview_private.publisher(p_action,p_args)
$$;
revoke all on function public.cos_preview_publisher(text,jsonb) from public, anon, authenticated;
grant execute on function public.cos_preview_publisher(text,jsonb) to authenticated;
commit;
