-- T27: execution_audit append-only audit trail (docs/30 §5, supervisor
-- approved 2026-12-27). Does not modify 0001. Apply in Supabase SQL
-- Editor / migration runner; alpha_radar schema must already exist.
set search_path = alpha_radar, pg_catalog;

create table if not exists alpha_radar.execution_audit (
  id           bigint generated always as identity primary key,
  execution_id bigint not null references alpha_radar.executions(id),
  event_id     bigint not null references alpha_radar.events(id),
  action       text not null check (action in
               ('created','confirmed','result_executed','result_failed',
                'cancelled','expired','confirm_rejected')),
  actor        text not null default 'owner',
  from_status  text,
  to_status    text,
  detail       jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);
create index if not exists idx_execution_audit_exec
  on alpha_radar.execution_audit (execution_id, created_at);

-- Append-only: trigger rejects update/delete for every role.
create or replace function alpha_radar.execution_audit_append_only()
returns trigger
language plpgsql
set search_path = alpha_radar, pg_catalog
as $$
begin
  raise exception 'execution_audit is append-only';
end;
$$;
drop trigger if exists trg_execution_audit_append_only
  on alpha_radar.execution_audit;
create trigger trg_execution_audit_append_only
  before update or delete on alpha_radar.execution_audit
  for each row execute function alpha_radar.execution_audit_append_only();

alter table alpha_radar.execution_audit enable row level security;

revoke all on alpha_radar.execution_audit from anon, authenticated;
revoke update, delete, truncate on alpha_radar.execution_audit
  from service_role;
grant usage on schema alpha_radar to service_role;
grant select, insert on alpha_radar.execution_audit to service_role;
grant usage, select on sequence alpha_radar.execution_audit_id_seq
  to service_role;

-- RLS policy: service_role select/insert only (no update/delete policy).
drop policy if exists execution_audit_service_select
  on alpha_radar.execution_audit;
create policy execution_audit_service_select
  on alpha_radar.execution_audit for select to service_role using (true);
drop policy if exists execution_audit_service_insert
  on alpha_radar.execution_audit;
create policy execution_audit_service_insert
  on alpha_radar.execution_audit for insert to service_role
  with check (true);
