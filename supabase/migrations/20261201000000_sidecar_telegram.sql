-- Sidecar v0.4: staff alerts and invites through a Telegram bot (no LINE quota).
--
-- telegram_chat_id is the staff member's private chat with the bot. A staff member
-- links it from the app (a one-time code in a t.me deep link), or gets it on joining
-- through an invite. Invites are created by an admin in Telegram (/invite <name>);
-- the invitee opens the link and the bot creates their account and token.

alter table sidecar.staff add column if not exists telegram_chat_id text unique;
alter table sidecar.staff add column if not exists telegram_code text unique;
alter table sidecar.staff add column if not exists telegram_code_expires_at timestamptz;

create table if not exists sidecar.invites (
  code        text primary key,
  name        text not null,
  role        text not null default 'agent' check (role in ('admin', 'agent')),
  created_by  integer references sidecar.staff (id) on delete set null,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  staff_id    integer references sidecar.staff (id) on delete set null,
  created_at  timestamptz not null default now()
);
alter table sidecar.invites enable row level security;
