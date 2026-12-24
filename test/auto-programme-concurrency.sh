#!/usr/bin/env bash
# PostgreSQL local disposable service only; real concurrent lock from legacy booking.
set -euo pipefail
test "${PGDATABASE:-}" = mock_auto_programme
test "${PGHOST:-}" = localhost
psql -v ON_ERROR_STOP=1 -c "begin;lock table public.aircraft_bookings in row exclusive mode;select pg_sleep(7);commit;" >/tmp/lat-auto-lock.log &
holder=$!; trap 'wait "$holder" || true' EXIT
for i in {1..30}; do
 count="$(psql -Atc "select count(*) from pg_locks where relation='public.aircraft_bookings'::regclass and mode='RowExclusiveLock' and granted")"
 [[ "$count" -gt 0 ]] && break
 sleep .2
done
[[ "$count" -gt 0 ]]
if psql -v ON_ERROR_STOP=1 -c "set role authenticated;select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);select public.lat_auto_confirm((now() at time zone 'UTC')::date+1,public.lat_auto_preview((now() at time zone 'UTC')::date+1),false);" >/tmp/lat-auto-concurrent.log 2>&1; then
 echo 'Concurrent booking table change was not blocked';exit 1
fi
grep -i 'could not obtain lock' /tmp/lat-auto-concurrent.log
wait "$holder";trap - EXIT
test "$(psql -Atc "select count(*) from public.lat_auto_days")" = 2
echo 'PASS isolated concurrent booking guard (auto programme)'
