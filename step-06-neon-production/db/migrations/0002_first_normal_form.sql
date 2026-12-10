CREATE TABLE staging.sales_1nf (
  org_id text NOT NULL,
  order_id text NOT NULL,
  line_no integer NOT NULL,
  order_date date NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  product_name text NOT NULL,
  category text NOT NULL,
  quantity integer NOT NULL,
  unit_price numeric(10, 2) NOT NULL,
  line_total numeric(12, 2) NOT NULL,
  PRIMARY KEY (org_id, order_id, line_no),
  CHECK (quantity > 0),
  CHECK (unit_price >= 0),
  CHECK (line_total = quantity * unit_price)
);

WITH product_prices AS (
  SELECT org_id, product_name, max(unit_price) AS unit_price
  FROM staging.flat_sales
  WHERE strpos(product_name, ',') = 0
  GROUP BY org_id, product_name
),
exploded AS (
  SELECT
    f.org_id,
    f.order_id,
    f.order_date,
    f.customer_name,
    f.customer_email,
    f.customer_city,
    btrim(p.product_name) AS product_name,
    btrim((string_to_array(f.category, ','))[(p.ord)::int]) AS category,
    f.quantity,
    coalesce(pp.unit_price, f.unit_price) AS unit_price
  FROM staging.flat_sales AS f
  CROSS JOIN LATERAL unnest(string_to_array(f.product_name, ','))
    WITH ORDINALITY AS p(product_name, ord)
  LEFT JOIN product_prices AS pp
    ON pp.org_id = f.org_id
    AND pp.product_name = btrim(p.product_name)
),
numbered AS (
  SELECT
    org_id,
    order_id,
    order_date,
    customer_name,
    customer_email,
    customer_city,
    product_name,
    category,
    quantity,
    unit_price,
    row_number() OVER (
      PARTITION BY org_id, order_id
      ORDER BY product_name
    )::int AS line_no
  FROM exploded
)
INSERT INTO staging.sales_1nf (
  org_id,
  order_id,
  line_no,
  order_date,
  customer_name,
  customer_email,
  customer_city,
  product_name,
  category,
  quantity,
  unit_price,
  line_total
)
SELECT
  org_id,
  order_id,
  line_no,
  order_date,
  customer_name,
  customer_email,
  customer_city,
  product_name,
  category,
  quantity,
  unit_price,
  quantity * unit_price
FROM numbered
ORDER BY org_id, order_id, line_no;
