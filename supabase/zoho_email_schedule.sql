-- Install ONLY after Zoho send-only OAuth, Edge secrets and Vault configuration are verified.
-- Vault: portal_push_project_url, portal_push_gateway_jwt (already present), zoho_alert_dispatch_secret (same as Edge secret)
-- Keep JWT enabled. Do not enable email sending before testing credentials and confirming the recipient.
select cron.schedule('cafcm-zoho-alert-email','* * * * *',$cron$
 select net.http_post(url:=rtrim((select decrypted_secret from vault.decrypted_secrets where name='portal_push_project_url'),'/')||'/functions/v1/zoho-alert-email',headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='portal_push_gateway_jwt'),'x-zoho-alert-secret',(select decrypted_secret from vault.decrypted_secrets where name='zoho_alert_dispatch_secret')),body:='{}'::jsonb,timeout_milliseconds:=30000)
 where exists(select 1 from public.portal_zoho_email_deliveries where status='queued') and exists(select 1 from public.portal_zoho_settings where singleton and email_enabled) and exists(select 1 from vault.decrypted_secrets where name='zoho_alert_dispatch_secret');
$cron$);
