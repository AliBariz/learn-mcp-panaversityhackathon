import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { getDatabaseUrl, projectDir } from "./env.mjs";

const { Client } = pg;
const migrationsDir = path.join(projectDir, "db", "migrations");
const lockId = 20261209;

async function listMigrations() {
  if (!existsSync(migrationsDir)) {
    return [];
  }
  const entries = await readdir(migrationsDir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && /^\d+_.*\.sql$/.test(entry.name))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right, "en"));
}

async function main() {
  const args = process.argv.slice(2);

  if (args.includes("--help")) {
    console.log("Usage: npm run db:migrate [-- --dry-run]");
    console.log(
      "Applies numbered .sql files in db/migrations in order and records them in schema_migrations.",
    );
    return;
  }

  const migrations = await listMigrations();

  if (migrations.length === 0) {
    console.log("No numbered .sql migrations found in db/migrations.");
    return;
  }

  if (args.includes("--dry-run")) {
    console.log("Migration files, in the order they would run:");
    for (const filename of migrations) {
      console.log(`  ${filename}`);
    }
    return;
  }

  const client = new Client({
    connectionString: await getDatabaseUrl(),
    application_name: "learn-mcp-migrate",
  });

  client.on("error", (error) => {
    console.error("Postgres client error", {
      message: error.message,
      code: error.code,
    });
  });

  await client.connect();

  try {
    await client.query("SELECT pg_advisory_lock($1)", [lockId]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const { rows } = await client.query(
      "SELECT version, checksum FROM schema_migrations",
    );
    const applied = new Map(rows.map((row) => [row.version, row.checksum]));
    let appliedCount = 0;

    for (const filename of migrations) {
      const sql = await readFile(path.join(migrationsDir, filename), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const previousChecksum = applied.get(filename);

      if (previousChecksum) {
        if (previousChecksum !== checksum) {
          throw new Error(
            `${filename} has changed since it was applied. Add a new numbered migration instead of editing an applied file.`,
          );
        }
        continue;
      }

      console.log(`Applying ${filename}`);
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          "INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)",
          [filename, checksum],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
      appliedCount += 1;
    }

    console.log(
      appliedCount === 0
        ? "Database is up to date."
        : `Applied ${appliedCount} migration(s).`,
    );
  } finally {
    await client
      .query("SELECT pg_advisory_unlock($1)", [lockId])
      .catch(() => {});
    await client.end().catch(() => {});
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
