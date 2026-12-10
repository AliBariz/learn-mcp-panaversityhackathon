import { forTenant, withDatabase, type DatabaseClient } from "./db";
import type { Identity } from "./identity";

export const businessQuestionNames = [
  "monthly_revenue",
  "revenue_by_category",
  "top_products",
  "units_sold_by_product",
  "best_customers",
  "top_customers_by_orders",
  "average_order_value",
  "orders_by_month",
  "revenue_by_city",
  "repeat_customers",
] as const;

export type BusinessQuestionName = (typeof businessQuestionNames)[number];

type BusinessQuestionDefinition = {
  title: string;
  valueLabel: string;
  description: string;
  normalizedSql: string;
  flatSql: string;
  summarySql?: string;
};

export const businessQuestions: Record<
  BusinessQuestionName,
  BusinessQuestionDefinition
> = {
  monthly_revenue: {
    title: "Monthly revenue",
    valueLabel: "revenue",
    description: "Revenue for each month, oldest first.",
    normalizedSql: `
      SELECT
        to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS label,
        round(sum(oi.quantity * oi.unit_price), 2)::numeric AS value
      FROM public.orders AS o
      JOIN public.order_items AS oi
        ON oi.org_id = o.org_id
        AND oi.order_id = o.order_id
      WHERE o.org_id = $1
      GROUP BY date_trunc('month', o.order_date)
      ORDER BY date_trunc('month', o.order_date)
      LIMIT $2
    `,
    flatSql: `
      SELECT
        to_char(date_trunc('month', order_date), 'YYYY-MM') AS label,
        round(sum(line_total), 2)::numeric AS value
      FROM staging.flat_sales
      WHERE org_id = $1
      GROUP BY date_trunc('month', order_date)
      ORDER BY date_trunc('month', order_date)
      LIMIT $2
    `,
    summarySql: `
      SELECT
        to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS label,
        round(sum(oi.quantity * oi.unit_price), 2)::numeric AS value
      FROM public.orders AS o
      JOIN public.order_items AS oi
        ON oi.org_id = o.org_id
        AND oi.order_id = o.order_id
      WHERE o.org_id = $1
        AND ($3::date IS NULL OR o.order_date >= $3::date)
        AND ($4::date IS NULL OR o.order_date <= $4::date)
      GROUP BY date_trunc('month', o.order_date)
      ORDER BY date_trunc('month', o.order_date)
      LIMIT $2
    `,
  },
  revenue_by_category: {
    title: "Revenue by category",
    valueLabel: "revenue",
    description: "Revenue for each product category, highest first.",
    normalizedSql: `
      SELECT
        c.name AS label,
        round(sum(oi.quantity * oi.unit_price), 2)::numeric AS value
      FROM public.order_items AS oi
      JOIN public.products AS p
        ON p.org_id = oi.org_id
        AND p.product_id = oi.product_id
      JOIN public.categories AS c
        ON c.org_id = p.org_id
        AND c.category_id = p.category_id
      WHERE oi.org_id = $1
      GROUP BY c.name
      ORDER BY value DESC, c.name
      LIMIT $2
    `,
    flatSql: `
      SELECT
        category AS label,
        round(sum(line_total), 2)::numeric AS value
      FROM staging.flat_sales
      WHERE org_id = $1
      GROUP BY category
      ORDER BY value DESC, category
      LIMIT $2
    `,
  },
  top_products: {
    title: "Top products by revenue",
    valueLabel: "revenue",
    description: "Products ranked by revenue, highest first.",
    normalizedSql: `
      SELECT
        p.name AS label,
        round(sum(oi.quantity * oi.unit_price), 2)::numeric AS value
      FROM public.order_items AS oi
      JOIN public.products AS p
        ON p.org_id = oi.org_id
        AND p.product_id = oi.product_id
      WHERE oi.org_id = $1
      GROUP BY p.name
      ORDER BY value DESC, p.name
      LIMIT $2
    `,
    flatSql: `
      SELECT
        product_name AS label,
        round(sum(line_total), 2)::numeric AS value
      FROM staging.flat_sales
      WHERE org_id = $1
      GROUP BY product_name
      ORDER BY value DESC, product_name
      LIMIT $2
    `,
    summarySql: `
      SELECT
        p.name AS label,
        round(sum(oi.quantity * oi.unit_price), 2)::numeric AS value
      FROM public.order_items AS oi
      JOIN public.orders AS o
        ON o.org_id = oi.org_id
        AND o.order_id = oi.order_id
      JOIN public.products AS p
        ON p.org_id = oi.org_id
        AND p.product_id = oi.product_id
      WHERE oi.org_id = $1
        AND ($3::date IS NULL OR o.order_date >= $3::date)
        AND ($4::date IS NULL OR o.order_date <= $4::date)
      GROUP BY p.name
      ORDER BY value DESC, p.name
      LIMIT $2
    `,
  },
  units_sold_by_product: {
    title: "Units sold by product",
    valueLabel: "units",
    description: "Products ranked by units sold, highest first.",
    normalizedSql: `
      SELECT
        p.name AS label,
        sum(oi.quantity)::numeric AS value
      FROM public.order_items AS oi
      JOIN public.products AS p
        ON p.org_id = oi.org_id
        AND p.product_id = oi.product_id
      WHERE oi.org_id = $1
      GROUP BY p.name
      ORDER BY value DESC, p.name
      LIMIT $2
    `,
    flatSql: `
      SELECT
        product_name AS label,
        sum(quantity)::numeric AS value
      FROM staging.flat_sales
      WHERE org_id = $1
      GROUP BY product_name
      ORDER BY value DESC, product_name
      LIMIT $2
    `,
  },
  best_customers: {
    title: "Best customers by revenue",
    valueLabel: "revenue",
    description: "Customers ranked by revenue, highest first.",
    normalizedSql: `
      SELECT
        c.name || ' <' || c.email || '>' AS label,
        round(sum(oi.quantity * oi.unit_price), 2)::numeric AS value
      FROM public.customers AS c
      JOIN public.orders AS o
        ON o.org_id = c.org_id
        AND o.customer_id = c.customer_id
      JOIN public.order_items AS oi
        ON oi.org_id = o.org_id
        AND oi.order_id = o.order_id
      WHERE c.org_id = $1
      GROUP BY c.customer_id, c.name, c.email
      ORDER BY value DESC, c.name
      LIMIT $2
    `,
    flatSql: `
      SELECT
        customer_name || ' <' || customer_email || '>' AS label,
        round(sum(line_total), 2)::numeric AS value
      FROM staging.flat_sales
      WHERE org_id = $1
      GROUP BY customer_name, customer_email
      ORDER BY value DESC, customer_name
      LIMIT $2
    `,
    summarySql: `
      SELECT
        c.name || ' <' || c.email || '>' AS label,
        round(sum(oi.quantity * oi.unit_price), 2)::numeric AS value
      FROM public.customers AS c
      JOIN public.orders AS o
        ON o.org_id = c.org_id
        AND o.customer_id = c.customer_id
      JOIN public.order_items AS oi
        ON oi.org_id = o.org_id
        AND oi.order_id = o.order_id
      WHERE c.org_id = $1
        AND ($3::date IS NULL OR o.order_date >= $3::date)
        AND ($4::date IS NULL OR o.order_date <= $4::date)
      GROUP BY c.customer_id, c.name, c.email
      ORDER BY value DESC, c.name
      LIMIT $2
    `,
  },
  top_customers_by_orders: {
    title: "Top customers by orders",
    valueLabel: "orders",
    description: "Customers ranked by number of orders, highest first.",
    normalizedSql: `
      SELECT
        c.name || ' <' || c.email || '>' AS label,
        count(DISTINCT o.order_id)::numeric AS value
      FROM public.customers AS c
      JOIN public.orders AS o
        ON o.org_id = c.org_id
        AND o.customer_id = c.customer_id
      WHERE c.org_id = $1
      GROUP BY c.customer_id, c.name, c.email
      ORDER BY value DESC, c.name
      LIMIT $2
    `,
    flatSql: `
      SELECT
        customer_name || ' <' || customer_email || '>' AS label,
        count(DISTINCT order_id)::numeric AS value
      FROM staging.flat_sales
      WHERE org_id = $1
      GROUP BY customer_name, customer_email
      ORDER BY value DESC, customer_name
      LIMIT $2
    `,
  },
  average_order_value: {
    title: "Average order value",
    valueLabel: "revenue",
    description: "The average total value of an order.",
    normalizedSql: `
      WITH order_totals AS (
        SELECT
          o.order_id,
          sum(oi.quantity * oi.unit_price) AS total
        FROM public.orders AS o
        JOIN public.order_items AS oi
          ON oi.org_id = o.org_id
          AND oi.order_id = o.order_id
        WHERE o.org_id = $1
        GROUP BY o.order_id
      )
      SELECT
        'average_order_value'::text AS label,
        round(avg(total), 2)::numeric AS value
      FROM order_totals
      LIMIT $2
    `,
    flatSql: `
      WITH order_totals AS (
        SELECT
          order_id,
          sum(line_total) AS total
        FROM staging.flat_sales
        WHERE org_id = $1
        GROUP BY order_id
      )
      SELECT
        'average_order_value'::text AS label,
        round(avg(total), 2)::numeric AS value
      FROM order_totals
      LIMIT $2
    `,
  },
  orders_by_month: {
    title: "Orders by month",
    valueLabel: "orders",
    description: "Number of orders for each month, oldest first.",
    normalizedSql: `
      SELECT
        to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS label,
        count(*)::numeric AS value
      FROM public.orders AS o
      WHERE o.org_id = $1
      GROUP BY date_trunc('month', o.order_date)
      ORDER BY date_trunc('month', o.order_date)
      LIMIT $2
    `,
    flatSql: `
      SELECT
        to_char(date_trunc('month', order_date), 'YYYY-MM') AS label,
        count(DISTINCT order_id)::numeric AS value
      FROM staging.flat_sales
      WHERE org_id = $1
      GROUP BY date_trunc('month', order_date)
      ORDER BY date_trunc('month', order_date)
      LIMIT $2
    `,
  },
  revenue_by_city: {
    title: "Revenue by customer city",
    valueLabel: "revenue",
    description: "Revenue for each customer city, highest first.",
    normalizedSql: `
      SELECT
        c.city AS label,
        round(sum(oi.quantity * oi.unit_price), 2)::numeric AS value
      FROM public.customers AS c
      JOIN public.orders AS o
        ON o.org_id = c.org_id
        AND o.customer_id = c.customer_id
      JOIN public.order_items AS oi
        ON oi.org_id = o.org_id
        AND oi.order_id = o.order_id
      WHERE c.org_id = $1
      GROUP BY c.city
      ORDER BY value DESC, c.city
      LIMIT $2
    `,
    flatSql: `
      SELECT
        customer_city AS label,
        round(sum(line_total), 2)::numeric AS value
      FROM staging.flat_sales
      WHERE org_id = $1
      GROUP BY customer_city
      ORDER BY value DESC, customer_city
      LIMIT $2
    `,
  },
  repeat_customers: {
    title: "Repeat customers",
    valueLabel: "orders",
    description: "Customers with more than one order, by order count.",
    normalizedSql: `
      SELECT
        c.name || ' <' || c.email || '>' AS label,
        count(DISTINCT o.order_id)::numeric AS value
      FROM public.customers AS c
      JOIN public.orders AS o
        ON o.org_id = c.org_id
        AND o.customer_id = c.customer_id
      WHERE c.org_id = $1
      GROUP BY c.customer_id, c.name, c.email
      HAVING count(DISTINCT o.order_id) > 1
      ORDER BY value DESC, c.name
      LIMIT $2
    `,
    flatSql: `
      SELECT
        customer_name || ' <' || customer_email || '>' AS label,
        count(DISTINCT order_id)::numeric AS value
      FROM staging.flat_sales
      WHERE org_id = $1
      GROUP BY customer_name, customer_email
      HAVING count(DISTINCT order_id) > 1
      ORDER BY value DESC, customer_name
      LIMIT $2
    `,
  },
};

export const businessReadStatements: Array<{ name: string; sql: string }> =
  Object.entries(businessQuestions).flatMap(([name, definition]) => [
    { name: `${name}.normalized`, sql: definition.normalizedSql },
    { name: `${name}.flat`, sql: definition.flatSql },
    ...(definition.summarySql
      ? [{ name: `${name}.summary`, sql: definition.summarySql }]
      : []),
  ]);

export type BusinessQuestionRow = {
  label: string;
  value: number;
};

export type AnswerBusinessQuestion = {
  question: BusinessQuestionName;
  title: string;
  valueLabel: string;
  limit: number;
  rowCount: number;
  rows: BusinessQuestionRow[];
};

export type DesignDifference = {
  label: string;
  normalized: number | null;
  flat: number | null;
  difference: number | null;
};

export type DesignAnomaly = {
  name: string;
  count: number;
  detail: string;
  examples?: string[];
};

export type CompareDesigns = {
  question: BusinessQuestionName;
  title: string;
  valueLabel: string;
  limit: number;
  normalized: {
    rowCount: number;
    rows: BusinessQuestionRow[];
  };
  flat: {
    rowCount: number;
    rows: BusinessQuestionRow[];
  };
  differenceCount: number;
  differences: DesignDifference[];
  anomalies: DesignAnomaly[];
  summary: string;
};

export type SchemaColumn = {
  name: string;
  dataType: string;
  nullable: boolean;
  defaultValue: string | null;
  primaryKey: boolean;
  unique: boolean;
};

export type SchemaForeignKey = {
  columns: string[];
  referencesSchema: string;
  referencesTable: string;
  referencesColumns: string[];
};

export type SchemaTable = {
  schema: string;
  name: string;
  columns: SchemaColumn[];
  primaryKey: string[];
  uniqueKeys: string[][];
  foreignKeys: SchemaForeignKey[];
};

export type DescribeSchema = {
  tables: SchemaTable[];
};

const differenceDisplayLimit = 25;

async function runLabelValueQuery(
  client: DatabaseClient,
  sql: string,
  orgId: string,
  limit: number,
): Promise<BusinessQuestionRow[]> {
  const { rows } = await client.query<{ label: string; value: string | number }>(
    sql,
    [orgId, limit],
  );
  return rows.map((row) => ({
    label: row.label,
    value: Number(row.value),
  }));
}

export async function answerBusinessQuestion(
  env: Env,
  identity: Pick<Identity, "orgId">,
  question: BusinessQuestionName,
  limit: number,
): Promise<AnswerBusinessQuestion> {
  const definition = businessQuestions[question];
  return forTenant(
    env,
    identity,
    async (client) => {
      const rows = await runLabelValueQuery(
        client,
        definition.normalizedSql,
        identity.orgId,
        limit,
      );
      return {
        question,
        title: definition.title,
        valueLabel: definition.valueLabel,
        limit,
        rowCount: rows.length,
        rows,
      };
    },
    { readOnly: true },
  );
}

function compareRows(
  normalizedRows: BusinessQuestionRow[],
  flatRows: BusinessQuestionRow[],
): DesignDifference[] {
  const normalized = new Map(normalizedRows.map((row) => [row.label, row.value]));
  const flat = new Map(flatRows.map((row) => [row.label, row.value]));
  const labels = new Set([...normalized.keys(), ...flat.keys()]);
  const differences: DesignDifference[] = [];

  for (const label of labels) {
    const normalizedValue = normalized.get(label) ?? null;
    const flatValue = flat.get(label) ?? null;
    if (
      normalizedValue !== null &&
      flatValue !== null &&
      Math.abs(normalizedValue - flatValue) < 0.005
    ) {
      continue;
    }
    differences.push({
      label,
      normalized: normalizedValue,
      flat: flatValue,
      difference:
        normalizedValue === null && flatValue === null
          ? null
          : (normalizedValue ?? 0) - (flatValue ?? 0),
    });
  }

  return differences.sort(
    (left, right) =>
      Math.abs(right.difference ?? 0) - Math.abs(left.difference ?? 0) ||
      left.label.localeCompare(right.label),
  );
}

async function collectFlatAnomalies(
  client: DatabaseClient,
  orgId: string,
): Promise<DesignAnomaly[]> {
  const anomalies: DesignAnomaly[] = [];

  const { rows: countsRows } = await client.query<{
    flat_rows: number;
    multi_value_rows: number;
    flat_product_labels: number;
    normalized_products: number;
    normalized_order_items: number;
    flat_revenue: string;
    normalized_revenue: string;
  }>(
    `SELECT
       (SELECT count(*)::int FROM staging.flat_sales WHERE org_id = $1) AS flat_rows,
       (SELECT count(*)::int
        FROM staging.flat_sales
        WHERE org_id = $1
          AND (strpos(product_name, ',') > 0 OR strpos(category, ',') > 0)
       ) AS multi_value_rows,
       (SELECT count(DISTINCT product_name)::int
        FROM staging.flat_sales
        WHERE org_id = $1
       ) AS flat_product_labels,
       (SELECT count(*)::int
        FROM public.products
        WHERE org_id = $1
       ) AS normalized_products,
       (SELECT count(*)::int
        FROM public.order_items
        WHERE org_id = $1
       ) AS normalized_order_items,
       (SELECT coalesce(sum(line_total), 0)::numeric(14, 2)
        FROM staging.flat_sales
        WHERE org_id = $1
       )::text AS flat_revenue,
       (SELECT coalesce(sum(quantity * unit_price), 0)::numeric(14, 2)
        FROM public.order_items
        WHERE org_id = $1
       )::text AS normalized_revenue`,
    [orgId],
  );
  const counts = countsRows[0];

  if (counts.multi_value_rows > 0) {
    const { rows } = await client.query<{
      order_id: string;
      product_name: string;
      category: string;
    }>(
      `SELECT order_id, product_name, category
       FROM staging.flat_sales
       WHERE org_id = $1
         AND (strpos(product_name, ',') > 0 OR strpos(category, ',') > 0)
       ORDER BY order_id
       LIMIT 5`,
      [orgId],
    );
    anomalies.push({
      name: "multi_value_cells",
      count: counts.multi_value_rows,
      detail: `${counts.multi_value_rows} flat row(s) store more than one product or category in a single cell.`,
      examples: rows.map(
        (row) =>
          `${row.order_id}: products "${row.product_name}", categories "${row.category}"`,
      ),
    });
  }

  if (counts.flat_rows !== counts.normalized_order_items) {
    anomalies.push({
      name: "row_shape_mismatch",
      count: Math.abs(counts.flat_rows - counts.normalized_order_items),
      detail: `staging.flat_sales has ${counts.flat_rows} rows but public.order_items has ${counts.normalized_order_items} lines. Multi-value rows expand into separate order lines.`,
    });
  }

  if (counts.flat_product_labels !== counts.normalized_products) {
    anomalies.push({
      name: "product_label_mismatch",
      count: Math.abs(
        counts.flat_product_labels - counts.normalized_products,
      ),
      detail: `staging.flat_sales has ${counts.flat_product_labels} distinct product labels but public.products has ${counts.normalized_products} products. Comma-separated labels are not products.`,
    });
  }

  if (Number(counts.flat_revenue) !== Number(counts.normalized_revenue)) {
    anomalies.push({
      name: "revenue_mismatch",
      count: 1,
      detail: `Flat revenue is ${counts.flat_revenue}; normalized revenue is ${counts.normalized_revenue}.`,
    });
  }

  const { rows: customerRows } = await client.query<{
    customer_email: string;
    names: string[];
    cities: string[];
  }>(
    `SELECT
       customer_email,
       array_agg(DISTINCT customer_name) AS names,
       array_agg(DISTINCT customer_city) AS cities
     FROM staging.flat_sales
     WHERE org_id = $1
     GROUP BY customer_email
     HAVING count(DISTINCT customer_name) > 1
         OR count(DISTINCT customer_city) > 1
     ORDER BY customer_email
     LIMIT 5`,
    [orgId],
  );
  if (customerRows.length > 0) {
    anomalies.push({
      name: "customer_attribute_inconsistency",
      count: customerRows.length,
      detail:
        "The same customer email has more than one name or city in the flat table. This is the update anomaly a customer move makes visible.",
      examples: customerRows.map(
        (row) =>
          `${row.customer_email}: names ${row.names.join(" / ")}, cities ${row.cities.join(" / ")}`,
      ),
    });
  }

  const { rows: productRows } = await client.query<{
    product_name: string;
    categories: string[];
    prices: string[];
  }>(
    `SELECT
       product_name,
       array_agg(DISTINCT category) AS categories,
       array_agg(DISTINCT unit_price::text) AS prices
     FROM staging.flat_sales
     WHERE org_id = $1
     GROUP BY product_name
     HAVING count(DISTINCT category) > 1
         OR count(DISTINCT unit_price) > 1
     ORDER BY product_name
     LIMIT 5`,
    [orgId],
  );
  if (productRows.length > 0) {
    anomalies.push({
      name: "product_attribute_inconsistency",
      count: productRows.length,
      detail:
        "The same product label has more than one category or price in the flat table.",
      examples: productRows.map(
        (row) =>
          `${row.product_name}: categories ${row.categories.join(" / ")}, prices ${row.prices.join(" / ")}`,
      ),
    });
  }

  return anomalies;
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 2,
  }).format(value);
}

export async function compareDesigns(
  env: Env,
  identity: Pick<Identity, "orgId">,
  question: BusinessQuestionName,
  limit: number,
): Promise<CompareDesigns> {
  const definition = businessQuestions[question];
  return forTenant(
    env,
    identity,
    async (client) => {
      const normalizedRows = await runLabelValueQuery(
        client,
        definition.normalizedSql,
        identity.orgId,
        limit,
      );
      const flatRows = await runLabelValueQuery(
        client,
        definition.flatSql,
        identity.orgId,
        limit,
      );
      const anomalies = await collectFlatAnomalies(client, identity.orgId);
      const allDifferences = compareRows(normalizedRows, flatRows);
      const differences = allDifferences.slice(0, differenceDisplayLimit);

      const anomalyCount = anomalies.reduce(
        (total, anomaly) => total + anomaly.count,
        0,
      );
      const summary = [
        `${definition.title}: normalized ${normalizedRows.length} row(s), flat ${flatRows.length} row(s).`,
        allDifferences.length === 0
          ? "No value differences for this question."
          : `${allDifferences.length} difference(s) found` +
            (allDifferences.length > differences.length
              ? `; showing the first ${differences.length}.`
              : "."),
        anomalyCount === 0
          ? "No flat-table anomalies found."
          : `${anomalies.length} anomaly group(s) and ${anomalyCount} affected item(s) found.`,
      ].join(" ");

      return {
        question,
        title: definition.title,
        valueLabel: definition.valueLabel,
        limit,
        normalized: {
          rowCount: normalizedRows.length,
          rows: normalizedRows,
        },
        flat: {
          rowCount: flatRows.length,
          rows: flatRows,
        },
        differenceCount: allDifferences.length,
        differences,
        anomalies,
        summary,
      };
    },
    { readOnly: true },
  );
}

type ColumnRow = {
  table_schema: string;
  table_name: string;
  column_name: string;
  data_type: string;
  is_nullable: string;
  column_default: string | null;
  ordinal_position: number;
};

type ConstraintRow = {
  table_schema: string;
  table_name: string;
  constraint_name: string;
  constraint_type: string;
  columns: string[];
  references_schema: string | null;
  references_table: string | null;
  references_columns: string[] | null;
};

const businessTableOrder = [
  ["public", "customers"],
  ["public", "categories"],
  ["public", "products"],
  ["public", "orders"],
  ["public", "order_items"],
  ["staging", "flat_sales"],
] as const;

export async function describeSchema(env: Env): Promise<DescribeSchema> {
  return withDatabase(env, async (client) => {
    const { rows: columnRows } = await client.query<ColumnRow>(`
      SELECT
        table_schema,
        table_name,
        column_name,
        data_type,
        is_nullable,
        column_default,
        ordinal_position
      FROM information_schema.columns
      WHERE (table_schema = 'public'
             AND table_name IN ('customers', 'categories', 'products', 'orders', 'order_items'))
         OR (table_schema = 'staging' AND table_name = 'flat_sales')
      ORDER BY table_schema, table_name, ordinal_position
    `);

    const { rows: constraintRows } = await client.query<ConstraintRow>(`
      SELECT
        n.nspname AS table_schema,
        c.relname AS table_name,
        con.conname AS constraint_name,
        CASE con.contype
          WHEN 'p' THEN 'primary_key'
          WHEN 'u' THEN 'unique'
          WHEN 'f' THEN 'foreign_key'
        END AS constraint_type,
        ARRAY(
          SELECT a.attname::text
          FROM unnest(con.conkey) WITH ORDINALITY AS key(attnum, ord)
          JOIN pg_attribute AS a
            ON a.attrelid = con.conrelid
            AND a.attnum = key.attnum
          ORDER BY key.ord
        )::text[] AS columns,
        fn.nspname AS references_schema,
        fc.relname AS references_table,
        CASE
          WHEN con.contype = 'f' THEN ARRAY(
            SELECT fa.attname::text
            FROM unnest(con.confkey) WITH ORDINALITY AS fkey(attnum, ord)
            JOIN pg_attribute AS fa
              ON fa.attrelid = con.confrelid
              AND fa.attnum = fkey.attnum
            ORDER BY fkey.ord
          )::text[]
        END AS references_columns
      FROM pg_constraint AS con
      JOIN pg_class AS c ON c.oid = con.conrelid
      JOIN pg_namespace AS n ON n.oid = c.relnamespace
      LEFT JOIN pg_class AS fc ON fc.oid = con.confrelid
      LEFT JOIN pg_namespace AS fn ON fn.oid = fc.relnamespace
      WHERE ((n.nspname = 'public'
              AND c.relname IN ('customers', 'categories', 'products', 'orders', 'order_items'))
          OR (n.nspname = 'staging' AND c.relname = 'flat_sales'))
        AND con.contype IN ('p', 'u', 'f')
      ORDER BY n.nspname, c.relname, con.contype, con.conname
    `);

    const tables: SchemaTable[] = businessTableOrder.map(
      ([tableSchema, tableName]) => {
        const tableConstraints = constraintRows.filter(
          (constraint) =>
            constraint.table_schema === tableSchema &&
            constraint.table_name === tableName,
        );
        const primaryKey =
          tableConstraints.find(
            (constraint) => constraint.constraint_type === "primary_key",
          )?.columns ?? [];
        const uniqueKeys = tableConstraints
          .filter((constraint) => constraint.constraint_type === "unique")
          .map((constraint) => constraint.columns);
        const foreignKeys = tableConstraints
          .filter((constraint) => constraint.constraint_type === "foreign_key")
          .map((constraint) => ({
            columns: constraint.columns,
            referencesSchema: constraint.references_schema ?? "",
            referencesTable: constraint.references_table ?? "",
            referencesColumns: constraint.references_columns ?? [],
          }));
        const uniqueColumns = new Set(uniqueKeys.flat());
        const primaryColumns = new Set(primaryKey);

        return {
          schema: tableSchema,
          name: tableName,
          columns: columnRows
            .filter(
              (column) =>
                column.table_schema === tableSchema &&
                column.table_name === tableName,
            )
            .map((column) => ({
              name: column.column_name,
              dataType: column.data_type,
              nullable: column.is_nullable === "YES",
              defaultValue: column.column_default,
              primaryKey: primaryColumns.has(column.column_name),
              unique: uniqueColumns.has(column.column_name),
            })),
          primaryKey,
          uniqueKeys,
          foreignKeys,
        };
      },
    );

    return { tables };
  });
}

export function formatAnswer(result: AnswerBusinessQuestion): string {
  if (result.rows.length === 0) {
    return `No rows found for ${result.question}.`;
  }
  const lines = result.rows.map(
    (row) => `- ${row.label}: ${formatNumber(row.value)} ${result.valueLabel}`,
  );
  return `${result.title} (${result.question}), ${result.rowCount} row(s):\n${lines.join("\n")}`;
}

export function formatSchema(result: DescribeSchema): string {
  if (result.tables.length === 0) {
    return "No business tables found. Run npm run db:migrate first.";
  }
  const lines = result.tables.map(
    (table) =>
      `- ${table.schema}.${table.name}: ${table.columns.length} column(s), primary key (${table.primaryKey.join(", ") || "none"})`,
  );
  return `Found ${result.tables.length} business table(s):\n${lines.join("\n")}`;
}

export function formatCompare(result: CompareDesigns): string {
  const lines = [result.summary];
  if (result.differences.length > 0) {
    lines.push("Differences:");
    for (const difference of result.differences) {
      const normalized =
        difference.normalized === null
          ? "missing"
          : formatNumber(difference.normalized);
      const flat =
        difference.flat === null ? "missing" : formatNumber(difference.flat);
      lines.push(
        `- ${difference.label}: normalized ${normalized}, flat ${flat}`,
      );
    }
  }
  if (result.anomalies.length > 0) {
    lines.push("Anomalies:");
    for (const anomaly of result.anomalies) {
      lines.push(`- ${anomaly.name} (${anomaly.count}): ${anomaly.detail}`);
      for (const example of anomaly.examples ?? []) {
        lines.push(`  - ${example}`);
      }
    }
  }
  return lines.join("\n");
}
