-- T45-fix: allow case-sensitive Solana base58 mint in
-- events.contract_address and event_keys chain_contract key.
-- 0001 constraints ck_events_contract_lower and
-- ck_event_keys_strong_normalized required lower-case values,
-- which reject real Solana mints (base58 is case-sensitive;
-- lowercasing destroys the address). Supervisor applied the same
-- two-constraint change in the real DB 2026-12-27 (events write
-- ok id=125, then event_keys POST 400 code 23514 exposed the
-- second constraint); this file aligns repo with real DB state.
-- Muse does not run DDL. Idempotent / re-runnable: drops by
-- definition lookup, rebuilds under the original constraint
-- names. Does not modify 0001.
set search_path = alpha_radar, pg_catalog;

-- Drop existing lower-case check constraints on events
-- (contract_address) and event_keys (key_value), looked up by
-- definition rather than assumed name. Also drops the interim
-- ck_events_contract_case from the first T45-fix draft if present.
do $$
declare
  r record;
begin
  for r in
    select t.relname as tbl, c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'alpha_radar'
      and c.contype = 'c'
      and (
        (t.relname = 'events'
          and pg_get_constraintdef(c.oid) ilike '%contract_address%'
          and pg_get_constraintdef(c.oid) ilike '%lower%')
        or (t.relname = 'event_keys'
          and pg_get_constraintdef(c.oid) ilike '%key_value%'
          and pg_get_constraintdef(c.oid) ilike '%lower%')
      )
  loop
    execute format('alter table alpha_radar.%I drop constraint %I',
      r.tbl, r.conname);
  end loop;
end $$;

-- events: null allowed; lower-case allowed; chain='solana' with
-- base58 pubkey allowed (case preserved). Existing EVM lowercase
-- and null rows already satisfy this.
alter table alpha_radar.events
  add constraint ck_events_contract_lower check (
    contract_address is null
    or contract_address = lower(contract_address)
    or (chain = 'solana'
        and contract_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$')
  );

-- event_keys: name_only exempt; lower-case strong keys allowed;
-- chain_contract solana:<base58> allowed (case preserved).
alter table alpha_radar.event_keys
  add constraint ck_event_keys_strong_normalized check (
    key_type = 'name_only'
    or key_value = lower(key_value)
    or (key_type = 'chain_contract'
        and key_value ~ '^solana:[1-9A-HJ-NP-Za-km-z]{32,44}$')
  );
