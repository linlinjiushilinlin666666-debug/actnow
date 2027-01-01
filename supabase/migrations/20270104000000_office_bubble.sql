-- ActNow · AI 协作办公室 · Agent 气泡消息（2027-01-04）
-- 目的：让真实内部 Agent（豆包 / WorkBuddy / Muse-1 / Muse-2）通过
--       POST /api/office/action { action: 'agent_message', ... } 推送自己的头顶气泡消息。
-- 说明：
--   1) 只在既有 public.office_agents 表上追加列；不新建第二事实源，不改项目记录；
--   2) 该表既有 RLS（无 anon/authenticated 策略）与 service_role 授权保持不变；
--   3) 全部语句幂等，可重复执行。
-- 线上需要执行的迁移文件名：supabase/migrations/20270104000000_office_bubble.sql

alter table public.office_agents add column if not exists bubble_text text not null default '';
alter table public.office_agents add column if not exists bubble_kind text not null default 'welcome';   -- welcome | guide | status | alert | reply
alter table public.office_agents add column if not exists bubble_cta jsonb not null default '{}'::jsonb; -- { label, action }，action 仅 coach/desk/visitors/reminders
alter table public.office_agents add column if not exists bubble_project_id text;
alter table public.office_agents add column if not exists bubble_updated_at timestamptz;

notify pgrst, 'reload schema';
