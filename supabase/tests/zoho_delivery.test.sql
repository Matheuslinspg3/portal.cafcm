-- Local fixture only. Use a synthetic active management profile and no production queues.
begin;
do $$
declare
  staff uuid; token text; msg text; result text; job record; old_lease uuid;
  evidence jsonb := '{"sender":"fixture","subject":"fixture","body":"fixture","body_kind":"text","truncated":false}';
begin
  select id into strict staff from public.profiles where department='management' and role='cafcm_admin' and is_active limit 1;
  if exists(select 1 from public.portal_zoho_mailboxes) then raise exception 'Use an isolated fixture'; end if;
  update public.portal_zoho_settings set push_recipient_id=staff, email_enabled=true,
    email_sender='fixture@cafcm.org.br', email_recipient='fixture@example.org',
    min_priority='high',categories=array['complaint'] where singleton;
  insert into public.portal_push_subscriptions(user_id,endpoint,p256dh,auth_key)
    values(staff,'https://example.invalid/synthetic',repeat('a',87),repeat('a',22));
  msg:=repeat('b',64);
  for i in 1..4 loop
    token:=repeat(i::text,64);
    insert into public.portal_zoho_mailboxes(mailbox,recipient_id,enabled,token_hash,enrollment_expires_at)
      values('fixture'||i||'@cafcm.org.br',staff,true,token,now()+interval '30 minutes');
    if not public.portal_zoho_register(token,'synthetic-key-'||i) then raise exception 'Registration'; end if;
    if public.portal_zoho_record_alert_archive(token,msg,'legal','urgent',now(),evidence)
      then raise exception 'Filtered alert archived'; end if;
    if not public.portal_zoho_record_alert_archive(token,msg,'complaint','high',now(),evidence)
      then raise exception 'Missing alert'; end if;
    if public.portal_zoho_record_alert_archive(token,msg,'complaint','high',now(),evidence)
      then raise exception 'Duplicate alert'; end if;
  end loop;
  if (select count(*) from private.portal_zoho_alert_archive)<>4
    or (select count(*) from public.portal_push_deliveries)<>4
    or (select count(*) from public.portal_zoho_email_deliveries)<>4
    then raise exception 'Expected one archive, push and email per mailbox'; end if;
  if (select count(*) from public.portal_zoho_claim_emails('fixture@cafcm.org.br'))<>4
    or exists(select from public.portal_zoho_claim_emails('fixture@cafcm.org.br'))
    then raise exception 'Lease failed'; end if;
  select id,lease into job from public.portal_zoho_email_deliveries limit 1;
  old_lease:=job.lease;
  for i in 1..5 loop
    result:=public.portal_zoho_retry_email(job.id,job.lease,777);
    if i=5 then
      if result is distinct from 'failed' then raise exception 'Retry limit failed'; end if;
      exit;
    end if;
    if result is distinct from 'queued' or exists(
      select from public.portal_zoho_email_deliveries where id=job.id and available_at<now()+interval '777 seconds'
    ) or private.portal_zoho_email_due() then raise exception 'Retry delay ignored'; end if;
    update public.portal_zoho_email_deliveries set available_at=now() where id=job.id;
    select job_id as id,lease_token as lease into strict job from public.portal_zoho_claim_emails('fixture@cafcm.org.br');
    if public.portal_zoho_complete_email(job.id,old_lease,'sent') then raise exception 'Stale lease accepted'; end if;
  end loop;
  update public.portal_zoho_email_deliveries set claimed_at=now()-interval '6 minutes' where status='sending';
  if private.portal_zoho_email_due() then raise exception 'Ambiguous delivery retried'; end if;
  if (select count(*) from public.portal_zoho_email_deliveries where status='uncertain' and lease is null)<>3
    then raise exception 'Last batch not recovered'; end if;
  update public.portal_zoho_settings set push_recipient_id=null where singleton;
  if exists(select from public.portal_zoho_webhook_source(token))
    or public.portal_zoho_record_alert_archive(token,repeat('a',64),'complaint','high',now(),evidence)
    then raise exception 'Revoked destination accepted'; end if;
  if has_function_privilege('authenticated','public.portal_zoho_retry_email(uuid,uuid,integer)','execute')
    or has_function_privilege('anon','public.portal_zoho_retry_email(uuid,uuid,integer)','execute')
    then raise exception 'Retry RPC exposed'; end if;
end $$;
rollback;
