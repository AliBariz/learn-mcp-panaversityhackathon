import type { Client } from "pg";
import type { Identity } from "./identity";

const DATABASE_TIMEOUT_MS = 10_000;

export type DatabaseClient = Client;

let pgModule: Promise<typeof import("pg")> | undefined;

function loadPg(): Promise<typeof import("pg")> {
  pgModule ??= import("pg");
  return pgModule;
}

function databaseConnectionString(env: Env): string {
  const connectionString = env.HYPERDRIVE?.connectionString;
  if (!connectionString) {
    throw new Error("The HYPERDRIVE binding is not configured.");
  }
  return connectionString;
}

export async function connectWithConnectionString(
  connectionString: string,
  applicationName = "learn-mcp-step-06-test",
): Promise<DatabaseClient> {
  const { Client } = await loadPg();
  const client = new Client({
    connectionString,
    application_name: applicationName,
    statement_timeout: DATABASE_TIMEOUT_MS,
    query_timeout: DATABASE_TIMEOUT_MS,
  });

  client.on("error", (error) => {
    console.error("Postgres client error", {
      message: error.message,
      code: (error as { code?: string }).code,
    });
  });

  await client.connect();
  return client;
}

async function openClient(env: Env): Promise<DatabaseClient> {
  return connectWithConnectionString(databaseConnectionString(env));
}

async function closeClient(client: DatabaseClient): Promise<void> {
  try {
    await client.end();
  } catch (error) {
    console.error("Postgres client close error", {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function withDatabase<T>(
  env: Env,
  work: (client: DatabaseClient) => Promise<T>,
): Promise<T> {
  const client = await openClient(env);
  try {
    return await work(client);
  } finally {
    await closeClient(client);
  }
}

export async function forTenant<T>(
  env: Env,
  identity: Pick<Identity, "orgId">,
  work: (client: DatabaseClient) => Promise<T>,
  options: { readOnly?: boolean } = {},
): Promise<T> {
  if (!identity.orgId) {
    throw new Error("A verified company is required.");
  }

  const client = await openClient(env);
  try {
    await client.query(options.readOnly ? "BEGIN READ ONLY" : "BEGIN");
    try {
      await client.query(
        "SELECT set_config('app.tenant_id', $1, true)",
        [identity.orgId],
      );
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    await closeClient(client);
  }
}
