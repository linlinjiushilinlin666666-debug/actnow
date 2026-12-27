-- T45-fix: allow case-sensitive Solana base58 mint in
-- events.contract_address. 0001 ck_events_contract_lower required
-- contract_address = lower(contract_address), which rejects real
-- Solana mints (base58 is case-sensitive; lowercasing destroys the
-- address). Supervisor applies via Supabase SQL Editor; Muse does
-- not run DDL. Idempotent / re-runnable. Does not modify 0001.
set search_path = alpha_radar, pg_catalog;

-- Drop existing contract_address lower-case check constraint(s) on
-- events, looked up by definition rather than assumed name.
do $$
declare
  r record;
begin
  for r in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'alpha_radar'
      and t.relname = 'events'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%contract_address%'
      and pg_get_constraintdef(c.oid) ilike '%lower%'
  loop
    execute format('alter table alpha_radar.events drop constraint %I',
      r.conname);
  end loop;
end $$;

-- New rule: null allowed; chain='solana' must be base58 pubkey
-- (case preserved); everything else (EVM etc.) stays lowercase.
-- Existing rows: EVM lowercase and nulls already satisfy this.
do $$
begin
  if not exists (
    select 1 from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'alpha_radar' and t.relname = 'events'
      and c.conname = 'ck_events_contract_case'
  ) then
    alter table alpha_radar.events
      add constraint ck_events_contract_case check (
        contract_address is null
        or (chain = 'solana'
            and contract_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$')
        or contract_address = lower(contract_address)
      );
  end if;
end $$;
