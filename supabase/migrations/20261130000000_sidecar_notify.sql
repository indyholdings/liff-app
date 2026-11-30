-- Sidecar v0.3: staff alerts pushed to their own LINE.
--
-- A staff member links their LINE by sending a one-time code to the shop's OA;
-- the webhook stores the sender's user id (as the OA sees it) in notify_user_id,
-- which is the id the Messaging API can push to.

alter table sidecar.staff add column if not exists notify_user_id text unique;
alter table sidecar.staff add column if not exists notify_code text unique;
alter table sidecar.staff add column if not exists notify_code_expires_at timestamptz;

-- The follow-up time that has already been announced, so each one is sent once.
alter table sidecar.leads add column if not exists follow_up_notified_at timestamptz;

-- One row per alert sent (new lead, slip, follow-up), so retries and repeated
-- runs never alert twice.
create table if not exists sidecar.notifications (
  key        text primary key,
  created_at timestamptz not null default now()
);
alter table sidecar.notifications enable row level security;
