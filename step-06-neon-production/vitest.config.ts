import { readFileSync } from "node:fs";
import path from "node:path";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

function readDevVars(): Record<string, string> {
  try {
    const text = readFileSync(path.join(process.cwd(), ".dev.vars"), "utf8");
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

const devVars = readDevVars();
const hyperdriveLocal =
  process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??
  devVars.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??
  process.env.TEST_APP_DATABASE_URL ??
  devVars.TEST_APP_DATABASE_URL ??
  "postgresql://test:test@127.0.0.1:5432/test";

process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE =
  hyperdriveLocal;

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
    }),
  ],
  test: {
    include: ["test/index.spec.ts"],
    testTimeout: 60_000,
  },
});
