\set ON_ERROR_STOP on
\pset pager off
BEGIN;
SET LOCAL lock_timeout='15s';
SELECT pg_advisory_xact_lock(8723174);
SET LOCAL ROLE rf_owner;
DO $$
BEGIN
  IF (SELECT max(version) FROM rf_admin.versions) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'Rollback requires version 2';
  END IF;
END $$;
DROP INDEX public.rf_ledger_page,public.rf_payments_page,public.rf_pending_page,public.rf_member_lookup,public.rf_audit_page,public.rf_payments_capture,public.rf_case_page;
DELETE FROM rf_admin.versions WHERE version=2;
COMMIT;
