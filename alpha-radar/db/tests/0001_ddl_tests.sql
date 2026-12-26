-- Alpha Radar DDL 数据库测试（整改三-7）：逐项覆盖整改 1)-6)
-- 运行：主管在 Supabase SQL Editor 先跑 db/migrations/0001_init.sql，再整段跑本文件。
-- 全程单事务 + 结尾 ROLLBACK，不留测试数据。每项通过打印 PASS，失败抛异常中止。
-- 注意：以 postgres/service_role 身份跑时 RLS 策略不拦截本连接（service_role bypassrls），
-- RLS 项改为查 pg_policies/relrowsecurity 元数据断言；raw_items 禁改删靠触发器断言。
begin;
set search_path = alpha_radar, pg_catalog;

-- 1) 函数 search_path 固定 + 合法流转 DB 校验
do $$
declare v text; v_event bigint; v_ok boolean;
begin
  select array_to_string(proconfig, ',') into v from pg_proc
   where pronamespace = 'alpha_radar'::regnamespace and proname = 'transition_event';
  assert v like '%search_path=alpha_radar%', 'FAIL 1a transition_event search_path: ' || coalesce(v,'null');
  assert is_legal_transition('DETECTED','VERIFYING'), 'FAIL 1b legal edge';
  assert not is_legal_transition('DETECTED','ACTIONABLE'), 'FAIL 1c illegal edge';
  assert not is_legal_transition('ARCHIVED','VERIFYING'), 'FAIL 1d terminal revive';
  insert into events(module,event_type,title) values ('onchain_radar','token_create','test-1')
    returning id into v_event;
  begin
    perform transition_event(v_event,'DETECTED','ACTIONABLE',1,'test');
    raise exception 'FAIL 1e illegal transition not rejected';
  exception when check_violation then null; -- 预期报错
  end;
  v_ok := transition_event(v_event,'DETECTED','VERIFYING',1,'test');
  assert v_ok, 'FAIL 1f legal transition';
  v_ok := transition_event(v_event,'VERIFYING','CONFIRMED',1,'stale version');
  assert not v_ok, 'FAIL 1g optimistic lock';
  raise notice 'PASS 1 search_path + legal transition + optimistic lock';
end $$;

-- 2) raw_items 禁改删 + log_index/block_hash/content_version 唯一性
do $$
declare v_id bigint;
begin
  insert into raw_items(source_type,source_name,external_id,content_hash,payload,chain,block_number,block_hash,log_index)
  values ('onchain','bsc-wss','0xtx1','hash-test-1','{}','bnb',100,'0xblock100',3) returning id into v_id;
  -- 内容新版本可插入（确认等级推进）
  insert into raw_items(source_type,source_name,external_id,content_hash,payload,chain,block_number,block_hash,log_index,content_version,confirmation)
  values ('onchain','bsc-wss','0xtx1','hash-test-1-v2','{}','bnb',100,'0xblock100',3,2,'CONFIRMED');
  begin
    insert into raw_items(source_type,source_name,external_id,content_hash,payload,chain,block_number,block_hash,log_index,content_version)
    values ('onchain','bsc-wss','0xtx1','hash-test-1-dup','{}','bnb',100,'0xblock100',3,2);
    raise exception 'FAIL 2a duplicate version not rejected';
  exception when unique_violation then null;
  end;
  begin
    update raw_items set payload='{"x":1}' where id=v_id;
    raise exception 'FAIL 2b update not forbidden';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from raw_items where id=v_id;
    raise exception 'FAIL 2c delete not forbidden';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS 2 raw_items append-only + version/log uniqueness';
end $$;

-- 3) 归并唯一性一套：event_keys 强键唯一 + 小写归一；同合约多事件允许
do $$
declare e1 bigint; e2 bigint;
begin
  insert into events(module,event_type,title,chain,contract_address)
  values ('onchain_radar','token_create','t3a','bnb','0xabc') returning id into e1;
  insert into events(module,event_type,title,chain,contract_address)
  values ('onchain_radar','liquidity','t3b','bnb','0xabc') returning id into e2; -- 同合约第二事件应允许
  insert into event_keys(event_id,key_type,key_value) values (e1,'chain_contract','bnb:0xabc');
  begin
    insert into event_keys(event_id,key_type,key_value) values (e2,'chain_contract','bnb:0xabc');
    raise exception 'FAIL 3a strong key duplicate not rejected';
  exception when unique_violation then null;
  end;
  begin
    insert into event_keys(event_id,key_type,key_value) values (e2,'domain_round','Example.COM:round1');
    raise exception 'FAIL 3b non-normalized key not rejected';
  exception when check_violation then null;
  end;
  insert into event_keys(event_id,key_type,key_value) values (e1,'name_only','Same Name');
  insert into event_keys(event_id,key_type,key_value) values (e2,'name_only','Same Name'); -- name_only 不唯一
  raise notice 'PASS 3 merge uniqueness single rule';
end $$;

-- 4) 重评分多版本 + 再次告警
do $$
declare e1 bigint; s1 bigint; s2 bigint;
begin
  insert into events(module,event_type,title) values ('launch','ido','t4') returning id into e1;
  insert into scores(event_id,event_version,score_version,credibility_score,value_score)
  values (e1,1,1,60,55) returning id into s1;
  insert into scores(event_id,event_version,score_version,credibility_score,value_score)
  values (e1,1,2,72,68) returning id into s2; -- 重评分新行，历史保留
  assert (select count(*) from scores where event_id=e1) = 2, 'FAIL 4a rescore history';
  insert into notifications(event_id,channel,template,alert_reason,event_version,score_id,payload,dedup_key)
  values (e1,'telegram','new_actionable','initial',1,s1,'{}', e1||':new_actionable:telegram:initial:1:1');
  insert into notifications(event_id,channel,template,alert_reason,event_version,score_id,payload,dedup_key)
  values (e1,'telegram','new_actionable','rescore',1,s2,'{}', e1||':new_actionable:telegram:rescore:1:2'); -- 再告警允许
  insert into notifications(event_id,channel,template,alert_reason,event_version,payload,dedup_key)
  values (e1,'telegram','risk_alert','risk_escalation',1,'{}', e1||':risk_alert:telegram:risk_escalation:1:dangerous');
  begin
    insert into notifications(event_id,channel,template,alert_reason,event_version,score_id,payload,dedup_key)
    values (e1,'telegram','new_actionable','initial',1,s1,'{}', e1||':new_actionable:telegram:initial:1:1');
    raise exception 'FAIL 4b same-trigger duplicate not rejected';
  exception when unique_violation then null;
  end;
  raise notice 'PASS 4 rescore versions + re-alert';
end $$;

-- 5) RLS 全表开启 + service_role 策略齐
do $$
declare n int;
begin
  select count(*) into n from pg_class c join pg_namespace ns on ns.oid=c.relnamespace
   where ns.nspname='alpha_radar' and c.relkind='r' and not c.relrowsecurity;
  assert n = 0, 'FAIL 5a tables without RLS: ' || n;
  select count(*) into n from pg_policies
   where schemaname='alpha_radar' and 'service_role' = any(roles);
  assert n >= 16, 'FAIL 5b service_role policies: ' || n;
  select count(*) into n from pg_policies
   where schemaname='alpha_radar' and ('anon' = any(roles) or 'authenticated' = any(roles) or 'public' = any(roles));
  assert n = 0, 'FAIL 5c anon/authenticated policies exist: ' || n;
  raise notice 'PASS 5 RLS all tables, service_role only';
end $$;

-- 6) 确认块数：BNB 3/15 + finalized 头优先 + 未配置链 PENDING
do $$
begin
  assert (select confirmed_blocks from chain_confirmation_policies where chain='bnb') = 3, 'FAIL 6a bnb confirmed';
  assert (select finalized_blocks from chain_confirmation_policies where chain='bnb') = 15, 'FAIL 6b bnb finalized';
  assert confirmation_level('bnb',100,101,null) = 'PENDING', 'FAIL 6c depth1 pending';
  assert confirmation_level('bnb',100,103,null) = 'CONFIRMED', 'FAIL 6d depth3 confirmed';
  assert confirmation_level('bnb',100,115,null) = 'FINALIZED', 'FAIL 6e depth15 finalized fallback';
  assert confirmation_level('bnb',100,101,100) = 'FINALIZED', 'FAIL 6f finalized head wins';
  assert confirmation_level('unknown-chain',100,1000,null) = 'PENDING', 'FAIL 6g unconfigured chain';
  raise notice 'PASS 6 confirmation policies';
end $$;

rollback;
-- 全部 PASS 后事务回滚，无测试数据残留。若中途 FAIL 抛错，事务自动中止，同样无残留。
