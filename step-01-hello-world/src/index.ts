import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-01",
    version: "0.1.0",
  });

  server.registerTool(
    "greet",
    {
      description: "Return a friendly greeting for a person by name.",
      inputSchema: z.object({
        name: z.string().min(1).describe("The name of the person to greet."),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ name }) => ({
      content: [{ type: "text", text: `Hello, ${name}! Welcome to Stockroom.` }],
    }),
  );

  server.registerTool(
    "get_time",
    {
      description:
        "Return the current time, optionally in a specific IANA timezone.",
      inputSchema: z.object({
        timezone: z
          .string()
          .min(1)
          .describe(
            "Optional IANA timezone name, such as America/New_York or Europe/London. Defaults to UTC.",
          )
          .optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ timezone }) => {
      const tz = timezone ?? "UTC";

      try {
        const formatted = new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          dateStyle: "full",
          timeStyle: "long",
        }).format(new Date());

        return {
          content: [{ type: "text", text: `Current time in ${tz}: ${formatted}` }],
        };
      } catch {
        return {
          content: [
            {
              type: "text",
              text: `Invalid IANA timezone: "${tz}". Use a name like "UTC" or "America/New_York".`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  return server;
}

// The handler is safe to create once, but the factory must return a new server
// for every request so concurrent MCP calls never share connection state.
const handler = createMcpHandler(createServer, { route: "/mcp" });

export default {
  fetch(request: Request, _env: Env, ctx: ExecutionContext) {
    return handler(request, _env, ctx);
  },
} satisfies ExportedHandler<Env>;
