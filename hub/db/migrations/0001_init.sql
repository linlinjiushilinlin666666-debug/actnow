-- 信息调度层 S1 DDL（PostgreSQL，独立 schema hub，与 launchpad/alpha_radar/agent_queue 并存同一 Supabase 项目）
-- 口径：只服务端访问（Pages Functions 用 service_role 经 PostgREST，Accept/Content-Profile: hub）；
--       全表启用 RLS 且不建任何 policy，anon/authenticated 无权限，公开页只经 hub-status 接口读汇总。
-- 执行：站长在 Supabase SQL Editor 整段跑本文件；再到 API 设置把 hub 加入 Exposed schemas。
-- 配套测试：hub/db/tests/0001_hub_tests.sql（单事务 + rollback，不留数据）。
-- 落库口径与公开流一致：items 只收 deals.js collectDeals() 过滤后条目
--（币圈打新/合约、游戏、账号交易、导购科普不进公开流，也就不进 hub；见 hub/README.md）。

create schema if not exists hub;
set search_path = hub, pg_catalog;

-- 1) 情报条目
create table if not exists hub.items (
  id              bigint generated always as identity primary key,
  source          text not null,                 -- 来源名，如 慢慢买 / 什么值得买·原创
  source_url      text not null,                 -- 原始链接
  normalized_url  text unique,                   -- 归一化链接（去跟踪参数等），去重一级；非法链接为 null
  domain          text not null default '',      -- 归一化域名，去重二级（标题+域名）
  title           text not null,
  title_key       text not null default '',      -- 标题键（小写去标点），去重二级/相似度
  category        text not null default '其他',  -- 与公开流分类一致
  audience        text not null default '国内' check (audience in ('国内','海外')),
  published_at    timestamptz,                   -- 源发布时间，未知为 null 不编造
  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  deadline_at     timestamptz,                   -- 明确截止，未知为 null（页面标「时效未知」）
  status          text not null default 'active'
                  check (status in ('active','expiring','expired','needs_review')),
  priority        text not null check (priority in ('高','中','低')),
  priority_reason text not null check (length(btrim(priority_reason)) > 0),  -- 必填理由，不算总分
  content_hash    text not null unique,          -- sha256(归一化链接|标题键|分类)
  duplicate_of    bigint references hub.items(id),  -- 标题相似疑似重复指向原条目，不自动合并
  note            text not null default '',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists idx_hub_items_status on hub.items (status, deadline_at);
create index if not exists idx_hub_items_last_seen on hub.items (last_seen_at desc);
create index if not exists idx_hub_items_title_domain on hub.items (title_key, domain);

-- 2) 源运行记录：每轮 ingest 每源一行，失败源名/原因页面可见（经 hub-status 公开只读汇总）
create table if not exists hub.source_runs (
  id          bigint generated always as identity primary key,
  run_at      timestamptz not null default now(),
  source_key  text not null,
  source_name text not null,
  state       text not null check (state in ('ok','empty','failed','filtered')),
  item_count  int not null default 0 check (item_count >= 0),
  error       text not null default '',
  note        text not null default ''
);
create index if not exists idx_hub_runs_source_time on hub.source_runs (source_key, run_at desc);

-- 3) 时效批量刷新：截止过后 expired；48h 内 expiring；无截止且 first_seen 满 7 天 needs_review。
--    needs_review（疑似重复/时效未知待确认）不被本函数改回 active；仅 deadline 已过时转 expired。
create or replace function hub.refresh_item_statuses(p_now timestamptz default now())
returns jsonb
language plpgsql
set search_path = hub, pg_catalog
as $$
declare
  v_expired int; v_expiring int; v_review int; v_active int;
begin
  update hub.items set status = 'expired', updated_at = p_now
   where status <> 'expired' and deadline_at is not null and deadline_at <= p_now;
  get diagnostics v_expired = row_count;

  update hub.items set status = 'expiring', updated_at = p_now
   where status = 'active' and deadline_at is not null
     and deadline_at > p_now and deadline_at - p_now < interval '48 hours';
  get diagnostics v_expiring = row_count;

  update hub.items set status = 'active', updated_at = p_now
   where status = 'expiring' and deadline_at is not null
     and deadline_at - p_now >= interval '48 hours';
  get diagnostics v_active = row_count;

  update hub.items set status = 'needs_review', updated_at = p_now
   where status = 'active' and deadline_at is null
     and first_seen_at <= p_now - interval '7 days';
  get diagnostics v_review = row_count;

  return jsonb_build_object('expired', v_expired, 'expiring', v_expiring,
                            'back_to_active', v_active, 'needs_review', v_review);
end $$;

-- 4) 批量落库（ingest 一次 RPC，省子请求）：JS 侧 planIngest 出计划，本函数事务内执行。
--    payload: {now, inserts:[...含 client_ref/duplicate_of/duplicate_of_ref], updates:[{id,patch}], source_runs:[...]}
--    inserts 按序插入，duplicate_of_ref 解析为同批先插入行的真实 id；
--    唯一冲突（normalized_url/content_hash）DO NOTHING，同批重跑不新增。
create or replace function hub.apply_ingest(p_payload jsonb)
returns jsonb
language plpgsql
set search_path = hub, pg_catalog
as $$
declare
  v_now timestamptz := coalesce((p_payload->>'now')::timestamptz, now());
  v_row jsonb; v_id bigint; v_dup bigint;
  v_inserted int := 0; v_updated int := 0; v_runs int := 0;
  v_refresh jsonb;
begin
  create temp table if not exists hub_ingest_refs (client_ref text primary key, item_id bigint)
    on commit drop;
  delete from hub_ingest_refs;

  for v_row in select * from jsonb_array_elements(coalesce(p_payload->'inserts', '[]'::jsonb))
  loop
    v_dup := nullif(v_row->>'duplicate_of', '')::bigint;
    if v_dup is null and coalesce(v_row->>'duplicate_of_ref', '') <> '' then
      select item_id into v_dup from hub_ingest_refs
       where client_ref = v_row->>'duplicate_of_ref';
    end if;
    insert into hub.items (
      source, source_url, normalized_url, domain, title, title_key, category, audience,
      published_at, first_seen_at, last_seen_at, deadline_at, status,
      priority, priority_reason, content_hash, duplicate_of, note, created_at, updated_at)
    values (
      v_row->>'source', v_row->>'source_url', nullif(v_row->>'normalized_url', ''),
      coalesce(v_row->>'domain', ''), v_row->>'title', coalesce(v_row->>'title_key', ''),
      coalesce(v_row->>'category', '其他'), coalesce(v_row->>'audience', '国内'),
      nullif(v_row->>'published_at', '')::timestamptz,
      coalesce(nullif(v_row->>'first_seen_at', '')::timestamptz, v_now),
      coalesce(nullif(v_row->>'last_seen_at', '')::timestamptz, v_now),
      nullif(v_row->>'deadline_at', '')::timestamptz,
      coalesce(v_row->>'status', 'active'),
      v_row->>'priority', v_row->>'priority_reason', v_row->>'content_hash',
      v_dup, coalesce(v_row->>'note', ''), v_now, v_now)
    on conflict do nothing
    returning id into v_id;
    if v_id is not null then
      v_inserted := v_inserted + 1;
      if coalesce(v_row->>'client_ref', '') <> '' then
        insert into hub_ingest_refs values (v_row->>'client_ref', v_id)
        on conflict (client_ref) do update set item_id = excluded.item_id;
      end if;
    end if;
    v_id := null;
  end loop;

  for v_row in select * from jsonb_array_elements(coalesce(p_payload->'updates', '[]'::jsonb))
  loop
    update hub.items set
      last_seen_at = coalesce(nullif(v_row->'patch'->>'last_seen_at', '')::timestamptz, last_seen_at),
      deadline_at = coalesce(nullif(v_row->'patch'->>'deadline_at', '')::timestamptz, deadline_at),
      status = coalesce(nullif(v_row->'patch'->>'status', ''), status),
      priority = coalesce(nullif(v_row->'patch'->>'priority', ''), priority),
      priority_reason = coalesce(nullif(v_row->'patch'->>'priority_reason', ''), priority_reason),
      note = coalesce(nullif(v_row->'patch'->>'note', ''), note),
      updated_at = v_now
    where id = (v_row->>'id')::bigint;
    if found then v_updated := v_updated + 1; end if;
  end loop;

  insert into hub.source_runs (run_at, source_key, source_name, state, item_count, error, note)
  select coalesce(nullif(r->>'run_at', '')::timestamptz, v_now),
         r->>'source_key', r->>'source_name', r->>'state',
         coalesce((r->>'item_count')::int, 0), coalesce(r->>'error', ''), coalesce(r->>'note', '')
    from jsonb_array_elements(coalesce(p_payload->'source_runs', '[]'::jsonb)) as r;
  get diagnostics v_runs = row_count;

  v_refresh := hub.refresh_item_statuses(v_now);
  return jsonb_build_object('inserted', v_inserted, 'updated', v_updated,
                            'source_runs', v_runs, 'refresh', v_refresh);
end $$;

-- 5) 只服务端：全表 RLS、无 policy；anon/authenticated/public 无任何权限，service_role 全权。
alter table hub.items enable row level security;
alter table hub.source_runs enable row level security;
revoke all on schema hub from public, anon, authenticated;
revoke all on all tables in schema hub from public, anon, authenticated;
revoke all on all sequences in schema hub from public, anon, authenticated;
revoke all on function hub.refresh_item_statuses(timestamptz) from public, anon, authenticated;
revoke all on function hub.apply_ingest(jsonb) from public, anon, authenticated;
grant usage on schema hub to service_role;
grant select, insert, update, delete on all tables in schema hub to service_role;
grant usage, select on all sequences in schema hub to service_role;
grant execute on function hub.refresh_item_statuses(timestamptz) to service_role;
grant execute on function hub.apply_ingest(jsonb) to service_role;
