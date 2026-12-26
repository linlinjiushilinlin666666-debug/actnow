-- 信息调度层 S1 修复迁移 0002：hub.apply_ingest 去临时表（2026-12-26 线上 hub-ingest 502）
-- 根因：0001 版 apply_ingest 用临时表 hub_ingest_refs 并执行无 WHERE 的 DELETE 清空，
--       被数据库 pg_safeupdate 拒绝（DELETE requires a WHERE clause，pgCode 21000），
--       经 PostgREST/service_role 调用即 502；SQL Editor 身份未触发，故 0001 测试当时通过。
-- 修复：client_ref -> item_id 映射改函数内 jsonb 局部变量，不建临时表、不做 DELETE，
--       顺带消除连接池复用时临时表残留风险。函数其余逻辑与 0001 完全一致。
-- 执行（真实库已跑过 0001 时）：站长在 Supabase SQL Editor 整段跑本文件即可（幂等，可重跑）；
--       新库跑 0001 后再跑本文件，或直接用已同步修复的 0001 均可。
-- 配套测试：hub/db/tests/0001_hub_tests.sql（新增 PASS 5 断言函数定义无临时表 DELETE）。

set search_path = hub, pg_catalog;

create or replace function hub.apply_ingest(p_payload jsonb)
returns jsonb
language plpgsql
set search_path = hub, pg_catalog
as $$
declare
  v_now timestamptz := coalesce((p_payload->>'now')::timestamptz, now());
  v_row jsonb; v_id bigint; v_dup bigint;
  v_inserted int := 0; v_updated int := 0; v_runs int := 0;
  v_refs jsonb := '{}'::jsonb;  -- client_ref -> item_id（同批 duplicate_of_ref 解析；不用临时表，避免无 WHERE 的 DELETE 被 pg_safeupdate 拒绝 pgCode 21000）
  v_refresh jsonb;
begin
  for v_row in select * from jsonb_array_elements(coalesce(p_payload->'inserts', '[]'::jsonb))
  loop
    v_dup := nullif(v_row->>'duplicate_of', '')::bigint;
    if v_dup is null and coalesce(v_row->>'duplicate_of_ref', '') <> '' then
      v_dup := nullif(v_refs->>(v_row->>'duplicate_of_ref'), '')::bigint;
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
        v_refs := v_refs || jsonb_build_object(v_row->>'client_ref', v_id);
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

revoke all on function hub.apply_ingest(jsonb) from public, anon, authenticated;
grant execute on function hub.apply_ingest(jsonb) to service_role;
