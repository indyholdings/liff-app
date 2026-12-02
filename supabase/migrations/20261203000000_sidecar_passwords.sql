-- Sidecar v0.7: username + password sign-in, issued by an admin (Telegram bot or team console).
--
-- Passwords are stored as PBKDF2-SHA256 hashes. Each sign-in opens its own session,
-- so signing in on a phone does not sign the same person out on the computer.
-- Five wrong passwords in a row lock the account for 15 minutes.

alter table sidecar.staff add column if not exists username text;
alter table sidecar.staff add column if not exists password_hash text;
alter table sidecar.staff add column if not exists failed_logins integer not null default 0;
alter table sidecar.staff add column if not exists locked_until timestamptz;
create unique index if not exists staff_username_key on sidecar.staff (lower(username));

create table if not exists sidecar.sessions (
  token_hash  text primary key,
  staff_id    integer not null references sidecar.staff (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists sessions_staff_idx on sidecar.sessions (staff_id);
alter table sidecar.sessions enable row level security;
