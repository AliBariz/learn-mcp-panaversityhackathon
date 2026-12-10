# Step 05 notes: normalizing Stockroom's sales data

## Starting point

`staging.flat_sales` holds one row per order line, but it repeats the customer and product details on every row. The demo company has 124 flat rows: 64 orders, 6 customers and 6 products, with a total of 248,150.00 in sales.

Three rows contain more than one product in a single cell:

- `ORD-2025-0062`: Basmati Rice 5kg, Sunflower Oil 5L
- `ORD-2025-0063`: Chakki Atta 10kg, White Sugar 1kg
- `ORD-2025-0064`: Red Lentils 1kg, Green Tea 200g

## First normal form (1NF)

**Rule:** every column holds one atomic value, and there are no repeating groups.

**What breaks it:** `product_name` and `category` contain comma-separated lists. On those three rows, `unit_price` and `line_total` are also combined amounts for the whole list rather than a value for one product.

**Fix:** `0002_first_normal_form.sql` creates `staging.sales_1nf` with primary key `(org_id, order_id, line_no)`. It splits each product list into one row per product, assigns `line_no` within the order, looks up each product's price from the single-product rows, and recalculates `line_total = quantity * unit_price`.

The result is 127 order lines. The total revenue stays 248,150.00 because the split lines add back to the original combined amounts.

Customer details, order dates and product details are still repeated across rows, so the table is in 1NF but not yet in 2NF.

## Second normal form (2NF)

**Rule:** the table is in 1NF and every non-key column depends on the whole primary key, not just part of it.

**What breaks it:** `staging.sales_1nf` has the composite key `(org_id, order_id, line_no)`. The columns `order_date`, `customer_name`, `customer_email` and `customer_city` depend only on `(org_id, order_id)`. They do not depend on `line_no`, so they are partially dependent on the key.

**Fix:** `0003_second_normal_form.sql` moves those columns into `staging.sales_orders`, keyed by `(org_id, order_id)`. It keeps the product, quantity and price columns in `staging.sales_order_lines`, keyed by `(org_id, order_id, line_no)`, with a foreign key back to the order. It then drops `staging.sales_1nf`.

Customer details are still repeated once per order, and `category` still depends on the product rather than the order line, so the design is in 2NF but not yet in 3NF.

## Third normal form (3NF)

**Rule:** the table is in 2NF and no non-key column depends on another non-key column.

**What breaks it:** in `staging.sales_orders`, `customer_name`, `customer_email` and `customer_city` describe the customer, not the order. They depend on the customer identity rather than directly on `(org_id, order_id)`. In `staging.sales_order_lines`, `category` describes the product, not the order line, so it depends on `product_name` rather than on `(org_id, order_id, line_no)`.

**Fix:** `0004_third_normal_form.sql` creates the final tables:

- `customers` for the customer and their city
- `categories` for product categories
- `products` for the product catalog and current list price
- `orders` for the order header and its customer
- `order_items` for the products on each order

Every table carries `org_id`. Every primary key and foreign key includes it, so one company's row cannot point at another company's row. For example, `orders` uses `(org_id, order_id)` and `order_items` uses `(org_id, order_id, line_no)`.

The migration assigns readable IDs such as `CUST-001`, `CAT-001` and `PROD-001`. It adds `NOT NULL`, `CHECK` and `UNIQUE` constraints, including:

- `UNIQUE (org_id, email)` on customers
- `UNIQUE (org_id, name)` on categories and products
- `CHECK (quantity > 0)` on order items
- `CHECK (unit_price >= 0)` on products and order items

`order_items.unit_price` is kept on purpose. It records the price the customer actually paid on that order, which may differ from the product's current list price in `products.unit_price`. Copying the current price into historical order items would rewrite history when prices change.

After normalization the demo company has 6 customers, 6 categories, 6 products, 64 orders and 127 order items. The normalized revenue is still 248,150.00, matching `staging.flat_sales`. `staging.flat_sales` is deliberately kept so the later `compare_designs` tool can compare the flat and normalized designs.

## Seeding another company

The demo data belongs to `demo-company`. To copy it into the signed-in company, first find that company's id in the step-05 D1 auth database:

```text
npx wrangler d1 execute learn-mcp-step-05-auth --remote --command "SELECT id, name FROM organization;"
```

Then run:

```text
npm run db:seed -- --org-id <company-id>
```

The script copies customers, categories, products, orders and order items in dependency order, plus the `staging.flat_sales` rows that `compare_designs` reads, and is safe to run again: existing rows are skipped. You can also put `SEED_ORG_ID=<company-id>` in `.dev.vars` and run `npm run db:seed` without the argument.

## ER diagram

```mermaid
erDiagram
  CUSTOMERS ||--o{ ORDERS : places
  CATEGORIES ||--o{ PRODUCTS : groups
  ORDERS ||--|{ ORDER_ITEMS : contains
  PRODUCTS ||--o{ ORDER_ITEMS : appears_on

  CUSTOMERS {
    text org_id PK
    text customer_id PK
    text name
    text email UK
    text city
  }

  CATEGORIES {
    text org_id PK
    text category_id PK
    text name UK
  }

  PRODUCTS {
    text org_id PK
    text product_id PK
    text category_id FK
    text name UK
    numeric unit_price
  }

  ORDERS {
    text org_id PK
    text order_id PK
    text customer_id FK
    date order_date
  }

  ORDER_ITEMS {
    text org_id PK
    text order_id PK
    integer line_no PK
    text product_id FK
    integer quantity
    numeric unit_price
  }
```
# Practice
1.C
2.A
3.D
4.B
5.A
6.C
7.C
8.B
9.A
10.C