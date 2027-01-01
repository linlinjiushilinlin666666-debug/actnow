-- ActNow · AI 协作办公室（2027-01-03）
-- 新增：Agent 注册表（真实在岗/心跳/当前任务） + 办公室事件/站内收件箱（去重合并）。
-- 项目主记录仍是用户账号 user_metadata.actnow_projects（单一事实源，本迁移不复制项目数据）。
-- 所有表开启 RLS 且不建 anon/authenticated 策略；只有 service_role（Pages Functions 服务端）可读写。
-- 可重复执行（幂等）。

create table if not exists public.office_agents (
  agent_id text primary key,
  name text not null,
  role text not null default '',
  kind text not null default 'internal',          -- owner | internal | visitor
  status text not null default 'offline',          -- working | idle | offline（写入值；在线与否由 last_seen_at 判定）
  current_task text not null default '',
  desk_index int,
  color text not null default '',
  meta jsonb not null default '{}'::jsonb,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.office_events (
  id bigserial primary key,
  owner_user_id uuid not null,
  project_id text,
  kind text not null,                              -- deadline | blocked | recurring | pending_question | pending_feedback | assignment | system
  severity text not null default 'normal',         -- urgent | normal
  title text not null,
  body text not null default '',
  actor text not null default 'system',            -- 产生事件的 agent_id
  dedupe_key text not null,                        -- 同 owner 下唯一：同类同实体只提醒一次
  status text not null default 'unread',           -- unread | read
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create unique index if not exists office_events_dedupe_uidx on public.office_events (owner_user_id, dedupe_key);
create index if not exists office_events_owner_status_idx on public.office_events (owner_user_id, status, created_at desc);
create index if not exists office_events_owner_created_idx on public.office_events (owner_user_id, created_at desc);

alter table public.office_agents enable row level security;
alter table public.office_events enable row level security;

revoke all on public.office_agents from anon, authenticated;
revoke all on public.office_events from anon, authenticated;

grant select, insert, update, delete on public.office_agents to service_role;
grant select, insert, update, delete on public.office_events to service_role;
grant usage, select on sequence public.office_events_id_seq to service_role;

-- 常驻 Agent 注册表默认值（可在办公室/环境里改；不是写死在业务代码里的唯一来源）
insert into public.office_agents (agent_id, name, role, kind, desk_index, color, status) values
  ('owner',     '你',        '人工负责人 / 最终审核官', 'owner',    6, '#ffc857', 'idle'),
  ('doubao',    '豆包',      '项目总控 / 任务教练',    'internal', 0, '#ff9a62', 'offline'),
  ('workbuddy', 'WorkBuddy', '系统与数据 / 收益测算',  'internal', 1, '#5aa7ff', 'offline'),
  ('muse-1',    'Muse-1',    '执行员 / 取证',          'internal', 2, '#a78bfa', 'offline'),
  ('muse-2',    'Muse-2',    '监控 / 质检 / 播报',     'internal', 3, '#3ee08f', 'offline')
on conflict (agent_id) do nothing;

notify pgrst, 'reload schema';
