-- ActNow · AI 协作办公室 · Agent 任务闭环（2027-01-08）
-- office_agent_tasks：卡住 / 指派 Muse-1 后生成的可领取任务队列（projection）。
-- 主记录仍是用户账号 user_metadata.actnow_projects 里的 stepsTrack / progressLogs；
-- 本表只是任务队列投影：Agent 认领 / 进度 / 回传 → 写回项目步骤与日志，最终核验仍归用户。
-- 所有表开启 RLS 且不建 anon/authenticated 策略；只有 service_role（Pages Functions 服务端）可读写。
-- 可重复执行（幂等）。

create table if not exists public.office_agent_tasks (
  id bigserial primary key,
  owner_user_id uuid not null,
  project_id text not null,
  step_id text not null,
  agent_id text not null,                              -- 被指派/领取的内部 Agent（muse-1 / workbuddy / doubao / muse-2）
  title text not null default '',                      -- 步骤标题快照
  instruction text not null default '',                -- 步骤说明快照
  evidence_required boolean not null default false,
  context jsonb not null default '{}'::jsonb,          -- { projectName, stepTitle, stepIndex, totalSteps, chain, sector, note, instruction }
  status text not null default 'pending',              -- pending | claimed | in_progress | submitted | verified | cancelled
  claimed_at timestamptz,
  progress_text text not null default '',
  evidence_url text,
  result_text text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 同一 owner + project + step 的未关闭任务不重复建（pending / claimed / in_progress / submitted）
create unique index if not exists office_agent_tasks_open_uidx
  on public.office_agent_tasks (owner_user_id, project_id, step_id)
  where status in ('pending', 'claimed', 'in_progress', 'submitted');
create index if not exists office_agent_tasks_agent_idx
  on public.office_agent_tasks (agent_id, status, created_at desc);
create index if not exists office_agent_tasks_owner_idx
  on public.office_agent_tasks (owner_user_id, created_at desc);

alter table public.office_agent_tasks enable row level security;

revoke all on public.office_agent_tasks from anon, authenticated;

grant select, insert, update, delete on public.office_agent_tasks to service_role;
grant usage, select on sequence public.office_agent_tasks_id_seq to service_role;

notify pgrst, 'reload schema';
