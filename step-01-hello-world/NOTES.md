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
