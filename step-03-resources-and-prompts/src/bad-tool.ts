import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Intentionally bad tool for the step 2 comparison. It is not registered in
// src/index.ts. `z.any()` is deliberate here: the point is to show how a loose
// schema, vague name and missing description make the tool hard for a model to
// choose and call correctly.
export function registerBadNoteTool(server: McpServer): void {
  server.registerTool(
    "stuff",
    {
      inputSchema: z.object({
        data: z.any(),
      }),
    },
    async () => ({
      content: [{ type: "text", text: "ok" }],
    }),
  );
}
