begin;
-- Draft mailboxes can exist without an enrolled webhook and cannot ingest events.
alter table public.portal_zoho_mailboxes alter column recipient_id drop not null,
  alter column token_hash drop not null, alter column enrollment_expires_at drop not null;
alter table public.portal_zoho_mailboxes add constraint portal_zoho_enabled_config_check
check (not enabled or (recipient_id is not null and token_hash is not null and enrollment_expires_at is not null));
create table public.portal_zoho_settings (
  singleton boolean primary key default true check(singleton),
  push_recipient_id uuid references public.profiles(id) on delete set null,
  email_recipient text check(email_recipient is null or (char_length(email_recipient)<=254 and email_recipient ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$')),
  email_sender text check(email_sender is null or email_sender ~ '^[a-z0-9._%+-]+@cafcm\.org\.br$'),
  email_enabled boolean not null default false,
  min_priority text not null default 'high' check(min_priority in ('high','urgent')),
  categories text[] not null default array['complaint','unresolved','dispute','cancellation','legal','safety']::text[],
  constraint portal_zoho_email_enabled_check check(not email_enabled or (email_recipient is not null and email_sender is not null)),
  constraint portal_zoho_categories_check check(categories <@ array['complaint','unresolved','dispute','cancellation','legal','safety']::text[])
);
alter table public.portal_zoho_settings enable row level security;
revoke all on public.portal_zoho_settings from public,anon,authenticated;
insert into public.portal_zoho_settings(singleton) values(true);

-- Email delivery is queued only after explicit enablement and a genuine classifier alert.
create table public.portal_zoho_email_deliveries (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null unique references public.notifications(id) on delete cascade,
  sender text not null,
  recipient text not null,
  priority text not null check(priority in ('high','urgent')),
  status text not null default 'queued' check(status in ('queued','sending','sent','failed','uncertain','skipped')),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  lease uuid,
  completed_at timestamptz
);
create index portal_zoho_email_ready_idx on public.portal_zoho_email_deliveries(created_at) where status='queued';
alter table public.portal_zoho_email_deliveries enable row level security;
revoke all on public.portal_zoho_email_deliveries from public,anon,authenticated;
create function public.portal_zoho_claim_emails(p_sender text) returns table(job_id uuid,lease_token uuid,sender text,recipient text,priority text)
language plpgsql security definer set search_path='' as $$
begin
 -- Ambiguous delivery is not retried automatically, avoiding duplicate outbound emails.
 update public.portal_zoho_email_deliveries d set status='uncertain',completed_at=now(),lease=null where d.status='sending' and d.claimed_at<now()-interval '5 minutes';
 update public.portal_zoho_email_deliveries d set status='skipped',completed_at=now() where d.status='queued' and (d.created_at<now()-interval '24 hours' or not exists(select 1 from public.portal_zoho_settings s join public.notifications n on n.id=d.notification_id where s.singleton and s.email_enabled and s.email_sender=d.sender and s.email_recipient=d.recipient and n.status='open' and not n.is_read));
 return query with ready as (select d.id from public.portal_zoho_email_deliveries d join public.portal_zoho_settings s on s.singleton and s.email_enabled and s.email_sender=d.sender and s.email_recipient=d.recipient where d.status='queued' and d.sender=p_sender order by d.created_at limit 10 for update of d skip locked), claimed as (update public.portal_zoho_email_deliveries d set status='sending',claimed_at=now(),lease=gen_random_uuid() from ready where d.id=ready.id returning d.*) select c.id,c.lease,c.sender,c.recipient,c.priority from claimed c;
end;$$;
create function public.portal_zoho_complete_email(p_job uuid,p_lease uuid,p_status text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_status is null or p_status not in ('sent','failed','uncertain') then return false;end if;
 update public.portal_zoho_email_deliveries set status=p_status,completed_at=now(),lease=null where id=p_job and lease=p_lease and status='sending';return found;
end;$$;
revoke all on function public.portal_zoho_claim_emails(text),public.portal_zoho_complete_email(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.portal_zoho_claim_emails(text),public.portal_zoho_complete_email(uuid,uuid,text) to service_role;

-- Every browser callable operation independently verifies the live, active management profile.
create function private.require_zoho_management() returns void language plpgsql security invoker set search_path='' as $$
begin
 if auth.uid() is null or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='cafcm_admin' and p.is_active and p.department='management') then
  raise exception 'Acesso reservado à Gestão CAFCM.' using errcode='42501';
 end if;
end;$$;
revoke all on function private.require_zoho_management() from public,anon,authenticated;

create function public.portal_zoho_admin_summary() returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 perform private.require_zoho_management();
 select jsonb_build_object('push_recipient',u.email,'email_recipient',s.email_recipient,'email_sender',s.email_sender,'email_enabled',s.email_enabled,'min_priority',s.min_priority,'categories',s.categories,'mailboxes',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'mailbox',b.mailbox,'enabled',b.enabled,'registered_at',b.registered_at,'last_alert_at',b.last_alert_at,'enrollment_expires_at',b.enrollment_expires_at) order by b.mailbox) from public.portal_zoho_mailboxes b),'[]'::jsonb))
 into result from public.portal_zoho_settings s left join auth.users u on u.id=s.push_recipient_id where s.singleton;
 return result;
end;$$;
create function public.portal_zoho_admin_add(p_mailbox text) returns uuid language plpgsql security definer set search_path='' as $$
declare mailbox_value text:=lower(trim(p_mailbox)); new_id uuid; recipient uuid;
begin
 perform private.require_zoho_management();
 if mailbox_value is null or char_length(mailbox_value)>254 or mailbox_value !~ '^[a-z0-9._%+-]+@cafcm\.org\.br$' then raise exception 'Informe um e-mail institucional @cafcm.org.br.';end if;
 select push_recipient_id into recipient from public.portal_zoho_settings where singleton;
 insert into public.portal_zoho_mailboxes(mailbox,recipient_id,enabled) values(mailbox_value,recipient,false) on conflict(mailbox) do nothing returning id into new_id;
 if new_id is null then raise exception 'Esta caixa já está cadastrada.';end if;
 return new_id;
end;$$;
create function public.portal_zoho_admin_prepare(p_id uuid) returns text language plpgsql security definer set search_path='' as $$
declare token text; b public.portal_zoho_mailboxes%rowtype; recipient uuid;
begin
 perform private.require_zoho_management();
 select push_recipient_id into recipient from public.portal_zoho_settings where singleton;
 if not exists(select 1 from public.profiles where id=recipient and role='cafcm_admin' and is_active) then raise exception 'Destinatário do portal ainda não está ativo.';end if;
 select * into b from public.portal_zoho_mailboxes where id=p_id for update;
 if b.id is null then raise exception 'Caixa não encontrada.';end if;
 if b.hook_secret_id is not null then raise exception 'Caixa já vinculada. Não é permitido sobrescrever sua chave.';end if;
 token:=encode(extensions.gen_random_bytes(32),'hex');
 update public.portal_zoho_mailboxes set recipient_id=recipient,token_hash=encode(extensions.digest(token,'sha256'),'hex'),enabled=true,enrollment_expires_at=now()+interval '30 minutes' where id=p_id;
 return 'https://cyovnmnxzrfptyfrivdr.supabase.co/functions/v1/zoho-mail-webhook?key='||token;
end;$$;
create function public.portal_zoho_admin_pause(p_id uuid,p_enabled boolean) returns boolean language plpgsql security definer set search_path='' as $$
begin
 perform private.require_zoho_management();
 if p_enabled is null then return false;end if;
 update public.portal_zoho_mailboxes b set enabled=p_enabled where b.id=p_id and (not p_enabled or (b.hook_secret_id is not null and exists(select 1 from public.profiles p where p.id=b.recipient_id and p.is_active and p.role='cafcm_admin')));
 return found;
end;$$;
create function public.portal_zoho_admin_preferences(p_min_priority text,p_categories text[]) returns boolean language plpgsql security definer set search_path='' as $$
begin
 perform private.require_zoho_management();
 if p_min_priority is null or p_min_priority not in ('high','urgent') or p_categories is null or array_position(p_categories,null) is not null or not p_categories <@ array['complaint','unresolved','dispute','cancellation','legal','safety']::text[] then raise exception 'Critérios inválidos.';end if;
 update public.portal_zoho_settings set min_priority=p_min_priority,categories=p_categories where singleton;
 return found;
end;$$;
revoke all on function public.portal_zoho_admin_summary(),public.portal_zoho_admin_add(text),public.portal_zoho_admin_prepare(uuid),public.portal_zoho_admin_pause(uuid,boolean),public.portal_zoho_admin_preferences(text,text[]) from public,anon,authenticated;
grant execute on function public.portal_zoho_admin_summary(),public.portal_zoho_admin_add(text),public.portal_zoho_admin_prepare(uuid),public.portal_zoho_admin_pause(uuid,boolean),public.portal_zoho_admin_preferences(text,text[]) to authenticated;

-- No raw messages: filter the detected category and severity in the same transaction as notification insertion.
create or replace function public.portal_zoho_record_alert(p_token_hash text,p_message_hash text,p_category text,p_priority text,p_received_at timestamptz)
returns boolean language plpgsql security definer set search_path = '' as $$
declare b public.portal_zoho_mailboxes%rowtype; reason text; alert_id uuid;
begin
  if p_message_hash is null or p_message_hash !~ '^[a-f0-9]{64}$' or p_priority is null or p_priority not in ('high','urgent')
    or p_received_at is null or p_received_at < now()-interval '24 hours' or p_received_at > now()+interval '5 minutes' then return false; end if;
  if not exists(select 1 from public.portal_zoho_settings s where s.singleton and p_category=any(s.categories) and (s.min_priority='high' or p_priority='urgent')) then return false;end if;
  reason := case p_category when 'complaint' then 'possível reclamação ou insatisfação' when 'unresolved' then 'possível problema sem retorno' when 'dispute' then 'possível contestação ou cobrança' when 'cancellation' then 'possível cancelamento de parceria ou serviço' when 'legal' then 'possível escalada jurídica' when 'safety' then 'possível relato grave; requer revisão humana' end;
  if reason is null then return false; end if;
  select m.* into b from public.portal_zoho_mailboxes m join public.profiles p on p.id=m.recipient_id and p.is_active and p.role='cafcm_admin'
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
revoke all on function public.portal_zoho_record_alert(text,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.portal_zoho_record_alert(text,text,text,text,timestamptz) to service_role;
commit;
