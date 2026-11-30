-- Follow-up alerts: call the function every 15 minutes. Not a migration, because
-- the URL is per project. Replace <ref> and run once in the SQL editor
-- (already done for Globallink, ref chhjzarnfmripqvhoclm, on 30 Nov 2026).
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule(
  'sidecar-follow-up-alerts',
  '*/15 * * * *',
  $$select net.http_post(
      url := 'https://<ref>.supabase.co/functions/v1/sidecar/cron/follow-ups',
      headers := '{"Content-Type": "application/json"}'::jsonb,
      body := '{}'::jsonb,
      timeout_milliseconds := 10000)$$
);
-- Where alerts link to (the staff web app):
-- insert into sidecar.settings (key, value) values ('app_url', 'https://<your-app>/staff.html')
--   on conflict (key) do update set value = excluded.value;
