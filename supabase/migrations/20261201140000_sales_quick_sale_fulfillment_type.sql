-- Registra a modalidade de atendimento nas vendas rápidas.
-- Valores válidos: retirada (pickup) e entrega (delivery).

BEGIN;

ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS fulfillment_type text NOT NULL DEFAULT 'pickup';

ALTER TABLE public.sales
  DROP CONSTRAINT IF EXISTS chk_sales_fulfillment_type;

ALTER TABLE public.sales
  ADD CONSTRAINT chk_sales_fulfillment_type
  CHECK (fulfillment_type IN ('pickup', 'delivery'));

COMMENT ON COLUMN public.sales.fulfillment_type IS
  'Modalidade da venda rápida: retirada ou entrega.';

COMMIT;
