-- Sidecar v0.8: reply from the staff app, admin takeover, and the AI training log.
--
-- Additive only: every existing lead, message and card keeps working unchanged.

-- Messages now record the channel, who answered and whether the send worked.
alter table sidecar.messages add column if not exists channel text not null default 'line';
alter table sidecar.messages add column if not exists staff_id integer references sidecar.staff (id) on delete set null;
alter table sidecar.messages add column if not exists staff_name text;
alter table sidecar.messages add column if not exists status text not null default 'sent';
alter table sidecar.messages add column if not exists error text;
do $$ begin
  alter table sidecar.messages add constraint messages_status_check check (status in ('sent', 'failed'));
exception when duplicate_object then null; end $$;

-- One customer, one card, many channel accounts. Phase 1 only fills LINE; the
-- table is here so the next channels plug in without another data move.
create table if not exists sidecar.channel_identities (
  id            integer generated always as identity primary key,
  lead_id       integer not null references sidecar.leads (id) on delete cascade,
  channel       text not null check (channel in ('line', 'messenger', 'instagram', 'tiktok', 'web')),
  external_id   text not null,
  display_name  text,
  created_at    timestamptz not null default now(),
  unique (channel, external_id)
);
create index if not exists channel_identities_lead_idx on sidecar.channel_identities (lead_id);
alter table sidecar.channel_identities enable row level security;

insert into sidecar.channel_identities (lead_id, channel, external_id, display_name)
select id, 'line', line_user_id, display_name from sidecar.leads
on conflict (channel, external_id) do nothing;

-- Takeover: the AI could not answer, so a person has to. Open while takeover_at
-- is set; cleared when staff reply from the app.
alter table sidecar.leads add column if not exists takeover_at timestamptz;
alter table sidecar.leads add column if not exists takeover_reason text;
alter table sidecar.leads add column if not exists takeover_question text;
alter table sidecar.leads add column if not exists takeover_by integer references sidecar.staff (id) on delete set null;
alter table sidecar.leads add column if not exists takeover_taken_at timestamptz;
alter table sidecar.leads add column if not exists takeover_reminded_at timestamptz;
create index if not exists leads_takeover_idx on sidecar.leads (takeover_at) where takeover_at is not null;

-- What customers ask. Every question gets a row; the ones the AI could not answer
-- wait for the admin's real reply, and an approved reply becomes a rule the AI may use.
-- `question` is restated by the model without the customer's name, phone or address.
create table if not exists sidecar.chat_topics (
  id            integer generated always as identity primary key,
  lead_id       integer references sidecar.leads (id) on delete set null,
  message_id    integer references sidecar.messages (id) on delete set null,
  channel       text not null default 'line',
  topic         text,
  question      text not null,
  reason        text check (reason in ('not_in_rules', 'needs_human', 'unclear')),
  status        text not null default 'ai_drafted'
                check (status in ('ai_drafted', 'waiting', 'answered', 'approved', 'rejected')),
  answer        text,
  answered_by   text,
  answered_at   timestamptz,
  approved_by   text,
  approved_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  -- rev goes up with every change; a copy is current when its own rev has caught up.
  rev           integer not null default 1,
  sheets_rev    integer not null default 0,
  lark_rev      integer not null default 0,
  sync_error    text,
  unique (lead_id, message_id)
);
create index if not exists chat_topics_status_idx on sidecar.chat_topics (status, id desc);
create index if not exists chat_topics_lead_idx on sidecar.chat_topics (lead_id, id desc);
alter table sidecar.chat_topics enable row level security;
