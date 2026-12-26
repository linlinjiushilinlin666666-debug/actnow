-- S2 数据库测试（单事务 rollback，不留数据）：Supabase SQL Editor 整段跑，Success 即全过。
-- 前置：0001+0002+0003 已执行。
begin;
set search_path = hub, pg_catalog;
do $$
declare a bigint; b bigint; t bigint; v jsonb; n int;
begin
  insert into hub.items(source,source_url,normalized_url,domain,title,title_key,category,
    status,priority,priority_reason,content_hash,deadline_at)
  values ('测试','https://example.com/a','https://example.com/a','example.com','条目甲','条目甲',
    '其他','needs_review','中','测试理由','s2-test-a', now()+interval '10 days') returning id into a;
  insert into hub.items(source,source_url,normalized_url,domain,title,title_key,category,
    status,priority,priority_reason,content_hash)
  values ('测试','https://example.com/b','https://example.com/b','example.com','条目乙','条目乙',
    '其他','needs_review','中','测试理由','s2-test-b') returning id into b;

  -- PASS1 confirm 锁定 + 采集 update 不改回
  v := hub.review_item(a,'confirm',null,'确认有效');
  assert (v->>'manual_status')='confirmed' and (v->>'status')='active', 'confirm failed';
  perform hub.apply_ingest(jsonb_build_object('now',now(),
    'updates', jsonb_build_array(jsonb_build_object('id',a,'patch',
      jsonb_build_object('status','needs_review','priority','低','last_seen_at',now()))),
    'inserts','[]'::jsonb,'source_runs','[]'::jsonb));
  assert (select status from hub.items where id=a)='active', 'manual confirm reverted by ingest';
  assert (select priority from hub.items where id=a)='中', 'manual priority overwritten';

  -- PASS2 merge 终态 + refresh 不改回；重复人工处理报错
  v := hub.review_item(b,'merge',a,'与甲重复');
  assert (v->>'status')='merged' and (v->>'duplicate_of')::bigint=a, 'merge failed';
  perform hub.refresh_item_statuses(now()+interval '30 days');
  assert (select status from hub.items where id=b)='merged', 'merged reverted by refresh';
  begin perform hub.review_item(b,'discard'); assert false,'re-review should fail';
  exception when sqlstate '23514' then null; end;

  -- PASS3 tasks 合法流转 + 事件落账；非法跳转拒绝
  insert into hub.tasks(item_id,goal,steps,skip_if,deadline_at)
  values (a,'做甲', '[{"seq":1,"action":"打开原文核对","automation":"B","evidence_url":"https://example.com/a"}]'::jsonb,
    '过期跳过', now()+interval '10 days') returning id into t;
  perform hub.transition_task(t,'ready','owner','');
  v := hub.claim_task(t,'owner');
  assert (v->>'status')='running' and (v->>'attempts')::int=1, 'claim failed';
  assert hub.claim_task(t,'other') is null, 'double claim should be null';
  perform hub.transition_task(t,'blocked','owner','等确认','待确认');
  perform hub.transition_task(t,'running','owner','');
  perform hub.transition_task(t,'done','owner','');
  select count(*) into n from hub.task_events where task_id=t;
  assert n>=4, 'task_events missing';
  begin perform hub.transition_task(t,'ready','owner',''); assert false,'illegal transition accepted';
  exception when sqlstate '23514' then null; end;

  -- PASS4 支付步骤设 A 被 DB 拒绝；设 C 可入
  begin
    insert into hub.tasks(goal,steps) values ('坏任务',
      '[{"seq":1,"action":"登录账号并支付","automation":"A"}]'::jsonb);
    assert false,'sensitive step A accepted';
  exception when sqlstate '23514' then null; end;
  insert into hub.tasks(goal,steps) values ('好任务',
    '[{"seq":1,"action":"登录账号并支付","automation":"C"}]'::jsonb);

  -- PASS5 failed 重试上限：attempts>=3 时 failed->ready 拒绝
  assert hub.is_legal_task_transition('failed','ready',2), 'retry 2 should allow';
  assert not hub.is_legal_task_transition('failed','ready',3), 'retry 3 should deny';

  -- PASS6 RLS：新表已开、无 anon 权限
  assert (select relrowsecurity from pg_class where oid='hub.tasks'::regclass), 'tasks RLS off';
  assert (select relrowsecurity from pg_class where oid='hub.task_events'::regclass), 'events RLS off';
  assert not has_table_privilege('anon','hub.tasks','select'), 'anon can read tasks';
  -- PASS7 漏洞1 review_needed 草稿禁转 ready/领单
  insert into hub.tasks(goal,steps,review_needed,validation_errors)
  values ('待复核草稿','[{"seq":1,"action":"整理记录","action_type":"organize","automation":"A"}]'::jsonb,true,'["goal 缺失"]'::jsonb)
  returning id into t;
  begin perform hub.transition_task(t,'ready','owner',''); assert false,'review_needed to ready accepted';
  exception when sqlstate '23514' then null; end;
  assert hub.claim_task(t,'owner') is null, 'review_needed claim should be null';

  -- PASS8 漏洞2 A 白名单：绑卡/续费/抢购标 A 拒绝，整理标 A 可入
  begin insert into hub.tasks(goal,steps) values ('x','[{"seq":1,"action":"绑定银行卡并实名认证","automation":"A"}]'::jsonb);
    assert false,'bind card A accepted'; exception when sqlstate '23514' then null; end;
  begin insert into hub.tasks(goal,steps) values ('x','[{"seq":1,"action":"开通会员自动续费","automation":"A"}]'::jsonb);
    assert false,'auto renew A accepted'; exception when sqlstate '23514' then null; end;
  begin insert into hub.tasks(goal,steps) values ('x','[{"seq":1,"action":"扫码抢购","automation":"A"}]'::jsonb);
    assert false,'scan buy A accepted'; exception when sqlstate '23514' then null; end;
  insert into hub.tasks(goal,steps) values ('x','[{"seq":1,"action":"整理记录","action_type":"organize","automation":"A"}]'::jsonb);

  -- PASS9 漏洞3 ready 绕领单直转 running 与直接改 status 均拒绝；claim 正常计 attempts
  insert into hub.tasks(goal,steps) values ('领单任务','[{"seq":1,"action":"整理记录","action_type":"organize","automation":"A"}]'::jsonb)
  returning id into t;
  perform hub.transition_task(t,'ready','owner','');
  begin perform hub.transition_task(t,'running','owner',''); assert false,'ready->running via transition accepted';
  exception when sqlstate '23514' then null; end;
  begin update hub.tasks set status='running' where id=t; assert false,'direct status update accepted';
  exception when sqlstate '23514' then null; end;
  begin insert into hub.tasks(goal,status) values ('直入','ready'); assert false,'insert ready accepted';
  exception when sqlstate '23514' then null; end;
  v := hub.claim_task(t,'owner');
  assert (v->>'status')='running' and (v->>'attempts')::int=1, 'claim after guards failed';

  -- PASS10 漏洞4 confirmed 接收后抓截止并转临期（apply_ingest + refresh）
  perform hub.apply_ingest(jsonb_build_object('now',now(),
    'updates', jsonb_build_array(jsonb_build_object('id',a,'patch',
      jsonb_build_object('status','expiring','deadline_at',now()+interval '24 hours','last_seen_at',now()))),
    'inserts','[]'::jsonb,'source_runs','[]'::jsonb));
  assert (select status from hub.items where id=a)='expiring', 'confirmed not expiring';
  assert (select deadline_at from hub.items where id=a) is not null, 'confirmed deadline not accepted';
  update hub.items set status='active' where id=a;
  perform hub.refresh_item_statuses(now());
  assert (select status from hub.items where id=a)='expiring', 'refresh confirmed not expiring';

  -- PASS11 开关复位：同事务调过 transition/claim 后直改 status 仍拒绝（站长补测第110行）
  insert into hub.tasks(goal,steps) values ('复位任务','[{"seq":1,"action":"整理记录","action_type":"organize","automation":"A"}]'::jsonb)
  returning id into t;
  perform hub.transition_task(t,'ready','owner','');
  begin update hub.tasks set status='done' where id=t; assert false,'direct update after transition accepted';
  exception when sqlstate '23514' then null; end;
  v := hub.claim_task(t,'owner');
  assert (v->>'status')='running', 'claim after reset failed';
  begin update hub.tasks set status='done' where id=t; assert false,'direct update after claim accepted';
  exception when sqlstate '23514' then null; end;

  -- PASS12 A 白名单按 action_type：子串借名拒绝，organize 类型可入，非法类型拒绝
  begin insert into hub.tasks(goal,steps) values ('x','[{"seq":1,"action":"整理资料后绑卡并开通自动续费","automation":"A"}]'::jsonb);
    assert false,'substring whitelist A accepted'; exception when sqlstate '23514' then null; end;
  begin insert into hub.tasks(goal,steps) values ('x','[{"seq":1,"action":"整理","action_type":"bogus","automation":"B"}]'::jsonb);
    assert false,'bogus action_type accepted'; exception when sqlstate '23514' then null; end;
  insert into hub.tasks(goal,steps) values ('x','[{"seq":1,"action":"提醒站长","action_type":"remind","automation":"A"}]'::jsonb);
  begin insert into hub.tasks(goal,steps) values ('x','[{"seq":1,"action":"整理","action_type":"other","automation":"A"}]'::jsonb);
    assert false,'other action_type A accepted'; exception when sqlstate '23514' then null; end;
  begin insert into hub.tasks(goal,steps) values ('x','[{"seq":1,"action":"整理后绑卡","action_type":"organize","automation":"A"}]'::jsonb);
    assert false,'sensitive with whitelist type A accepted'; exception when sqlstate '23514' then null; end;

  -- PASS13 草稿编辑+复核通过解除 review_needed，之后可转 ready；非 draft 编辑拒绝
  insert into hub.tasks(goal,steps,review_needed,validation_errors)
  values ('待复核','[{"seq":1,"action":"整理","action_type":"organize","automation":"A"}]'::jsonb,true,'["模型失败"]'::jsonb)
  returning id into t;
  v := hub.update_task_draft(t, jsonb_build_object('goal','修好的目标',
    'steps','[{"seq":1,"action":"写文案","action_type":"copywriting","automation":"A"}]'::jsonb), 1);
  assert (v->>'goal')='修好的目标' and (v->>'version')::int=2, 'edit draft failed';
  v := hub.approve_task_review(t,'owner','已核对');
  assert (v->>'review_needed')::boolean=false, 'approve did not clear review_needed';
  perform hub.transition_task(t,'ready','owner','');
  begin perform hub.update_task_draft(t, jsonb_build_object('goal','y')); assert false,'edit ready accepted';
  exception when sqlstate '23514' then null; end;
  begin perform hub.approve_task_review(t,'owner',''); assert false,'approve non-review accepted';
  exception when sqlstate '23514' then null; end;

  raise notice 'PASS 1..13 s2';
end $$;
rollback;
