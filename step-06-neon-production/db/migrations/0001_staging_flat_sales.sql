CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE staging.flat_sales (
  order_id text NOT NULL,
  order_date date NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  product_name text NOT NULL,
  category text NOT NULL,
  quantity integer NOT NULL,
  unit_price numeric(10, 2) NOT NULL,
  line_total numeric(12, 2) NOT NULL,
  org_id text NOT NULL
);

WITH customers (customer_no, customer_name, customer_email, customer_city) AS (
  VALUES
    (1, 'Karachi Foods', 'orders@karachifoods.example', 'Karachi'),
    (2, 'Lahore Grocers', 'buy@lahoregrocers.example', 'Lahore'),
    (3, 'Islamabad Mart', 'team@islamabadmart.example', 'Islamabad'),
    (4, 'Multan Distributors', 'hello@multandist.example', 'Multan'),
    (5, 'Quetta Supply Co', 'info@quettasupply.example', 'Quetta')
),
products (product_no, product_name, category, unit_price) AS (
  VALUES
    (1, 'Basmati Rice 5kg', 'Grains', 1450.00),
    (2, 'Sunflower Oil 5L', 'Oils', 2200.00),
    (3, 'Chakki Atta 10kg', 'Flour', 1250.00),
    (4, 'White Sugar 1kg', 'Sugar', 180.00),
    (5, 'Green Tea 200g', 'Beverages', 650.00),
    (6, 'Red Lentils 1kg', 'Pulses', 320.00)
),
orders AS (
  SELECT
    order_no,
    'ORD-2025-' || lpad(order_no::text, 4, '0') AS order_id,
    DATE '2025-01-01' + ((order_no - 1) * 6) AS order_date,
    ((order_no - 1) % 5) + 1 AS customer_no
  FROM generate_series(1, 60) AS order_no
),
lines AS (
  SELECT
    o.order_id,
    o.order_date,
    c.customer_name,
    c.customer_email,
    c.customer_city,
    p.product_name,
    p.category,
    ((o.order_no + l.line_no) % 3) + 1 AS quantity,
    p.unit_price,
    (((o.order_no + l.line_no) % 3) + 1) * p.unit_price AS line_total,
    'demo-company'::text AS org_id
  FROM orders o
  JOIN customers c ON c.customer_no = o.customer_no
  CROSS JOIN generate_series(1, 2) AS l(line_no)
  JOIN products p ON p.product_no = ((o.order_no + l.line_no) % 6) + 1
)
INSERT INTO staging.flat_sales (
  order_id,
  order_date,
  customer_name,
  customer_email,
  customer_city,
  product_name,
  category,
  quantity,
  unit_price,
  line_total,
  org_id
)
SELECT
  order_id,
  order_date,
  customer_name,
  customer_email,
  customer_city,
  product_name,
  category,
  quantity,
  unit_price,
  line_total,
  org_id
FROM lines;

INSERT INTO staging.flat_sales (
  order_id,
  order_date,
  customer_name,
  customer_email,
  customer_city,
  product_name,
  category,
  quantity,
  unit_price,
  line_total,
  org_id
)
VALUES
  ('ORD-2025-0061', DATE '2025-12-20', 'Sana Traders', 'sana@sanatraders.example', 'Faisalabad', 'Green Tea 200g', 'Beverages', 2, 650.00, 1300.00, 'demo-company'),
  ('ORD-2025-0062', DATE '2025-11-05', 'Karachi Foods', 'orders@karachifoods.example', 'Karachi', 'Basmati Rice 5kg, Sunflower Oil 5L', 'Grains, Oils', 1, 3650.00, 3650.00, 'demo-company'),
  ('ORD-2025-0063', DATE '2025-11-18', 'Lahore Grocers', 'buy@lahoregrocers.example', 'Lahore', 'Chakki Atta 10kg, White Sugar 1kg', 'Flour, Sugar', 1, 1430.00, 1430.00, 'demo-company'),
  ('ORD-2025-0064', DATE '2025-12-02', 'Islamabad Mart', 'team@islamabadmart.example', 'Islamabad', 'Red Lentils 1kg, Green Tea 200g', 'Pulses, Beverages', 1, 970.00, 970.00, 'demo-company');
