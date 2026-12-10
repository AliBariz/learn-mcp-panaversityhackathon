import { exports } from "cloudflare:workers";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { mcpHandler } from "../src/index";

// 2026-07-28 requests carry the protocol version and client capabilities in
// each request's _meta envelope, alongside the standard MCP headers.
const PROTOCOL_VERSION = "2026-07-28";

function testAuthInfo(
  userId: string,
  orgId: string,
  role: "member" | "admin",
): AuthInfo {
  return {
    token: `vitest-token-${userId}`,
    clientId: "vitest",
    scopes: ["openid", "profile", "email"],
    extra: { userId, orgId, role },
  };
}

const ADMIN_AUTH_INFO = testAuthInfo("vitest-admin", "vitest-org", "admin");

type JsonRpcResponse = {
  jsonrpc: "2.0";
  id: number;
  result?: {
    content?: Array<{ type: string; text?: string }>;
    structuredContent?: unknown;
    isError?: boolean;
    resources?: Array<{
      uri: string;
      name: string;
      title?: string;
      description?: string;
    }>;
    contents?: Array<{ uri: string; mimeType?: string; text?: string }>;
    prompts?: Array<{
      name: string;
      arguments?: Array<{ name: string; required?: boolean }>;
    }>;
    messages?: Array<{
      role: string;
      content: { type: string; text?: string };
    }>;
    tools?: Array<{
      name: string;
      description?: string;
      inputSchema?: {
        type?: string;
        properties?: Record<string, unknown>;
        required?: string[];
      };
      annotations?: { readOnlyHint?: boolean };
    }>;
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

async function callMethod(
  requestId: number,
  method: string,
  params: Record<string, unknown>,
  name?: string,
  authInfo: AuthInfo = ADMIN_AUTH_INFO,
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": PROTOCOL_VERSION,
    "Mcp-Method": method,
  };
  if (name) {
    headers["Mcp-Name"] = name;
  }

  const response = await mcpHandler.fetch(
    new Request("https://example.com/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: requestId,
        method,
        params: {
          ...params,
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
    { authInfo },
  );

  expect(response.status).toBe(200);

  return parseJsonRpcResponse(response, requestId);
}

async function callTool(
  requestId: number,
  name: string,
  args: Record<string, unknown>,
  authInfo: AuthInfo = ADMIN_AUTH_INFO,
) {
  return callMethod(
    requestId,
    "tools/call",
    { name, arguments: args },
    name,
    authInfo,
  );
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

describe("company isolation", () => {
  it("does not let one user read or list another user's notes", async () => {
    const userA = testAuthInfo("user-a", "org-shared", "member");
    const userB = testAuthInfo("user-b", "org-shared", "member");

    const created = await callTool(
      200,
      "create_note",
      {
        customer: "Karachi Foods",
        content: "Private follow-up for user A.",
        priority: "normal",
      },
      userA,
    );
    const noteId = (
      created.result?.structuredContent as { note: { id: string } }
    ).note.id;

    const readByB = await callTool(201, "get_note", { id: noteId }, userB);
    expect(readByB.result?.isError).toBe(true);
    expect(readByB.result?.content?.[0]?.text).toContain("not found");

    const listByB = await callTool(202, "list_notes", { limit: 50 }, userB);
    const notesByB = (
      listByB.result?.structuredContent as { notes: Array<{ id: string }> }
    ).notes;
    expect(notesByB.some((note) => note.id === noteId)).toBe(false);
  });

  it("refuses list_company_members to a member", async () => {
    const member = testAuthInfo("member-1", "org-shared", "member");
    const denied = await callTool(210, "list_company_members", {}, member);

    expect(denied.result?.isError).toBe(true);
    expect((denied.result?.content?.[0]?.text ?? "").toLowerCase()).toContain(
      "admin",
    );
  });
});

describe("notes resources", () => {
  it("lists and reads each note as a note:// resource", async () => {
    const created = await callTool(100, "create_note", {
      customer: "Karachi Foods",
      content: "Called Ali; wants a price list on Friday.",
      priority: "high",
    });
    const note = (
      created.result?.structuredContent as {
        note: { id: string; customer: string; content: string };
      }
    ).note;

    const listed = await callMethod(101, "resources/list", {});
    expect(listed.error).toBeUndefined();
    const match = (listed.result?.resources ?? []).find(
      (resource) => resource.uri === `note://${note.id}`,
    );
    expect(match).toBeDefined();
    expect(match?.name).toBe(note.id);

    const read = await callMethod(
      102,
      "resources/read",
      { uri: `note://${note.id}` },
      `note://${note.id}`,
    );
    expect(read.error).toBeUndefined();
    const text = read.result?.contents?.[0]?.text ?? "";
    expect(text).toContain("Karachi Foods");
    expect(text).toContain("price list");
  });

  it("returns a resource-not-found error for an unknown note URI", async () => {
    const missing = await callMethod(
      103,
      "resources/read",
      { uri: "note://does-not-exist" },
      "note://does-not-exist",
    );
    expect(missing.error?.code).toBe(-32602);
  });
});

describe("notes prompt", () => {
  it("lists summarize_notes and returns instructions to use the tools and resources", async () => {
    const listed = await callMethod(104, "prompts/list", {});
    expect(listed.error).toBeUndefined();
    const prompt = (listed.result?.prompts ?? []).find(
      (candidate) => candidate.name === "summarize_notes",
    );
    expect(prompt).toBeDefined();
    expect(prompt?.arguments?.some((arg) => arg.name === "tag")).toBe(true);

    const all = await callMethod(
      105,
      "prompts/get",
      { name: "summarize_notes", arguments: {} },
      "summarize_notes",
    );
    const allText = all.result?.messages?.[0]?.content?.text ?? "";
    expect(allText).toContain("list_notes");
    expect(allText).toContain("note://");

    const tagged = await callMethod(
      106,
      "prompts/get",
      { name: "summarize_notes", arguments: { tag: "high" } },
      "summarize_notes",
    );
    const taggedText = tagged.result?.messages?.[0]?.content?.text ?? "";
    expect(taggedText).toContain("high");
  });
});

describe("business tools", () => {
  it("registers read-only business tools and a create_order tool that never accepts SQL", async () => {
    const listed = await callMethod(300, "tools/list", {});
    expect(listed.error).toBeUndefined();

    const tools = listed.result?.tools ?? [];
    const readOnlyNames = [
      "describe_schema",
      "answer_business_question",
      "compare_designs",
      "list_orders",
      "get_sales_summary",
    ];

    for (const name of readOnlyNames) {
      const tool = tools.find((candidate) => candidate.name === name);
      expect(tool).toBeDefined();
      expect(tool?.annotations?.readOnlyHint).toBe(true);
      expect(tool?.description ?? "").toMatch(/Read-only/);
    }

    const createOrder = tools.find((tool) => tool.name === "create_order");
    expect(createOrder).toBeDefined();
    expect(createOrder?.annotations?.readOnlyHint).toBe(false);

    const businessSchema = JSON.stringify(
      tools.find((tool) => tool.name === "answer_business_question")
        ?.inputSchema,
    );
    expect(businessSchema).toContain("monthly_revenue");
    expect(businessSchema).toContain("top_products");
    expect(businessSchema).not.toContain('"sql"');

    const compareSchema = JSON.stringify(
      tools.find((tool) => tool.name === "compare_designs")?.inputSchema,
    );
    expect(compareSchema).toContain("monthly_revenue");
    expect(compareSchema).not.toContain('"sql"');

    const orderSchema = JSON.stringify(createOrder?.inputSchema);
    expect(orderSchema).toContain("customerId");
    expect(orderSchema).toContain("productId");
    expect(orderSchema).not.toContain("unitPrice");
    expect(orderSchema).not.toContain('"sql"');
  });
});

describe("mcp auth", () => {
  it("challenges unauthenticated /mcp requests with discovery metadata", async () => {
    const response = await exports.default.fetch(
      new Request("https://example.com/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      }),
    );

    expect(response.status).toBe(401);
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain("resource_metadata");
    expect(challenge).toContain("/.well-known/oauth-protected-resource");
  });
});
