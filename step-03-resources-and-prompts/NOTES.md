# Live MCP URL
`https://learn-mcp-step-03.alibariz.workers.dev/mcp`

# Step 03: Resources and prompts

## What this step adds

- A `note://{id}` resource template. `resources/list` advertises every saved note (newest first) and `resources/read` returns the same text `get_note` shows. An unknown id fails with `-32602` (`ResourceNotFoundError`); a KV failure is an `INTERNAL_ERROR`.
- A `summarize_notes` prompt with an optional `tag` argument (a priority such as `high`, or a customer name). The prompt tells the model to call `list_notes`, read the matching `note://` resources, group by customer and put high-priority follow-ups first.
- After a successful `create_note` or `delete_note`, the server calls `handler.notify.resourcesChanged()` so clients that are subscribed to `subscriptions/listen` refresh their resource list.

## The three primitives and who controls them

| Primitive | Controlled by | Shape | Used here for |
| --- | --- | --- | --- |
| Tool | The model | JSON arguments, structured result | Creating, listing, reading and deleting notes |
| Resource | The application/host | URI-addressed, read-only | Showing a note in a picker or an `@` mention |
| Prompt | The user | String arguments, returns messages | A reusable "summarize this week's notes" starting point |

## Gotchas

- In the 2026-07-28 stateless transport the `Mcp-Name` header must echo the name-bearing parameter or the handler returns `400` with `-32020`: the tool name for `tools/call`, the URI for `resources/read`, the prompt name for `prompts/get`. `resources/list` and `prompts/list` need no `Mcp-Name`.
- `handler.notify.resourcesChanged()` is an in-process bus: only subscribers on the same Worker isolate get the notice. That is fine for this step, and it is why the list is also correct on a cold read.
- There is no auth yet (step 4 adds it), so these notes are global to the deployed server, not per user.

## Tests

`npm test` runs 6 tests: the 3 tool tests, 2 resource tests (list plus read, and the `-32602` for an unknown URI) and 1 prompt test (list plus `prompts/get` with and without `tag`).

## Watch the list-changed notification (verified)

Start `npm run dev` first. The server listens on `http://127.0.0.1:8787/mcp`.

Terminal 1 holds a `subscriptions/listen` stream open. In PowerShell 5.1, pipe the body over stdin; passing JSON with spaces straight to `curl.exe` gets split into several arguments.

```powershell
@'
{"jsonrpc":"2.0","id":1,"method":"subscriptions/listen","params":{"notifications":{"resourcesListChanged":true},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientInfo":{"name":"curl","version":"0.1.0"},"io.modelcontextprotocol/clientCapabilities":{}}}}
'@ | curl.exe -sS -N "http://127.0.0.1:8787/mcp" `
  -H "Content-Type: application/json" `
  -H "Accept: text/event-stream" `
  -H "MCP-Protocol-Version: 2026-07-28" `
  -H "Mcp-Method: subscriptions/listen" `
  --data-binary "@-"
```

Terminal 2 creates a note while that stream is open:

```powershell
@'
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"create_note","arguments":{"customer":"Notification Test","content":"Created while the listen stream was open.","priority":"normal"},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientInfo":{"name":"curl","version":"0.1.0"},"io.modelcontextprotocol/clientCapabilities":{}}}}
'@ | curl.exe -sS "http://127.0.0.1:8787/mcp" `
  -H "Content-Type: application/json" `
  -H "Accept: application/json, text/event-stream" `
  -H "MCP-Protocol-Version: 2026-07-28" `
  -H "Mcp-Method: tools/call" `
  -H "Mcp-Name: create_note" `
  --data-binary "@-"
```

Terminal 1 then prints the acknowledgement and the change notice:

```text
event: message
data: {"jsonrpc":"2.0","method":"notifications/subscriptions/acknowledged","params":{"notifications":{"resourcesListChanged":true},"_meta":{"io.modelcontextprotocol/subscriptionId":1}}}

event: message
data: {"jsonrpc":"2.0","method":"notifications/resources/list_changed","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":1}}}
```

On macOS or Linux, the same two requests work with `-d '...'` and single quotes, which avoids the PowerShell quoting problem.

## Why the notification only reaches open streams on the same handler

`createMcpHandler` creates one in-process `ServerEventBus` at module level. A `subscriptions/listen` request opens an SSE stream and registers a listener with a filter (`resourcesListChanged: true` here). `handler.notify.resourcesChanged()` publishes an event to the listeners registered on that same bus, so only clients with an open listen stream on the same Worker isolate see it. A client that never subscribed is not listening and gets nothing; a different isolate (a cold start, another local process, or another deployment) has its own bus and no listeners.

That is fine for this step because the notification is a freshness hint, not the data itself. `resources/list` and `resources/read` stay correct on any isolate and on a cold request, and this step's list has `ttlMs: 0`, so a client re-lists rather than trusting a stale cache. Nothing breaks if a notice is missed. Making notifications cross isolates would need shared state such as a Durable Object or a queue, which arrives in later steps; for now, never make correctness depend on a notification being delivered.

## Why MCP prompts are rarely used, and how a skill differs

A prompt is user-controlled: a person picks `summarize_notes` from the host's prompt list or slash menu, supplies `tag`, and the host expands the returned messages at the start of a task. The 2026-07-28 spec still includes prompts, but few servers rely on them because support and presentation vary from host to host.

A skill served over MCP (step 10) is a `skill://` resource. The difference in three parts:

- **Who picks it.** A prompt is picked by the user; a skill is loaded by the model when the task needs it.
- **When it loads.** A prompt is expanded at the start of the turn the user starts; a skill is read mid-task, so its instructions can be applied as the work changes.
- **Across clients.** A prompt depends on the host drawing a menu and calling `prompts/get`; a skill travels as resource content the model reads, so Claude and ChatGPT behave the same, and it can be versioned and scoped per company.

So keep `summarize_notes` small as a convenience, and move reusable procedures into a skill in step 10.

## Review: tool, resource or prompt?

I reviewed every feature in `src/index.ts`:

| Feature | Primitive | Why | Move? |
| --- | --- | --- | --- |
| `list_notes` (with `limit`, `priority`) | Tool | The model browses notes inside a task and needs ids and text; the filters are tool inputs, not a new primitive | Keep |
| `get_note` | Tool | The model fetches one note by id mid-task; duplicates the resource read on purpose so clients without resource support still work | Keep |
| `create_note` | Tool | Writes state; a resource is read-only and a prompt cannot perform the write | Keep |
| `delete_note` | Tool | Destructive write; must be an action the model can call with clear confirmation | Keep |
| `note://{id}` | Resource | Read-only note text at a stable address that the host or user attaches to the conversation | Keep |
| `summarize_notes` (with `tag`) | Prompt | A person starts a repeated weekly task and supplies the scope; `tag` is a prompt argument | Keep small; move to a skill in step 10 if it grows |
| List-changed notification | Resource capability | A freshness signal for subscribed clients, not a fourth primitive | Keep; never the source of truth |

**Anything to move?** Nothing now. The tools are actions or in-task reads; the resource is the attachable copy; the prompt is the user's starting point. Two things to watch:

- `summarize_notes`: if it accumulates steps, turn it into a skill (step 10), which the model loads when needed and which behaves the same across clients.
- `get_note`: it intentionally overlaps `resources/read`. If every target client supported resources reliably, it could be dropped in favor of the resource, but client support varies, so the tool stays as the portable route.

The list-changed notice is part of the resource capability, not a separate feature to classify.

## Connect the deployed server

Endpoint: `https://learn-mcp-step-03.alibariz.workers.dev/mcp` (no auth yet).

### Claude (claude.ai and Claude Desktop)

Add the connector once on the Claude account; it then works in claude.ai, Claude Desktop and the mobile apps.

1. **Customize > Connectors > + Add > Add custom connector.**
2. Name it **Stockroom Notes** and enter the URL above exactly, including `/mcp`.
3. Choose **No sign-in** (this step has no auth) and add it. The Free plan allows one custom connector, so remove the previous step's first.
4. In a chat, use **+** (lower left) > **Connectors** and enable Stockroom Notes for that conversation.

Then:

- Ask Claude to call `create_note` (or `list_notes`) so a note exists.
- Attach a note as a resource: type `@` and look for the connector's `note://...` entries, or use the attach/connectors menu and pick the note.
- Run the prompt: type `/` and pick `summarize_notes`, or ask "Run summarize_notes with tag high". Leave the tag out for all notes.

If Claude does not show a resource or prompt menu, that is a client display limit, not a server fault. Prove the server with the Inspector below, and use `list_notes`/`get_note` to read the same data.

### ChatGPT

1. Open [ChatGPT Plugins](https://chatgpt.com/plugins) (ChatGPT on the web).
2. **+ > Add custom MCP server.**
3. Name it **Stockroom Notes**, enter the URL above under **Server URL**, and choose **No authentication**.
4. Accept the risk warning and **Create as a plugin**, then install it.
5. In a chat, type `@` and select **Stockroom Notes**.

ChatGPT currently surfaces the tools (create, list, get, delete), not a resource or prompt menu. Use the Inspector to prove resources and prompts, and `@` plus `list_notes`/`get_note` for the same data in a chat.

### MCP Inspector

Quick CLI check:

```powershell
npx @modelcontextprotocol/inspector --cli https://learn-mcp-step-03.alibariz.workers.dev/mcp --transport http --method tools/list
```

Web UI:

```powershell
npx @modelcontextprotocol/inspector --server-url https://learn-mcp-step-03.alibariz.workers.dev/mcp --transport http
```

Then:

1. **Resources > List Resources**, select the `note://...` row, then **Read Resource**.
2. **Prompts > List Prompts**, select `summarize_notes`, set `tag` (or leave it blank), then **Get Prompt**.
3. **Tools** to call `create_note`, `list_notes`, `get_note` or `delete_note`.

The Inspector connects over Streamable HTTP and supports both the modern 2026-07-28 protocol and the legacy era, so it separates a server fault from a client display limit. It recommends Node 24.22.1+; the CLI worked here on Node 24.7.0, but update Node if the web UI refuses to start.

# Practice

1.D
2.A
3.B
4.C
5.D
6.A
7.D
8.C
9.D
10.B

# Reflection

```text
What I learned: I learned the difference between tools, resources, and prompts in MCP, and how each one is used depending on who controls it.
What was hard and how I got past it:: Understanding how resources and prompts work together was a little challenging, especially the notifications.
What I will learn next on my own:I want to learn more about MCP skills and how they can make AI agents more useful.
```
