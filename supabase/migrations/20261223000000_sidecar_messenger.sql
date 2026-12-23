-- Sidecar v0.9: Facebook Messenger as a second channel.
--
-- Additive only. Every existing lead is a LINE lead and stays one.

-- A lead that first wrote on Messenger has no LINE id; its id on that channel is
-- in sidecar.channel_identities.
alter table sidecar.leads alter column line_user_id drop not null;

-- The channel the customer writes on, and the one a reply from the app goes to.
alter table sidecar.leads add column if not exists channel text not null default 'line';
do $$ begin
  alter table sidecar.leads add constraint leads_channel_check
    check (channel in ('line', 'messenger', 'instagram', 'tiktok', 'web'));
exception when duplicate_object then null; end $$;
create index if not exists leads_channel_idx on sidecar.leads (channel, last_message_at desc);
