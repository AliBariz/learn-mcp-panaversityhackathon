import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// 2026-07-28 requests carry the protocol version and client capabilities in
// each request's _meta envelope, alongside the standard MCP headers.
const PROTOCOL_VERSION = "2026-07-28";

type JsonRpcResponse = {
  jsonrpc: "2.0";
  id: number;
  result?: {
    content?: Array<{ type: string; text?: string }>;
  };
  error?: { code: number; message: string };
};

async function parseJsonRpcResponse(
  response: Response,
  requestId: number,
): Promise<JsonRpcResponse> {
  const text = await response.text();
  const contentType = response.headers.get("content-type") ?? "";

  if (!contentType.includes("text/event-stream")) {
    return JSON.parse(text) as JsonRpcResponse;
  }

  const events = text
    .split(/\r?\n\r?\n/)
    .flatMap((block) =>
      block
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice("data:".length).trim()),
    )
    .filter(Boolean)
    .map((data) => JSON.parse(data) as JsonRpcResponse);

  const matching = events.find((event) => event.id === requestId);

  if (!matching) {
    throw new Error(`No JSON-RPC response found for request ${requestId}`);
  }

  return matching;
}

async function callGreet(requestId: number, name: string) {
  const response = await exports.default.fetch(
    new Request("https://example.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": PROTOCOL_VERSION,
        "Mcp-Method": "tools/call",
        "Mcp-Name": "greet",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: requestId,
        method: "tools/call",
        params: {
          name: "greet",
          arguments: { name },
          _meta: {
            "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
            "io.modelcontextprotocol/clientInfo": {
              name: "vitest",
              version: "0.1.0",
            },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    }),
  );

  expect(response.status).toBe(200);

  return parseJsonRpcResponse(response, requestId);
}

describe("greet", () => {
  it("keeps 20 concurrent calls isolated", async () => {
    const names = Array.from(
      { length: 20 },
      (_, index) => `Concurrent Caller ${index + 1}`,
    );

    const responses = await Promise.all(
      names.map((name, index) => callGreet(index + 1, name)),
    );

    const greetings = responses.map((response, index) => {
      expect(response.error).toBeUndefined();
      expect(response.result?.content?.[0]).toEqual({
        type: "text",
        text: `Hello, ${names[index]}! Welcome to Stockroom.`,
      });

      return response.result?.content?.[0]?.text;
    });

    expect(new Set(greetings).size).toBe(names.length);
  });
});
