-- T50: outcome_labels for backtest calibration (gap11, docs/40).
-- Supervisor applies via Supabase SQL Editor; Muse does not run
-- DDL. No labels are seeded here: real labels need real outcomes.
set search_path = alpha_radar, pg_catalog;

create table if not exists alpha_radar.outcome_labels (
  id           bigserial primary key,
  event_id     bigint not null references alpha_radar.events(id)
                 on delete restrict,
  outcome      text not null check (outcome in (
                 'official_confirmed', 'launched', 'rug_or_zero',
                 'no_followup', 'unknown')),
  source       text not null,
  evidence_url text,
  labeled_by   text not null default 'manual',
  labeled_at   timestamptz not null,
  created_at   timestamptz not null default now(),
  unique (event_id)
);

alter table alpha_radar.outcome_labels enable row level security;

revoke all on alpha_radar.outcome_labels from anon, authenticated;
grant usage on schema alpha_radar to service_role;
grant select, insert, update, delete
  on alpha_radar.outcome_labels to service_role;
grant usage, select on sequence alpha_radar.outcome_labels_id_seq
  to service_role;

drop policy if exists outcome_labels_service_all
  on alpha_radar.outcome_labels;
create policy outcome_labels_service_all
  on alpha_radar.outcome_labels for all to service_role
  using (true) with check (true);
