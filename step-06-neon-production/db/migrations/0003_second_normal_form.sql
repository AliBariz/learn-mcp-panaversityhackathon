CREATE TABLE staging.sales_orders (
  org_id text NOT NULL,
  order_id text NOT NULL,
  order_date date NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  PRIMARY KEY (org_id, order_id)
);

INSERT INTO staging.sales_orders (
  org_id,
  order_id,
  order_date,
  customer_name,
  customer_email,
  customer_city
)
SELECT DISTINCT
  org_id,
  order_id,
  order_date,
  customer_name,
  customer_email,
  customer_city
FROM staging.sales_1nf
ORDER BY org_id, order_id;

CREATE TABLE staging.sales_order_lines (
  org_id text NOT NULL,
  order_id text NOT NULL,
  line_no integer NOT NULL,
  product_name text NOT NULL,
  category text NOT NULL,
  quantity integer NOT NULL,
  unit_price numeric(10, 2) NOT NULL,
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id)
    REFERENCES staging.sales_orders (org_id, order_id),
  CHECK (quantity > 0),
  CHECK (unit_price >= 0)
);

INSERT INTO staging.sales_order_lines (
  org_id,
  order_id,
  line_no,
  product_name,
  category,
  quantity,
  unit_price
)
SELECT
  org_id,
  order_id,
  line_no,
  product_name,
  category,
  quantity,
  unit_price
FROM staging.sales_1nf
ORDER BY org_id, order_id, line_no;

DROP TABLE staging.sales_1nf;
