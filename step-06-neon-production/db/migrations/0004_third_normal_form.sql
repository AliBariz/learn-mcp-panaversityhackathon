CREATE TABLE public.customers (
  org_id text NOT NULL,
  customer_id text NOT NULL,
  name text NOT NULL,
  email text NOT NULL,
  city text NOT NULL,
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email),
  CHECK (length(btrim(name)) > 0),
  CHECK (length(btrim(email)) > 0)
);

CREATE TABLE public.categories (
  org_id text NOT NULL,
  category_id text NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name),
  CHECK (length(btrim(name)) > 0)
);

CREATE TABLE public.products (
  org_id text NOT NULL,
  product_id text NOT NULL,
  category_id text NOT NULL,
  name text NOT NULL,
  unit_price numeric(10, 2) NOT NULL,
  PRIMARY KEY (org_id, product_id),
  UNIQUE (org_id, name),
  FOREIGN KEY (org_id, category_id)
    REFERENCES public.categories (org_id, category_id),
  CHECK (length(btrim(name)) > 0),
  CHECK (unit_price >= 0)
);

CREATE TABLE public.orders (
  org_id text NOT NULL,
  order_id text NOT NULL,
  customer_id text NOT NULL,
  order_date date NOT NULL,
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id)
    REFERENCES public.customers (org_id, customer_id)
);

CREATE TABLE public.order_items (
  org_id text NOT NULL,
  order_id text NOT NULL,
  line_no integer NOT NULL,
  product_id text NOT NULL,
  quantity integer NOT NULL,
  unit_price numeric(10, 2) NOT NULL,
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id)
    REFERENCES public.orders (org_id, order_id),
  FOREIGN KEY (org_id, product_id)
    REFERENCES public.products (org_id, product_id),
  CHECK (line_no > 0),
  CHECK (quantity > 0),
  CHECK (unit_price >= 0)
);

INSERT INTO public.customers (org_id, customer_id, name, email, city)
SELECT
  org_id,
  'CUST-' || lpad(
    row_number() OVER (PARTITION BY org_id ORDER BY customer_email)::text,
    3,
    '0'
  ),
  customer_name,
  customer_email,
  customer_city
FROM (
  SELECT DISTINCT
    org_id,
    customer_email,
    customer_name,
    customer_city
  FROM staging.sales_orders
) AS source_customers
ORDER BY org_id, customer_email;

INSERT INTO public.categories (org_id, category_id, name)
SELECT
  org_id,
  'CAT-' || lpad(
    row_number() OVER (PARTITION BY org_id ORDER BY category)::text,
    3,
    '0'
  ),
  category
FROM (
  SELECT DISTINCT org_id, category
  FROM staging.sales_order_lines
) AS source_categories
ORDER BY org_id, category;

WITH product_catalog AS (
  SELECT DISTINCT ON (org_id, product_name)
    org_id,
    product_name,
    category,
    unit_price
  FROM staging.sales_order_lines
  ORDER BY org_id, product_name, unit_price DESC, category
),
numbered_products AS (
  SELECT
    org_id,
    product_name,
    category,
    unit_price,
    'PROD-' || lpad(
      row_number() OVER (PARTITION BY org_id ORDER BY product_name)::text,
      3,
      '0'
    ) AS product_id
  FROM product_catalog
)
INSERT INTO public.products (
  org_id,
  product_id,
  category_id,
  name,
  unit_price
)
SELECT
  p.org_id,
  p.product_id,
  c.category_id,
  p.product_name,
  p.unit_price
FROM numbered_products AS p
JOIN public.categories AS c
  ON c.org_id = p.org_id
  AND c.name = p.category
ORDER BY p.org_id, p.product_name;

INSERT INTO public.orders (org_id, order_id, customer_id, order_date)
SELECT
  o.org_id,
  o.order_id,
  c.customer_id,
  o.order_date
FROM staging.sales_orders AS o
JOIN public.customers AS c
  ON c.org_id = o.org_id
  AND c.email = o.customer_email
ORDER BY o.org_id, o.order_id;

INSERT INTO public.order_items (
  org_id,
  order_id,
  line_no,
  product_id,
  quantity,
  unit_price
)
SELECT
  l.org_id,
  l.order_id,
  l.line_no,
  p.product_id,
  l.quantity,
  l.unit_price
FROM staging.sales_order_lines AS l
JOIN public.products AS p
  ON p.org_id = l.org_id
  AND p.name = l.product_name
ORDER BY l.org_id, l.order_id, l.line_no;

CREATE INDEX orders_customer_idx
  ON public.orders (org_id, customer_id);

CREATE INDEX products_category_idx
  ON public.products (org_id, category_id);

CREATE INDEX order_items_order_idx
  ON public.order_items (org_id, order_id);

CREATE INDEX order_items_product_idx
  ON public.order_items (org_id, product_id);

DROP TABLE staging.sales_order_lines;
DROP TABLE staging.sales_orders;
