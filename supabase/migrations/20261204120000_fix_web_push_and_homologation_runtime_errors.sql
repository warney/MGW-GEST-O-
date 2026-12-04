-- Repair Web Push upsert conflict target and homologation JSON validation.
-- Additive/safe: no tenant, product, order, stock, or subscription rows are modified.

BEGIN;

-- The previous partial unique index could not be inferred by PostgREST's
-- ON CONFLICT (order_id, event_type) target. A full unique index supports
-- that target while PostgreSQL still permits multiple NULL order_id rows.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.order_push_delivery_logs
    WHERE order_id IS NOT NULL
    GROUP BY order_id, event_type
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate Web Push delivery log keys exist; refusing to replace the unique index.';
  END IF;
END;
$$;

DROP INDEX IF EXISTS public.order_push_delivery_logs_order_event_uidx;
CREATE UNIQUE INDEX order_push_delivery_logs_order_event_uidx
  ON public.order_push_delivery_logs (order_id, event_type);

-- Repair the deployed function without copying/replacing its full body.
-- The exact source expression is checked to avoid silently changing an
-- unexpected function version.
DO $$
DECLARE
  v_definition text;
  v_old text := $old$OR coalesce(btrim(items), '') = ''$old$;
  v_new text := $new$OR CASE WHEN jsonb_typeof(items) = 'array' THEN jsonb_array_length(items) = 0 ELSE true END$new$;
BEGIN
  SELECT pg_get_functiondef('public._evaluate_store_implementation_homologation(uuid)'::regprocedure)
  INTO v_definition;

  IF position(v_old IN v_definition) > 0 THEN
    v_definition := replace(v_definition, v_old, v_new);
    EXECUTE v_definition;
  ELSIF position(v_new IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Unexpected _evaluate_store_implementation_homologation definition; manual review required.';
  END IF;
END;
$$;

COMMIT;
