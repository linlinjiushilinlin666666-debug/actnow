-- Alpha Radar 第一阶段 DDL（PostgreSQL，独立 schema alpha_radar）
-- 与 launchpad schema 并存于同一 Supabase 项目（主管已确认真实库就位），互不改表。
-- 原则：原始数据不可覆盖（raw_items 只 INSERT）；重大变化新版本（events.version）；
--       缺失数据用 NULL 不虚构；所有时间 timestamptz；金额 numeric 不用 float。
-- 执行前置：Supabase 控制台把 alpha_radar 加入 API Exposed schemas（同 launchpad 经验），
--           并给 service_role 该 schema 的 USAGE/表/函数权限。未执行前本文件仅为设计稿。
-- 2026-12-26 整改三（DDL 修完再进真实库）：函数固定 search_path+DB 层合法流转校验；
-- raw_items 禁改删+log_index/block_hash/content_version；归并唯一性收成 event_keys 一套；
-- scores 多版本、notifications 可再告警；全表 RLS；确认块数按链配置（BNB 给数值与依据）。
-- 配套测试：db/tests/0001_ddl_tests.sql（主管在 Supabase SQL Editor 跑，事务回滚不留数据）。

create schema if not exists alpha_radar;
set search_path = alpha_radar, pg_catalog;

-- 1) 原始情报（不可覆盖：靠 content_hash 唯一去重，重复投递直接冲突忽略）
create table if not exists raw_items (
  id            bigint generated always as identity primary key,
  source_type   text not null,              -- onchain|launchpad|github|official_api|testnet|social|exchange
  source_name   text not null,              -- 具体源标识，如 bsc-wss / binance-announcement
  source_url    text,
  external_id   text,                       -- 源侧唯一 id（tx hash / 公告 id / repo full_name 等）
  content_hash  text not null unique,       -- sha256(归一化载荷)，去重主键
  payload       jsonb not null,             -- 原始载荷原样保存
  chain         text,                       -- bnb|ethereum|base|solana|testnet:* 等，链下为 null
  block_number  bigint,
  block_hash    text,                       -- 链上日志所属块哈希（reorg 后同高不同哈希可区分）
  log_index     int,                        -- 链上日志在块内序号；非日志类为 null
  content_version int not null default 1 check (content_version >= 1),
                                            -- 同 external_id 内容修订/确认等级推进时新行版本+1，旧行不改
  block_time    timestamptz,
  source_time   timestamptz,                -- 源侧发布时间
  detected_at   timestamptz not null default now(),
  confirmation  text not null default 'PENDING'
                check (confirmation in ('PENDING','CONFIRMED','FINALIZED')),
  created_at    timestamptz not null default now()
);
create index if not exists idx_raw_source_time on raw_items (source_type, source_time desc);
create index if not exists idx_raw_chain_block on raw_items (chain, block_number);
create unique index if not exists uq_raw_external
  on raw_items (source_type, source_name, external_id, content_version) where external_id is not null;
-- 链上日志唯一性：同块同 log_index 只能一行（content_version 区分确认等级推进的新行）
create unique index if not exists uq_raw_chain_log
  on raw_items (chain, block_hash, log_index, content_version)
  where chain is not null and block_hash is not null and log_index is not null;

-- 2) 项目档案（同一项目多个独立事件）
create table if not exists projects (
  id              bigint generated always as identity primary key,
  name            text not null,
  name_normalized text not null,
  official_domain text,
  category        text,                     -- launchpad|fair_launch|exchange_listing|launchpool|points_airdrop|nft_mint|testnet|ai_agent|other
  status          text not null default 'active'
                  check (status in ('active','inactive','suspicious','archived')),
  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists idx_projects_name on projects (name_normalized);
create index if not exists idx_projects_domain on projects (official_domain) where official_domain is not null;

-- 3) 事件（状态机载体；version 为规则版本，state_version 为乐观锁版本）
create table if not exists events (
  id              bigint generated always as identity primary key,
  project_id      bigint references projects(id),
  module          text not null check (module in ('launch','onchain_radar')),
  event_type      text not null,            -- ido|fair_launch|listing|launchpool|points|contract_deploy|token_create|nft_mint|liquidity|migration|testnet|ai_agent|other
  title           text not null,
  chain           text,
  contract_address text,                    -- 归一化小写；非 EVM 原样
  official_domain text,
  round_id        text,                     -- 活动轮次标识（域名+轮次归并键）
  state           text not null default 'DETECTED'
                  check (state in ('DETECTED','VERIFYING','CONFIRMED','SCORING','WATCHING',
                                   'ACTIONABLE','EXPIRED','CANCELLED','SUSPICIOUS','REJECTED','ARCHIVED')),
  state_version   int not null default 1,
  version         int not null default 1,   -- 重大规则变化 +1，旧版进 event_versions
  starts_at       timestamptz,
  deadline_at     timestamptz,
  claim_at        timestamptz,
  unlock_at       timestamptz,
  participation   jsonb,                    -- 参与成本结构化：充值/刷量/锁仓/KYC/邀请/gas/时间/锁定天数，缺失为 null 字段
  reward          jsonb,                    -- 奖励：类型(real|expected|points|undetermined)/数量/领取条件/是否已发放
  detected_at     timestamptz not null default now(),
  confirmed_at    timestamptz,
  analyzed_at     timestamptz,
  pushed_at       timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists idx_events_state_deadline on events (state, deadline_at);
create index if not exists idx_events_project on events (project_id);
-- 归并唯一性只有一套：event_keys 强键唯一（见下）。events 表本身不设合约唯一约束，
-- 同一合约可有多个独立事件（需求书四）；contract_address 入库前归一化小写，DB 层兜底校验。
alter table events add constraint ck_events_contract_lower
  check (contract_address is null or contract_address = lower(contract_address));
alter table events add constraint ck_events_domain_lower
  check (official_domain is null or official_domain = lower(official_domain));

-- 归并键（chain_contract / domain_round 强键唯一；name_only 不唯一只供人工复核检索）
create table if not exists event_keys (
  id         bigint generated always as identity primary key,
  event_id   bigint not null references events(id) on delete cascade,
  key_type   text not null check (key_type in ('chain_contract','domain_round','name_only')),
  key_value  text not null,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_event_keys_strong
  on event_keys (key_type, key_value) where key_type in ('chain_contract','domain_round');
-- 强键归一化规则（唯一一套，应用层 src/merge.js 与此对齐）：
-- chain_contract = lower(chain) || ':' || lower(contract_address)
-- domain_round   = lower(official_domain) || ':' || round_id（round_id 原样，域名小写去 www. 前缀）
-- name_only 只供人工复核检索，永不唯一、永不自动归并。
alter table event_keys add constraint ck_event_keys_strong_normalized
  check (key_type = 'name_only' or key_value = lower(key_value));
create index if not exists idx_event_keys_value on event_keys (key_type, key_value);

-- 事件历史版本（重大规则变化留档，旧链接失效/撤回/过期也记一行）
create table if not exists event_versions (
  id         bigint generated always as identity primary key,
  event_id   bigint not null references events(id) on delete cascade,
  version    int not null,
  snapshot   jsonb not null,
  change_reason text not null,              -- rule_change|link_dead|withdrawn|expired|manual
  created_at timestamptz not null default now(),
  unique (event_id, version)
);

-- 状态流转日志（与乐观锁更新同事务写）
create table if not exists event_state_logs (
  id         bigint generated always as identity primary key,
  event_id   bigint not null references events(id) on delete cascade,
  from_state text,
  to_state   text not null,
  reason     text,
  actor      text not null default 'system', -- system|manual|model
  created_at timestamptz not null default now()
);
create index if not exists idx_state_logs_event on event_state_logs (event_id, created_at);

-- 4) 事件-来源关联（多源验证计数与证据链）
create table if not exists event_sources (
  id           bigint generated always as identity primary key,
  event_id     bigint not null references events(id) on delete cascade,
  raw_item_id  bigint not null references raw_items(id),
  role         text not null default 'evidence'
               check (role in ('primary','evidence','corroboration','contradiction')),
  source_grade text check (source_grade in ('S','A','B','C')),
  created_at   timestamptz not null default now(),
  unique (event_id, raw_item_id)
);

-- 5) 合约档案（ERC-20/721/1155 分规则分析的载体）
create table if not exists contracts (
  id              bigint generated always as identity primary key,
  project_id      bigint references projects(id),
  chain           text not null,
  address         text not null,
  standard        text check (standard in ('ERC20','ERC721','ERC1155','OTHER','UNKNOWN')),
  deployer        text,
  deploy_tx       text,
  deploy_block    bigint,
  is_proxy        boolean,
  implementation  text,
  owner           text,
  verified_source boolean,                  -- 是否开源验证，未核实 null
  first_seen_at   timestamptz not null default now(),
  unique (chain, address)
);

-- 6) 安全检测（每次检测一行，保存时间/来源/原始证据；无异常不等于安全）
create table if not exists risk_checks (
  id             bigint generated always as identity primary key,
  event_id       bigint references events(id),
  contract_id    bigint references contracts(id),
  checker        text not null,             -- goplus|local_static|trade_simulation|manual
  risk_status    text not null
                 check (risk_status in ('SAFE_INDICATORS_FOUND','WARNING','DANGEROUS','UNKNOWN')),
  flags          jsonb not null default '{}'::jsonb,  -- honeypot/mint/blacklist/pause/tax/lp 等，未核实为 null
  evidence       jsonb,                     -- 原始响应/模拟结果原样保存
  checked_at     timestamptz not null default now(),
  check (event_id is not null or contract_id is not null)
);
create index if not exists idx_risk_event on risk_checks (event_id, checked_at desc);

-- 7) 双评分（代码算分；inputs 每字段带证据来源，缺失 null）
create table if not exists scores (
  id                bigint generated always as identity primary key,
  event_id          bigint not null references events(id) on delete cascade,
  event_version     int not null,
  credibility_score numeric(5,1),
  value_score       numeric(5,1),
  credibility_inputs jsonb,                 -- {officialSource:{value,evidence},...}
  value_inputs       jsonb,
  veto              boolean not null default false,
  veto_reasons      jsonb not null default '[]'::jsonb,
  model_explanation text,                   -- 大模型解释（不参与算分）
  score_version     int not null default 1 check (score_version >= 1),
                                            -- 重评分版本：同 event_version 可多次评分，历史不覆盖
  scored_at         timestamptz not null default now(),
  unique (event_id, event_version, score_version)
);
create index if not exists idx_scores_event_latest on scores (event_id, scored_at desc);

-- 8) 人工决策（参与/观察/放弃，与 launchpad decisions 语义对齐但独立表）
create table if not exists decisions (
  id         bigint generated always as identity primary key,
  event_id   bigint not null references events(id),
  choice     text not null check (choice in ('participate','watch','reject')),
  note       text,
  decided_by text not null default 'owner',
  created_at timestamptz not null default now()
);
create index if not exists idx_decisions_event on decisions (event_id, created_at desc);

-- 9) 执行/操作单（AI 钱包联动：只生成操作单供人工确认，系统不持私钥不签名）
create table if not exists executions (
  id              bigint generated always as identity primary key,
  event_id        bigint not null references events(id),
  decision_id     bigint references decisions(id),
  action_type     text not null,            -- subscribe|mint|claim|swap|stake|bridge|other
  chain           text,
  contract_address text,
  official_url    text,                     -- 官方参与入口（域名校验后才填）
  amount_planned  numeric,                  -- 计划金额（本位币数量），未定 null
  amount_unit     text,                     -- USDT|BNB|ETH|points 等
  max_cost        numeric,                  -- 成本上限（含 gas 预算），超限作废
  deadline_at     timestamptz,
  status          text not null default 'draft'
                  check (status in ('draft','pending_confirm','confirmed','executed','failed','cancelled','expired')),
  confirm_token_hash text,                  -- 一次性确认令牌哈希（明文只进通知，不落库）
  confirmed_at    timestamptz,
  executed_at     timestamptz,
  tx_hash         text,                     -- 人工执行后回填
  result_note     text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists idx_executions_status on executions (status, deadline_at);

-- 通知记录（Telegram/WxPusher 共用；字段与架构文档通知模板对齐）
create table if not exists notifications (
  id           bigint generated always as identity primary key,
  event_id     bigint references events(id),
  execution_id bigint references executions(id),
  channel      text not null check (channel in ('telegram','wxpusher','site')),
  template     text not null,               -- new_actionable|deadline_soon|risk_alert|state_change|system_alert
  payload      jsonb not null,              -- 标题/可信度/价值分/风险/成本/截止/官方链接/证据链接
  status       text not null default 'queued'
               check (status in ('queued','sent','failed','suppressed')),
  alert_reason text not null default 'initial'
               check (alert_reason in ('initial','rescore','risk_escalation','rule_new_version','deadline','state_change','system')),
  event_version int,                        -- 触发时事件规则版本
  score_id     bigint references scores(id),-- 触发时评分行（重评分再告警可追溯）
  dedup_key    text,                        -- 见下方唯一索引：含 alert_reason+版本，允许再告警
  sent_at      timestamptz,
  error        text,
  created_at   timestamptz not null default now()
);
-- 去重只防同一次触发重复发：dedup_key 约定 =
-- event_id:template:channel:alert_reason:event_version:score_version(或 risk 等级)
-- 重评分/风险升级/规则新版本时 alert_reason 或版本不同 → 新 dedup_key → 可再次告警，不永久沉默。
create unique index if not exists uq_notifications_dedup
  on notifications (dedup_key) where dedup_key is not null;

-- 10) 系统健康（数据源延迟与故障：采集/处理/推送延迟、漏报、断线）
create table if not exists system_health (
  id              bigint generated always as identity primary key,
  component       text not null,            -- bsc-wss|github-poller|goplus|telegram|db|...
  status          text not null check (status in ('ok','degraded','down')),
  last_block      bigint,
  lag_seconds     numeric,                  -- head 与已处理块的时间差
  collect_latency_ms int,
  process_latency_ms int,
  push_latency_ms    int,
  error           text,
  checked_at      timestamptz not null default now()
);
create index if not exists idx_health_component on system_health (component, checked_at desc);

-- 采集游标（断线重连/区块补扫的断点；每源一行）
create table if not exists source_cursors (
  source_name   text primary key,
  chain         text,
  last_block    bigint,
  last_cursor   text,                       -- 非链源的游标（时间戳/ETag/消息 id）
  updated_at    timestamptz not null default now()
);

-- 确认块数策略（整改三-6）：Pending/Confirmed/Finalized 按链配置，不写死在采集代码里。
-- BNB Chain 依据：出块约 0.45s，BEP-126 Fast Finality 约 2 块内经济最终性
-- （官方博客口径 finality 约 0.65s，finalized 标签通常落后 head 1-2 块）。
-- 故 CONFIRMED 阈值 3 块（已越过 fast finality 窗口）；FINALIZED 优先以节点
-- finalized 头为准（block_number <= finalized_head），无 finalized 头时回退 15 块
-- （fast finality 出现前实务不可逆口径、交易所最低确认数同档）。
-- 数值可调：改表不改代码；调前须在文档记录依据。
create table if not exists chain_confirmation_policies (
  chain             text primary key,
  confirmed_blocks  int not null check (confirmed_blocks >= 1),
  finalized_blocks  int not null check (finalized_blocks >= confirmed_blocks),
  use_finalized_head boolean not null default true,
  basis             text not null,
  updated_at        timestamptz not null default now()
);
insert into chain_confirmation_policies (chain, confirmed_blocks, finalized_blocks, use_finalized_head, basis)
values ('bnb', 3, 15, true,
  'BSC 出块约0.45s；BEP-126 Fast Finality 约2块/0.65s 经济最终性，CONFIRMED=3块越过该窗口；FINALIZED 以节点 finalized 头为准，无头回退15块实务不可逆口径')
on conflict (chain) do nothing;

-- 确认等级判定：head/finalized_head 由采集侧传入（服务端事实，不信前端）。
create or replace function confirmation_level(
  p_chain text, p_block_number bigint, p_head bigint, p_finalized_head bigint default null
) returns text language plpgsql stable set search_path = alpha_radar, pg_catalog as $$
declare v_conf int; v_fin int; v_use boolean; v_depth bigint;
begin
  if p_block_number is null or p_head is null then return 'PENDING'; end if;
  select confirmed_blocks, finalized_blocks, use_finalized_head
    into v_conf, v_fin, v_use from chain_confirmation_policies where chain = p_chain;
  if not found then return 'PENDING'; end if;  -- 未配置链不冒充已确认
  if v_use and p_finalized_head is not null and p_block_number <= p_finalized_head then
    return 'FINALIZED';
  end if;
  v_depth := p_head - p_block_number;
  if v_depth >= v_fin then return 'FINALIZED'; end if;
  if v_depth >= v_conf then return 'CONFIRMED'; end if;
  return 'PENDING';
end $$;

-- 合法流转表（整改三-1）：与 src/state-machine.js TRANSITIONS 逐边一致，DB 层强制。
create or replace function is_legal_transition(p_from text, p_to text)
returns boolean language sql immutable set search_path = alpha_radar, pg_catalog as $$
  select (p_from, p_to) in (
    ('DETECTED','VERIFYING'),('DETECTED','SUSPICIOUS'),('DETECTED','REJECTED'),
    ('DETECTED','EXPIRED'),('DETECTED','CANCELLED'),
    ('VERIFYING','CONFIRMED'),('VERIFYING','SUSPICIOUS'),('VERIFYING','REJECTED'),
    ('VERIFYING','EXPIRED'),('VERIFYING','CANCELLED'),
    ('CONFIRMED','SCORING'),('CONFIRMED','SUSPICIOUS'),('CONFIRMED','EXPIRED'),('CONFIRMED','CANCELLED'),
    ('SCORING','WATCHING'),('SCORING','ACTIONABLE'),('SCORING','SUSPICIOUS'),
    ('SCORING','REJECTED'),('SCORING','EXPIRED'),('SCORING','CANCELLED'),
    ('WATCHING','SCORING'),('WATCHING','ACTIONABLE'),('WATCHING','EXPIRED'),
    ('WATCHING','CANCELLED'),('WATCHING','SUSPICIOUS'),
    ('ACTIONABLE','SCORING'),('ACTIONABLE','WATCHING'),('ACTIONABLE','EXPIRED'),
    ('ACTIONABLE','CANCELLED'),('ACTIONABLE','SUSPICIOUS'),
    ('SUSPICIOUS','VERIFYING'),('SUSPICIOUS','REJECTED'),('SUSPICIOUS','EXPIRED'),('SUSPICIOUS','CANCELLED'),
    ('EXPIRED','ARCHIVED'),('CANCELLED','ARCHIVED'),('REJECTED','ARCHIVED')
  );
$$;

-- 状态流转函数：合法边 DB 校验（非法报错拒绝）+ 乐观锁 + 同事务写日志。
-- 并发冲突（state/state_version 不符）返回 false 不报错，调用方重试/放弃。
create or replace function transition_event(
  p_event_id bigint, p_from text, p_to text, p_state_version int,
  p_reason text default null, p_actor text default 'system'
) returns boolean language plpgsql set search_path = alpha_radar, pg_catalog as $$
declare v_rows int;
begin
  if not is_legal_transition(p_from, p_to) then
    raise exception 'illegal_transition:%->%', p_from, p_to using errcode = '23514';
  end if;
  update events
     set state = p_to, state_version = state_version + 1, updated_at = now(),
         confirmed_at = case when p_to = 'CONFIRMED' then coalesce(confirmed_at, now()) else confirmed_at end,
         analyzed_at  = case when p_to in ('WATCHING','ACTIONABLE') then now() else analyzed_at end
   where id = p_event_id and state = p_from and state_version = p_state_version;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then return false; end if;
  insert into event_state_logs(event_id, from_state, to_state, reason, actor)
  values (p_event_id, p_from, p_to, p_reason, p_actor);
  return true;
end $$;

-- raw_items 禁改删（整改三-2）：触发器兜底（连表 owner 的误操作也拦，维护需先 disable trigger 并留痕）
create or replace function forbid_raw_items_mutation()
returns trigger language plpgsql set search_path = alpha_radar, pg_catalog as $$
begin
  raise exception 'raw_items is append-only: % forbidden', tg_op using errcode = '42501';
end $$;
drop trigger if exists trg_raw_items_no_update on raw_items;
create trigger trg_raw_items_no_update before update on raw_items
  for each row execute function forbid_raw_items_mutation();
drop trigger if exists trg_raw_items_no_delete on raw_items;
create trigger trg_raw_items_no_delete before delete on raw_items
  for each row execute function forbid_raw_items_mutation();

-- RLS（整改三-5）：全表 enable，默认拒绝；service_role 全权策略；
-- anon/authenticated 无策略且撤销表权限。raw_items 对 service_role 也只给 select/insert。
do $$
declare t text;
begin
  foreach t in array array['raw_items','projects','events','event_keys','event_versions',
    'event_state_logs','event_sources','contracts','risk_checks','scores','decisions',
    'executions','notifications','system_health','source_cursors','chain_confirmation_policies']
  loop
    execute format('alter table alpha_radar.%I enable row level security', t);
    execute format('drop policy if exists %I on alpha_radar.%I', t || '_service_role_all', t);
    execute format('create policy %I on alpha_radar.%I for all to service_role using (true) with check (true)',
                   t || '_service_role_all', t);
    execute format('revoke all on alpha_radar.%I from anon, authenticated', t);
    if t = 'raw_items' then
      execute 'grant select, insert on alpha_radar.raw_items to service_role';
      execute 'revoke update, delete, truncate on alpha_radar.raw_items from service_role';
    else
      execute format('grant select, insert, update, delete on alpha_radar.%I to service_role', t);
    end if;
  end loop;
end $$;
grant usage on schema alpha_radar to service_role;
grant execute on function is_legal_transition(text, text),
  transition_event(bigint, text, text, int, text, text),
  confirmation_level(text, bigint, bigint, bigint) to service_role;
