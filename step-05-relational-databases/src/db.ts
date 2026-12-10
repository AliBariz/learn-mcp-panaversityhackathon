import type { Client } from "pg";

const DATABASE_TIMEOUT_MS = 10_000;

export type DatabaseClient = Client;

let pgModule: Promise<typeof import("pg")> | undefined;

function loadPg(): Promise<typeof import("pg")> {
  pgModule ??= import("pg");
  return pgModule;
}

export async function withDatabase<T>(
  env: Env,
  work: (client: DatabaseClient) => Promise<T>,
): Promise<T> {
  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured.");
  }

  const { Client } = await loadPg();
  const client = new Client({
    connectionString: env.DATABASE_URL,
    application_name: "learn-mcp-step-05",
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

  try {
    return await work(client);
  } finally {
    try {
      await client.end();
    } catch (error) {
      console.error("Postgres client close error", {
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
