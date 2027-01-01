-- ActNow · 项目对外交接室（project handoff room）
-- 运行位置：Supabase SQL Editor（或 supabase db push）
-- 说明：
--   1) 所有表都在 public schema；只由 Pages Functions 用 service_role 访问；
--   2) 所有表开启 RLS 且不创建任何 anon/authenticated 策略，并回收 anon/authenticated 权限；
--   3) 分享 token / 邀请码只保存 SHA-256 哈希，明文只在发布接口响应里返回一次；
--   4) 本迁移可重复执行（IF NOT EXISTS / CREATE OR REPLACE）。

-- gen_random_uuid() 是 PostgreSQL 13+ 内置函数，无需额外扩展

-- ---------------------------------------------------------------------------
-- 1. 交接空间（一个项目一条，可撤销后重新发布）
-- ---------------------------------------------------------------------------
create table if not exists public.project_handoff_spaces (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null,
  project_id text not null,
  project_name text not null default '',
  status text not null default 'draft' check (status in ('draft', 'published', 'revoked')),
  share_token_hash text,
  invite_code_hash text,
  invite_code_salt text,
  expires_at timestamptz,
  allow_feedback boolean not null default true,
  current_package_id uuid,
  current_version integer not null default 0,
  published_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint project_handoff_spaces_owner_project_uniq unique (owner_user_id, project_id)
);
create unique index if not exists project_handoff_spaces_token_uidx
  on public.project_handoff_spaces (share_token_hash) where share_token_hash is not null;
create index if not exists project_handoff_spaces_owner_idx
  on public.project_handoff_spaces (owner_user_id, updated_at desc);

-- ---------------------------------------------------------------------------
-- 2. 交接包版本（append-only，每次保存生成新版本）
-- ---------------------------------------------------------------------------
create table if not exists public.project_handoff_packages (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.project_handoff_spaces(id) on delete cascade,
  version integer not null,
  content_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint project_handoff_packages_space_version_uniq unique (space_id, version)
);
create index if not exists project_handoff_packages_space_idx
  on public.project_handoff_packages (space_id, version desc);

-- ---------------------------------------------------------------------------
-- 3. 访客会话
-- ---------------------------------------------------------------------------
create table if not exists public.project_handoff_sessions (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.project_handoff_spaces(id) on delete cascade,
  guest_label text not null default '访客',
  ip_hash text,
  created_at timestamptz not null default now(),
  last_active_at timestamptz not null default now()
);
create index if not exists project_handoff_sessions_space_idx
  on public.project_handoff_sessions (space_id, last_active_at desc);

-- ---------------------------------------------------------------------------
-- 4. 会话消息（role: guest 访客 / owner_agent 交接助手 / owner 作者本人）
-- ---------------------------------------------------------------------------
create table if not exists public.project_handoff_messages (
  id bigserial primary key,
  session_id uuid not null references public.project_handoff_sessions(id) on delete cascade,
  role text not null check (role in ('guest', 'owner_agent', 'owner')),
  content text not null,
  need_owner boolean not null default false,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists project_handoff_messages_session_idx
  on public.project_handoff_messages (session_id, id);

-- ---------------------------------------------------------------------------
-- 5. 会话总结
-- ---------------------------------------------------------------------------
create table if not exists public.project_handoff_summaries (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.project_handoff_sessions(id) on delete cascade,
  content_json jsonb not null default '{}'::jsonb,
  status text not null default 'final' check (status in ('final', 'draft')),
  created_at timestamptz not null default now()
);
create index if not exists project_handoff_summaries_session_idx
  on public.project_handoff_summaries (session_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 6. 实操反馈（游客提交 → 作者审核 → 通过后生成新版本 / 写入 fieldNotes）
-- ---------------------------------------------------------------------------
create table if not exists public.project_handoff_feedback (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.project_handoff_spaces(id) on delete cascade,
  session_id uuid references public.project_handoff_sessions(id) on delete set null,
  content text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  owner_note text not null default '',
  package_version integer,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists project_handoff_feedback_space_idx
  on public.project_handoff_feedback (space_id, created_at desc);
create index if not exists project_handoff_feedback_session_idx
  on public.project_handoff_feedback (session_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 7. 审计日志（只存 id / 动作 / 计数，不存 token 明文、邀请码明文、密码、完整个人信息）
-- ---------------------------------------------------------------------------
create table if not exists public.project_handoff_audit_log (
  id bigserial primary key,
  space_id uuid,
  actor text not null default 'system' check (actor in ('owner', 'guest', 'assistant', 'system')),
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists project_handoff_audit_space_idx
  on public.project_handoff_audit_log (space_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 8. 限流事件（邀请码错误、消息频率等；bucket 内是哈希/内部 id，不含原始 IP）
-- ---------------------------------------------------------------------------
create table if not exists public.project_handoff_rate_events (
  id bigserial primary key,
  bucket text not null,
  created_at timestamptz not null default now()
);
create index if not exists project_handoff_rate_events_bucket_idx
  on public.project_handoff_rate_events (bucket, created_at desc);

-- ---------------------------------------------------------------------------
-- 权限与 RLS：仅 service_role（服务端）可访问
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'project_handoff_spaces', 'project_handoff_packages', 'project_handoff_sessions',
    'project_handoff_messages', 'project_handoff_summaries', 'project_handoff_feedback',
    'project_handoff_audit_log', 'project_handoff_rate_events'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to service_role', t);
  end loop;
end $$;

revoke all on sequence public.project_handoff_messages_id_seq from anon, authenticated;
revoke all on sequence public.project_handoff_audit_log_id_seq from anon, authenticated;
revoke all on sequence public.project_handoff_rate_events_id_seq from anon, authenticated;
grant usage, select on sequence public.project_handoff_messages_id_seq to service_role;
grant usage, select on sequence public.project_handoff_audit_log_id_seq to service_role;
grant usage, select on sequence public.project_handoff_rate_events_id_seq to service_role;

-- 让 PostgREST 立即感知新表
notify pgrst, 'reload schema';
