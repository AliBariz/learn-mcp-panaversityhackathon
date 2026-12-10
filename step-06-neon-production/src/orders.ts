import { businessQuestions, type BusinessQuestionName } from "./business";
import { forTenant } from "./db";
import type { Identity } from "./identity";

export class OrderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrderError";
  }
}

export type SalesGroupBy = "month" | "product" | "customer";

export type ListOrdersParams = {
  limit: number;
  cursor?: string;
  from?: string;
  to?: string;
  customer?: string;
  product?: string;
};

export type OrderRow = {
  orderId: string;
  orderDate: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  itemCount: number;
  total: number;
};

export type ListOrdersResult = {
  orders: OrderRow[];
  returnedCount: number;
  hasMore: boolean;
  nextCursor: string | null;
  filters: {
    from: string | null;
    to: string | null;
    customer: string | null;
    product: string | null;
    limit: number;
  };
};

export type GetSalesSummaryParams = {
  groupBy: SalesGroupBy;
  limit: number;
  from?: string;
  to?: string;
};

export type SalesSummaryRow = {
  label: string;
  value: number;
};

export type GetSalesSummaryResult = {
  groupBy: SalesGroupBy;
  question: BusinessQuestionName;
  title: string;
  valueLabel: string;
  limit: number;
  from: string | null;
  to: string | null;
  rowCount: number;
  total: number;
  rows: SalesSummaryRow[];
};

export type CreateOrderItemInput = {
  productId: string;
  quantity: number;
};

export type CreateOrderParams = {
  customerId: string;
  orderDate?: string;
  items: CreateOrderItemInput[];
};

export type CreatedOrderLine = {
  lineNo: number;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

export type CreateOrderResult = {
  orderId: string;
  orderDate: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  itemCount: number;
  total: number;
  items: CreatedOrderLine[];
};

type OrderCursor = {
  v: 1;
  d: string;
  id: string;
  f: string;
};

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_LIMIT = 50;

export const LIST_ORDERS_SQL = `
  SELECT
    o.order_id AS "orderId",
    o.order_date::text AS "orderDate",
    o.customer_id AS "customerId",
    c.name AS "customerName",
    c.email AS "customerEmail",
    count(oi.line_no)::int AS "itemCount",
    round(sum(oi.quantity * oi.unit_price), 2)::numeric AS "total"
  FROM public.orders AS o
  JOIN public.customers AS c
    ON c.org_id = o.org_id
    AND c.customer_id = o.customer_id
  JOIN public.order_items AS oi
    ON oi.org_id = o.org_id
    AND oi.order_id = o.order_id
  WHERE o.org_id = $1
    AND ($2::date IS NULL OR o.order_date >= $2::date)
    AND ($3::date IS NULL OR o.order_date <= $3::date)
    AND (
      $4::text IS NULL
      OR lower(c.email) = lower($4)
      OR lower(c.name) = lower($4)
    )
    AND (
      $5::text IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.order_items AS filter_item
        JOIN public.products AS filter_product
          ON filter_product.org_id = filter_item.org_id
          AND filter_product.product_id = filter_item.product_id
        WHERE filter_item.org_id = o.org_id
          AND filter_item.order_id = o.order_id
          AND (
            filter_product.product_id = $5
            OR lower(filter_product.name) = lower($5)
          )
      )
    )
    AND (
      $6::date IS NULL
      OR o.order_date < $6::date
      OR (o.order_date = $6::date AND o.order_id < $7)
    )
  GROUP BY o.org_id, o.order_id, o.order_date, o.customer_id, c.name, c.email
  ORDER BY o.order_date DESC, o.order_id DESC
  LIMIT $8
`;

const summaryQuestions: Record<
  SalesGroupBy,
  BusinessQuestionName
> = {
  month: "monthly_revenue",
  product: "top_products",
  customer: "best_customers",
};

export function isIsoDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 2,
  }).format(value);
}

function filterKey(params: ListOrdersParams): string {
  return JSON.stringify([
    params.from ?? null,
    params.to ?? null,
    params.customer ?? null,
    params.product ?? null,
  ]);
}

function encodeCursor(cursor: OrderCursor): string {
  const base64 = btoa(JSON.stringify(cursor))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return base64;
}

function decodeCursor(raw: string): OrderCursor {
  if (raw.length > 500) {
    throw new OrderError(
      "The page cursor is too long. Start again without a cursor.",
    );
  }
  try {
    const base64 = raw.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "===".slice((base64.length + 3) % 4);
    const parsed = JSON.parse(atob(padded)) as Partial<OrderCursor>;
    if (
      parsed.v !== 1 ||
      typeof parsed.d !== "string" ||
      typeof parsed.id !== "string" ||
      typeof parsed.f !== "string" ||
      !isIsoDate(parsed.d) ||
      parsed.id.length === 0
    ) {
      throw new Error("invalid cursor");
    }
    return {
      v: 1,
      d: parsed.d,
      id: parsed.id,
      f: parsed.f,
    };
  } catch {
    throw new OrderError(
      "The page cursor is invalid. Start again without a cursor.",
    );
  }
}

export async function listOrders(
  env: Env,
  identity: Pick<Identity, "orgId">,
  params: ListOrdersParams,
): Promise<ListOrdersResult> {
  if (!Number.isInteger(params.limit) || params.limit < 1 || params.limit > MAX_LIMIT) {
    throw new OrderError(`limit must be between 1 and ${MAX_LIMIT}.`);
  }
  if (params.from && !isIsoDate(params.from)) {
    throw new OrderError("from must be a valid ISO date (YYYY-MM-DD).");
  }
  if (params.to && !isIsoDate(params.to)) {
    throw new OrderError("to must be a valid ISO date (YYYY-MM-DD).");
  }
  if (params.from && params.to && params.from > params.to) {
    throw new OrderError("from must be on or before to.");
  }

  const key = filterKey(params);
  const cursor = params.cursor ? decodeCursor(params.cursor) : null;
  if (cursor && cursor.f !== key) {
    throw new OrderError(
      "The page cursor does not match these filters. Start again without a cursor.",
    );
  }

  return forTenant(
    env,
    identity,
    async (client) => {
      const { rows } = await client.query<{
        orderId: string;
        orderDate: string;
        customerId: string;
        customerName: string;
        customerEmail: string;
        itemCount: number;
        total: string | number;
      }>(LIST_ORDERS_SQL, [
        identity.orgId,
        params.from ?? null,
        params.to ?? null,
        params.customer ?? null,
        params.product ?? null,
        cursor?.d ?? null,
        cursor?.id ?? null,
        params.limit + 1,
      ]);

      const page = rows.slice(0, params.limit).map((row) => ({
        orderId: row.orderId,
        orderDate: row.orderDate,
        customerId: row.customerId,
        customerName: row.customerName,
        customerEmail: row.customerEmail,
        itemCount: row.itemCount,
        total: Number(row.total),
      }));
      const hasMore = rows.length > params.limit;
      const last = page[page.length - 1];
      const nextCursor =
        hasMore && last
          ? encodeCursor({
              v: 1,
              d: last.orderDate,
              id: last.orderId,
              f: key,
            })
          : null;

      return {
        orders: page,
        returnedCount: page.length,
        hasMore,
        nextCursor,
        filters: {
          from: params.from ?? null,
          to: params.to ?? null,
          customer: params.customer ?? null,
          product: params.product ?? null,
          limit: params.limit,
        },
      };
    },
    { readOnly: true },
  );
}

export async function getSalesSummary(
  env: Env,
  identity: Pick<Identity, "orgId">,
  params: GetSalesSummaryParams,
): Promise<GetSalesSummaryResult> {
  if (!Number.isInteger(params.limit) || params.limit < 1 || params.limit > MAX_LIMIT) {
    throw new OrderError(`limit must be between 1 and ${MAX_LIMIT}.`);
  }
  if (params.from && !isIsoDate(params.from)) {
    throw new OrderError("from must be a valid ISO date (YYYY-MM-DD).");
  }
  if (params.to && !isIsoDate(params.to)) {
    throw new OrderError("to must be a valid ISO date (YYYY-MM-DD).");
  }
  if (params.from && params.to && params.from > params.to) {
    throw new OrderError("from must be on or before to.");
  }

  const question = summaryQuestions[params.groupBy];
  const definition = businessQuestions[question];
  if (!definition.summarySql) {
    throw new Error(`No summary query is configured for ${params.groupBy}.`);
  }

  return forTenant(
    env,
    identity,
    async (client) => {
      const { rows } = await client.query<{
        label: string;
        value: string | number;
      }>(definition.summarySql!, [
        identity.orgId,
        params.limit,
        params.from ?? null,
        params.to ?? null,
      ]);
      const mapped = rows.map((row) => ({
        label: row.label,
        value: Number(row.value),
      }));
      const total = round2(
        mapped.reduce((sum, row) => sum + row.value, 0),
      );

      return {
        groupBy: params.groupBy,
        question,
        title: definition.title,
        valueLabel: definition.valueLabel,
        limit: params.limit,
        from: params.from ?? null,
        to: params.to ?? null,
        rowCount: mapped.length,
        total,
        rows: mapped,
      };
    },
    { readOnly: true },
  );
}

export async function createOrder(
  env: Env,
  identity: Pick<Identity, "orgId">,
  params: CreateOrderParams,
): Promise<CreateOrderResult> {
  if (params.items.length < 1 || params.items.length > MAX_LIMIT) {
    throw new OrderError(`An order must have between 1 and ${MAX_LIMIT} items.`);
  }

  const productIds = params.items.map((item) => item.productId);
  if (new Set(productIds).size !== productIds.length) {
    throw new OrderError("Each product may appear only once in an order.");
  }

  for (const item of params.items) {
    if (
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 10_000
    ) {
      throw new OrderError("Each quantity must be a whole number from 1 to 10000.");
    }
  }

  const orderDate = params.orderDate ?? new Date().toISOString().slice(0, 10);
  if (!isIsoDate(orderDate)) {
    throw new OrderError("orderDate must be a valid ISO date (YYYY-MM-DD).");
  }

  return forTenant(env, identity, async (client) => {
    const { rows: customerRows } = await client.query<{
      customerId: string;
      customerName: string;
      customerEmail: string;
    }>(
      `SELECT
         customer_id AS "customerId",
         name AS "customerName",
         email AS "customerEmail"
       FROM public.customers
       WHERE org_id = $1 AND customer_id = $2`,
      [identity.orgId, params.customerId],
    );
    const customer = customerRows[0];
    if (!customer) {
      throw new OrderError("Customer not found.");
    }

    const { rows: productRows } = await client.query<{
      productId: string;
      productName: string;
      unitPrice: string;
    }>(
      `SELECT
         product_id AS "productId",
         name AS "productName",
         unit_price::text AS "unitPrice"
       FROM public.products
       WHERE org_id = $1 AND product_id = ANY($2::text[])
       FOR SHARE`,
      [identity.orgId, productIds],
    );
    if (productRows.length !== params.items.length) {
      throw new OrderError("One or more products were not found.");
    }

    const productsById = new Map(
      productRows.map((product) => [product.productId, product]),
    );
    const orderId = `ORD-${orderDate.slice(0, 4)}-${crypto
      .randomUUID()
      .replace(/-/g, "")
      .slice(0, 12)
      .toUpperCase()}`;

    try {
      await client.query(
        `INSERT INTO public.orders (org_id, order_id, customer_id, order_date)
         VALUES ($1, $2, $3, $4)`,
        [identity.orgId, orderId, params.customerId, orderDate],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new OrderError("The order id collided. Retry the same request.");
      }
      throw error;
    }

    const lines: CreatedOrderLine[] = [];
    for (const [index, item] of params.items.entries()) {
      const product = productsById.get(item.productId);
      if (!product) {
        throw new OrderError("One or more products were not found.");
      }
      const unitPrice = Number(product.unitPrice);
      const lineNo = index + 1;
      await client.query(
        `INSERT INTO public.order_items (
           org_id, order_id, line_no, product_id, quantity, unit_price
         )
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          identity.orgId,
          orderId,
          lineNo,
          item.productId,
          item.quantity,
          unitPrice,
        ],
      );
      lines.push({
        lineNo,
        productId: item.productId,
        productName: product.productName,
        quantity: item.quantity,
        unitPrice,
        lineTotal: round2(unitPrice * item.quantity),
      });
    }

    return {
      orderId,
      orderDate,
      customerId: customer.customerId,
      customerName: customer.customerName,
      customerEmail: customer.customerEmail,
      itemCount: lines.length,
      total: round2(lines.reduce((sum, line) => sum + line.lineTotal, 0)),
      items: lines,
    };
  });
}

export const orderReadStatements: Array<{ name: string; sql: string }> = [
  { name: "list_orders", sql: LIST_ORDERS_SQL },
  ...Object.entries(summaryQuestions).flatMap(([groupBy, question]) => {
    const sql = businessQuestions[question].summarySql;
    return sql ? [{ name: `get_sales_summary.${groupBy}`, sql }] : [];
  }),
];

export function formatOrderList(result: ListOrdersResult): string {
  if (result.orders.length === 0) {
    return "No orders matched these filters. Widen the date range or remove a customer or product filter.";
  }
  const lines = result.orders.map(
    (order) =>
      `- ${order.orderId} on ${order.orderDate}: ${order.customerName} <${order.customerEmail}>, ${order.itemCount} line(s), total ${formatNumber(order.total)}`,
  );
  const next = result.nextCursor
    ? `More orders are available. Pass nextCursor to continue.`
    : "No more orders for these filters.";
  return `Found ${result.returnedCount} order(s) on this page:\n${lines.join("\n")}\n${next}`;
}

export function formatSalesSummary(result: GetSalesSummaryResult): string {
  if (result.rows.length === 0) {
    return "No sales matched these filters.";
  }
  const lines = result.rows.map(
    (row) => `- ${row.label}: ${formatNumber(row.value)} ${result.valueLabel}`,
  );
  const period =
    result.from || result.to
      ? ` from ${result.from ?? "the beginning"} to ${result.to ?? "today"}`
      : "";
  return `${result.title} by ${result.groupBy}${period}: ${result.rowCount} row(s), total ${formatNumber(result.total)} ${result.valueLabel}.\n${lines.join("\n")}`;
}

export function formatCreatedOrder(result: CreateOrderResult): string {
  const lines = result.items.map(
    (line) =>
      `- ${line.quantity} x ${line.productName} at ${formatNumber(line.unitPrice)} = ${formatNumber(line.lineTotal)}`,
  );
  return `Created ${result.orderId} on ${result.orderDate} for ${result.customerName} <${result.customerEmail}> with ${result.itemCount} line(s), total ${formatNumber(result.total)}.\n${lines.join("\n")}`;
}
