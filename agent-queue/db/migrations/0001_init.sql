-- Agent 任务队列迁 Supabase（2026-12-26 整改二）：同项目新 schema agent_queue
-- 主管在 Supabase SQL Editor 执行本文件后，还需：Project Settings → API →
-- Exposed schemas 加入 agent_queue（本文件已给 service_role 授权）。
-- 旧 kvdb 队列数据由主管留档，不迁移、不再读写。
create schema if not exists agent_queue;

create table if not exists agent_queue.tasks (
  id              text primary key,
  source          text not null default 'doubao',
  title           text not null,
  description     text not null default '',
  context         text not null default '',
  expected_output text not null default '',
  result_location text not null default '',
  deadline        timestamptz,
  priority        integer not null default 0,
  status          text not null default 'pending'
                  check (status in ('pending','in_progress','done','failed','pending_approval')),
  idempotency_key text unique,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  claimed_by      text,
  claimed_at      timestamptz,
  result          text,
  error           text,
  artifacts       jsonb not null default '[]'::jsonb,
  progress        integer not null default 0 check (progress between 0 and 100),
  step            text not null default '',
  finished_at     timestamptz
);
create index if not exists tasks_status_priority_idx
  on agent_queue.tasks (status, priority desc, created_at asc);
create index if not exists tasks_updated_idx on agent_queue.tasks (updated_at desc);

create table if not exists agent_queue.presence (
  agent_id        text primary key,
  name            text not null default '',
  platform        text not null default '',
  status          text not null default 'online' check (status in ('online','busy','offline')),
  current_task_id text,
  progress        integer not null default 0 check (progress between 0 and 100),
  step            text not null default '',
  completed_count integer not null default 0,
  failed_count    integer not null default 0,
  heartbeat_at    timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists presence_heartbeat_idx on agent_queue.presence (heartbeat_at desc);

-- RLS：默认拒绝；只有 service_role（Pages Functions env 密钥）可用。
-- anon/authenticated 不建任何策略 = 无任何行可见/可写。
alter table agent_queue.tasks enable row level security;
alter table agent_queue.presence enable row level security;
drop policy if exists tasks_service_role_all on agent_queue.tasks;
create policy tasks_service_role_all on agent_queue.tasks
  for all to service_role using (true) with check (true);
drop policy if exists presence_service_role_all on agent_queue.presence;
create policy presence_service_role_all on agent_queue.presence
  for all to service_role using (true) with check (true);

grant usage on schema agent_queue to service_role;
grant select, insert, update, delete on agent_queue.tasks, agent_queue.presence to service_role;
revoke all on agent_queue.tasks, agent_queue.presence from anon, authenticated;
