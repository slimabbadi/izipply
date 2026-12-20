-- Creates or updates jobfill_ro, the read-only role used by deploy/pi-query.sh.
-- Run as jobfill (the role that runs migrations):
--   docker compose -f docker-compose.prod.yml exec -T db \
--     psql -U jobfill -d jobfill -v ON_ERROR_STOP=1 < deploy/pi-readonly-role.sql
--
-- The role has no password. It connects only over the container's local Unix socket,
-- where the postgres:17-alpine image's initdb pg_hba.conf has `local all all trust`
-- (verified on postgres:17-alpine: local socket auth needs no password for a new role).
-- If a future image or custom pg_hba.conf changes local auth, add a password to the role
-- and pass it through PGPASSWORD when running deploy/pi-query.sh.
--
-- Secret columns are excluded with column-level SELECT grants on their four tables:
--   gmail_account.refresh_token
--   device_tokens.hash
--   pairing_codes.hash
--   calendar_feeds.hash
-- All other tables get table-level SELECT. If one of these tables gains a new column,
-- add its name to the column grant below; a new secret-bearing table must be added to
-- this list too (ALTER DEFAULT PRIVILEGES would otherwise expose its columns).

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'jobfill_ro') THEN
    CREATE ROLE jobfill_ro;
  END IF;
END
$$;

ALTER ROLE jobfill_ro WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
  NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 4;
ALTER ROLE jobfill_ro SET app.user_id = '00000000-0000-0000-0000-000000000000';
ALTER ROLE jobfill_ro SET default_transaction_read_only = on;
ALTER ROLE jobfill_ro SET statement_timeout = '15s';

REVOKE ALL ON DATABASE jobfill FROM jobfill_ro;
GRANT CONNECT ON DATABASE jobfill TO jobfill_ro;

REVOKE ALL ON SCHEMA public FROM jobfill_ro;
GRANT USAGE ON SCHEMA public TO jobfill_ro;
REVOKE ALL ON SCHEMA drizzle FROM jobfill_ro;
GRANT USAGE ON SCHEMA drizzle TO jobfill_ro;

-- Read every table, including the drizzle migration bookkeeping.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM jobfill_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO jobfill_ro;
REVOKE ALL ON ALL TABLES IN SCHEMA drizzle FROM jobfill_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA drizzle TO jobfill_ro;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM jobfill_ro;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA drizzle FROM jobfill_ro;

-- Tables created by later jobfill migrations are readable too.
ALTER DEFAULT PRIVILEGES FOR ROLE jobfill IN SCHEMA public GRANT SELECT ON TABLES TO jobfill_ro;
ALTER DEFAULT PRIVILEGES FOR ROLE jobfill IN SCHEMA drizzle GRANT SELECT ON TABLES TO jobfill_ro;

-- Replace table-level SELECT with safe column lists on the tables that hold secrets.
REVOKE SELECT ON TABLE
  public.gmail_account,
  public.device_tokens,
  public.pairing_codes,
  public.calendar_feeds
FROM jobfill_ro;

GRANT SELECT (
  id, email, listed_until, searched_from, last_run_at, last_success_at,
  paused_until, history_id, watch_expires_at, problem, needs_reauth
) ON public.gmail_account TO jobfill_ro;

GRANT SELECT (
  id, name, scope, created_at, last_used_at
) ON public.device_tokens TO jobfill_ro;

GRANT SELECT (
  id, device_name, attempts, expires_at, redeemed_at, token_id, created_at
) ON public.pairing_codes TO jobfill_ro;

GRANT SELECT (
  id, created_at, last_fetched_at
) ON public.calendar_feeds TO jobfill_ro;
