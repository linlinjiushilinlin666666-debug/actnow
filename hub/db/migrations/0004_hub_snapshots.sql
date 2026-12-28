-- hub.snapshots：服务端 JSON 快照主存储（2026-12-28 打狗 outcomes 迁出 kvdb）
-- 背景：CF 出口共享 IP 打 kvdb.io 持续 429，outcomes GET/POST 采样恢复不了；
--       主存改 Supabase 真持久化，kvdb 只作兜底镜像。代码已先行：
--       functions/api/_radar-dogs-outcomes-lib.js 优先读写本表（单行 upsert，
--       key='radar-dogs-outcomes-v1'），本表未建时自动降现有
--       alpha_radar.snapshot_runs(detail jsonb, append-only) 过渡，
--       本 DDL 执行后各 isolate ≤30 分钟自动切回本表，无需改代码/重新部署。
-- 执行：主管在 Supabase SQL Editor 整段跑本文件（hub schema 已在
--       Exposed schemas 的前提下无需再改 API 设置；若未暴露先按
--       0001_init.sql 头注释加入）。Muse 不跑 DDL。
-- 口径：只服务端访问（Pages Functions service_role 经 PostgREST，
--       Accept/Content-Profile: hub）；RLS 开、无 policy，
--       anon/authenticated/public 无权限，公开页只经 outcomes 接口读汇总。

create schema if not exists hub;
set search_path = hub, pg_catalog;

create table if not exists hub.snapshots (
  key        text primary key,                 -- 快照键，如 radar-dogs-outcomes-v1
  payload    jsonb not null,                   -- {v,key,savedAt,records[,kvdbMergePending]}
  updated_at timestamptz not null default now(),
  check (length(btrim(key)) > 0),
  check (jsonb_typeof(payload) = 'object')
);

alter table hub.snapshots enable row level security;
revoke all on hub.snapshots from public, anon, authenticated;
grant usage on schema hub to service_role;
grant select, insert, update, delete on hub.snapshots to service_role;

-- 自检（可选，主管跑完看结果；不留数据）：
--   insert into hub.snapshots(key,payload) values('__selftest__','{}'::jsonb)
--     on conflict(key) do update set payload=excluded.payload, updated_at=now()
--     returning key, updated_at;
--   delete from hub.snapshots where key='__selftest__';
