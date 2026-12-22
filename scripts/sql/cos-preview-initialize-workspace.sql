begin;
create or replace function cos_preview_private.write_state(p_version bigint, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 v_owner uuid := auth.uid();
 v_proof text := (nullif(current_setting('request.headers', true),'')::jsonb)->>'x-cos-preview-proof';
 v_row public.cos_studio_state%rowtype;
begin
 if v_owner is null or v_proof is null or length(v_proof) <> 64
    or not exists (
     select 1 from cos_preview_private.write_config c
     where c.singleton and c.capability_digest = pg_catalog.sha256(pg_catalog.convert_to(v_proof,'UTF8'))
    ) then
   raise exception 'Preview write denied' using errcode='42501';
 end if;
 if p_version is null and p_payload is null then
   insert into public.cos_workspaces(owner_id,name) values(v_owner,'Content OS') on conflict(owner_id) do nothing;
   insert into public.cos_studio_state(owner_id) values(v_owner)
     on conflict(owner_id) do nothing;
   select * into v_row from public.cos_studio_state where owner_id=v_owner;
 elsif p_version is null or p_version < 0 or p_version >= 9007199254740991
   or jsonb_typeof(p_payload) is distinct from 'object'
   or jsonb_typeof(p_payload->'accounts') is distinct from 'array'
   or jsonb_typeof(p_payload->'library') is distinct from 'array'
   or jsonb_typeof(p_payload->'plans') is distinct from 'array'
   or jsonb_typeof(p_payload->'notifications') is distinct from 'array'
   or jsonb_typeof(p_payload->'prefs') is distinct from 'object'
   or pg_column_size(p_payload) > 8388608 then
   raise exception 'Invalid workspace state' using errcode='22023';
 else
   update public.cos_studio_state
     set payload=p_payload, version=p_version+1, updated_at=now()
     where owner_id=v_owner and version=p_version returning * into v_row;
   if not found then return null; end if;
 end if;
 return jsonb_build_object('version',v_row.version,'payload',v_row.payload);
end;
$$;
commit;
