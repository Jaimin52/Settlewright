CREATE INDEX IF NOT EXISTS rf_ledger_page ON public.journal(org,created DESC,id DESC);
CREATE INDEX IF NOT EXISTS rf_payments_page ON public.payments(org,created DESC,id DESC);
CREATE INDEX IF NOT EXISTS rf_pending_page ON public.payments(org,created DESC,id DESC) WHERE reference IS NULL;
CREATE INDEX IF NOT EXISTS rf_member_lookup ON public.members(person,access_level,org);
CREATE INDEX IF NOT EXISTS rf_audit_page ON public.audit(org,created DESC,id DESC);
CREATE INDEX IF NOT EXISTS rf_payments_capture ON public.payments(org,created DESC) INCLUDE(amount) WHERE kind='capture';
CREATE INDEX IF NOT EXISTS rf_case_page ON public.requests(org,created DESC,id DESC);
INSERT INTO rf_admin.versions(version,description) VALUES(2,'Paged finance queries');
