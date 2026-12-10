import { env } from "cloudflare:workers";
import {
  INTERNAL_ERROR,
  McpServer,
  ProtocolError,
  ResourceNotFoundError,
  ResourceTemplate,
} from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

type NotePriority = "low" | "normal" | "high";

type Note = {
  id: string;
  customer: string;
  content: string;
  priority: NotePriority;
  createdAt: string;
};

const NOTE_PREFIX = "note:";

function noteKey(id: string): string {
  return `${NOTE_PREFIX}${id}`;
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

async function readNote(id: string): Promise<
  { status: "found"; note: Note } | { status: "missing" } | { status: "error" }
> {
  try {
    const value = await env.NOTES.get(noteKey(id), "json");
    const note = asNote(value);
    return note ? { status: "found", note } : { status: "missing" };
  } catch {
    return { status: "error" };
  }
}

async function putNote(note: Note): Promise<void> {
  await env.NOTES.put(noteKey(note.id), JSON.stringify(note));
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

const noteSchema = z.object({
  id: z.string(),
  customer: z.string(),
  content: z.string(),
  priority: z.enum(["low", "normal", "high"]),
  createdAt: z.string(),
});

function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-03",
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
      const notes: Note[] = [];
      try {
        const listed = await env.NOTES.list({ prefix: NOTE_PREFIX, limit: 100 });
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
      const result = await readNote(id);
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
      const note: Note = {
        id: crypto.randomUUID(),
        customer,
        content,
        priority,
        createdAt: new Date().toISOString(),
      };
      try {
        await putNote(note);
      } catch {
        return storageErrorResult("save the note");
      }
      handler.notify.resourcesChanged();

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
      const result = await readNote(id);
      if (result.status === "error") {
        return storageErrorResult("read the note before deleting it");
      }
      if (result.status === "missing") {
        return notFoundResult(id);
      }

      try {
        await env.NOTES.delete(noteKey(id));
      } catch {
        return storageErrorResult("delete the note");
      }
      handler.notify.resourcesChanged();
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

  const noteResourceTemplate = new ResourceTemplate("note://{id}", {
    list: async () => {
      try {
        const listed = await env.NOTES.list({ prefix: NOTE_PREFIX, limit: 100 });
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
      const result = await readNote(id);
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

const handler = createMcpHandler(createServer, { route: "/mcp" });

export default {
  fetch(request: Request, _env: Env, ctx: ExecutionContext) {
    return handler(request, _env, ctx);
  },
} satisfies ExportedHandler<Env>;
