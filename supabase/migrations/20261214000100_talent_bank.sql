begin;

-- "hired" is reserved for the existing apprentice conversion workflow.
alter table public.candidates drop constraint candidates_status_check;
alter table public.candidates add constraint candidates_status_check check (
  status in ('new','screening','contacted','referred','contracted','interview','approved','rejected','hired','archived')
);

create function private.talent_phone(p_phone text) returns text
language sql immutable strict set search_path = '' as $$
  select regexp_replace(regexp_replace(p_phone, '[^0-9]', '', 'g'), '^55([0-9]{10,11})$', '\1')
$$;
create index candidates_email_normalized on public.candidates(lower(btrim(email)));
create index candidates_phone_normalized on public.candidates(private.talent_phone(phone));

-- Communication campaigns have broader access and a fixed list of channels.
create table public.talent_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 120),
  city text not null check (length(trim(city)) between 2 and 120),
  channel text not null check (length(trim(channel)) between 2 and 80),
  slug text not null unique check (length(slug) between 2 and 80 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  active boolean not null default true,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index talent_campaigns_created_by on public.talent_campaigns(created_by);
create trigger talent_campaigns_timestamp before update on public.talent_campaigns
  for each row execute function private.set_updated_at();
create trigger talent_campaigns_audit after insert or update on public.talent_campaigns
  for each row execute function private.capture_administrative_audit();

create table public.talent_views (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid references public.talent_campaigns(id),
  channel text not null,
  utm jsonb not null default '{}' check (jsonb_typeof(utm) = 'object' and length(utm::text) <= 5000),
  viewed_at timestamptz not null default now()
);
create index talent_views_campaign_time on public.talent_views(campaign_id, viewed_at);
create index talent_views_time on public.talent_views(viewed_at);

-- One consent, attribution and private document per submission, even on reapplication.
create table public.talent_registrations (
  view_id uuid primary key references public.talent_views(id),
  candidate_id uuid not null references public.candidates(id) on delete cascade,
  document_id uuid unique references public.candidate_documents(id) on delete set null,
  interest_area text not null check (length(trim(interest_area)) between 2 and 120),
  city text not null,
  neighborhood text not null,
  education_level text not null,
  consent_version text not null,
  registered_at timestamptz not null default now()
);
create index talent_registrations_candidate_time on public.talent_registrations(candidate_id, registered_at desc);
create index talent_registrations_time on public.talent_registrations(registered_at desc);

-- Check the current profile as well as the token, including after access is revoked.
create function private.talent_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_portal_permission('vacancies.manage') and exists (
    select 1 from public.profiles where id = auth.uid() and role = 'cafcm_admin'
      and is_active and department in ('management','vacancies','hr')
  )
$$;
revoke all on function private.talent_admin() from public, anon;
grant execute on function private.talent_admin(), private.talent_phone(text) to authenticated;

alter table public.talent_campaigns enable row level security;
alter table public.talent_views enable row level security;
alter table public.talent_registrations enable row level security;
revoke all on public.talent_campaigns, public.talent_views, public.talent_registrations from public, anon, authenticated;
grant select on public.talent_campaigns, public.talent_views, public.talent_registrations to authenticated;
grant insert (name,city,channel,slug,active), update (name,city,channel,slug,active) on public.talent_campaigns to authenticated;
create policy talent_campaigns_admin on public.talent_campaigns for all to authenticated
  using ((select private.talent_admin())) with check ((select private.talent_admin()));
create policy talent_views_admin on public.talent_views for select to authenticated using ((select private.talent_admin()));
create policy talent_registrations_admin on public.talent_registrations for select to authenticated using ((select private.talent_admin()));

-- Keep the existing private recruitment bucket and deny stale administrative sessions.
update storage.buckets set public = false where id = 'cafcm-recruitment';
create policy talent_storage_guard on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'cafcm-recruitment' or (select private.talent_admin()));
create policy talent_candidate_guard on public.candidates as restrictive for all to authenticated
  using ((select private.talent_admin())) with check ((select private.talent_admin()));
create policy talent_document_guard on public.candidate_documents as restrictive for all to authenticated
  using ((select private.talent_admin())) with check ((select private.talent_admin()));

-- Only the Edge Function can invoke the public intake RPCs.
create table private.talent_limits (
  key_hash text primary key,
  started_at timestamptz not null default now(),
  hits integer not null default 1
);
create index talent_limits_expiry on private.talent_limits(started_at);
alter table private.talent_limits enable row level security;
revoke all on private.talent_limits from public, anon, authenticated;

create function public.talent_rate_limit(p_key text, p_max integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  delete from private.talent_limits where started_at < now() - interval '10 minutes';
  insert into private.talent_limits as l (key_hash) values (p_key)
  on conflict (key_hash) do update set hits = l.hits + 1 returning hits into n;
  return n <= p_max;
end $$;

create function public.talent_open(p_slug text, p_utm jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare campaign public.talent_campaigns; ticket uuid;
begin
  if p_slug is not null then
    select * into campaign from public.talent_campaigns where slug = p_slug and active for share;
    if not found then return null; end if;
  end if;
  insert into public.talent_views (campaign_id, channel, utm)
    values (campaign.id, coalesce(campaign.channel, nullif(p_utm->>'utm_source',''), 'Direto'), p_utm)
    returning id into ticket;
  return jsonb_build_object('viewId', ticket, 'name', campaign.name, 'city', campaign.city);
end $$;

create function public.talent_register(p_view uuid, p_fields jsonb, p_path text, p_size integer)
returns text language plpgsql security definer set search_path = '' as $$
declare
  visit public.talent_views;
  person uuid;
  doc uuid;
  mail text := lower(trim(p_fields->>'email'));
  tel text := private.talent_phone(p_fields->>'phone');
begin
  select * into visit from public.talent_views where id = p_view for update;
  if not found or visit.viewed_at < now() - interval '24 hours' then return 'expired'; end if;
  if exists (select 1 from public.talent_registrations where view_id = p_view) then return 'received'; end if;
  if visit.campaign_id is not null then
    perform 1 from public.talent_campaigns where id = visit.campaign_id and active for share;
    if not found then return 'expired'; end if;
  end if;
  if p_fields->>'consent' is distinct from '2026-12-14' or p_size not between 1 and 5242880
     or p_path !~ ('^talentos/' || p_view || '/[0-9a-f-]{36}\.pdf$')
     or not exists (select 1 from storage.objects where bucket_id = 'cafcm-recruitment' and name = p_path)
  then raise exception 'Invalid registration'; end if;

  -- Serialize concurrent applications. A shared phone alone never merges two people.
  perform pg_advisory_xact_lock(hashtextextended(mail || ':' || tel, 0));
  select id into person from public.candidates
    where lower(trim(email)) = mail and private.talent_phone(phone) = tel
    order by created_at, id limit 1;
  if person is null then
    insert into public.candidates(full_name, email, phone, city, neighborhood, education_level, source, created_by)
    values (p_fields->>'name', mail, tel, p_fields->>'city', p_fields->>'neighborhood',
            p_fields->>'education', 'Banco de Talentos', null) returning id into person;
  end if;
  insert into public.candidate_documents(candidate_id, title, category, storage_path, mime_type, file_size, uploaded_by)
  values (person, 'Currículo · Banco de Talentos', 'resume', p_path, 'application/pdf', p_size, null) returning id into doc;
  insert into public.talent_registrations(view_id, candidate_id, document_id, interest_area, city, neighborhood, education_level, consent_version)
  values (p_view, person, doc, p_fields->>'interest', p_fields->>'city', p_fields->>'neighborhood', p_fields->>'education', p_fields->>'consent');
  return 'saved';
end $$;

revoke all on function public.talent_rate_limit(text,integer), public.talent_open(text,jsonb),
  public.talent_register(uuid,jsonb,text,integer) from public, anon, authenticated;
grant execute on function public.talent_rate_limit(text,integer), public.talent_open(text,jsonb),
  public.talent_register(uuid,jsonb,text,integer) to service_role;
grant select on public.talent_views, public.talent_registrations to service_role;
grant select (id,storage_path) on public.candidate_documents to service_role;

-- Dates are inclusive calendar days in São Paulo. Conversion uses the view cohort.
create function public.talent_dashboard(p_start date, p_end date, p_campaign text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with views as (
    select v.campaign_id, count(*) visits, count(r.view_id) converted
    from public.talent_views v left join public.talent_registrations r on r.view_id = v.id
    where (p_start is null or v.viewed_at >= p_start::timestamp at time zone 'America/Sao_Paulo')
      and (p_end is null or v.viewed_at < (p_end+1)::timestamp at time zone 'America/Sao_Paulo')
      and (p_campaign is null or coalesce(v.campaign_id::text,'direct') = p_campaign)
    group by v.campaign_id
  ), registrations as (
    select r.candidate_id, r.city, r.neighborhood, v.channel, v.campaign_id
    from public.talent_registrations r join public.talent_views v on v.id = r.view_id
    where (p_start is null or r.registered_at >= p_start::timestamp at time zone 'America/Sao_Paulo')
      and (p_end is null or r.registered_at < (p_end+1)::timestamp at time zone 'America/Sao_Paulo')
      and (p_campaign is null or coalesce(v.campaign_id::text,'direct') = p_campaign)
  ), campaigns as (
    select coalesce(campaign_id::text,'direct') id, sum(visits) visits, sum(converted) converted, sum(entries) entries
    from (select campaign_id, visits, converted, 0 entries from views
          union all select campaign_id, 0, 0, count(*) from registrations group by campaign_id) t
    group by campaign_id
  ), distribution as (
    select d.category, min(d.label) label, count(*) entries
    from registrations r cross join lateral (values
      ('city',r.city), ('neighborhood',r.neighborhood), ('channel',r.channel)
    ) d(category,label) group by d.category, lower(d.label)
  )
  select jsonb_build_object(
    'candidates', (select count(distinct candidate_id) from registrations),
    'campaigns', coalesce((select jsonb_agg(c) from campaigns c),'[]'),
    'distribution', coalesce((select jsonb_agg(d order by d.entries desc,d.label) from distribution d),'[]')
  )
$$;

create function public.talent_candidates(
  p_start date, p_end date, p_campaign text, p_search text, p_status text, p_city text,
  p_duplicates boolean, p_offset integer, p_limit integer
) returns table (
  id uuid, full_name text, email text, phone text, status text, city text, neighborhood text,
  education_level text, interest_area text, registered_at timestamptz, campaign_id uuid, channel text,
  utm jsonb, storage_path text, duplicate boolean, total bigint
) language sql stable security invoker set search_path = '' as $$
  with latest as (
    select distinct on (r.candidate_id) r.*, v.campaign_id, v.channel, v.utm
    from public.talent_registrations r join public.talent_views v on v.id = r.view_id
    where (p_start is null or r.registered_at >= p_start::timestamp at time zone 'America/Sao_Paulo')
      and (p_end is null or r.registered_at < (p_end+1)::timestamp at time zone 'America/Sao_Paulo')
      and (p_campaign is null or coalesce(v.campaign_id::text,'direct') = p_campaign)
    order by r.candidate_id, r.registered_at desc, r.view_id
  ), matches as (
    select c.id, c.full_name, c.email, c.phone, c.status, r.city, r.neighborhood, r.education_level,
      r.interest_area, r.registered_at, r.campaign_id, r.channel, r.utm, d.storage_path,
      (exists (select 1 from public.talent_registrations a where a.candidate_id = c.id and a.view_id <> r.view_id)
       or exists (select 1 from public.candidates b where b.id <> c.id and
         ((coalesce(c.email,'') <> '' and lower(trim(b.email)) = lower(trim(c.email)))
          or (coalesce(c.phone,'') <> '' and private.talent_phone(b.phone) = private.talent_phone(c.phone))))) as duplicate
    from latest r join public.candidates c on c.id = r.candidate_id
    left join public.candidate_documents d on d.id = r.document_id
    where (p_status is null or c.status = p_status)
      and (p_city is null or lower(r.city) = lower(p_city))
      and (p_search is null or strpos(lower(concat_ws(' ',c.full_name,c.email,c.phone,r.neighborhood,r.interest_area)),lower(p_search)) > 0
        or (length(private.talent_phone(p_search)) >= 4 and strpos(private.talent_phone(c.phone),private.talent_phone(p_search)) > 0))
  )
  select m.*, count(*) over () from matches m where not p_duplicates or m.duplicate
  order by m.registered_at desc, m.id limit greatest(1,least(p_limit,500)) offset greatest(p_offset,0)
$$;
revoke all on function public.talent_dashboard(date,date,text),
  public.talent_candidates(date,date,text,text,text,text,boolean,integer,integer) from public, anon;
grant execute on function public.talent_dashboard(date,date,text),
  public.talent_candidates(date,date,text,text,text,text,boolean,integer,integer) to authenticated;

commit;
