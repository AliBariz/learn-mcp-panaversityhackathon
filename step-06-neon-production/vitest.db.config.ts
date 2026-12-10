import { readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

function readEnvFile(fileName: string): Record<string, string> {
  try {
    const text = readFileSync(path.join(process.cwd(), fileName), "utf8");
    const values: Record<string, string> = {};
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
  } catch {
    return {};
  }
}

for (const fileName of [".dev.vars", ".env.test"]) {
  const values = readEnvFile(fileName);
  for (const [key, value] of Object.entries(values)) {
    process.env[key] ??= value;
  }
}

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/database.spec.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
