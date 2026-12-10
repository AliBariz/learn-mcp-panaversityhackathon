import { env } from "cloudflare:workers";
import {
  INTERNAL_ERROR,
  McpServer,
  ProtocolError,
  ResourceNotFoundError,
  ResourceTemplate,
  type AuthInfo,
} from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import {
  answerBusinessQuestion,
  businessQuestionNames,
  businessQuestions,
  compareDesigns,
  describeSchema,
  formatAnswer,
  formatCompare,
  formatSchema,
} from "./business";
import { withDatabase } from "./db";
import {
  authInfoFromRequest,
  identityFromAuthInfo,
  loadIdentity,
  type Identity,
} from "./identity";
import {
  createOrder,
  formatCreatedOrder,
  formatOrderList,
  formatSalesSummary,
  getSalesSummary,
  isIsoDate,
  listOrders,
  OrderError,
} from "./orders";

type NotePriority = "low" | "normal" | "high";

type Note = {
  id: string;
  customer: string;
  content: string;
  priority: NotePriority;
  createdAt: string;
};

const NOTE_PREFIX = "org:";

function notePrefix(identity: Identity): string {
  return `${NOTE_PREFIX}${identity.orgId}:user:${identity.userId}:note:`;
}

function noteKey(identity: Identity, id: string): string {
  return `${notePrefix(identity)}${id}`;
}

function asNote(value: unknown): Note | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.customer !== "string" ||
    typeof record.content !== "string" ||
    (record.priority !== "low" &&
      record.priority !== "normal" &&
      record.priority !== "high") ||
    typeof record.createdAt !== "string"
  ) {
    return null;
  }
  return {
    id: record.id,
    customer: record.customer,
    content: record.content,
    priority: record.priority,
    createdAt: record.createdAt,
  };
}

async function readNote(
  identity: Identity,
  id: string,
): Promise<
  { status: "found"; note: Note } | { status: "missing" } | { status: "error" }
> {
  try {
    const value = await env.NOTES.get(noteKey(identity, id), "json");
    const note = asNote(value);
    return note ? { status: "found", note } : { status: "missing" };
  } catch {
    return { status: "error" };
  }
}

async function putNote(identity: Identity, note: Note): Promise<void> {
  await env.NOTES.put(noteKey(identity, note.id), JSON.stringify(note));
}

function formatNote(note: Note): string {
  return `[${note.priority}] ${note.customer}: ${note.content} (id: ${note.id}, created: ${note.createdAt})`;
}

function errorResult(message: string) {
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true,
  };
}

function notFoundResult(id: string) {
  return errorResult(
    `Note not found: "${id}". Call list_notes to see valid note ids, then retry with one of them.`,
  );
}

function storageErrorResult(action: string) {
  return errorResult(
    `The notes store could not ${action}. This is usually temporary: retry the same call once. If it keeps failing, tell the user the notes service is unavailable.`,
  );
}

function unauthenticatedResult() {
  return errorResult("Sign in with a company to use this tool.");
}

const noteSchema = z.object({
  id: z.string(),
  customer: z.string(),
  content: z.string(),
  priority: z.enum(["low", "normal", "high"]),
  createdAt: z.string(),
});

const businessQuestionSchema = z.enum(businessQuestionNames);
const businessQuestionMenu = businessQuestionNames
  .map((name) => `${name} (${businessQuestions[name].title})`)
  .join("; ");

const businessLimitSchema = z
  .number()
  .int()
  .min(1, { error: "limit must be at least 1." })
  .max(50, { error: "limit must be 50 or less." })
  .default(20)
  .describe("Maximum number of result rows to return. Defaults to 20, max 50.");

const summaryLimitSchema = z
  .number()
  .int()
  .min(1, { error: "limit must be at least 1." })
  .max(50, { error: "limit must be 50 or less." })
  .default(10)
  .describe("Maximum number of summary rows to return. Defaults to 10, max 50.");

const businessRowSchema = z.object({
  label: z.string(),
  value: z.number(),
});

const schemaColumnSchema = z.object({
  name: z.string(),
  dataType: z.string(),
  nullable: z.boolean(),
  defaultValue: z.string().nullable(),
  primaryKey: z.boolean(),
  unique: z.boolean(),
});

const schemaForeignKeySchema = z.object({
  columns: z.array(z.string()),
  referencesSchema: z.string(),
  referencesTable: z.string(),
  referencesColumns: z.array(z.string()),
});

const schemaTableSchema = z.object({
  schema: z.string(),
  name: z.string(),
  columns: z.array(schemaColumnSchema),
  primaryKey: z.array(z.string()),
  uniqueKeys: z.array(z.array(z.string())),
  foreignKeys: z.array(schemaForeignKeySchema),
});

const describeSchemaOutput = z.object({
  tables: z.array(schemaTableSchema),
});

const answerBusinessQuestionOutput = z.object({
  question: businessQuestionSchema,
  title: z.string(),
  valueLabel: z.string(),
  limit: z.number().int(),
  rowCount: z.number().int(),
  rows: z.array(businessRowSchema),
});

const designDifferenceSchema = z.object({
  label: z.string(),
  normalized: z.number().nullable(),
  flat: z.number().nullable(),
  difference: z.number().nullable(),
});

const designAnomalySchema = z.object({
  name: z.string(),
  count: z.number().int(),
  detail: z.string(),
  examples: z.array(z.string()).optional(),
});

const compareDesignsOutput = z.object({
  question: businessQuestionSchema,
  title: z.string(),
  valueLabel: z.string(),
  limit: z.number().int(),
  normalized: z.object({
    rowCount: z.number().int(),
    rows: z.array(businessRowSchema),
  }),
  flat: z.object({
    rowCount: z.number().int(),
    rows: z.array(businessRowSchema),
  }),
  differenceCount: z.number().int(),
  differences: z.array(designDifferenceSchema),
  anomalies: z.array(designAnomalySchema),
  summary: z.string(),
});

const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, {
    error: "Use a date in YYYY-MM-DD format.",
  })
  .refine(isIsoDate, {
    error: "Use a real calendar date in YYYY-MM-DD format.",
  });

const orderRowSchema = z.object({
  orderId: z.string(),
  orderDate: z.string(),
  customerId: z.string(),
  customerName: z.string(),
  customerEmail: z.string(),
  itemCount: z.number().int(),
  total: z.number(),
});

const listOrdersOutput = z.object({
  orders: z.array(orderRowSchema),
  returnedCount: z.number().int(),
  hasMore: z.boolean(),
  nextCursor: z.string().nullable(),
  filters: z.object({
    from: z.string().nullable(),
    to: z.string().nullable(),
    customer: z.string().nullable(),
    product: z.string().nullable(),
    limit: z.number().int(),
  }),
});

const salesSummaryOutput = z.object({
  groupBy: z.enum(["month", "product", "customer"]),
  question: businessQuestionSchema,
  title: z.string(),
  valueLabel: z.string(),
  limit: z.number().int(),
  from: z.string().nullable(),
  to: z.string().nullable(),
  rowCount: z.number().int(),
  total: z.number(),
  rows: z.array(businessRowSchema),
});

const createdOrderLineSchema = z.object({
  lineNo: z.number().int(),
  productId: z.string(),
  productName: z.string(),
  quantity: z.number().int(),
  unitPrice: z.number(),
  lineTotal: z.number(),
});

const createOrderOutput = z.object({
  orderId: z.string(),
  orderDate: z.string(),
  customerId: z.string(),
  customerName: z.string(),
  customerEmail: z.string(),
  itemCount: z.number().int(),
  total: z.number(),
  items: z.array(createdOrderLineSchema),
});

function createServer({
  authInfo,
}: {
  authInfo?: AuthInfo;
}): McpServer {
  const identity = identityFromAuthInfo(authInfo);
  const server = new McpServer({
    name: "learn-mcp-step-06",
    version: "0.1.0",
  });

  server.registerTool(
    "list_notes",
    {
      title: "List notes",
      description:
        "List account notes for Stockroom customers, newest first. Use this to browse existing notes before reading, creating, or deleting one. Returns up to `limit` notes and can filter by priority. Does not return the full note body beyond what is stored in each note; use get_note to fetch a specific note by id.",
      inputSchema: z.object({
        limit: z
          .number()
          .int()
          .min(1, { error: "limit must be at least 1." })
          .max(50, { error: "limit must be 50 or less." })
          .default(20)
          .describe("Maximum number of notes to return. Defaults to 20, max 50."),
        priority: z
          .enum(["low", "normal", "high"], {
            error: "priority must be one of: low, normal, high.",
          })
          .optional()
          .describe(
            "Optional priority filter. Only notes with this priority are returned. Omit to return all priorities.",
          ),
      }),
      outputSchema: z.object({
        count: z.number().int(),
        notes: z.array(noteSchema),
        priority: z.enum(["low", "normal", "high"]).nullable(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ limit, priority }) => {
      if (!identity) {
        return unauthenticatedResult();
      }
      const notes: Note[] = [];
      try {
        const listed = await env.NOTES.list({
          prefix: notePrefix(identity),
          limit: 100,
        });
        for (const key of listed.keys) {
          const value = await env.NOTES.get(key.name, "json");
          const note = asNote(value);
          if (!note) {
            continue;
          }
          if (priority && note.priority !== priority) {
            continue;
          }
          notes.push(note);
        }
      } catch {
        return storageErrorResult("list the stored notes");
      }
      notes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const selected = notes.slice(0, limit);
      const structuredContent = {
        count: selected.length,
        notes: selected,
        priority: priority ?? null,
      };

      if (selected.length === 0) {
        const scope = priority ? ` with priority "${priority}"` : "";
        return {
          content: [
            {
              type: "text",
              text: `No notes found${scope}. Use create_note to add a new account note.`,
            },
          ],
          structuredContent,
        };
      }

      const lines = selected.map((note) => `- ${formatNote(note)}`);
      return {
        content: [
          {
            type: "text",
            text: `Found ${selected.length} note(s):\n${lines.join("\n")}`,
          },
        ],
        structuredContent,
      };
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Get note",
      description:
        "Fetch a single account note by its id. Use this when the user asks about a specific note or when you need the full details for a note id returned by list_notes. Returns an error if the id does not exist.",
      inputSchema: z.object({
        id: z
          .string()
          .min(1, { error: "id is required." })
          .max(100, { error: "id must be 100 characters or fewer." })
          .describe("The exact note id to fetch, for example a value returned by list_notes."),
      }),
      outputSchema: z.object({ note: noteSchema }),
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      if (!identity) {
        return unauthenticatedResult();
      }
      const result = await readNote(identity, id);
      if (result.status === "error") {
        return storageErrorResult("read the note");
      }
      if (result.status === "missing") {
        return notFoundResult(id);
      }

      return {
        content: [{ type: "text", text: formatNote(result.note) }],
        structuredContent: { note: result.note },
      };
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Create note",
      description:
        "Create a new account note for a Stockroom customer. Use this when a sales rep reports a customer interaction, follow-up, request, or commitment that should be saved. Returns the created note including its id for later lookup or deletion.",
      inputSchema: z.object({
        customer: z
          .string()
          .trim()
          .min(1, { error: "customer is required and cannot be blank." })
          .max(100, { error: "customer must be 100 characters or fewer." })
          .describe("Customer or account name the note is about, such as 'Karachi Foods'."),
        content: z
          .string()
          .trim()
          .min(1, { error: "content is required and cannot be blank." })
          .max(2000, { error: "content must be 2000 characters or fewer." })
          .describe(
            "The note text. Include the key facts: who was contacted, what they asked for, and any next step or date.",
          ),
        priority: z
          .enum(["low", "normal", "high"], {
            error: "priority must be one of: low, normal, high.",
          })
          .default("normal")
          .describe(
            "Urgency of the follow-up. Use high for time-sensitive commitments, normal for routine notes, low for background information.",
          ),
      }),
      outputSchema: z.object({ note: noteSchema }),
    },
    async ({ customer, content, priority }) => {
      if (!identity) {
        return unauthenticatedResult();
      }
      const note: Note = {
        id: crypto.randomUUID(),
        customer,
        content,
        priority,
        createdAt: new Date().toISOString(),
      };
      try {
        await putNote(identity, note);
      } catch {
        return storageErrorResult("save the note");
      }
      mcpHandler.notify.resourcesChanged();

      return {
        content: [
          {
            type: "text",
            text: `Created note ${note.id} for ${note.customer} (${note.priority}).`,
          },
        ],
        structuredContent: { note },
      };
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete note",
      description:
        "Permanently delete an account note by its id. Use this only when the user clearly asks to remove a specific note. This cannot be undone. If you do not know the id, call list_notes first to find the correct note.",
      inputSchema: z.object({
        id: z
          .string()
          .min(1, { error: "id is required." })
          .max(100, { error: "id must be 100 characters or fewer." })
          .describe("The exact note id to delete, for example a value returned by list_notes."),
      }),
      outputSchema: z.object({
        id: z.string(),
        customer: z.string(),
        deleted: z.boolean(),
      }),
      annotations: { destructiveHint: true },
    },
    async ({ id }) => {
      if (!identity) {
        return unauthenticatedResult();
      }
      const result = await readNote(identity, id);
      if (result.status === "error") {
        return storageErrorResult("read the note before deleting it");
      }
      if (result.status === "missing") {
        return notFoundResult(id);
      }

      try {
        await env.NOTES.delete(noteKey(identity, id));
      } catch {
        return storageErrorResult("delete the note");
      }
      mcpHandler.notify.resourcesChanged();
      return {
        content: [
          {
            type: "text",
            text: `Deleted note ${result.note.id} for ${result.note.customer}.`,
          },
        ],
        structuredContent: {
          id: result.note.id,
          customer: result.note.customer,
          deleted: true,
        },
      };
    },
  );

  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description:
        "List the people in the signed-in user's company and their roles. Admin only: members get a Forbidden error. Use this when an admin asks who is on their Stockroom team.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        count: z.number().int(),
        members: z.array(
          z.object({
            userId: z.string(),
            name: z.string(),
            email: z.string(),
            role: z.string(),
          }),
        ),
      }),
      annotations: { readOnlyHint: true },
    },
    async () => {
      if (!identity) {
        return unauthenticatedResult();
      }
      if (identity.role !== "admin") {
        return errorResult(
          "Forbidden: only company admins can list company members.",
        );
      }

      let members: Array<{
        userId: string;
        name: string;
        email: string;
        role: string;
      }>;
      try {
        const { results } = await env.DB.prepare(
          `SELECT m.userId AS userId, m.role AS role, u.name AS name, u.email AS email
           FROM member m
           JOIN "user" u ON u.id = m.userId
           WHERE m.organizationId = ?
           ORDER BY u.name ASC`,
        )
          .bind(identity.orgId)
          .all<{
            userId: string;
            name: string;
            email: string;
            role: string;
          }>();
        members = results ?? [];
      } catch {
        return errorResult(
          "The company member list could not be loaded. This is usually temporary: retry the same call once.",
        );
      }

      if (members.length === 0) {
        return {
          content: [{ type: "text", text: "No company members found." }],
          structuredContent: { count: 0, members: [] },
        };
      }

      const lines = members.map(
        (member) => `- ${member.name} <${member.email}> (${member.role})`,
      );
      return {
        content: [
          {
            type: "text",
            text: `Found ${members.length} company member(s):\n${lines.join("\n")}`,
          },
        ],
        structuredContent: { count: members.length, members },
      };
    },
  );

  server.registerTool(
    "database_health",
    {
      title: "Database health",
      description:
        "Check the connection from this server to Stockroom's Neon Postgres business database. Use this when the user asks whether the database is connected, or after a database error, to tell a connection problem from a query problem. Read-only: it runs one fixed query and changes nothing.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        ok: z.boolean(),
        database: z.string(),
        serverTime: z.string(),
        version: z.string(),
      }),
      annotations: { readOnlyHint: true },
    },
    async () => {
      if (!identity) {
        return unauthenticatedResult();
      }
      try {
        const row = await withDatabase(env, async (client) => {
          const result = await client.query<{
            database: string;
            server_time: string;
            version: string;
          }>(
            "SELECT current_database() AS database, now()::text AS server_time, version() AS version",
          );
          return result.rows[0];
        });
        if (!row) {
          return errorResult(
            "The business database returned no health row. Retry once; if it keeps happening, tell the user the database is unavailable.",
          );
        }
        return {
          content: [
            {
              type: "text",
              text: `Connected to ${row.database} at ${row.server_time}.`,
            },
          ],
          structuredContent: {
            ok: true,
            database: row.database,
            serverTime: row.server_time,
            version: row.version,
          },
        };
      } catch {
        return errorResult(
          "The business database could not be reached. This is usually a connection or secret problem: check the HYPERDRIVE binding and the Neon branch, then retry once.",
        );
      }
    },
  );

  server.registerTool(
    "describe_schema",
    {
      title: "Describe schema",
      description:
        "Describe Stockroom's sales database schema: the normalized public tables and the staging.flat_sales spreadsheet, including their columns, primary keys, unique keys and foreign keys. Use this when the user asks how the sales data is structured, what a table or column means, or why the schema is normalized. Read-only: returns schema metadata only, never table rows and never SQL.",
      inputSchema: z.object({}),
      outputSchema: describeSchemaOutput,
      annotations: { readOnlyHint: true },
    },
    async () => {
      if (!identity) {
        return unauthenticatedResult();
      }
      try {
        const result = await describeSchema(env);
        return {
          content: [{ type: "text", text: formatSchema(result) }],
          structuredContent: result,
        };
      } catch {
        return errorResult(
          "The schema could not be read. This is usually a database connection problem: check the HYPERDRIVE binding and the Neon branch, then retry once.",
        );
      }
    },
  );

  server.registerTool(
    "answer_business_question",
    {
      title: "Answer business question",
      description: `Answer one fixed business question for the signed-in user's company: ${businessQuestionMenu}. Use this when the user asks for revenue, top products, best customers, order counts, average order value, category or city totals, or repeat customers. The server runs a reviewed, parameterized query chosen by the question enum and scoped to the signed-in company; never send SQL. Read-only.`,
      inputSchema: z.object({
        question: businessQuestionSchema.describe(
          `The named question to answer. One of: ${businessQuestionMenu}.`,
        ),
        limit: businessLimitSchema,
      }),
      outputSchema: answerBusinessQuestionOutput,
      annotations: { readOnlyHint: true },
    },
    async ({ question, limit }) => {
      if (!identity) {
        return unauthenticatedResult();
      }
      try {
        const result = await answerBusinessQuestion(
          env,
          identity,
          question,
          limit,
        );
        return {
          content: [{ type: "text", text: formatAnswer(result) }],
          structuredContent: result,
        };
      } catch {
        return errorResult(
          "The business question could not be answered. This is usually a database connection or query problem: retry the same call once. If it keeps failing, tell the user the sales database is unavailable.",
        );
      }
    },
  );

  server.registerTool(
    "compare_designs",
    {
      title: "Compare flat and normalized designs",
      description:
        "Compare the same fixed business question against Stockroom's messy staging.flat_sales spreadsheet and the normalized tables for the signed-in user's company. Use this when the user asks why normalization matters, whether the old spreadsheet gives different answers, or wants anomalies such as repeated customer details, comma-separated product cells or mismatched product labels. The server runs only the fixed query behind the selected question plus a flat-table anomaly scan; never send SQL. Read-only.",
      inputSchema: z.object({
        question: businessQuestionSchema.describe(
          `The named question to compare. One of: ${businessQuestionMenu}.`,
        ),
        limit: businessLimitSchema,
      }),
      outputSchema: compareDesignsOutput,
      annotations: { readOnlyHint: true },
    },
    async ({ question, limit }) => {
      if (!identity) {
        return unauthenticatedResult();
      }
      try {
        const result = await compareDesigns(
          env,
          identity,
          question,
          limit,
        );
        return {
          content: [{ type: "text", text: formatCompare(result) }],
          structuredContent: result,
        };
      } catch {
        return errorResult(
          "The design comparison could not run. This is usually a database connection problem: check DATABASE_URL and the staging data, then retry once.",
        );
      }
    },
  );

  server.registerTool(
    "list_orders",
    {
      title: "List orders",
      description:
        "List orders for the signed-in user's company, newest first, with filters and cursor pagination. Use this when the user asks to browse orders, see recent orders, or find orders for a customer, product or date range. Returns one page of orders with item counts and totals, plus a nextCursor when more pages exist. Read-only; never send SQL.",
      inputSchema: z.object({
        limit: businessLimitSchema,
        cursor: z
          .string()
          .max(500, { error: "cursor is too long." })
          .optional()
          .describe(
            "Opaque nextCursor from a previous list_orders result. Omit for the first page. Keep the same filters when continuing.",
          ),
        from: isoDateSchema
          .optional()
          .describe("Optional inclusive start date in YYYY-MM-DD format."),
        to: isoDateSchema
          .optional()
          .describe("Optional inclusive end date in YYYY-MM-DD format."),
        customer: z
          .string()
          .trim()
          .min(1, { error: "customer cannot be blank." })
          .max(100, { error: "customer must be 100 characters or fewer." })
          .optional()
          .describe(
            "Optional exact customer email or name, case-insensitive. Omit to include all customers.",
          ),
        product: z
          .string()
          .trim()
          .min(1, { error: "product cannot be blank." })
          .max(100, { error: "product must be 100 characters or fewer." })
          .optional()
          .describe(
            "Optional exact product id or name, case-insensitive. Omit to include all products.",
          ),
      }),
      outputSchema: listOrdersOutput,
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      if (!identity) {
        return unauthenticatedResult();
      }
      try {
        const result = await listOrders(env, identity, args);
        return {
          content: [{ type: "text", text: formatOrderList(result) }],
          structuredContent: result,
        };
      } catch (error) {
        if (error instanceof OrderError) {
          return errorResult(error.message);
        }
        return errorResult(
          "The order list could not be loaded. This is usually a database connection problem: check the Hyperdrive binding and the Neon branch, then retry once.",
        );
      }
    },
  );

  server.registerTool(
    "get_sales_summary",
    {
      title: "Get sales summary",
      description:
        "Summarize sales for the signed-in user's company by month, product or customer, with optional date filters. Use this when the user asks for totals, top products, best customers or monthly revenue. Returns a small ranked result with a total, not raw rows. Read-only; never send SQL.",
      inputSchema: z.object({
        groupBy: z
          .enum(["month", "product", "customer"], {
            error: "groupBy must be one of: month, product, customer.",
          })
          .describe(
            "How to group the totals: month for monthly revenue, product for top products by revenue, customer for best customers by revenue.",
          ),
        limit: summaryLimitSchema,
        from: isoDateSchema
          .optional()
          .describe("Optional inclusive start date in YYYY-MM-DD format."),
        to: isoDateSchema
          .optional()
          .describe("Optional inclusive end date in YYYY-MM-DD format."),
      }),
      outputSchema: salesSummaryOutput,
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      if (!identity) {
        return unauthenticatedResult();
      }
      try {
        const result = await getSalesSummary(env, identity, args);
        return {
          content: [{ type: "text", text: formatSalesSummary(result) }],
          structuredContent: result,
        };
      } catch (error) {
        if (error instanceof OrderError) {
          return errorResult(error.message);
        }
        return errorResult(
          "The sales summary could not be loaded. This is usually a database connection problem: check the Hyperdrive binding and the Neon branch, then retry once.",
        );
      }
    },
  );

  server.registerTool(
    "create_order",
    {
      title: "Create order",
      description:
        "Create a sales order for the signed-in user's company. Use this only when the user clearly asks to place an order and has supplied a customer and one or more products with quantities. The server validates that the customer and products belong to the company, copies the current product prices, and inserts the order and every line in one transaction. Never accept a price from the caller. If any line fails, nothing is saved.",
      inputSchema: z.object({
        customerId: z
          .string()
          .trim()
          .min(1, { error: "customerId is required." })
          .max(100, { error: "customerId must be 100 characters or fewer." })
          .describe(
            "Exact customer id for the company, for example a customerId returned by list_orders.",
          ),
        orderDate: isoDateSchema
          .optional()
          .describe(
            "Optional order date in YYYY-MM-DD format. Defaults to today in UTC.",
          ),
        items: z
          .array(
            z.object({
              productId: z
                .string()
                .trim()
                .min(1, { error: "productId is required." })
                .max(100, {
                  error: "productId must be 100 characters or fewer.",
                })
                .describe(
                  "Exact product id for the company, for example a productId from the catalog.",
                ),
              quantity: z
                .number()
                .int()
                .min(1, { error: "quantity must be at least 1." })
                .max(10000, { error: "quantity must be 10000 or less." })
                .describe("Whole number of units to order."),
            }),
          )
          .min(1, { error: "An order must have at least one item." })
          .max(50, { error: "An order may have at most 50 items." })
          .refine(
            (items) =>
              new Set(items.map((item) => item.productId)).size ===
              items.length,
            { error: "Each product may appear only once in an order." },
          )
          .describe("Order lines. Each product may appear once."),
      }),
      outputSchema: createOrderOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async (args) => {
      if (!identity) {
        return unauthenticatedResult();
      }
      try {
        const result = await createOrder(env, identity, args);
        return {
          content: [{ type: "text", text: formatCreatedOrder(result) }],
          structuredContent: result,
        };
      } catch (error) {
        if (error instanceof OrderError) {
          return errorResult(error.message);
        }
        return errorResult(
          "The order could not be created. Nothing was saved. This is usually a database connection problem: check the Hyperdrive binding and the Neon branch, then retry once.",
        );
      }
    },
  );

  const noteResourceTemplate = new ResourceTemplate("note://{id}", {
    list: async () => {
      if (!identity) {
        throw new ProtocolError(
          INTERNAL_ERROR,
          "Sign in with a company to list notes.",
        );
      }
      try {
        const listed = await env.NOTES.list({
          prefix: notePrefix(identity),
          limit: 100,
        });
        const notes: Note[] = [];
        for (const key of listed.keys) {
          const value = await env.NOTES.get(key.name, "json");
          const note = asNote(value);
          if (note) {
            notes.push(note);
          }
        }
        notes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return {
          resources: notes.map((note) => ({
            uri: `note://${note.id}`,
            name: note.id,
            title: `${note.customer} note`,
            description: `[${note.priority}] ${note.content}`,
            mimeType: "text/plain",
          })),
        };
      } catch {
        throw new ProtocolError(
          INTERNAL_ERROR,
          "The notes store could not list notes.",
        );
      }
    },
  });

  server.registerResource(
    "note",
    noteResourceTemplate,
    {
      title: "Account note",
      description:
        "A saved note for a Stockroom customer, addressed by its id. Read-only: use the notes tools to create or delete notes.",
      mimeType: "text/plain",
    },
    async (uri, variables) => {
      const rawId = variables.id;
      const id = Array.isArray(rawId) ? rawId[0] : rawId;
      if (!id) {
        throw new ResourceNotFoundError(uri.href);
      }
      if (!identity) {
        throw new ProtocolError(
          INTERNAL_ERROR,
          "Sign in with a company to read notes.",
        );
      }
      const result = await readNote(identity, id);
      if (result.status === "error") {
        throw new ProtocolError(
          INTERNAL_ERROR,
          "The notes store could not read the note.",
        );
      }
      if (result.status === "missing") {
        throw new ResourceNotFoundError(uri.href);
      }
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/plain",
            text: formatNote(result.note),
          },
        ],
      };
    },
  );

  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize notes",
      description:
        "Summarize the week's Stockroom account notes, optionally scoped to one tag (a priority such as high, or a customer name).",
      argsSchema: z.object({
        tag: z
          .string()
          .trim()
          .max(50, { error: "tag must be 50 characters or fewer." })
          .optional()
          .describe(
            "Optional scope: a priority (low, normal, high) or a customer name.",
          ),
      }),
    },
    ({ tag }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              "Summarize Stockroom's account notes for a weekly review.",
              "",
              tag
                ? `Scope: only notes that match "${tag}". If it is a priority (low, normal, high), pass it as list_notes's priority filter; otherwise match it against each returned note's customer name.`
                : "Scope: all notes.",
              "",
              "1. Call list_notes to see the notes in scope.",
              "2. For each note you plan to mention, read its note://{id} resource so you quote the stored text.",
              "3. Group the summary by customer. Put high-priority follow-ups and any dates first.",
              "4. If no notes match, say so and suggest create_note.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  return server;
}

export const mcpHandler = createMcpHandler(createServer, { route: "/mcp" });

function isAuthPath(pathname: string): boolean {
  return (
    pathname === "/api/auth" ||
    pathname.startsWith("/api/auth/") ||
    pathname.startsWith("/oauth2/") ||
    pathname.startsWith("/.well-known/")
  );
}

function forbiddenResponse(message: string): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32000, message },
    }),
    {
      status: 403,
      headers: { "content-type": "application/json" },
    },
  );
}

export default {
  async fetch(request: Request, _env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);

    if (url.pathname === "/sign-in") {
      const { signInPage } = await import("./pages");
      return signInPage();
    }

    if (url.pathname === "/consent") {
      const [{ createAuth }, { verifyOAuthQueryParams }, { consentPage, invalidConsentPage }] =
        await Promise.all([
          import("./auth"),
          import("@better-auth/oauth-provider"),
          import("./pages"),
        ]);
      const signed = new Set([
        "sig",
        "ba_param",
        ...url.searchParams.getAll("ba_param"),
      ]);
      const query = new URLSearchParams(
        [...url.searchParams].filter(([key]) => signed.has(key)),
      ).toString();
      const auth = createAuth(_env, url.origin);
      const { secret } = await auth.$context;
      if (!(await verifyOAuthQueryParams(query, secret))) {
        return invalidConsentPage();
      }
      const clientId = url.searchParams.get("client_id");
      const redirectUri = url.searchParams.get("redirect_uri");
      if (!clientId || !redirectUri) {
        return invalidConsentPage();
      }
      return consentPage({
        clientId,
        redirectUri,
        scope: url.searchParams.get("scope") ?? "",
      });
    }

    if (isAuthPath(url.pathname)) {
      const { createAuth } = await import("./auth");
      return createAuth(_env, url.origin).handler(request);
    }

    if (url.pathname === "/mcp") {
      const [{ createAuth }, { requireMcpAuth }] = await Promise.all([
        import("./auth"),
        import("@better-auth/mcp"),
      ]);
      const auth = createAuth(_env, url.origin);
      const protectedHandler = requireMcpAuth(
        auth,
        async (req, claims) => {
          const identity = await loadIdentity(_env.DB, claims);
          if (!identity) {
            return forbiddenResponse(
              "No company membership for this access token.",
            );
          }
          return mcpHandler.fetch(req, {
            authInfo: authInfoFromRequest(req, claims, identity),
          });
        },
        { resource: `${url.origin}/mcp` },
      );
      return protectedHandler(request);
    }

    return mcpHandler(request, _env, ctx);
  },
} satisfies ExportedHandler<Env>;
