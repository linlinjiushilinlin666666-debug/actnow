-- 信息调度层 S2（分支开发，S1 验收通过前不进 main/不上线）：待复核人工处理 + tasks/task_events。
-- 执行（验收后）：Supabase SQL Editor 整段跑本文件；hub schema 已暴露，无需再改 API 设置。
-- 幂等：可重复执行。配套测试 hub/db/tests/0002_s2_tests.sql。

create schema if not exists hub;
set search_path = hub, pg_catalog;

-- 1) items 人工结果锁定：manual_status 非空后采集不得改回（apply_ingest/refresh 均守卫）。
alter table hub.items add column if not exists manual_status text
  check (manual_status in ('confirmed','merged','discarded'));
alter table hub.items add column if not exists manual_at timestamptz;
alter table hub.items add column if not exists manual_note text not null default '';
-- status 扩展 merged/discarded（人工终态，公开流/计数可区分）
alter table hub.items drop constraint if exists items_status_check;
alter table hub.items add constraint items_status_check
  check (status in ('active','expiring','expired','needs_review','merged','discarded'));

-- 2) 时效刷新守卫人工结果：merged/discarded 永不变；confirmed 临近截止转 expiring、过后转 expired，
--    不因无截止满 7 天/疑似重复被打回 needs_review。
create or replace function hub.refresh_item_statuses(p_now timestamptz default now())
returns jsonb language plpgsql set search_path = hub, pg_catalog as $$
declare v_expired int; v_expiring int; v_review int; v_active int;
begin
  update hub.items set status='expired', updated_at=p_now
   where status not in ('expired','merged','discarded')
     and deadline_at is not null and deadline_at <= p_now;
  get diagnostics v_expired=row_count;
  update hub.items set status='expiring', updated_at=p_now
   where status='active' and coalesce(manual_status,'') not in ('merged','discarded') and deadline_at is not null
     and deadline_at > p_now and deadline_at - p_now < interval '48 hours';
  get diagnostics v_expiring=row_count;
  update hub.items set status='active', updated_at=p_now
   where status='expiring' and coalesce(manual_status,'') not in ('merged','discarded') and deadline_at is not null
     and deadline_at - p_now >= interval '48 hours';
  get diagnostics v_active=row_count;
  update hub.items set status='needs_review', updated_at=p_now
   where status='active' and manual_status is null and deadline_at is null
     and first_seen_at <= p_now - interval '7 days';
  get diagnostics v_review=row_count;
  return jsonb_build_object('expired',v_expired,'expiring',v_expiring,
    'back_to_active',v_active,'needs_review',v_review);
end $$;

-- 3) apply_ingest 更新守卫：merged/discarded 只更新 last_seen_at；confirmed 接收新 deadline 并转临期/过期（不打回待复核），priority/note 仍锁定。
--    （与 0002 版函数同体，仅 updates 段加守卫；整段重建保证幂等）
create or replace function hub.apply_ingest(p_payload jsonb)
returns jsonb language plpgsql set search_path = hub, pg_catalog as $$
declare
  v_now timestamptz := coalesce((p_payload->>'now')::timestamptz, now());
  v_row jsonb; v_id bigint; v_dup bigint;
  v_inserted int:=0; v_updated int:=0; v_runs int:=0;
  v_refs jsonb := '{}'::jsonb; v_refresh jsonb;
begin
  for v_row in select * from jsonb_array_elements(coalesce(p_payload->'inserts','[]'::jsonb)) loop
    v_dup := nullif(v_row->>'duplicate_of','')::bigint;
    if v_dup is null and coalesce(v_row->>'duplicate_of_ref','')<>'' then
      v_dup := nullif(v_refs->>(v_row->>'duplicate_of_ref'),'')::bigint;
    end if;
    insert into hub.items (source,source_url,normalized_url,domain,title,title_key,category,audience,
      published_at,first_seen_at,last_seen_at,deadline_at,status,priority,priority_reason,
      content_hash,duplicate_of,note,created_at,updated_at)
    values (v_row->>'source',v_row->>'source_url',nullif(v_row->>'normalized_url',''),
      coalesce(v_row->>'domain',''),v_row->>'title',coalesce(v_row->>'title_key',''),
      coalesce(v_row->>'category','其他'),coalesce(v_row->>'audience','国内'),
      nullif(v_row->>'published_at','')::timestamptz,
      coalesce(nullif(v_row->>'first_seen_at','')::timestamptz,v_now),
      coalesce(nullif(v_row->>'last_seen_at','')::timestamptz,v_now),
      nullif(v_row->>'deadline_at','')::timestamptz,coalesce(v_row->>'status','active'),
      v_row->>'priority',v_row->>'priority_reason',v_row->>'content_hash',
      v_dup,coalesce(v_row->>'note',''),v_now,v_now)
    on conflict do nothing returning id into v_id;
    if v_id is not null then
      v_inserted:=v_inserted+1;
      if coalesce(v_row->>'client_ref','')<>'' then
        v_refs:=v_refs||jsonb_build_object(v_row->>'client_ref',v_id);
      end if;
    end if; v_id:=null;
  end loop;
  for v_row in select * from jsonb_array_elements(coalesce(p_payload->'updates','[]'::jsonb)) loop
    update hub.items set
      last_seen_at=coalesce(nullif(v_row->'patch'->>'last_seen_at','')::timestamptz,last_seen_at),
      deadline_at=case when manual_status in ('merged','discarded') then deadline_at
        else coalesce(nullif(v_row->'patch'->>'deadline_at','')::timestamptz,deadline_at) end,
      status=case when manual_status in ('merged','discarded') then status
        when manual_status='confirmed' and nullif(v_row->'patch'->>'status','')='needs_review' then status
        else coalesce(nullif(v_row->'patch'->>'status',''),status) end,
      priority=case when manual_status is not null then priority
        else coalesce(nullif(v_row->'patch'->>'priority',''),priority) end,
      priority_reason=case when manual_status is not null then priority_reason
        else coalesce(nullif(v_row->'patch'->>'priority_reason',''),priority_reason) end,
      note=case when manual_status is not null then note
        else coalesce(nullif(v_row->'patch'->>'note',''),note) end,
      updated_at=v_now
    where id=(v_row->>'id')::bigint;
    if found then v_updated:=v_updated+1; end if;
  end loop;
  insert into hub.source_runs (run_at,source_key,source_name,state,item_count,error,note)
  select coalesce(nullif(r->>'run_at','')::timestamptz,v_now),r->>'source_key',r->>'source_name',
    r->>'state',coalesce((r->>'item_count')::int,0),coalesce(r->>'error',''),coalesce(r->>'note','')
  from jsonb_array_elements(coalesce(p_payload->'source_runs','[]'::jsonb)) as r;
  get diagnostics v_runs=row_count;
  v_refresh:=hub.refresh_item_statuses(v_now);
  return jsonb_build_object('inserted',v_inserted,'updated',v_updated,
    'source_runs',v_runs,'refresh',v_refresh);
end $$;

-- 4) 待复核人工处理（原子）：confirm 清疑似重复并按时效定状态；merge 指向目标并终态；
--    discard 终态。已人工处理过的条目再次处理报错（防误改），除非 p_force。
create or replace function hub.review_item(p_id bigint, p_action text,
  p_merge_into bigint default null, p_note text default '', p_force boolean default false)
returns jsonb language plpgsql set search_path = hub, pg_catalog as $$
declare v hub.items%rowtype; v_status text;
begin
  select * into v from hub.items where id=p_id for update;
  if not found then raise exception 'item % not found', p_id using errcode='P0002'; end if;
  if v.manual_status is not null and not p_force then
    raise exception 'item % already manually %', p_id, v.manual_status using errcode='23514';
  end if;
  if p_action='confirm' then
    v_status := case
      when v.deadline_at is not null and v.deadline_at<=now() then 'expired'
      when v.deadline_at is not null and v.deadline_at-now()<interval '48 hours' then 'expiring'
      else 'active' end;
    update hub.items set manual_status='confirmed',manual_at=now(),
      manual_note=coalesce(p_note,''),duplicate_of=null,status=v_status,updated_at=now()
     where id=p_id;
  elsif p_action='merge' then
    if p_merge_into is null or p_merge_into=p_id then
      raise exception 'merge target required and must differ' using errcode='23514'; end if;
    if not exists (select 1 from hub.items where id=p_merge_into
                    and coalesce(manual_status,'') not in ('merged','discarded')) then
      raise exception 'merge target % missing or terminal', p_merge_into using errcode='23514'; end if;
    update hub.items set manual_status='merged',manual_at=now(),manual_note=coalesce(p_note,''),
      duplicate_of=p_merge_into,status='merged',updated_at=now() where id=p_id;
  elsif p_action='discard' then
    update hub.items set manual_status='discarded',manual_at=now(),manual_note=coalesce(p_note,''),
      status='discarded',updated_at=now() where id=p_id;
  else raise exception 'unknown review action %', p_action using errcode='23514';
  end if;
  return (select to_jsonb(i) from hub.items i where id=p_id);
end $$;

-- 5) tasks / task_events
create table if not exists hub.tasks (
  id bigint generated always as identity primary key,
  item_id bigint references hub.items(id),
  goal text not null check (length(btrim(goal))>0),
  prerequisites jsonb not null default '[]'::jsonb,
  steps jsonb not null default '[]'::jsonb,  -- [{seq,action,automation:A|B|C,evidence_url,artifact,blocker}]
  risks text not null default '',
  skip_if text not null default '',
  artifacts jsonb not null default '[]'::jsonb,
  resume_step int not null default 1 check (resume_step>=1),
  deadline_at timestamptz,  -- 取自条目，不取模型输出
  status text not null default 'draft'
    check (status in ('draft','ready','running','blocked','done','failed','cancelled')),
  blocked_reason text check (blocked_reason in ('待授权','待审批','待确认','待手工')),
  review_needed boolean not null default false,  -- 草稿校验不过进待复核（draft+此标）
  validation_errors jsonb not null default '[]'::jsonb,
  draft_source text not null default 'template' check (draft_source in ('template','model')),
  idempotency_key text unique,
  claimed_by text, claimed_at timestamptz,
  attempts int not null default 0 check (attempts>=0),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status<>'blocked' or blocked_reason is not null)
);
create index if not exists idx_hub_tasks_status on hub.tasks(status, deadline_at);
create table if not exists hub.task_events (
  id bigint generated always as identity primary key,
  task_id bigint not null references hub.tasks(id) on delete cascade,
  from_status text, to_status text not null,
  actor text not null default 'system', note text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists idx_hub_task_events_task on hub.task_events(task_id, created_at);

-- 6) 步骤校验：敏感类强制 C + A 白名单（整理/写文案/提醒），数据库层拒绝（不只靠应用层）
create or replace function hub.validate_task_steps(p_steps jsonb)
returns void language plpgsql immutable set search_path = hub, pg_catalog as $$
declare s jsonb;
begin
  if jsonb_typeof(coalesce(p_steps,'[]'::jsonb))<>'array' then
    raise exception 'steps must be array' using errcode='23514'; end if;
  for s in select * from jsonb_array_elements(coalesce(p_steps,'[]'::jsonb)) loop
    if coalesce(s->>'automation','') not in ('A','B','C') then
      raise exception 'step automation must be A/B/C' using errcode='23514'; end if;
    if coalesce(s->>'action','') ~* '(支付|付款|充值|提现|下单|购买|账号|注册|登录|登陆|交易|发布|发帖|转账|授权|验证码|密码|绑卡|银行卡|实名|自动续费|续费|扫码|抢购|pay|login|register|trade|publish|checkout)'
       and s->>'automation'<>'C' then
      raise exception 'sensitive step must be automation C: %', s->>'action' using errcode='23514';
    end if;
    -- A 白名单按固定字段 action_type，不看 action 子串（防"整理资料后绑卡…"借名）：
    -- organize/copywriting/remind 才可 A；other/缺失标 A 拒绝；非法值任何等级拒绝。
    if s ? 'action_type' and coalesce(s->>'action_type','') not in ('organize','copywriting','remind','other') then
      raise exception 'invalid action_type: %', s->>'action_type' using errcode='23514';
    end if;
    if s->>'automation'='A' and coalesce(s->>'action_type','') not in ('organize','copywriting','remind') then
      raise exception 'automation A whitelist by action_type only: %', coalesce(s->>'action_type','(missing)') using errcode='23514';
    end if;
  end loop;
end $$;
create or replace function hub.tasks_steps_guard() returns trigger
language plpgsql set search_path = hub, pg_catalog as $$
begin perform hub.validate_task_steps(new.steps); new.updated_at:=now(); return new; end $$;
drop trigger if exists trg_hub_tasks_steps on hub.tasks;
create trigger trg_hub_tasks_steps before insert or update of steps on hub.tasks
  for each row execute function hub.tasks_steps_guard();

-- 7) 状态机 DB 校验：draft→ready→running→blocked→running→done，另 failed/cancelled。
--    failed→ready 仅 attempts<3（重试上限，之后转人工 blocked/待手工）。
create or replace function hub.is_legal_task_transition(p_from text, p_to text, p_attempts int)
returns boolean language sql immutable set search_path = hub, pg_catalog as $$
  select case
    when p_from='draft'   and p_to in ('ready','cancelled') then true
    when p_from='ready'   and p_to='cancelled' then true  -- ready->running 只走 claim_task（计 attempts）
    when p_from='running' and p_to in ('blocked','done','failed','cancelled') then true
    when p_from='blocked' and p_to in ('running','cancelled','failed') then true
    when p_from='failed'  and p_to='ready' and coalesce(p_attempts,0)<3 then true
    when p_from='failed'  and p_to in ('blocked','cancelled') then true
    else false end
$$;
create or replace function hub.transition_task(p_id bigint, p_to text,
  p_actor text default 'system', p_note text default '',
  p_blocked_reason text default null, p_expected_version int default null)
returns jsonb language plpgsql set search_path = hub, pg_catalog as $$
declare v hub.tasks%rowtype; v_from text;
begin
  select * into v from hub.tasks where id=p_id for update; v_from:=v.status;
  if not found then raise exception 'task % not found', p_id using errcode='P0002'; end if;
  if p_expected_version is not null and v.version<>p_expected_version then
    raise exception 'version conflict: expected %, actual %', p_expected_version, v.version
      using errcode='40001'; end if;
  if not hub.is_legal_task_transition(v.status, p_to, v.attempts) then
    raise exception 'illegal task transition % -> % (attempts %)', v.status, p_to, v.attempts
      using errcode='23514'; end if;
  if v.review_needed and p_to in ('ready','running') then
    raise exception 'review_needed task cannot go % before review', p_to using errcode='23514'; end if;
  if p_to='blocked' and coalesce(p_blocked_reason,'') not in ('待授权','待审批','待确认','待手工') then
    raise exception 'blocked_reason required (待授权/待审批/待确认/待手工)' using errcode='23514'; end if;
  perform set_config('hub.allow_status_change','1',true);
  update hub.tasks set status=p_to,
    blocked_reason=case when p_to='blocked' then p_blocked_reason else null end,
    version=version+1, updated_at=now() where id=p_id returning * into v;
  perform set_config('hub.allow_status_change','0',true);  -- 复位：同事务后续直改 status 仍被拦
  insert into hub.task_events(task_id,from_status,to_status,actor,note)
  values (p_id, v_from, p_to, coalesce(p_actor,'system'), coalesce(p_note,''));
  return to_jsonb(v);
end $$;

-- 8) 原子领单：ready→running 条件更新，并发只有一个成功；attempts+1，超 3 次拒绝（转人工）。
create or replace function hub.claim_task(p_id bigint, p_claimed_by text)
returns jsonb language plpgsql set search_path = hub, pg_catalog as $$
declare v hub.tasks%rowtype;
begin
  perform set_config('hub.allow_status_change','1',true);
  update hub.tasks set status='running', claimed_by=p_claimed_by, claimed_at=now(),
    attempts=attempts+1, version=version+1, updated_at=now()
   where id=p_id and status='ready' and attempts<3 and not review_needed returning * into v;
  perform set_config('hub.allow_status_change','0',true);  -- 复位（perform 会改写 FOUND，故下面判 v.id）
  if v.id is null then return null; end if;  -- 已被领/状态不对/重试耗尽，调用方据此处理
  insert into hub.task_events(task_id,from_status,to_status,actor,note)
  values (p_id,'ready','running',coalesce(p_claimed_by,'system'),'claim');
  return to_jsonb(v);
end $$;

-- 8b) 直接改 status 拦截：新任务只能以 draft 入库；status 变更只许 transition_task/claim_task
--     （函数内 set_config hub.allow_status_change=1，事务级），绕过函数直改一律拒绝。
create or replace function hub.tasks_status_guard() returns trigger
language plpgsql set search_path = hub, pg_catalog as $$
begin
  if tg_op='INSERT' then
    if new.status<>'draft' then
      raise exception 'new task must start as draft, got %', new.status using errcode='23514'; end if;
    return new;
  end if;
  if new.status is distinct from old.status
     and coalesce(current_setting('hub.allow_status_change',true),'')<>'1' then
    raise exception 'direct status change % -> % forbidden, use transition_task/claim_task',
      old.status, new.status using errcode='23514';
  end if;
  if new.review_needed and new.status in ('ready','running') and old.status='draft' then
    raise exception 'review_needed task cannot leave draft to %', new.status using errcode='23514';
  end if;
  return new;
end $$;
drop trigger if exists trg_hub_tasks_status on hub.tasks;
create trigger trg_hub_tasks_status before insert or update of status on hub.tasks
  for each row execute function hub.tasks_status_guard();

-- 8c) 草稿编辑与复核通过：待复核任务的解除入口（模型没配好生成的任务不永久卡住）。
--     edit 仅 draft 可改 goal/prerequisites/steps/risks/skip_if/artifacts/resume_step，
--     steps 过触发器校验（敏感 C / A 白名单类型）；不许改 status/deadline_at/review_needed。
--     approve 仅 draft+review_needed：复核通过清 review_needed 与 validation_errors，留事件账，
--     之后才可 transition 到 ready。两者乐观锁 version。
create or replace function hub.update_task_draft(p_id bigint, p_patch jsonb,
  p_expected_version int default null)
returns jsonb language plpgsql set search_path = hub, pg_catalog as $$
declare v hub.tasks%rowtype;
begin
  select * into v from hub.tasks where id=p_id for update;
  if v.id is null then raise exception 'task % not found', p_id using errcode='P0002'; end if;
  if v.status<>'draft' then
    raise exception 'only draft task can be edited, got %', v.status using errcode='23514'; end if;
  if p_expected_version is not null and v.version<>p_expected_version then
    raise exception 'version conflict: expected %, actual %', p_expected_version, v.version
      using errcode='40001'; end if;
  update hub.tasks set
    goal=coalesce(nullif(btrim(p_patch->>'goal'),''), goal),
    prerequisites=coalesce(p_patch->'prerequisites', prerequisites),
    steps=coalesce(p_patch->'steps', steps),
    risks=coalesce(p_patch->>'risks', risks),
    skip_if=coalesce(p_patch->>'skip_if', skip_if),
    artifacts=coalesce(p_patch->'artifacts', artifacts),
    resume_step=coalesce((p_patch->>'resume_step')::int, resume_step),
    version=version+1, updated_at=now()
   where id=p_id returning * into v;
  return to_jsonb(v);
end $$;
create or replace function hub.approve_task_review(p_id bigint,
  p_actor text default 'owner', p_note text default '')
returns jsonb language plpgsql set search_path = hub, pg_catalog as $$
declare v hub.tasks%rowtype;
begin
  select * into v from hub.tasks where id=p_id for update;
  if v.id is null then raise exception 'task % not found', p_id using errcode='P0002'; end if;
  if v.status<>'draft' or not v.review_needed then
    raise exception 'only draft review_needed task can be approved (status %, review_needed %)',
      v.status, v.review_needed using errcode='23514'; end if;
  perform hub.validate_task_steps(v.steps);
  update hub.tasks set review_needed=false, validation_errors='[]'::jsonb,
    version=version+1, updated_at=now() where id=p_id returning * into v;
  insert into hub.task_events(task_id,from_status,to_status,actor,note)
  values (p_id,'draft','draft',coalesce(p_actor,'owner'),
          'review_approved' || case when coalesce(p_note,'')='' then '' else ': '||p_note end);
  return to_jsonb(v);
end $$;

-- 9) 只服务端：新表 RLS 无 policy，anon/authenticated 全 revoke，service_role 全权。
alter table hub.tasks enable row level security;
alter table hub.task_events enable row level security;
revoke all on all tables in schema hub from public, anon, authenticated;
revoke all on all sequences in schema hub from public, anon, authenticated;
revoke all on function hub.review_item(bigint,text,bigint,text,boolean) from public, anon, authenticated;
revoke all on function hub.transition_task(bigint,text,text,text,text,int) from public, anon, authenticated;
revoke all on function hub.claim_task(bigint,text) from public, anon, authenticated;
revoke all on function hub.validate_task_steps(jsonb) from public, anon, authenticated;
revoke all on function hub.is_legal_task_transition(text,text,int) from public, anon, authenticated;
revoke all on function hub.update_task_draft(bigint,jsonb,int) from public, anon, authenticated;
revoke all on function hub.approve_task_review(bigint,text,text) from public, anon, authenticated;
grant usage on schema hub to service_role;
grant select, insert, update, delete on all tables in schema hub to service_role;
grant usage, select on all sequences in schema hub to service_role;
grant execute on function hub.review_item(bigint,text,bigint,text,boolean) to service_role;
grant execute on function hub.transition_task(bigint,text,text,text,text,int) to service_role;
grant execute on function hub.claim_task(bigint,text) to service_role;
grant execute on function hub.validate_task_steps(jsonb) to service_role;
grant execute on function hub.is_legal_task_transition(text,text,int) to service_role;
grant execute on function hub.update_task_draft(bigint,jsonb,int) to service_role;
grant execute on function hub.approve_task_review(bigint,text,text) to service_role;
grant execute on function hub.refresh_item_statuses(timestamptz) to service_role;
grant execute on function hub.apply_ingest(jsonb) to service_role;

