# Step 06 notes

Live MCP endpoint: https://learn-mcp-step-06.alibariz.workers.dev/mcp

## What this step adds

- `list_orders` with date, customer and product filters plus cursor pagination.
- `get_sales_summary` with totals by month, product or customer.
- `create_order` with Zod validation, an all-or-nothing transaction and current product prices copied into the order lines.
- Hyperdrive in front of the production Neon branch, with query caching off.
- A least-privilege `stockroom_app` role with `NOBYPASSRLS`, created in a migration rather than in the Neon console.
- Forced row-level security on every business table, with `USING` and `WITH CHECK` both tied to `current_setting('app.tenant_id', true)`.
- One `forTenant` helper that opens a transaction, sets the tenant with `set_config('app.tenant_id', $1, true)`, runs the tool and commits.

## What pooling changes

A Worker request is short-lived, but a direct Postgres connection is expensive to open and Neon has a finite connection limit. Hyperdrive keeps a pool of warm connections at the edge and hands each Worker request a connection from that pool. The Worker still uses a normal Postgres driver and connection string, but it no longer opens a new database connection for every tool call. That cuts latency and stops bursts of MCP traffic from exhausting Neon connections.

Hyperdrive query caching is turned off. Hyperdrive's cache keys on the SQL text, not on the tenant set inside the transaction. If caching were on, the same `SELECT ... FROM orders` text could return a cached result produced for another company. Turning caching off keeps every request going to Postgres, where row-level security sees the current transaction's `app.tenant_id`.

## Two roles

- `neondb_owner` runs migrations and seed scripts. It has `BYPASSRLS`, so those scripts set the tenant explicitly when they need to read or write business rows.
- `stockroom_app` is the role the Worker uses. It can read and write business rows, cannot change the schema, and has `rolbypassrls = false`. It cannot `TRUNCATE`, create objects in `public` or `staging`, execute functions in those schemas, or read non-`security_invoker` views or materialized views.

## Proving tenant isolation

The database matrix in `test/database.spec.ts` acts as one company against every business table and against each tool. It checks that the other company's rows never appear and that cross-tenant writes are refused.

I planted three bugs and recorded which check caught each one.

| Planted bug | What happened | Which check caught it |
| --- | --- | --- |
| `orders` policy changed to `WITH CHECK (true)` | The connector role could insert a row for another company. | The data matrix's cross-tenant write test failed: `expected true to be false`. |
| `listOrders` opened a client with `withDatabase` instead of `forTenant` | No tenant was set, so RLS failed closed and the tool returned zero of its own rows. | The data matrix's "hides every other tenant's rows from the connector role and the tools" test failed: `expected 0 to be greater than 0`. |
| `list_orders` changed from `WHERE o.org_id = $1` to a condition with no `org_id` | The matrix still passed, because RLS hid the other company's rows anyway. | Only the query check caught it: `list_orders must filter by org_id = $1`. |

The lesson is that RLS protects the rows even when a query forgets its company filter, but the query check is still needed to catch a missing filter before it becomes a future leak (for example if a table loses its policy or a role with `BYPASSRLS` runs the query).

After removing each bug I reran the relevant test and the full database suite: 7 tests passed. The Worker unit suite passes 10 tests.

## Production deploy

- Migrations `0005` to `0008` ran against the production Neon branch.
- The Worker was deployed to `https://learn-mcp-step-06.alibariz.workers.dev/mcp`.
- The temporary `DATABASE_URL` secret was removed after the migrations, so the Worker reaches Neon only through the Hyperdrive binding.
- Unauthenticated `/mcp` returns `401` with a missing authorization header, as expected.

## Production seed data

The production branch had the schema but no sales data for the signed-in company. I copied the demo company into `UymNQLVYCF0rdXKSUwjOuyZxoRbO1SIg` ("Ali Bariz's company"): 6 customers, 6 categories, 6 products, 64 orders, 127 order items and 124 staging rows. The test prompts below should now return orders instead of an empty list.

## How to confirm requests went through Hyperdrive

1. Open the Cloudflare dashboard, go to **Hyperdrive**, and select the `learn-mcp-step-06` configuration.
2. Open its metrics. The query and connection counts should rise while you use the MCP tools in Claude or ChatGPT.
3. The Worker has no direct database connection string: `wrangler.jsonc` binds `HYPERDRIVE`, and `src/db.ts` reads `env.HYPERDRIVE.connectionString`. There is no `DATABASE_URL` secret in production, so a working tool call can only be reaching Neon through Hyperdrive.
4. For a live view while testing, run `npx wrangler tail learn-mcp-step-06` in the step folder and make a tool call. The request appears in the tail, and the Hyperdrive metrics increase.

## Practice

Practice: 1 B, 2 C, 3 A, 4 D, 5 B, 6 A, 7 D, 8 C, 9 C, 10 B

## Reflection

What I learned: how to put Hyperdrive, a least-privilege role and forced row-level security together so a bug in one query does not expose another company's rows.

What was hard and how I got past it: the local Hyperdrive connection and the `pg` module resolution in Vitest both failed at first, so I used a direct local connection string for development and a separate Node config for the database tests.

What I will learn next on my own: how to extend the same tenant-scoped pattern to background jobs, where the user may be removed or demoted after the job starts.
