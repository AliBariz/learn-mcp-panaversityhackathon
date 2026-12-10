import { describe, expect, it, beforeAll, afterAll } from "vitest";
import {
  answerBusinessQuestion,
  businessQuestions,
  businessReadStatements,
  compareDesigns,
} from "../src/business";
import {
  createOrder,
  getSalesSummary,
  listOrders,
  orderReadStatements,
  OrderError,
} from "../src/orders";
import {
  connectWithConnectionString,
  type DatabaseClient,
} from "../src/db";

type TestClient = DatabaseClient;

function envValue(key: string): string | undefined {
  const value = process.env[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

const ownerUrl = envValue("TEST_DATABASE_URL");
const appUrl = envValue("TEST_APP_DATABASE_URL");

const suffix = `${Date.now().toString(36)}${Math.random()
  .toString(36)
  .slice(2, 6)}`;

const ORG_A = `vitest-a-${suffix}`;
const ORG_B = `vitest-b-${suffix}`;
const CUSTOMER_A = `A-CUST-${suffix}`;
const CUSTOMER_B = `B-CUST-${suffix}`;
const CATEGORY_A = `A-CAT-${suffix}`;
const CATEGORY_B = `B-CAT-${suffix}`;
const PRODUCT_A = `A-PROD-${suffix}`;
const PRODUCT_B = `B-PROD-${suffix}`;
const CUSTOMER_A_NAME = `Vitest A Customer ${suffix}`;
const CUSTOMER_B_NAME = `Vitest B Customer ${suffix}`;
const PRODUCT_A_NAME = `Vitest A Product ${suffix}`;
const PRODUCT_B_NAME = `Vitest B Product ${suffix}`;
const CUSTOMER_A_EMAIL = `a-${suffix}@example.test`;
const CUSTOMER_B_EMAIL = `b-${suffix}@example.test`;

const A_ORDER_IDS = [1, 2, 3].map((number) => `ORD-A-${number}-${suffix}`);
const B_ORDER_ID = `ORD-B-1-${suffix}`;
const A_DATES = ["2026-05-01", "2026-05-02", "2026-05-03"];
const B_DATE = "2099-05-15";

const fakeEnv = {
  HYPERDRIVE: { connectionString: appUrl ?? "" },
} as unknown as Env;

let owner: TestClient;
let app: TestClient;

async function withTenant<T>(
  client: TestClient,
  orgId: string,
  work: () => Promise<T>,
): Promise<T> {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [
      orgId,
    ]);
    const result = await work();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function appTenant<T>(
  orgId: string,
  work: () => Promise<T>,
): Promise<T> {
  return withTenant(app, orgId, work);
}

async function seedTenant(
  orgId: string,
  customerId: string,
  customerName: string,
  customerEmail: string,
  categoryId: string,
  categoryName: string,
  productId: string,
  productName: string,
  unitPrice: string,
  orderIds: string[],
  orderDates: string[],
): Promise<void> {
  await withTenant(owner, orgId, async () => {
    await owner.query(
      `INSERT INTO public.customers (org_id, customer_id, name, email, city)
       VALUES ($1, $2, $3, $4, 'Vitest City')`,
      [orgId, customerId, customerName, customerEmail],
    );
    await owner.query(
      `INSERT INTO public.categories (org_id, category_id, name)
       VALUES ($1, $2, $3)`,
      [orgId, categoryId, categoryName],
    );
    await owner.query(
      `INSERT INTO public.products (org_id, product_id, category_id, name, unit_price)
       VALUES ($1, $2, $3, $4, $5)`,
      [orgId, productId, categoryId, productName, unitPrice],
    );
    for (let index = 0; index < orderIds.length; index += 1) {
      await owner.query(
        `INSERT INTO public.orders (org_id, order_id, customer_id, order_date)
         VALUES ($1, $2, $3, $4)`,
        [orgId, orderIds[index], customerId, orderDates[index]],
      );
      await owner.query(
        `INSERT INTO public.order_items (
           org_id, order_id, line_no, product_id, quantity, unit_price
         )
         VALUES ($1, $2, 1, $3, 1, $4)`,
        [orgId, orderIds[index], productId, unitPrice],
      );
      await owner.query(
        `INSERT INTO staging.flat_sales (
           order_id, order_date, customer_name, customer_email, customer_city,
           product_name, category, quantity, unit_price, line_total, org_id
         )
         VALUES ($1, $2, $3, $4, 'Vitest City', $5, $6, 1, $7, $8, $9)`,
        [
          orderIds[index],
          orderDates[index],
          customerName,
          customerEmail,
          productName,
          categoryName,
          unitPrice,
          unitPrice,
          orgId,
        ],
      );
    }
  });
}

async function cleanupTenant(orgId: string): Promise<void> {
  await withTenant(owner, orgId, async () => {
    await owner.query("DELETE FROM public.order_items WHERE org_id = $1", [
      orgId,
    ]);
    await owner.query("DELETE FROM public.orders WHERE org_id = $1", [orgId]);
    await owner.query("DELETE FROM public.products WHERE org_id = $1", [orgId]);
    await owner.query("DELETE FROM public.categories WHERE org_id = $1", [
      orgId,
    ]);
    await owner.query("DELETE FROM public.customers WHERE org_id = $1", [
      orgId,
    ]);
    await owner.query("DELETE FROM staging.flat_sales WHERE org_id = $1", [
      orgId,
    ]);
  });
}

const databaseDescribe =
  ownerUrl && appUrl ? describe : describe.skip;

databaseDescribe("Neon connector role and row-level security", () => {
  beforeAll(async () => {
    if (!ownerUrl || !appUrl) {
      throw new Error(
        "TEST_DATABASE_URL and TEST_APP_DATABASE_URL are required for database tests.",
      );
    }

    owner = await connectWithConnectionString(
      ownerUrl,
      "learn-mcp-step-06-vitest-owner",
    );
    app = await connectWithConnectionString(
      appUrl,
      "learn-mcp-step-06-vitest-app",
    );

    await seedTenant(
      ORG_A,
      CUSTOMER_A,
      CUSTOMER_A_NAME,
      CUSTOMER_A_EMAIL,
      CATEGORY_A,
      `Vitest A Category ${suffix}`,
      PRODUCT_A,
      PRODUCT_A_NAME,
      "10.00",
      A_ORDER_IDS,
      A_DATES,
    );
    await seedTenant(
      ORG_B,
      CUSTOMER_B,
      CUSTOMER_B_NAME,
      CUSTOMER_B_EMAIL,
      CATEGORY_B,
      `Vitest B Category ${suffix}`,
      PRODUCT_B,
      PRODUCT_B_NAME,
      "20.00",
      [B_ORDER_ID],
      [B_DATE],
    );
  });

  afterAll(async () => {
    if (owner) {
      await cleanupTenant(ORG_A).catch(() => {});
      await cleanupTenant(ORG_B).catch(() => {});
      await owner.end().catch(() => {});
    }
    if (app) {
      await app.end().catch(() => {});
    }
  });

  it("forces RLS on every business table and keeps the connector role least-privileged", async () => {
    const tables = [
      ["public", "customers"],
      ["public", "categories"],
      ["public", "products"],
      ["public", "orders"],
      ["public", "order_items"],
      ["staging", "flat_sales"],
    ];

    for (const [schema, table] of tables) {
      const { rows } = await owner.query<{
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }>(
        `SELECT c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class AS c
         JOIN pg_namespace AS n ON n.oid = c.relnamespace
         WHERE n.nspname = $1 AND c.relname = $2`,
        [schema, table],
      );
      expect(rows[0], `${schema}.${table} should exist`).toBeDefined();
      expect(rows[0].relrowsecurity).toBe(true);
      expect(rows[0].relforcerowsecurity).toBe(true);
    }

    const { rows: policies } = await owner.query<{
      schemaname: string;
      tablename: string;
      qual: string;
      with_check: string | null;
    }>(
      `SELECT schemaname, tablename, qual, with_check
       FROM pg_policies
       WHERE policyname = 'tenant_isolation'
       ORDER BY schemaname, tablename`,
    );
    expect(policies).toHaveLength(tables.length);
    for (const policy of policies) {
      expect(policy.qual).toContain("current_setting");
      expect(policy.with_check ?? "").toContain("current_setting");
      expect((policy.with_check ?? "").trim()).not.toBe("true");
    }

    const { rows: roleRows } = await owner.query<{ rolbypassrls: boolean }>(
      "SELECT rolbypassrls FROM pg_roles WHERE rolname = 'stockroom_app'",
    );
    expect(roleRows[0]?.rolbypassrls).toBe(false);

    const { rows: privilegeRows } = await owner.query<{
      app_truncate: boolean;
      owner_truncate: boolean;
      app_public_create: boolean;
      app_staging_create: boolean;
    }>(
      `SELECT
         has_table_privilege('stockroom_app', 'public.orders', 'TRUNCATE') AS app_truncate,
         has_table_privilege(current_user, 'public.orders', 'TRUNCATE') AS owner_truncate,
         has_schema_privilege('stockroom_app', 'public', 'CREATE') AS app_public_create,
         has_schema_privilege('stockroom_app', 'staging', 'CREATE') AS app_staging_create`,
    );
    expect(privilegeRows[0].app_truncate).toBe(false);
    expect(privilegeRows[0].owner_truncate).toBe(false);
    expect(privilegeRows[0].app_public_create).toBe(false);
    expect(privilegeRows[0].app_staging_create).toBe(false);

    const { rows: definerRows } = await owner.query<{ count: number }>(
      `SELECT count(*)::int AS count
       FROM pg_proc AS p
       JOIN pg_namespace AS n ON n.oid = p.pronamespace
       WHERE n.nspname IN ('public', 'staging') AND p.prosecdef`,
    );
    expect(definerRows[0].count).toBe(0);

    const { rows: executableRows } = await owner.query<{ count: number }>(
      `SELECT count(*)::int AS count
       FROM pg_proc AS p
       JOIN pg_namespace AS n ON n.oid = p.pronamespace
       WHERE n.nspname IN ('public', 'staging')
         AND has_function_privilege('stockroom_app', p.oid, 'EXECUTE')`,
    );
    expect(executableRows[0].count).toBe(0);

    const { rows: viewRows } = await owner.query<{
      relname: string;
      relkind: string;
      reloptions: string[] | null;
    }>(
      `SELECT c.relname, c.relkind, c.reloptions
       FROM pg_class AS c
       JOIN pg_namespace AS n ON n.oid = c.relnamespace
       WHERE n.nspname IN ('public', 'staging') AND c.relkind IN ('v', 'm')`,
    );
    const unsafeViews = viewRows.filter(
      (view) =>
        view.relkind === "m" ||
        !(view.reloptions ?? []).includes("security_invoker=true"),
    );
    expect(unsafeViews).toEqual([]);
  });

  it("hides every other tenant's rows from the connector role and the tools", async () => {
    const tableQueries: Array<[string, string]> = [
      ["public.customers", "SELECT org_id FROM public.customers"],
      ["public.categories", "SELECT org_id FROM public.categories"],
      ["public.products", "SELECT org_id FROM public.products"],
      ["public.orders", "SELECT org_id FROM public.orders"],
      ["public.order_items", "SELECT org_id FROM public.order_items"],
      ["staging.flat_sales", "SELECT org_id FROM staging.flat_sales"],
    ];

    for (const [label, sql] of tableQueries) {
      const rows = await appTenant(ORG_A, async () => {
        const result = await app.query<{ org_id: string }>(sql);
        return result.rows;
      });
      expect(rows.length, `${label} should have A rows`).toBeGreaterThan(0);
      expect(
        rows.every((row) => row.org_id === ORG_A),
        `${label} should not expose B rows`,
      ).toBe(true);
    }

    const orders = await listOrders(
      fakeEnv,
      { orgId: ORG_A },
      { limit: 50 },
    );
    expect(orders.orders.length).toBeGreaterThan(0);
    expect(
      orders.orders.every(
        (order) => order.customerEmail === CUSTOMER_A_EMAIL,
      ),
    ).toBe(true);
    expect(
      orders.orders.some((order) => order.orderId === B_ORDER_ID),
    ).toBe(false);

    const products = await getSalesSummary(
      fakeEnv,
      { orgId: ORG_A },
      { groupBy: "product", limit: 50 },
    );
    expect(products.rows.length).toBeGreaterThan(0);
    expect(products.rows.some((row) => row.label === PRODUCT_B_NAME)).toBe(
      false,
    );

    const customers = await getSalesSummary(
      fakeEnv,
      { orgId: ORG_A },
      { groupBy: "customer", limit: 50 },
    );
    expect(
      customers.rows.some((row) =>
        row.label.includes(CUSTOMER_B_NAME),
      ),
    ).toBe(false);

    const months = await getSalesSummary(
      fakeEnv,
      { orgId: ORG_A },
      { groupBy: "month", limit: 50 },
    );
    expect(months.rows.some((row) => row.label === "2099-05")).toBe(false);

    const answer = await answerBusinessQuestion(
      fakeEnv,
      { orgId: ORG_A },
      "top_products",
      50,
    );
    expect(answer.rows.some((row) => row.label === PRODUCT_B_NAME)).toBe(
      false,
    );

    const compared = await compareDesigns(
      fakeEnv,
      { orgId: ORG_A },
      "top_products",
      50,
    );
    expect(
      compared.normalized.rows.some((row) => row.label === PRODUCT_B_NAME),
    ).toBe(false);
    expect(
      compared.flat.rows.some((row) => row.label === PRODUCT_B_NAME),
    ).toBe(false);
  });

  it("rejects cross-tenant writes through the policy's WITH CHECK", async () => {
    const crossOrderId = `ORD-CROSS-${suffix}`;
    let inserted = false;

    try {
      await appTenant(ORG_A, async () => {
        await app.query(
          `INSERT INTO public.orders (org_id, order_id, customer_id, order_date)
           VALUES ($1, $2, $3, '2026-01-01')`,
          [ORG_B, crossOrderId, CUSTOMER_B],
        );
      });
      inserted = true;
    } catch (error) {
      expect((error as { code?: string }).code).toBe("42501");
    }

    if (inserted) {
      await withTenant(owner, ORG_B, async () => {
        await owner.query(
          "DELETE FROM public.orders WHERE org_id = $1 AND order_id = $2",
          [ORG_B, crossOrderId],
        );
      });
    }

    expect(inserted).toBe(false);
  });

  it("fails closed when no company is set", async () => {
    const { rows: orderRows } = await app.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM public.orders",
    );
    expect(orderRows[0].count).toBe(0);

    const { rows: flatRows } = await app.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM staging.flat_sales",
    );
    expect(flatRows[0].count).toBe(0);
  });

  it("keeps every business read query scoped by org_id", async () => {
    const statements = [...businessReadStatements, ...orderReadStatements];
    expect(statements.length).toBeGreaterThan(0);

    for (const statement of statements) {
      expect(
        /\borg_id\s*=\s*\$1\b/i.test(statement.sql),
        `${statement.name} must filter by org_id = $1`,
      ).toBe(true);
    }

    for (const statement of businessReadStatements) {
      const params = statement.sql.includes("$3")
        ? [ORG_A, 50, null, null]
        : [ORG_A, 50];
      const { rows } = await owner.query<{ label: string }>(
        statement.sql,
        params,
      );
      const labels = rows.map((row) => row.label);
      expect(
        labels.some(
          (label) =>
            label === PRODUCT_B_NAME ||
            label.includes(CUSTOMER_B_NAME) ||
            label === "2099-05",
        ),
        `${statement.name} leaked a B-only label`,
      ).toBe(false);
    }

    const summaryStatements = [
      businessQuestions.top_products.summarySql,
      businessQuestions.best_customers.summarySql,
      businessQuestions.monthly_revenue.summarySql,
    ];
    for (const sql of summaryStatements) {
      expect(sql).toBeDefined();
      const { rows } = await owner.query<{ label: string }>(sql!, [
        ORG_A,
        50,
        null,
        null,
      ]);
      const labels = rows.map((row) => row.label);
      expect(labels).not.toContain(PRODUCT_B_NAME);
      expect(labels.some((label) => label.includes(CUSTOMER_B_NAME))).toBe(
        false,
      );
      expect(labels).not.toContain("2099-05");
    }
  });

  it("pages orders with a cursor and copies the current price on create", async () => {
    const first = await listOrders(
      fakeEnv,
      { orgId: ORG_A },
      { limit: 1, from: "2026-05-01", to: "2026-05-03" },
    );
    expect(first.returnedCount).toBe(1);
    expect(first.hasMore).toBe(true);
    expect(first.nextCursor).toBeTruthy();

    const second = await listOrders(
      fakeEnv,
      { orgId: ORG_A },
      {
        limit: 1,
        from: "2026-05-01",
        to: "2026-05-03",
        cursor: first.nextCursor!,
      },
    );
    expect(second.orders[0].orderId).not.toBe(first.orders[0].orderId);

    await expect(
      listOrders(fakeEnv, { orgId: ORG_A }, {
        limit: 1,
        from: "2026-05-01",
        to: "2026-05-03",
        cursor: first.nextCursor!,
        customer: CUSTOMER_A_EMAIL,
      }),
    ).rejects.toBeInstanceOf(OrderError);

    const created = await createOrder(fakeEnv, { orgId: ORG_A }, {
      customerId: CUSTOMER_A,
      items: [{ productId: PRODUCT_A, quantity: 2 }],
    });
    expect(created.total).toBe(20);
    expect(created.items[0].unitPrice).toBe(10);

    const rows = await withTenant(owner, ORG_A, async () => {
      const result = await owner.query<{ unit_price: string }>(
        `SELECT unit_price::text
         FROM public.order_items
         WHERE org_id = $1 AND order_id = $2`,
        [ORG_A, created.orderId],
      );
      return result.rows;
    });
    expect(Number(rows[0].unit_price)).toBe(10);
  });

  it("returns identical not-found errors for cross-tenant writes", async () => {
    await expect(
      createOrder(fakeEnv, { orgId: ORG_A }, {
        customerId: CUSTOMER_B,
        items: [{ productId: PRODUCT_A, quantity: 1 }],
      }),
    ).rejects.toThrow("Customer not found.");

    await expect(
      createOrder(fakeEnv, { orgId: ORG_A }, {
        customerId: CUSTOMER_A,
        items: [{ productId: PRODUCT_B, quantity: 1 }],
      }),
    ).rejects.toThrow("One or more products were not found.");
  });
});
