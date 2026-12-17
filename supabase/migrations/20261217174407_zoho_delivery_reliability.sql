begin;
-- An enabled webhook must still belong to the current active management recipient.
-- Recheck at insertion too, since the two RPCs run in separate transactions.
create or replace function public.portal_zoho_webhook_source(p_token_hash text)
returns table(hook_secret text, can_register boolean)
language sql stable security definer set search_path = '' as $$
  select v.decrypted_secret, b.hook_secret_id is null and b.enrollment_expires_at > now()
  from public.portal_zoho_mailboxes b
  join public.profiles p on p.id=b.recipient_id and p.is_active and p.role='cafcm_admin' and p.department='management'
  join public.portal_zoho_settings s on s.singleton and s.push_recipient_id=p.id
  left join vault.decrypted_secrets v on v.id=b.hook_secret_id
  where b.token_hash=p_token_hash and b.enabled
    and (b.hook_secret_id is not null or b.enrollment_expires_at > now());
$$;

create or replace function public.portal_zoho_record_alert(p_token_hash text,p_message_hash text,p_category text,p_priority text,p_received_at timestamptz)
returns boolean language plpgsql security definer set search_path = '' as $$
declare b public.portal_zoho_mailboxes%rowtype; reason text; alert_id uuid;
begin
  if p_message_hash is null or p_message_hash !~ '^[a-f0-9]{64}$' or p_priority is null or p_priority not in ('high','urgent')
    or p_received_at is null or p_received_at < now()-interval '24 hours' or p_received_at > now()+interval '5 minutes' then return false; end if;
  if not exists(select 1 from public.portal_zoho_settings s where s.singleton and p_category=any(s.categories) and (s.min_priority='high' or p_priority='urgent')) then return false;end if;
  reason := case p_category when 'complaint' then 'possível reclamação ou insatisfação' when 'unresolved' then 'possível problema sem retorno' when 'dispute' then 'possível conflito, contestação ou cobrança' when 'cancellation' then 'possível cancelamento de parceria ou serviço' when 'legal' then 'possível escalada jurídica' when 'safety' then 'possível relato grave; requer revisão humana' end;
  if reason is null then return false; end if;
  select m.* into b from public.portal_zoho_mailboxes m join public.profiles p on p.id=m.recipient_id and p.is_active and p.role='cafcm_admin' and p.department='management'
  join public.portal_zoho_settings s on s.singleton and s.push_recipient_id=p.id
  where m.token_hash=p_token_hash and m.enabled and m.hook_secret_id is not null;
  if b.id is null then return false; end if;
  insert into public.notifications(recipient_id,kind,title,message,entity_type,entity_id,automation_key,status,priority,target_view)
  values(b.recipient_id,case when p_priority='urgent' then 'urgent' else 'attention' end,
    'Radar de e-mail: '||reason,'Caixa: '||b.mailbox||'. Recebido em '||to_char(p_received_at at time zone 'America/Sao_Paulo','DD/MM/YYYY HH24:MI')||' (Brasília). Consulte a caixa Zoho. Classificação automática; confirme o contexto antes de agir.',
    'zoho_mail',p_message_hash,'zoho-mail:'||b.id::text||':'||p_message_hash||':'||b.recipient_id::text,'open',p_priority,'notifications')
  on conflict(automation_key) where automation_key is not null do nothing returning id into alert_id;
  if alert_id is not null then
    update public.portal_zoho_mailboxes set last_alert_at=now() where id=b.id;
    insert into public.portal_zoho_email_deliveries(notification_id,sender,recipient,priority)
    select alert_id,s.email_sender,s.email_recipient,p_priority from public.portal_zoho_settings s where s.singleton and s.email_enabled and s.push_recipient_id=b.recipient_id
    on conflict(notification_id) do nothing;
  end if;
  return alert_id is not null;
end;$$;

-- The setup form must only invite the authorized recipient to submit OAuth credentials.
create or replace function public.portal_zoho_admin_summary() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  perform private.require_zoho_management();
  select jsonb_build_object(
    'push_recipient',u.email,'email_recipient',s.email_recipient,'email_sender',s.email_sender,
    'can_configure_sender',coalesce(s.push_recipient_id=auth.uid(),false),
    'email_enabled',s.email_enabled,'min_priority',s.min_priority,'categories',s.categories,
    'mailboxes',coalesce((select jsonb_agg(jsonb_build_object(
      'id',b.id,'mailbox',b.mailbox,'enabled',b.enabled,'registered_at',b.registered_at,
      'last_alert_at',b.last_alert_at,'enrollment_expires_at',b.enrollment_expires_at
    ) order by b.mailbox) from public.portal_zoho_mailboxes b),'[]'::jsonb)
  ) into result from public.portal_zoho_settings s left join auth.users u on u.id=s.push_recipient_id where s.singleton;
  return result;
end;
$$;

alter table public.portal_zoho_email_deliveries
  add column attempts smallint not null default 0 check (attempts between 0 and 5),
  add column available_at timestamptz not null default now();
create index portal_zoho_email_due_idx on public.portal_zoho_email_deliveries(available_at) where status='queued';
create index portal_zoho_email_sending_idx on public.portal_zoho_email_deliveries(claimed_at) where status='sending';

-- Also runs on idle ticks: a crashed worker may have taken the last queued job.
create function private.portal_zoho_email_due() returns boolean
language plpgsql security invoker set search_path='' as $$
begin
  update public.portal_zoho_email_deliveries d
  set status='uncertain', completed_at=now(), lease=null
  where d.status='sending' and d.claimed_at < now()-interval '5 minutes';

  update public.portal_zoho_email_deliveries d
  set status='skipped', completed_at=now()
  where d.status='queued' and (d.created_at < now()-interval '24 hours' or d.attempts>=5 or not exists (
    select 1 from public.portal_zoho_settings s
    join public.profiles p on p.id=s.push_recipient_id
    join public.notifications n on n.recipient_id=p.id and n.id=d.notification_id
    where s.singleton and s.email_enabled and s.email_sender=d.sender and s.email_recipient=d.recipient
      and p.role='cafcm_admin' and p.department='management' and p.is_active
      and n.entity_type='zoho_mail' and n.status='open' and not n.is_read
  ));
  return exists(select 1 from public.portal_zoho_email_deliveries where status='queued' and available_at<=now());
end;
$$;
revoke all on function private.portal_zoho_email_due() from public,anon,authenticated,service_role;

create or replace function public.portal_zoho_claim_emails(p_sender text)
returns table(job_id uuid,lease_token uuid,sender text,recipient text,priority text)
language plpgsql security definer set search_path='' as $$
begin
  if not private.portal_zoho_email_due() then return; end if;
  return query with ready as (
    select d.id from public.portal_zoho_email_deliveries d
    join public.portal_zoho_settings s on s.singleton and s.email_enabled and s.email_sender=d.sender and s.email_recipient=d.recipient
    join public.profiles p on p.id=s.push_recipient_id and p.role='cafcm_admin' and p.is_active and p.department='management'
    join public.notifications n on n.id=d.notification_id and n.recipient_id=p.id and n.status='open' and not n.is_read
    where d.status='queued' and d.sender=p_sender and d.available_at<=now() and d.attempts<5
      and d.created_at>=now()-interval '24 hours' and n.entity_type='zoho_mail'
    order by d.created_at limit 10 for update of d skip locked
  ), claimed as (
    update public.portal_zoho_email_deliveries d
    set status='sending', claimed_at=now(), lease=gen_random_uuid(), attempts=d.attempts+1
    from ready where d.id=ready.id returning d.*
  ) select c.id,c.lease,c.sender,c.recipient,c.priority from claimed c;
end;
$$;

-- Only before submission or after an explicit 429. Never retry an ambiguous send.
create function public.portal_zoho_retry_email(p_job uuid,p_lease uuid,p_wait_seconds integer)
returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
  update public.portal_zoho_email_deliveries d
  set lease=null, status=case when attempts<5 then 'queued' else 'failed' end,
      completed_at=case when attempts>=5 then now() end,
      available_at=now()+make_interval(secs=>greatest(60*(2^attempts)::integer,least(p_wait_seconds,86400)))
  where d.id=p_job and d.status='sending' and d.lease=p_lease and p_wait_seconds>=0
  returning d.status into result;
  return result;
end;
$$;
revoke all on function public.portal_zoho_retry_email(uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.portal_zoho_retry_email(uuid,uuid,integer) to service_role;

-- Keep the existing minute cadence and job identity. Only invoke the Edge worker when due.
select cron.schedule('cafcm-zoho-alert-email','* * * * *',$cron$
  select net.http_post(
    url:=rtrim((select decrypted_secret from vault.decrypted_secrets where name='portal_push_project_url'),'/')||'/functions/v1/zoho-alert-email',
    headers:=jsonb_build_object('Content-Type','application/json',
      'Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='portal_push_gateway_jwt'),
      'x-zoho-alert-secret',(select decrypted_secret from vault.decrypted_secrets where name='zoho_alert_dispatch_secret')),
    body:='{}'::jsonb,timeout_milliseconds:=30000)
  where private.portal_zoho_email_due()
    and (select count(*) from vault.secrets where name in ('portal_push_project_url','portal_push_gateway_jwt','zoho_alert_dispatch_secret','zoho_alert_sender_oauth'))=4;
$cron$);
commit;
