begin;

-- Subscription secrets and delivery state are never exposed through the browser API.
create table public.portal_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique check (char_length(endpoint) between 12 and 2048),
  p256dh text not null check (char_length(p256dh) between 80 and 100),
  auth_key text not null check (char_length(auth_key) between 20 and 30),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_test_at timestamptz
);
create index portal_push_subscriptions_user_idx on public.portal_push_subscriptions(user_id);
alter table public.portal_push_subscriptions enable row level security;
revoke all on public.portal_push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.portal_push_subscriptions to service_role;

create table public.portal_push_deliveries (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.notifications(id) on delete cascade,
  subscription_id uuid not null references public.portal_push_subscriptions(id) on delete cascade,
  level text not null check (level in ('high','urgent')),
  status text not null default 'queued' check (status in ('queued','sending','sent','failed','skipped')),
  attempts integer not null default 0 check (attempts between 0 and 5),
  available_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  lease_token uuid,
  last_error text,
  sent_at timestamptz,
  unique(notification_id, subscription_id, level)
);
create index portal_push_deliveries_ready_idx on public.portal_push_deliveries(available_at) where status in ('queued','sending');
create index portal_push_deliveries_subscription_idx on public.portal_push_deliveries(subscription_id);
alter table public.portal_push_deliveries enable row level security;
revoke all on public.portal_push_deliveries from public, anon, authenticated;
grant select, insert, update, delete on public.portal_push_deliveries to service_role;

-- New high/urgent alerts and genuine escalations. Never backfill older notifications,
-- never resend merely because the existing hourly automation updates a row.
create function private.enqueue_portal_push()
returns trigger language plpgsql security definer set search_path = '' as $$
declare new_level text; old_level text;
begin
  if new.status <> 'open' or new.is_read then return new; end if;
  new_level := case when new.kind = 'urgent' or new.priority = 'urgent' then 'urgent'
                    when new.kind = 'attention' or new.priority = 'high' then 'high' end;
  if new_level is null then return new; end if;
  if tg_op = 'UPDATE' then
    old_level := case when old.kind = 'urgent' or old.priority = 'urgent' then 'urgent'
                      when old.kind = 'attention' or old.priority = 'high' then 'high' end;
    if old.recipient_id = new.recipient_id and old.status = 'open'
      and (old_level = new_level or old_level = 'urgent') then return new; end if;
  end if;

  insert into public.portal_push_deliveries(notification_id, subscription_id, level)
  select new.id, subscription.id, new_level
  from public.portal_push_subscriptions subscription
  join public.profiles profile on profile.id = subscription.user_id
  where subscription.user_id = new.recipient_id
    and profile.role = 'cafcm_admin' and profile.is_active
  on conflict(notification_id, subscription_id, level) do nothing;
  return new;
end;
$$;
revoke all on function private.enqueue_portal_push() from public, anon, authenticated;
create trigger notifications_queue_web_push after insert or update of kind, priority, status, recipient_id
on public.notifications for each row execute function private.enqueue_portal_push();

-- Authenticated delivery worker only. Atomic leases prevent concurrent cron
-- invocations from claiming the same work; abandoned leases eventually expire.
create function public.claim_portal_push_deliveries(batch_size integer default 10)
returns table(job_id uuid, lease uuid, subscription_id uuid, endpoint text, p256dh text, auth_key text, urgency text, attempt integer)
language plpgsql security definer set search_path = '' as $$
begin
  update public.portal_push_deliveries d set status = 'skipped', lease_token = null
  where d.status in ('queued','sending') and d.available_at <= now()
    and (d.attempts >= 5 or d.created_at < now() - interval '24 hours'
      or not exists (
        select 1 from public.notifications n
        join public.portal_push_subscriptions s on s.id = d.subscription_id and s.user_id = n.recipient_id
        join public.profiles p on p.id = s.user_id
        where n.id = d.notification_id and n.status = 'open' and not n.is_read
          and d.level = case when n.kind = 'urgent' or n.priority = 'urgent' then 'urgent' when n.kind = 'attention' or n.priority = 'high' then 'high' end
          and p.role = 'cafcm_admin' and p.is_active
      ));
  return query
    with pending as (
      select d.id
      from public.portal_push_deliveries d
      join public.notifications n on n.id = d.notification_id
      join public.portal_push_subscriptions s on s.id = d.subscription_id and s.user_id = n.recipient_id
      join public.profiles p on p.id = s.user_id
      where d.status in ('queued','sending') and d.available_at <= now()
        and d.attempts < 5 and d.created_at >= now() - interval '24 hours'
        and n.status = 'open' and not n.is_read and p.role = 'cafcm_admin' and p.is_active
        and d.level = case when n.kind = 'urgent' or n.priority = 'urgent' then 'urgent' when n.kind = 'attention' or n.priority = 'high' then 'high' end
      order by case d.level when 'urgent' then 0 else 1 end, d.created_at
      limit greatest(1, least(coalesce(batch_size,10),20))
      for update of d skip locked
    ), claimed as (
      update public.portal_push_deliveries d set status = 'sending',
        attempts = d.attempts + 1, available_at = now() + interval '2 minutes',
        lease_token = gen_random_uuid()
      from pending where d.id = pending.id
      returning d.*
    )
    select c.id, c.lease_token, s.id, s.endpoint, s.p256dh, s.auth_key, c.level, c.attempts
    from claimed c join public.portal_push_subscriptions s on s.id = c.subscription_id;
end;
$$;
revoke all on function public.claim_portal_push_deliveries(integer) from public, anon, authenticated;
grant execute on function public.claim_portal_push_deliveries(integer) to service_role;

commit;
