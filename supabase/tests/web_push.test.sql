-- Transactional tests: requires the Portal schema and a staff profile.
begin;
do $$
declare
  staff uuid; sub uuid; alert_id uuid; job_count integer;
begin
  select id into staff from public.profiles where role='cafcm_admin' and is_active limit 1;
  if staff is null then raise exception 'Create an active CAFCM staff fixture before testing web push'; end if;

  insert into public.portal_push_subscriptions(user_id,endpoint,p256dh,auth_key)
  values(staff,'https://fcm.googleapis.com/fcm/send/fixture-'||gen_random_uuid()::text,repeat('A',87),repeat('B',22))
  returning id into sub;

  insert into public.notifications(recipient_id,kind,title,message,priority)
  values(staff,'information','Fixture comum','Teste','normal') returning id into alert_id;
  select count(*) into job_count from public.portal_push_deliveries where notification_id=alert_id and subscription_id=sub;
  if job_count <> 0 then raise exception 'Informative alert was incorrectly queued'; end if;

  update public.notifications set kind='attention',priority='high' where id=alert_id;
  select count(*) into job_count from public.portal_push_deliveries where notification_id=alert_id and subscription_id=sub;
  if job_count <> 1 then raise exception 'High alert was not queued exactly once'; end if;

  update public.notifications set kind='attention',priority='high' where id=alert_id;
  select count(*) into job_count from public.portal_push_deliveries where notification_id=alert_id and subscription_id=sub;
  if job_count <> 1 then raise exception 'Unchanged alert created a duplicate'; end if;

  update public.notifications set kind='urgent',priority='urgent' where id=alert_id;
  select count(*) into job_count from public.portal_push_deliveries where notification_id=alert_id and subscription_id=sub;
  if job_count <> 2 then raise exception 'Urgent escalation not queued'; end if;
end;
$$;
rollback;
