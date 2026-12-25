-- Web3 打新筛选与任务调度系统 V1 · 阶段1 建表迁移（PostgreSQL / Supabase）
-- 状态：设计骨架，尚未在任何实例执行。执行前需用户拍板数据库选型并提供实例。
-- 全部表放 launchpad schema，避免与 Supabase public schema 其它对象撞名。
-- 红线：本库不存私钥/助记词/签名会话/交易所提现密钥；resume_url 只存服务端，
--       任何返回前端的查询都不得 SELECT resume_url / token_hash。

create schema if not exists launchpad;
set search_path = launchpad, public;

-- 1. raw_items：情报原文，content_hash 唯一挡原样重发
create table raw_items (
  id           bigint generated always as identity primary key,
  event_id     bigint, -- FK 在 events 建好后补（见文末）
  source       text not null,
  url          text,
  content      text not null,
  content_hash text not null unique,
  fetched_at   timestamptz not null default now(),
  expires_at   timestamptz
);

-- 2. projects：背书/审计逐条带证据链接与核验状态（jsonb 数组，元素含 evidence_url + verified）
create table projects (
  id              bigint generated always as identity primary key,
  name            text not null,
  official_domain text, -- 存归一化域名（见 src/normalize.js）
  team            jsonb not null default '[]'::jsonb,
  backers         jsonb not null default '[]'::jsonb,
  audits          jsonb not null default '[]'::jsonb,
  created_at      timestamptz not null default now()
);

-- 3. events：version 仅在合约/域名/截止/风险项变化时 +1，仅换文案不升版本
create table events (
  id          bigint generated always as identity primary key,
  project_id  bigint references projects(id),
  launch_type text not null check (launch_type in ('ido','fair_launch','exchange')),
  round       text,
  chain       text,
  contract    text, -- 存归一化合约（小写）
  deadline_at timestamptz,
  version     int not null default 1 check (version >= 1),
  status      text not null default 'Discovered'
              check (status in ('Discovered','Evaluating','Decision_Required','Selected',
                                'Watching','Rejected','Expired','Withdrawn')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 4. event_keys：(key_type,key_value) 唯一，支持后补合约/域名再归并
create table event_keys (
  event_id  bigint not null references events(id) on delete cascade,
  key_type  text not null check (key_type in ('contract','domain_round')),
  key_value text not null, -- contract: '<chain>:<小写合约>'；domain_round: '<归一化域名>|<轮次>'
  primary key (key_type, key_value)
);
create index event_keys_event_idx on event_keys(event_id);

-- 5. sop_templates：主键 (id,version)，发布后不可变（触发器拦截 UPDATE/DELETE）
create table sop_templates (
  id         text not null,
  version    int not null check (version >= 1),
  steps      jsonb not null,
  rules      jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (id, version)
);

create or replace function forbid_sop_mutation() returns trigger
language plpgsql as $$
begin
  raise exception 'sop_templates is immutable once published (id=%, version=%)', old.id, old.version;
end $$;

create trigger sop_templates_immutable
  before update or delete on sop_templates
  for each row execute function forbid_sop_mutation();

-- 6. tasks：event_id 唯一（同事件只对应一个任务）；锁定 sop_version 与 rules_snapshot；
--    resume_url 只存服务端，绝不返回前端。
create table tasks (
  id             bigint generated always as identity primary key,
  event_id       bigint not null unique references events(id),
  sop_id         text not null,
  sop_version    int not null,
  rules_snapshot jsonb not null,
  state          text not null default 'PENDING'
                 check (state in ('PENDING','SCORING','WAITING','VERIFYING','EXECUTING',
                                  'DONE','FAILED','EXPIRED','CANCELLED')),
  state_version  int not null default 1 check (state_version >= 1),
  state_changed_at timestamptz not null default now(),
  resume_url     text, -- 服务端专用：禁止出现在任何前端响应里
  foreign key (sop_id, sop_version) references sop_templates(id, version)
);
create index tasks_state_idx on tasks(state, state_changed_at);

-- 7. task_steps：mode 枚举 auto/confirm/manual，支持断点续做
create table task_steps (
  id      bigint generated always as identity primary key,
  task_id bigint not null references tasks(id) on delete cascade,
  seq     int not null,
  title   text not null,
  mode    text not null check (mode in ('auto','confirm','manual')),
  status  text not null default 'pending'
          check (status in ('pending','running','done','skipped','failed')),
  evidence text,
  done_at timestamptz,
  unique (task_id, seq)
);

-- 8. assessments：只追加不覆盖；score / suggested_pct 由后端代码计算（src/scoring.js）
create table assessments (
  id             bigint generated always as identity primary key,
  event_id       bigint not null references events(id),
  event_version  int not null,
  model_version  text not null,
  prompt_version text not null,
  dimensions     jsonb not null, -- 五维原始分（含 null），LLM 输出经 Schema 校验后落库
  score          numeric(6,2) not null check (score >= 0 and score <= 100),
  risks          jsonb not null default '[]'::jsonb,
  veto           jsonb not null default '[]'::jsonb,
  suggested_pct  numeric(6,3) not null default 0 check (suggested_pct >= 0),
  created_at     timestamptz not null default now()
);
create index assessments_event_idx on assessments(event_id, created_at desc);

-- 9. action_tokens：只存 token_hash 不存明文；原子消费防并发重复提交
create table action_tokens (
  token_hash    text primary key, -- sha256(明文 token)，明文只出现在 Telegram 链接里
  task_id       bigint not null references tasks(id) on delete cascade,
  assessment_id bigint not null references assessments(id),
  event_version int not null,
  expires_at    timestamptz not null,
  used_at       timestamptz,
  created_at    timestamptz not null default now()
);
create index action_tokens_task_idx on action_tokens(task_id, expires_at);

-- 原子消费：并发重复 POST 只有一个能拿到行，另一个返回空 -> API 层回 409。
create or replace function consume_action_token(p_token_hash text, p_event_version int)
returns table (task_id bigint, assessment_id bigint)
language sql as $$
  update action_tokens
     set used_at = now()
   where token_hash = p_token_hash
     and used_at is null
     and expires_at > now()
     and event_version = p_event_version
  returning task_id, assessment_id;
$$;

-- 事件版本漂移时作废旧令牌（回 SCORING 前调用）
create or replace function invalidate_task_tokens(p_task_id bigint)
returns int language sql as $$
  with upd as (
    update action_tokens set used_at = now()
     where task_id = p_task_id and used_at is null
    returning 1
  ) select count(*)::int from upd;
$$;

-- 10. decisions：台账；choice=participate/watch/reject
create table decisions (
  id            bigint generated always as identity primary key,
  task_id       bigint not null references tasks(id),
  assessment_id bigint references assessments(id),
  choice        text not null check (choice in ('participate','watch','reject')),
  actual_pct    numeric(6,3),
  tx_hash       text, -- 人工执行后回填，仅作记录，不触发任何链上动作
  decided_at    timestamptz not null default now()
);

-- 11. outcomes：所有评过分的项目（含观察/放弃）都支持回填，用于校准
create table outcomes (
  event_id     bigint not null references events(id),
  checked_at   timestamptz not null default now(),
  price_change numeric,
  broke_issue  boolean,
  refunded     boolean,
  unlock_note  text,
  primary key (event_id, checked_at)
);

-- 12. task_logs：全量状态流转与异常审计
create table task_logs (
  id         bigint generated always as identity primary key,
  task_id    bigint not null references tasks(id) on delete cascade,
  from_state text,
  to_state   text not null,
  actor      text not null, -- 'system' | 'n8n' | 'user' | 'reconciler' 等
  payload    jsonb not null default '{}'::jsonb,
  at         timestamptz not null default now()
);
create index task_logs_task_idx on task_logs(task_id, at);

-- 状态流转唯一入口：乐观锁条件更新 + 同事务写 task_logs。
-- 返回 true=流转成功；false=状态/版本已被别人改动（调用方应重读后决定，不盲重试）。
create or replace function transition_task(
  p_task_id bigint, p_from text, p_from_version int, p_to text,
  p_actor text, p_payload jsonb default '{}'::jsonb
) returns boolean
language plpgsql as $$
declare
  v_rows int;
begin
  update tasks
     set state = p_to,
         state_version = state_version + 1,
         state_changed_at = now()
   where id = p_task_id
     and state = p_from
     and state_version = p_from_version;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return false;
  end if;
  insert into task_logs(task_id, from_state, to_state, actor, payload)
  values (p_task_id, p_from, p_to, p_actor, coalesce(p_payload, '{}'::jsonb));
  return true;
end $$;

-- WAITING 对账兜底视图：巡检任务查这里（超截止 / 长时间停留且无有效令牌）
create or replace view waiting_reconcile_candidates as
select t.id as task_id, t.event_id, t.state_changed_at, e.deadline_at,
       exists (
         select 1 from action_tokens a
          where a.task_id = t.id and a.used_at is null and a.expires_at > now()
       ) as has_live_token
  from tasks t
  join events e on e.id = t.event_id
 where t.state = 'WAITING'
   and ( (e.deadline_at is not null and e.deadline_at < now())
         or t.state_changed_at < now() - interval '6 hours' );

-- raw_items.event_id 外键（events 已建好）
alter table raw_items
  add constraint raw_items_event_fk foreign key (event_id) references events(id);
create index raw_items_event_idx on raw_items(event_id);
