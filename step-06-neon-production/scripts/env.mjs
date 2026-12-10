import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));

export const projectDir = path.resolve(scriptDir, "..");

export function parseDotEnv(text) {
  const values = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const equals = line.indexOf("=");
    if (equals === -1) {
      continue;
    }
    const key = line.slice(0, equals).trim();
    let value = line.slice(equals + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

export async function readProjectEnv() {
  const envPath = path.join(projectDir, ".dev.vars");
  if (!existsSync(envPath)) {
    return {};
  }
  return parseDotEnv(await readFile(envPath, "utf8"));
}

export async function getEnvValue(key) {
  if (process.env[key]) {
    return process.env[key];
  }
  const values = await readProjectEnv();
  return values[key];
}

export async function getDatabaseUrl(purpose = "db:migrate") {
  const value = await getEnvValue("DATABASE_URL");
  if (value) {
    return value;
  }
  throw new Error(
    `DATABASE_URL is not set. Add it to .dev.vars for local runs, or set the environment variable before running ${purpose}.`,
  );
}
