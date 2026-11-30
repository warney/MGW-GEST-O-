-- Restrict trigger-only SECURITY DEFINER helpers from direct API invocation.
-- PostgreSQL still invokes these functions through their attached triggers.
REVOKE ALL ON FUNCTION public.guard_mgw_menu_addon_tenant() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.validate_sale_customer_tenant() FROM PUBLIC, anon, authenticated, service_role;

-- These audit/deletion tables are accessed only through SECURITY DEFINER RPCs.
-- RLS remains enabled; remove unused direct Data API grants from client roles.
REVOKE ALL ON TABLE public.tenant_data_reset_logs FROM anon, authenticated;
REVOKE ALL ON TABLE public.tenant_deletion_requests FROM anon, authenticated;