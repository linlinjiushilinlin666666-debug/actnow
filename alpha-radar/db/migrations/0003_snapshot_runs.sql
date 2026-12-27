-- T30: snapshot_runs append-only run ledger (docs/33 G simplified).
-- Proposal only: supervisor applies via SQL Editor; Muse does not run DDL.
-- Targets stay fixed in code (src/snapshot-targets.js), no targets table.
-- No page body / raw HTML stored: hash + counts + detail metadata only.
set search_path = alpha_radar, pg_catalog;

create table if not exists alpha_radar.snapshot_runs (
  id             bigint generated always as identity primary key,
  target_id      text not null,
  url            text not null,
  kind           text not null check (kind in ('html','json')),
  status         text not null check (status in ('ok','blocked','degraded')),
  http           int,
  hash           text,
  prev_hash      text,
  changed        boolean not null default false,
  baseline       boolean not null default false,
  changed_counts jsonb not null default '{}'::jsonb,
  detail         jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now()
);
create index if not exists idx_snapshot_runs_target
  on alpha_radar.snapshot_runs (target_id, id desc);

-- Append-only: trigger rejects update/delete for every role.
create or replace function alpha_radar.snapshot_runs_append_only()
returns trigger
language plpgsql
set search_path = alpha_radar, pg_catalog
as $$
begin
  raise exception 'snapshot_runs is append-only';
end;
$$;
drop trigger if exists trg_snapshot_runs_append_only
  on alpha_radar.snapshot_runs;
create trigger trg_snapshot_runs_append_only
  before update or delete on alpha_radar.snapshot_runs
  for each row execute function alpha_radar.snapshot_runs_append_only();

alter table alpha_radar.snapshot_runs enable row level security;

revoke all on alpha_radar.snapshot_runs from anon, authenticated;
revoke update, delete, truncate on alpha_radar.snapshot_runs
  from service_role;
grant usage on schema alpha_radar to service_role;
grant select, insert on alpha_radar.snapshot_runs to service_role;
grant usage, select on sequence alpha_radar.snapshot_runs_id_seq
  to service_role;

drop policy if exists snapshot_runs_service_select
  on alpha_radar.snapshot_runs;
create policy snapshot_runs_service_select
  on alpha_radar.snapshot_runs for select to service_role using (true);
drop policy if exists snapshot_runs_service_insert
  on alpha_radar.snapshot_runs;
create policy snapshot_runs_service_insert
  on alpha_radar.snapshot_runs for insert to service_role
  with check (true);
