import pg from "pg";
import { getDatabaseUrl, getEnvValue } from "./env.mjs";

const { Client } = pg;
const sourceOrgDefault = "demo-company";

function parseArgs(argv) {
  const args = {
    orgId: undefined,
    sourceOrg: sourceOrgDefault,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (arg === "--org-id") {
      args.orgId = argv[index + 1];
      index += 1;
    } else if (arg.startsWith("--org-id=")) {
      args.orgId = arg.slice("--org-id=".length);
    } else if (arg === "--source-org") {
      args.sourceOrg = argv[index + 1];
      index += 1;
    } else if (arg.startsWith("--source-org=")) {
      args.sourceOrg = arg.slice("--source-org=".length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!args.orgId || args.orgId.trim() === "") {
    throw new Error("Target company id is required.");
  }
  if (!args.sourceOrg || args.sourceOrg.trim() === "") {
    throw new Error("Source company id cannot be blank.");
  }

  return {
    orgId: args.orgId.trim(),
    sourceOrg: args.sourceOrg.trim(),
    help: args.help,
  };
}

function printHelp() {
  console.log("Usage: npm run db:seed -- --org-id <company-id> [--source-org demo-company]");
  console.log("");
  console.log(
    "Copies the demo company's customers, categories, products, orders and order items into another company.",
  );
  console.log("Find your company id in D1 with:");
  console.log(
    '  npx wrangler d1 execute learn-mcp-step-06-auth --remote --command "SELECT id, name FROM organization;"',
  );
}

async function counts(client, orgId) {
  const { rows } = await client.query(
    `SELECT
       (SELECT count(*)::int FROM public.customers WHERE org_id = $1) AS customers,
       (SELECT count(*)::int FROM public.categories WHERE org_id = $1) AS categories,
       (SELECT count(*)::int FROM public.products WHERE org_id = $1) AS products,
       (SELECT count(*)::int FROM public.orders WHERE org_id = $1) AS orders,
       (SELECT count(*)::int FROM public.order_items WHERE org_id = $1) AS order_items,
       (SELECT count(*)::int FROM staging.flat_sales WHERE org_id = $1) AS flat_rows`,
    [orgId],
  );
  return rows[0];
}

async function snapshotSource(client, sourceOrg) {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [
      sourceOrg,
    ]);
    await client.query(
      `CREATE TEMP TABLE seed_customers ON COMMIT PRESERVE ROWS AS
       SELECT * FROM public.customers WHERE org_id = $1`,
      [sourceOrg],
    );
    await client.query(
      `CREATE TEMP TABLE seed_categories ON COMMIT PRESERVE ROWS AS
       SELECT * FROM public.categories WHERE org_id = $1`,
      [sourceOrg],
    );
    await client.query(
      `CREATE TEMP TABLE seed_products ON COMMIT PRESERVE ROWS AS
       SELECT * FROM public.products WHERE org_id = $1`,
      [sourceOrg],
    );
    await client.query(
      `CREATE TEMP TABLE seed_orders ON COMMIT PRESERVE ROWS AS
       SELECT * FROM public.orders WHERE org_id = $1`,
      [sourceOrg],
    );
    await client.query(
      `CREATE TEMP TABLE seed_order_items ON COMMIT PRESERVE ROWS AS
       SELECT * FROM public.order_items WHERE org_id = $1`,
      [sourceOrg],
    );
    await client.query(
      `CREATE TEMP TABLE seed_flat_sales ON COMMIT PRESERVE ROWS AS
       SELECT * FROM staging.flat_sales WHERE org_id = $1`,
      [sourceOrg],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function copyIntoTarget(client, targetOrg) {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [
      targetOrg,
    ]);

    const customers = await client.query(
      `INSERT INTO public.customers (org_id, customer_id, name, email, city)
       SELECT $1, customer_id, name, email, city
       FROM seed_customers
       ON CONFLICT DO NOTHING`,
      [targetOrg],
    );

    const categories = await client.query(
      `INSERT INTO public.categories (org_id, category_id, name)
       SELECT $1, category_id, name
       FROM seed_categories
       ON CONFLICT DO NOTHING`,
      [targetOrg],
    );

    const products = await client.query(
      `INSERT INTO public.products (org_id, product_id, category_id, name, unit_price)
       SELECT $1, source_product.product_id, target_category.category_id,
              source_product.name, source_product.unit_price
       FROM seed_products AS source_product
       JOIN seed_categories AS source_category
         ON source_category.category_id = source_product.category_id
       JOIN public.categories AS target_category
         ON target_category.org_id = $1
         AND target_category.name = source_category.name
       ON CONFLICT DO NOTHING`,
      [targetOrg],
    );

    const orders = await client.query(
      `INSERT INTO public.orders (org_id, order_id, customer_id, order_date)
       SELECT $1, source_order.order_id, target_customer.customer_id,
              source_order.order_date
       FROM seed_orders AS source_order
       JOIN seed_customers AS source_customer
         ON source_customer.customer_id = source_order.customer_id
       JOIN public.customers AS target_customer
         ON target_customer.org_id = $1
         AND target_customer.email = source_customer.email
       ON CONFLICT DO NOTHING`,
      [targetOrg],
    );

    const orderItems = await client.query(
      `INSERT INTO public.order_items (
         org_id, order_id, line_no, product_id, quantity, unit_price
       )
       SELECT $1, source_item.order_id, source_item.line_no,
              target_product.product_id, source_item.quantity, source_item.unit_price
       FROM seed_order_items AS source_item
       JOIN seed_products AS source_product
         ON source_product.product_id = source_item.product_id
       JOIN public.products AS target_product
         ON target_product.org_id = $1
         AND target_product.name = source_product.name
       JOIN public.orders AS target_order
         ON target_order.org_id = $1
         AND target_order.order_id = source_item.order_id
       ON CONFLICT DO NOTHING`,
      [targetOrg],
    );

    const flatRows = await client.query(
      `INSERT INTO staging.flat_sales (
         order_id, order_date, customer_name, customer_email, customer_city,
         product_name, category, quantity, unit_price, line_total, org_id
       )
       SELECT
         source_flat.order_id, source_flat.order_date, source_flat.customer_name,
         source_flat.customer_email, source_flat.customer_city,
         source_flat.product_name, source_flat.category, source_flat.quantity,
         source_flat.unit_price, source_flat.line_total, $1
       FROM seed_flat_sales AS source_flat
       WHERE NOT EXISTS (
         SELECT 1 FROM staging.flat_sales WHERE org_id = $1
       )`,
      [targetOrg],
    );

    await client.query("COMMIT");

    return {
      customers: customers.rowCount ?? 0,
      categories: categories.rowCount ?? 0,
      products: products.rowCount ?? 0,
      orders: orders.rowCount ?? 0,
      orderItems: orderItems.rowCount ?? 0,
      flatRows: flatRows.rowCount ?? 0,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function tenantCounts(client, orgId) {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [
      orgId,
    ]);
    const result = await counts(client, orgId);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    printHelp();
    return;
  }

  const envOrgId = await getEnvValue("SEED_ORG_ID");
  const seedArgs =
    argv.length > 0 ? argv : envOrgId ? ["--org-id", envOrgId] : [];
  if (seedArgs.length === 0) {
    printHelp();
    throw new Error("Target company id is required.");
  }

  const args = parseArgs(seedArgs);
  if (args.help) {
    printHelp();
    return;
  }

  if (args.orgId === args.sourceOrg) {
    throw new Error(
      `Target company id must be different from the source company id (${args.sourceOrg}).`,
    );
  }

  const client = new Client({
    connectionString: await getDatabaseUrl("db:seed"),
    application_name: "learn-mcp-seed-demo",
  });

  client.on("error", (error) => {
    console.error("Postgres client error", {
      message: error.message,
      code: error.code,
    });
  });

  await client.connect();

  try {
    const source = await tenantCounts(client, args.sourceOrg);
    if (source.order_items === 0) {
      throw new Error(
        `Source company "${args.sourceOrg}" has no seeded sales data. Run npm run db:migrate first.`,
      );
    }

    await snapshotSource(client, args.sourceOrg);
    const inserted = await copyIntoTarget(client, args.orgId);
    const target = await tenantCounts(client, args.orgId);

    console.log(`Copied ${args.sourceOrg} into ${args.orgId}.`);
    console.log("Inserted this run:", inserted);
    console.log("Target company totals:", target);
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
