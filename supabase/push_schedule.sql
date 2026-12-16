-- Execute only AFTER deploying portal-push and storing secrets in Vault.
-- Required Vault secrets:
--   portal_push_project_url = https://<project-ref>.supabase.co
--   portal_push_dispatch_secret = identical PORTAL_PUSH_DISPATCH_SECRET in Edge Function
--   portal_push_gateway_jwt = legacy anon JWT (never service_role; not the publishable key)
-- Keep gateway JWT verification ON. No service-role key required for scheduling.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

select cron.schedule(
  'cafcm-dispatch-web-push',
  '* * * * *',
  $cron$
    select net.http_post(
      url := rtrim((select decrypted_secret from vault.decrypted_secrets where name = 'portal_push_project_url' limit 1), '/') || '/functions/v1/portal-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'portal_push_gateway_jwt' limit 1),
        'x-push-dispatch-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'portal_push_dispatch_secret' limit 1)
      ),
      body := '{"action":"dispatch"}'::jsonb,
      timeout_milliseconds := 30000
    )
    where exists (
      select 1 from public.portal_push_deliveries
      where status in ('queued','sending') and available_at <= now()
    )
    and exists (select 1 from vault.decrypted_secrets where name = 'portal_push_project_url')
    and exists (select 1 from vault.decrypted_secrets where name = 'portal_push_dispatch_secret')
    and exists (select 1 from vault.decrypted_secrets where name = 'portal_push_gateway_jwt');
  $cron$
);
-- Minimize retained delivery metadata; no message bodies are ever stored here.
select cron.schedule('cafcm-prune-web-push', '21 3 * * *',
  $$delete from public.portal_push_deliveries where created_at < now() - interval '30 days'$$);
