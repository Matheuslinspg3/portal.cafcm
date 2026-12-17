begin;
-- Sender OAuth secrets never leave Vault except through the trusted Edge worker.
create function public.portal_zoho_sender_setup_target(p_user uuid)
returns jsonb language sql security definer set search_path='' as $$
 select jsonb_build_object('sender',s.email_sender,'recipient',s.email_recipient)
 from public.portal_zoho_settings s join public.profiles p on p.id=s.push_recipient_id
 where s.singleton and not s.email_enabled and p.id=p_user and p.is_active
 and p.role='cafcm_admin' and p.department='management'
 and s.email_sender is not null and s.email_recipient is not null;
$$;
create function public.portal_zoho_activate_sender(p_user uuid,p_config jsonb,p_recipient text)
returns boolean language plpgsql security definer set search_path='' as $$
declare s public.portal_zoho_settings%rowtype; secret_id uuid;
begin
 select * into s from public.portal_zoho_settings where singleton for update;
 if s.email_enabled or s.push_recipient_id is distinct from p_user or s.email_sender is distinct from p_config->>'sender'
 or s.email_recipient is distinct from p_recipient or p_recipient is null
 or not exists(select 1 from public.profiles where id=p_user and role='cafcm_admin' and department='management' and is_active)
 or coalesce(p_config->>'region','') <> 'com'
 or coalesce(p_config->>'accountId','') !~ '^[0-9]{1,30}$'
 or length(coalesce(p_config->>'clientId','')) not between 10 and 512
 or length(coalesce(p_config->>'clientSecret','')) not between 10 and 512
 or length(coalesce(p_config->>'refreshToken','')) not between 10 and 2048 then return false; end if;
 select id into secret_id from vault.decrypted_secrets where name='zoho_alert_sender_oauth';
 if secret_id is null then
   perform vault.create_secret(p_config::text,'zoho_alert_sender_oauth','Zoho send-only OAuth credentials');
 else
   perform vault.update_secret(secret_id,p_config::text);
 end if;
 update public.portal_zoho_settings set email_enabled=true where singleton;
 return found;
end;$$;
create function public.portal_zoho_dispatch_config(p_secret text)
returns jsonb language sql security definer set search_path='' as $$
 select v.decrypted_secret::jsonb from vault.decrypted_secrets v
 join public.portal_zoho_settings s on s.singleton and s.email_enabled
 where v.name='zoho_alert_sender_oauth' and v.decrypted_secret::jsonb->>'sender'=s.email_sender
 and length(p_secret)=64 and exists(select 1 from vault.decrypted_secrets z where z.name='zoho_alert_dispatch_secret'
 and extensions.digest(z.decrypted_secret,'sha256')=extensions.digest(p_secret,'sha256'));
$$;
revoke all on function public.portal_zoho_sender_setup_target(uuid),public.portal_zoho_activate_sender(uuid,jsonb,text),public.portal_zoho_dispatch_config(text) from public,anon,authenticated;
grant execute on function public.portal_zoho_sender_setup_target(uuid),public.portal_zoho_activate_sender(uuid,jsonb,text),public.portal_zoho_dispatch_config(text) to service_role;
-- Job starts only on new pending alerts, after OAuth test succeeds and activation commits.
do $$
begin
 if not exists(select 1 from vault.decrypted_secrets where name='zoho_alert_dispatch_secret') then
   perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'zoho_alert_dispatch_secret','CAFCM Zoho email dispatch authorization');
 end if;
 if not exists(select 1 from cron.job where jobname='cafcm-zoho-alert-email') then
   perform cron.schedule('cafcm-zoho-alert-email','* * * * *',$cron$
     select net.http_post(
       url:=rtrim((select decrypted_secret from vault.decrypted_secrets where name='portal_push_project_url'),'/')||'/functions/v1/zoho-alert-email',
       headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='portal_push_gateway_jwt'),'x-zoho-alert-secret',(select decrypted_secret from vault.decrypted_secrets where name='zoho_alert_dispatch_secret')),
       body:='{}'::jsonb,timeout_milliseconds:=30000)
     where exists(select 1 from public.portal_zoho_email_deliveries where status='queued') and exists(select 1 from public.portal_zoho_settings where singleton and email_enabled);
   $cron$);
 end if;
end;$$;
commit;
