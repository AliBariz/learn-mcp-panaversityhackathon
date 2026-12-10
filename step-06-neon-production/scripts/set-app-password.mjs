import pg from "pg";
import { getDatabaseUrl } from "./env.mjs";

const { Client } = pg;
const rolePattern = /^[a-z_][a-z0-9_]*$/;

function parseRole(argv) {
  let role = "stockroom_app";
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      return null;
    }
    if (arg === "--role") {
      role = argv[index + 1];
      index += 1;
    } else if (arg.startsWith("--role=")) {
      role = arg.slice("--role=".length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!role || !rolePattern.test(role)) {
    throw new Error("Role name must be a lowercase Postgres identifier.");
  }
  return role;
}

function printHelp() {
  console.log("Usage: APP_DB_PASSWORD=... npm run db:set-password [-- --role stockroom_app]");
  console.log("");
  console.log(
    "Sets the password for the least-privilege connector role using the owner DATABASE_URL.",
  );
  console.log(
    "Set DATABASE_URL to the direct owner URL for the branch you are configuring.",
  );
  console.log(
    "The password is read from APP_DB_PASSWORD and is never written by this script.",
  );
  console.log("");
  console.log("Generate a password with:");
  console.log('  node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64url\'))"');
}

async function main() {
  const role = parseRole(process.argv.slice(2));
  if (!role) {
    printHelp();
    return;
  }

  const password = process.env.APP_DB_PASSWORD;
  if (!password) {
    printHelp();
    throw new Error("APP_DB_PASSWORD is required.");
  }
  if (password.length < 32) {
    throw new Error("APP_DB_PASSWORD must be at least 32 characters.");
  }

  const client = new Client({
    connectionString: await getDatabaseUrl("db:set-password"),
    application_name: "learn-mcp-set-app-password",
  });

  client.on("error", (error) => {
    console.error("Postgres client error", {
      message: error.message,
      code: error.code,
    });
  });

  await client.connect();
  try {
    const escapedPassword = password.replace(/'/g, "''");
    await client.query(
      `ALTER ROLE ${role} WITH PASSWORD '${escapedPassword}'`,
    );
    console.log(`Password set for ${role}.`);
    console.log(
      "Build the direct app-role URL once, store it in your password manager, and never commit it.",
    );
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
