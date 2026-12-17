begin;
-- Only a project operator may provision a source and its explicit recipient.
-- A random 256-bit URL token is never stored plaintext; the provider HMAC key is encrypted in Vault.
create table public.portal_zoho_mailboxes (
  id uuid primary key default gen_random_uuid(),
  mailbox text not null unique check (mailbox = lower(mailbox) and mailbox ~ '^[a-z0-9._%+-]+@cafcm\.org\.br$'),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  hook_secret_id uuid,
  enabled boolean not null default false,
  enrollment_expires_at timestamptz not null,
  registered_at timestamptz,
  last_alert_at timestamptz,
  created_at timestamptz not null default now()
);
create index portal_zoho_mailboxes_recipient_idx on public.portal_zoho_mailboxes(recipient_id);
alter table public.portal_zoho_mailboxes enable row level security;
revoke all on public.portal_zoho_mailboxes from public, anon, authenticated;
-- Lookup deliberately returns only the single matching HMAC secret to the service-side worker.
create function public.portal_zoho_webhook_source(p_token_hash text)
returns table(hook_secret text, can_register boolean)
language sql stable security definer set search_path = '' as $$
  select v.decrypted_secret, b.hook_secret_id is null and b.enrollment_expires_at > now()
  from public.portal_zoho_mailboxes b
  join public.profiles p on p.id=b.recipient_id and p.is_active and p.role='cafcm_admin'
  left join vault.decrypted_secrets v on v.id=b.hook_secret_id
  where b.token_hash=p_token_hash and b.enabled
    and (b.hook_secret_id is not null or b.enrollment_expires_at > now());
$$;
revoke all on function public.portal_zoho_webhook_source(text) from public, anon, authenticated;
grant execute on function public.portal_zoho_webhook_source(text) to service_role;
create function public.portal_zoho_register(p_token_hash text,p_hook_secret text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare source_id uuid; secret_id uuid;
begin
  if p_hook_secret is null or char_length(p_hook_secret) not between 8 and 512 then return false; end if;
  select b.id into source_id from public.portal_zoho_mailboxes b
  join public.profiles p on p.id=b.recipient_id and p.is_active and p.role='cafcm_admin'
  where b.token_hash=p_token_hash and b.enabled and b.hook_secret_id is null and b.enrollment_expires_at > now()
  for update of b;
  if source_id is null then return false; end if;
  select vault.create_secret(p_hook_secret,'portal_zoho_hook_'||source_id::text,'Zoho Mail webhook HMAC secret') into secret_id;
  update public.portal_zoho_mailboxes set hook_secret_id=secret_id,registered_at=now() where id=source_id;
  return true;
end;
$$;
revoke all on function public.portal_zoho_register(text,text) from public, anon, authenticated;
grant execute on function public.portal_zoho_register(text,text) to service_role;
create function public.portal_zoho_record_alert(p_token_hash text,p_message_hash text,p_category text,p_priority text,p_received_at timestamptz)
returns boolean language plpgsql security definer set search_path = '' as $$
declare b public.portal_zoho_mailboxes%rowtype; reason text; alert_id uuid;
begin
  if p_message_hash is null or p_message_hash !~ '^[a-f0-9]{64}$' or p_priority is null or p_priority not in ('high','urgent')
    or p_received_at is null or p_received_at < now()-interval '24 hours' or p_received_at > now()+interval '5 minutes' then return false; end if;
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
  if alert_id is not null then update public.portal_zoho_mailboxes set last_alert_at=now() where id=b.id; end if;
  return alert_id is not null;
end;
$$;
revoke all on function public.portal_zoho_record_alert(text,text,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.portal_zoho_record_alert(text,text,text,text,timestamptz) to service_role;
commit;
