-- 信息调度层 S1 DB 测试：站长在 Supabase SQL Editor 先跑 migrations/0001_init.sql（已跑过 0001 的库再跑 0002_fix_apply_ingest.sql），再整段跑本文件。
-- 单事务 + 结尾 ROLLBACK，不留测试数据。每项通过打印 PASS，失败抛异常中止。
-- RLS 以元数据断言（SQL Editor 身份 bypassrls，策略不拦截本连接）。
begin;
set search_path = hub, pg_catalog;

-- 1) 表/字段/约束：status 与 priority 枚举、priority_reason 必填、content_hash 唯一
do $$
declare v_id bigint;
begin
  insert into items(source, source_url, normalized_url, domain, title, title_key, category, audience,
                    first_seen_at, last_seen_at, deadline_at, status, priority, priority_reason, content_hash)
  values ('测试源','https://example.com/a?utm_source=x','https://example.com/a','example.com',
          '测试条目甲','测试条目甲','电商好价','国内', now(), now(), now() + interval '1 day',
          'expiring','高','48小时内截止，错过即失效','hash-test-1')
  returning id into v_id;
  assert v_id is not null, 'FAIL 1a insert';
  begin
    insert into items(source, source_url, title, priority, priority_reason, content_hash)
    values ('测试源','https://example.com/b','无理由条目','中','  ','hash-test-2');
    raise exception 'FAIL 1b empty priority_reason not rejected';
  exception when check_violation then null;
  end;
  begin
    insert into items(source, source_url, title, status, priority, priority_reason, content_hash)
    values ('测试源','https://example.com/c','坏状态','bogus','低','常规跟进','hash-test-3');
    raise exception 'FAIL 1c bad status not rejected';
  exception when check_violation then null;
  end;
  begin
    insert into items(source, source_url, title, priority, priority_reason, content_hash)
    values ('测试源','https://example.com/d','重复哈希','低','常规跟进','hash-test-1');
    raise exception 'FAIL 1d duplicate content_hash not rejected';
  exception when unique_violation then null;
  end;
  raise notice 'PASS 1 schema constraints';
end $$;

-- 2) apply_ingest：插入 + 同批 duplicate_of_ref 解析 + source_runs 落库；同 payload 重跑不新增
do $$
declare
  v_payload jsonb; v_res jsonb; v_n int; v_dup bigint; v_parent bigint;
begin
  v_payload := jsonb_build_object(
    'now', now(),
    'inserts', jsonb_build_array(
      jsonb_build_object('client_ref','ins-1','source','测试源','source_url','https://example.com/x1',
        'normalized_url','https://example.com/x1','domain','example.com','title','京东PLUS会员年卡限时优惠活动',
        'title_key','京东plus会员年卡限时优惠活动','category','话费会员','audience','国内',
        'status','active','priority','中','priority_reason','免费/0元','content_hash','hash-x1','note',''),
      jsonb_build_object('client_ref','ins-2','source','另一源','source_url','https://other.example.com/y2',
        'normalized_url','https://other.example.com/y2','domain','other.example.com',
        'title','京东PLUS会员年卡限时优惠活动开启','title_key','京东plus会员年卡限时优惠活动开启',
        'category','话费会员','audience','国内','status','needs_review','priority','中',
        'priority_reason','免费/0元','content_hash','hash-y2','duplicate_of_ref','ins-1',
        'note','疑似重复，待人工确认，未自动合并')),
    'updates', '[]'::jsonb,
    'source_runs', jsonb_build_array(
      jsonb_build_object('source_key','manmanbuy','source_name','慢慢买好价','state','failed',
        'item_count',0,'error','403 被拦(源站拒绝云端出口)','note',''),
      jsonb_build_object('source_key','v2ex-deals','source_name','V2EX优惠信息','state','ok',
        'item_count',5,'error','','note','')));
  v_res := apply_ingest(v_payload);
  assert (v_res->>'inserted')::int = 2, 'FAIL 2a inserted=' || v_res::text;
  assert (v_res->>'source_runs')::int = 2, 'FAIL 2b source_runs=' || v_res::text;
  select id into v_parent from items where content_hash = 'hash-x1';
  select duplicate_of into v_dup from items where content_hash = 'hash-y2';
  assert v_dup = v_parent, 'FAIL 2c duplicate_of_ref not resolved';
  -- 同批重跑：唯一冲突 DO NOTHING，items 不新增（source_runs 是运行记录，允许再记一轮）
  select count(*) into v_n from items;
  v_res := apply_ingest(v_payload);
  assert (v_res->>'inserted')::int = 0, 'FAIL 2d rerun inserted=' || v_res::text;
  assert (select count(*) from items) = v_n, 'FAIL 2e rerun added rows';
  raise notice 'PASS 2 apply_ingest + duplicate_of_ref + rerun idempotent';
end $$;

-- 3) refresh_item_statuses：过期/48h内/无截止7天 三条时效规则；needs_review 不被改回
do $$
declare v_res jsonb;
begin
  insert into items(source, source_url, normalized_url, title, title_key, status, priority, priority_reason,
                    content_hash, first_seen_at, last_seen_at, deadline_at)
  values
    ('测试源','https://example.com/e1','https://example.com/e1','已过期条目','已过期条目','active','低','常规跟进',
     'hash-e1', now() - interval '2 days', now(), now() - interval '1 hour'),
    ('测试源','https://example.com/e2','https://example.com/e2','将截止条目','将截止条目','active','高','48小时内截止',
     'hash-e2', now(), now(), now() + interval '10 hours'),
    ('测试源','https://example.com/e3','https://example.com/e3','无截止旧条目','无截止旧条目','active','低','时效未知，常规跟进',
     'hash-e3', now() - interval '8 days', now(), null),
    ('测试源','https://example.com/e4','https://example.com/e4','无截止新条目','无截止新条目','active','低','时效未知，常规跟进',
     'hash-e4', now() - interval '1 day', now(), null),
    ('测试源','https://example.com/e5','https://example.com/e5','疑似重复条目','疑似重复条目','needs_review','中','免费/0元',
     'hash-e5', now() - interval '8 days', now(), now() + interval '5 days');
  v_res := refresh_item_statuses(now());
  assert (select status from items where content_hash='hash-e1') = 'expired', 'FAIL 3a expired';
  assert (select status from items where content_hash='hash-e2') = 'expiring', 'FAIL 3b expiring';
  assert (select status from items where content_hash='hash-e3') = 'needs_review', 'FAIL 3c no-deadline 7d review';
  assert (select status from items where content_hash='hash-e4') = 'active', 'FAIL 3d fresh no-deadline stays active';
  assert (select status from items where content_hash='hash-e5') = 'needs_review', 'FAIL 3e needs_review not revived';
  raise notice 'PASS 3 refresh_item_statuses timeliness rules';
end $$;

-- 4) RLS：全表启用、无 policy、anon/authenticated 无表权限
do $$
declare v int;
begin
  select count(*) into v from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'hub' and c.relname in ('items','source_runs') and c.relrowsecurity;
  assert v = 2, 'FAIL 4a RLS not enabled on both tables: ' || v;
  select count(*) into v from pg_policies where schemaname = 'hub';
  assert v = 0, 'FAIL 4b unexpected policies: ' || v;
  assert not has_table_privilege('anon', 'hub.items', 'select'), 'FAIL 4c anon can select items';
  assert not has_table_privilege('authenticated', 'hub.source_runs', 'select'),
    'FAIL 4d authenticated can select source_runs';
  assert has_table_privilege('service_role', 'hub.items', 'insert'), 'FAIL 4e service_role cannot insert';
  raise notice 'PASS 4 RLS server-only';
end $$;

-- 5) 0002 修复回归：apply_ingest 函数定义不得含临时表/无 WHERE 的 DELETE（pg_safeupdate 21000）；
--    且 client_ref 映射不跨调用残留（本批无父行时 duplicate_of_ref 解析为 null，不串上一批）
do $$
declare v_def text; v_res jsonb;
begin
  select pg_get_functiondef(oid) into v_def from pg_proc
   where pronamespace = 'hub'::regnamespace and proname = 'apply_ingest';
  assert v_def is not null, 'FAIL 5a apply_ingest missing';
  assert position('hub_ingest_refs' in v_def) = 0, 'FAIL 5b temp table still in apply_ingest (run 0002)';
  assert position('delete from' in lower(v_def)) = 0, 'FAIL 5c DELETE still in apply_ingest (run 0002)';
  v_res := apply_ingest(jsonb_build_object('now', now(),
    'inserts', jsonb_build_array(jsonb_build_object(
      'client_ref','ins-9','source','测试源','source_url','https://example.com/z9',
      'normalized_url','https://example.com/z9','domain','example.com','title','无父行引用条目',
      'title_key','无父行引用条目','category','其他','audience','国内','status','needs_review',
      'priority','低','priority_reason','常规跟进','content_hash','hash-z9',
      'duplicate_of_ref','ins-1','note','')),
    'updates','[]'::jsonb,'source_runs','[]'::jsonb));
  assert (v_res->>'inserted')::int = 1, 'FAIL 5d inserted=' || v_res::text;
  assert (select duplicate_of from items where content_hash='hash-z9') is null,
    'FAIL 5e client_ref leaked across apply_ingest calls';
  raise notice 'PASS 5 apply_ingest no temp-table DELETE + refs not leaked';
end $$;

rollback;
