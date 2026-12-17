-- Transactional integration test. DO NOT execute on a live mailbox or staff with real push subscriptions.
-- Use a local/homologation fixture for an active CAFCM administrator.
begin;
do $$
declare staff uuid; box uuid; token text := repeat('a',64); message_hash text := repeat('b',64); secret text := 'synthetic-test-secret'; secret_matches boolean; n integer;
begin
  select id into staff from public.profiles where role='cafcm_admin' and department='management' and is_active limit 1;
  if staff is null then raise exception 'Create an active CAFCM management test profile'; end if;
  update public.portal_zoho_settings set push_recipient_id=staff, email_enabled=false, min_priority='high', categories=array['complaint'] where singleton;
  insert into public.portal_zoho_mailboxes(mailbox,recipient_id,token_hash,enabled,enrollment_expires_at)
  values('synthetic-fixture@cafcm.org.br',staff,token,true,now()+interval '30 minutes') returning id into box;
  if not (select can_register from public.portal_zoho_webhook_source(token)) then raise exception 'Enrollment rejected';end if;
  if public.portal_zoho_record_alert(token,message_hash,'complaint','high',now()) then raise exception 'Unregistered webhook generated alert';end if;
  if not public.portal_zoho_register(token,secret) then raise exception 'Enrollment failed';end if;
  if public.portal_zoho_register(token,'another-test-secret') then raise exception 'Existing secret overwritten';end if;
  select hook_secret=secret into secret_matches from public.portal_zoho_webhook_source(token);
  if not secret_matches then raise exception 'Vault secret not retrieved';end if;
  if public.portal_zoho_record_alert(token,message_hash,'invalid','high',now()) then raise exception 'Invalid category accepted';end if;
  if public.portal_zoho_record_alert(token,message_hash,'complaint','high',now()-interval '48 hours') then raise exception 'Old message accepted';end if;
  if not public.portal_zoho_record_alert(token,message_hash,'complaint','high',now()) then raise exception 'Signed event was not recorded';end if;
  if public.portal_zoho_record_alert(token,message_hash,'complaint','high',now()) then raise exception 'Duplicate recorded';end if;
  select count(*) into n from public.notifications where automation_key='zoho-mail:'||box::text||':'||message_hash||':'||staff::text and recipient_id=staff and priority='high';
  if n<>1 then raise exception 'Expected exactly one notification for approved recipient';end if;
  update public.portal_zoho_mailboxes set enabled=false where id=box;
  if exists(select 1 from public.portal_zoho_webhook_source(token)) then raise exception 'Disabled source still accessible';end if;
  if has_table_privilege('authenticated','public.portal_zoho_mailboxes','SELECT') or has_table_privilege('anon','public.portal_zoho_mailboxes','SELECT') then raise exception 'Mailbox config exposed';end if;
  if has_function_privilege('authenticated','public.portal_zoho_webhook_source(text)','EXECUTE') or has_function_privilege('anon','public.portal_zoho_register(text,text)','EXECUTE') then raise exception 'Secret RPC exposed';end if;
end $$;
rollback;
