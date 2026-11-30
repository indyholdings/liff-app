-- Sidecar v0.5: Claude token use per day, so admins can see what the AI costs.
-- One row per Bangkok calendar day, model and kind of call (conversation, image).

create table if not exists sidecar.ai_usage (
  day                 date not null,
  model               text not null,
  kind                text not null,
  calls               integer not null default 0,
  input_tokens        bigint not null default 0,
  output_tokens       bigint not null default 0,
  cache_write_tokens  bigint not null default 0,
  cache_read_tokens   bigint not null default 0,
  primary key (day, model, kind)
);
alter table sidecar.ai_usage enable row level security;
