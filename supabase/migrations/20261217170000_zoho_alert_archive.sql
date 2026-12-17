begin;
-- Only alerts that pass the configured filter obtain an encrypted evidence record.
-- Non-alert mail has no persistent record; nothing needs to be deleted after 72 hours.
select vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),
 'portal_zoho_archive_key_v1','Encryption key for CAFCM restricted alert evidence')
where not exists(select 1 from vault.decrypted_secrets where name='portal_zoho_archive_key_v1');
create table private.portal_zoho_alert_archive (
 notification_id uuid primary key references public.notifications(id) on delete cascade,
 mailbox text not null,
 received_at timestamptz not null,
 archived_at timestamptz not null default now(),
 ciphertext bytea not null
);
create index portal_zoho_archive_received_idx on private.portal_zoho_alert_archive(received_at desc,notification_id desc);
alter table private.portal_zoho_alert_archive enable row level security;
revoke all on private.portal_zoho_alert_archive from public,anon,authenticated,service_role;

create function public.portal_zoho_record_alert_archive(p_token_hash text,p_message_hash text,p_category text,p_priority text,p_received_at timestamptz,p_evidence jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare alert_id uuid; mailbox_value text; encryption_key text;
begin
 -- Do not store arbitrary provider fields, HTML or attachments.
 if p_evidence is null or jsonb_typeof(p_evidence)<>'object' or octet_length(p_evidence::text)>300000
    or jsonb_typeof(p_evidence->'subject') is distinct from 'string' or char_length(p_evidence->>'subject')>1000
    or jsonb_typeof(p_evidence->'body') is distinct from 'string' or char_length(p_evidence->>'body')>60000
    or jsonb_typeof(p_evidence->'sender') is distinct from 'string' or char_length(p_evidence->>'sender')>500
    or jsonb_typeof(p_evidence->'truncated') is distinct from 'boolean'
    or coalesce(p_evidence->>'body_kind','') not in ('text','summary') then return false; end if;
 if not public.portal_zoho_record_alert(p_token_hash,p_message_hash,p_category,p_priority,p_received_at) then return false;end if;
 select n.id,b.mailbox into strict alert_id,mailbox_value
 from public.portal_zoho_mailboxes b join public.notifications n
 on n.automation_key='zoho-mail:'||b.id::text||':'||p_message_hash||':'||b.recipient_id::text
 where b.token_hash=p_token_hash and n.recipient_id=b.recipient_id;
 select decrypted_secret into strict encryption_key from vault.decrypted_secrets where name='portal_zoho_archive_key_v1';
 insert into private.portal_zoho_alert_archive(notification_id,mailbox,received_at,ciphertext)
 values(alert_id,mailbox_value,p_received_at,extensions.pgp_sym_encrypt(jsonb_build_object(
 'sender',p_evidence->>'sender','subject',p_evidence->>'subject','body',p_evidence->>'body',
 'body_kind',p_evidence->>'body_kind','truncated',p_evidence->'truncated')::text,encryption_key,'cipher-algo=aes256,compress-algo=1'));
 return true;
end;$$;
revoke all on function public.portal_zoho_record_alert_archive(text,text,text,text,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.portal_zoho_record_alert_archive(text,text,text,text,timestamptz,jsonb) to service_role;

-- Metadata list is separate from decryption; only the active management recipient sees its own alerts.
create function public.portal_zoho_archive_list(p_offset integer default 0)
returns table(notification_id uuid,mailbox text,received_at timestamptz,priority text,title text)
language plpgsql stable security definer set search_path='' as $$
begin
 perform private.require_zoho_management();
 if p_offset is null or p_offset<0 or p_offset>100000 then raise exception 'Página inválida.';end if;
 return query select a.notification_id,a.mailbox,a.received_at,n.priority,n.title
 from private.portal_zoho_alert_archive a join public.notifications n on n.id=a.notification_id
 where n.recipient_id=auth.uid() and n.entity_type='zoho_mail'
 order by a.received_at desc,a.notification_id desc offset p_offset limit 26;
end;$$;
create function public.portal_zoho_archive_read(p_notification_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare encrypted_message bytea; encryption_key text;
begin
 perform private.require_zoho_management();
 select a.ciphertext into encrypted_message from private.portal_zoho_alert_archive a
 join public.notifications n on n.id=a.notification_id
 where a.notification_id=p_notification_id and n.recipient_id=auth.uid() and n.entity_type='zoho_mail';
 if encrypted_message is null then return null;end if;
 select decrypted_secret into strict encryption_key from vault.decrypted_secrets where name='portal_zoho_archive_key_v1';
 return extensions.pgp_sym_decrypt(encrypted_message,encryption_key)::jsonb;
end;$$;
revoke all on function public.portal_zoho_archive_list(integer),public.portal_zoho_archive_read(uuid) from public,anon,authenticated;
grant execute on function public.portal_zoho_archive_list(integer),public.portal_zoho_archive_read(uuid) to authenticated;
commit;
