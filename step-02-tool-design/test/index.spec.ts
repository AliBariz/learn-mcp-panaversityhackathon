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
    structuredContent?: unknown;
    isError?: boolean;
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

async function callTool(
  requestId: number,
  name: string,
  args: Record<string, unknown>,
) {
  const response = await exports.default.fetch(
    new Request("https://example.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": PROTOCOL_VERSION,
        "Mcp-Method": "tools/call",
        "Mcp-Name": name,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: requestId,
        method: "tools/call",
        params: {
          name,
          arguments: args,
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

describe("notes tools", () => {
  it("keeps 20 concurrent create_note calls isolated", async () => {
    const customers = Array.from(
      { length: 20 },
      (_, index) => `Concurrent Customer ${index + 1}`,
    );

    const responses = await Promise.all(
      customers.map((customer, index) =>
        callTool(index + 1, "create_note", {
          customer,
          content: `Follow-up with ${customer}.`,
          priority: "normal",
        }),
      ),
    );

    const ids = responses.map((response) => {
      expect(response.error).toBeUndefined();
      expect(response.result?.isError).toBeFalsy();

      const structured = response.result?.structuredContent as {
        note?: { id?: string; customer?: string };
      };
      expect(structured.note?.customer).toBeDefined();

      return structured.note?.id;
    });

    expect(ids.every((id) => typeof id === "string" && id.length > 0)).toBe(
      true,
    );
    expect(new Set(ids).size).toBe(customers.length);
  });

  it("round-trips a note through create, list, get and delete", async () => {
    const created = await callTool(1, "create_note", {
      customer: "Karachi Foods",
      content: "Called Ali; wants a price list on Friday.",
      priority: "high",
    });

    expect(created.result?.isError).toBeFalsy();
    const createdNote = (
      created.result?.structuredContent as {
        note: {
          id: string;
          customer: string;
          content: string;
          priority: string;
          createdAt: string;
        };
      }
    ).note;

    expect(createdNote.customer).toBe("Karachi Foods");
    expect(createdNote.priority).toBe("high");

    const listed = await callTool(2, "list_notes", {
      limit: 50,
      priority: "high",
    });
    const listedNotes = (
      listed.result?.structuredContent as {
        notes: Array<{ id: string }>;
      }
    ).notes;
    expect(listedNotes.some((note) => note.id === createdNote.id)).toBe(true);

    const fetched = await callTool(3, "get_note", { id: createdNote.id });
    const fetchedNote = (
      fetched.result?.structuredContent as { note: { id: string } }
    ).note;
    expect(fetchedNote.id).toBe(createdNote.id);

    const deleted = await callTool(4, "delete_note", { id: createdNote.id });
    const deleteResult = deleted.result?.structuredContent as {
      id: string;
      customer: string;
      deleted: boolean;
    };
    expect(deleteResult).toEqual({
      id: createdNote.id,
      customer: "Karachi Foods",
      deleted: true,
    });

    const missing = await callTool(5, "get_note", { id: createdNote.id });
    expect(missing.result?.isError).toBe(true);
    expect(missing.result?.content?.[0]?.text).toContain("list_notes");
  });

  it("returns an actionable error for invalid input and keeps serving", async () => {
    const invalid = await callTool(10, "create_note", {
      customer: "   ",
      content: "Called Ali about the price list.",
      priority: "normal",
    });

    const message =
      invalid.error?.message ?? invalid.result?.content?.[0]?.text ?? "";
    expect(message.toLowerCase()).toContain("customer");

    const stillWorks = await callTool(11, "list_notes", { limit: 1 });
    expect(stillWorks.error).toBeUndefined();
  });
});
