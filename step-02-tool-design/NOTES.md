# Live MCP URL
`https://learn-mcp-step-02.alibariz.workers.dev/mcp`

# Step 01 Notes

Minimal remote MCP server for Stockroom, with two read-only tools: `greet` and `get_time`. There is no authentication yet.

## Run locally

```powershell
npm install
npm run dev
```

Local MCP endpoint: `http://127.0.0.1:8787/mcp`

## Test

```powershell
npm test
npm run typecheck
npx tsc -p test/tsconfig.json
```

The test sends 20 concurrent `greet` calls and checks that every response keeps its own caller's name.

## Deploy

```powershell
npx wrangler login
npm run deploy
```

Live MCP endpoint:

```text
https://learn-mcp-step-01.alibariz.workers.dev/mcp
```

## Try it

```powershell
npx @modelcontextprotocol/inspector --cli https://learn-mcp-step-01.alibariz.workers.dev/mcp --transport http --method tools/list
```

Opening `/mcp` in a browser returns `Method not allowed`; that is expected because MCP clients use POST requests.

# Reflection
```text
By creating this project, I learned how to create a custom MCP server which connects to Claude and ChatGPT and works in real time. To be honest, this step was not that hard and I will try to learn to create bigger MCP servers that work in real world.
```

# Step 02: Bad tool vs good tool

`src/bad-tool.ts` holds a deliberately bad version of `create_note`. It is exported as `registerBadNoteTool` and left unregistered, so it never appears in the live server. Compare it with `create_note` in `src/index.ts`.

| | Bad (`stuff` in `src/bad-tool.ts`) | Good (`create_note` in `src/index.ts`) |
| --- | --- | --- |
| Name | `stuff` — says nothing about notes or customers | `create_note` — uses the words users say |
| Description | none | says what it does, when to use it, and what it returns (`:219`) |
| Schema | `data: z.any()` — no required fields, no limits, no guidance | required `customer` and `content` with limits, and a `priority` enum with a default (`:224`-`:236`) |
| Annotations | none | not a read tool, and returns the created id |
| Output | `"ok"` — no id, so the model cannot refer to the note later | short text summary plus structured `{ note }` |

The good version is called correctly more often because a model chooses tools only from what the server advertises. The bad tool has no description to match a request like "save a note for Karachi Foods", and `stuff` is unlikely to be found when a client searches tool names and descriptions for the user's words. Even if it is called, `data: z.any()` accepts anything, so a wrong shape reaches the handler with no early error, and `"ok"` gives the model nothing to quote or use in a follow-up. The good tool's name and description match the request, its schema rejects a missing customer or empty content with a clear message, and its returned id lets the model call `get_note` or `delete_note` next.

# Practice: 
1.B
2.B
3.C
4.D
5.A
6.B
7.D
8.A
9.C
10.D

# Reflection:
```text
In this excercise I learned to create tools and write them and tell the ai correctly which one to use and when. I also learned to use precise schemas and error handling. The mcq questions were a bit hard but tried my best and recalled all the concepts we have learned. I will learn to create my own fully functional mcp apps.
```