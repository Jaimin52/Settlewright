\set ON_ERROR_STOP on
\pset pager off
-- Run with psql as the deployment administrator in a dedicated Settlewright database.
BEGIN;
SET LOCAL lock_timeout = '15s';
SET LOCAL idle_in_transaction_session_timeout = '90s';
SELECT pg_advisory_xact_lock(8723174);
SET LOCAL search_path = pg_catalog, public;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rf_owner') THEN
    CREATE ROLE rf_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='rf_owner' AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole))
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rf_app' AND rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole)
    OR pg_has_role('rf_app','rf_owner','MEMBER') THEN
    RAISE EXCEPTION 'Expected isolated rf_app and rf_owner roles';
  END IF;
  IF (SELECT datdba FROM pg_database WHERE datname=current_database())='rf_app'::regrole THEN
    RAISE EXCEPTION 'The runtime role must not own the database';
  END IF;
END $$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC,rf_app;
ALTER SCHEMA public OWNER TO rf_owner;
GRANT USAGE ON SCHEMA public TO rf_app;

-- Upgrade only the application tables, without changing other databases or shared objects.
SET LOCAL rf.tables = '{users,sessions,verified_emails,auth_mail,second_factors,google_accounts,login_checks,auth_limits,organizations,members,invoices,tokens,invite_mail,batches,payments,journal,requests,messages,audit,recon_runs,recon_checks,notification_reads,deliveries,reviews}';
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY current_setting('rf.tables')::text[] LOOP
    IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename=t AND tableowner='rf_app') THEN
      EXECUTE format('ALTER TABLE public.%I OWNER TO rf_owner',t);
    END IF;
  END LOOP;
  IF to_regprocedure('public.prevent_change()') IS NOT NULL THEN
    ALTER FUNCTION public.prevent_change() OWNER TO rf_owner;
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS rf_admin AUTHORIZATION rf_owner;
REVOKE ALL ON SCHEMA rf_admin FROM PUBLIC,rf_app;
SET LOCAL ROLE rf_owner;
CREATE TABLE IF NOT EXISTS rf_admin.versions (
 version integer PRIMARY KEY, description text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
);
DO $$
BEGIN
 IF EXISTS (SELECT FROM rf_admin.versions WHERE version>2) THEN
   RAISE EXCEPTION 'A newer release owns this database. Use its rollback procedure first.';
 END IF;
END $$;
SET LOCAL search_path = public;
\ir ../backend/schema.sql
CREATE OR REPLACE FUNCTION public.prevent_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'immutable record';
END;
$$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY current_setting('rf.tables')::text[] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,rf_app',t);
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO rf_app',t);
    IF t IN ('journal','messages','audit') THEN
      EXECUTE format('CREATE OR REPLACE TRIGGER protect_row BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.prevent_change()',t);
      EXECUTE format('CREATE OR REPLACE TRIGGER protect_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_change()',t);
    ELSE
      EXECUTE format('GRANT UPDATE, DELETE ON public.%I TO rf_app',t);
    END IF;
  END LOOP;
END $$;
INSERT INTO rf_admin.versions(version,description) VALUES(1,'Portal baseline and ownership guards') ON CONFLICT DO NOTHING;
SELECT NOT EXISTS (SELECT FROM rf_admin.versions WHERE version=2) AS apply_v2 \gset
\if :apply_v2
\ir migrations/002.sql
\endif
COMMIT;
