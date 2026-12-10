CREATE INDEX IF NOT EXISTS orders_org_date_id_idx
  ON public.orders (org_id, order_date DESC, order_id DESC);

CREATE INDEX IF NOT EXISTS customers_org_name_idx
  ON public.customers (org_id, lower(name));
