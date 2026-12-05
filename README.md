# Grok Lens

**Zero-dependency developer workbench, `previous_response_id` DAG trace inspector, multi-model eval harness, and MCP server for the xAI Responses API (`grok-4.7`, `grok-4.6`, `grok-build-0.1`).**

Built for developers shipping agentic workflows on xAI's modern `/v1/responses` endpoint. Inspect server-side `web_search`, `x_search`, and `code_execution` calls, measure prompt-cache hit rates across stateful branches, benchmark `grok-4.7` against `grok-build-0.1` in CI, and expose Grok live search directly to coding agents over MCP.

## Architecture

```mermaid
flowchart LR
  CLI["CLI (grok-lens ask / bench / trace)"] --> Core["xAI Responses Engine (SSE + Retries + US/Global)"]
  Studio["Local Web Studio (grok-lens ui)"] --> Core
  MCP["MCP Stdio Server (grok-lens mcp)"] --> Core
  Core --> XAI["https://api.x.ai/v1/responses"]
  Core --> Mock["Deterministic Replay Engine (--mock)"]
  Core --> Ledger[".grok-lens/traces.jsonl (Branching DAG)"]
```

## Key Capabilities

- **Modern `/v1/responses` Engine**: Native support for `grok-4.7`, `grok-4.6`, and `grok-build-0.1`, global (`api.x.ai/v1`) and US regional (`us.api.x.ai/v1`) routing, chunk-safe UTF-8 SSE streaming with TTFT telemetry, and bounded exponential backoff with `Retry-After` handling.
- **Stateful Branching DAG Ledger**: Automatically records every turn to `.grok-lens/traces.jsonl` and reconstructs multi-turn `previous_response_id` branches, cached prompt token ratios, server-side tool invocations, and deduplicated URL/X citations.
- **Side-by-Side Model Eval Harness (`grok-lens bench`)**: Compare models on declarative JSON eval suites with deterministic graders (`contains`, `not_contains`, `regex`, `json_valid`, `json_keys`, `max_latency_ms`, `min_citations`, `tool_used`) and export GitHub-flavored Markdown tables for pull requests.
- **Standard MCP Server (`grok-lens mcp`)**: JSON-RPC 2.0 stdio server exposing `grok_ask`, `grok_x_search`, `grok_web_search`, and `grok_trace_inspect` for coding agents and editors.
- **Local Visual Trace & Eval Studio (`grok-lens ui`)**: Zero-build browser console bound to `127.0.0.1` with branching tree filtering, tool/citation inspection, live/replay Responses runner, and responsive comparison matrix.
- **Zero Runtime Dependencies**: Runs directly on Node.js 20+ with built-in TypeScript declarations (`src/index.d.ts`) and a deterministic `--mock` replay mode so CI and contributors can verify everything offline without leaking API keys.

## Quick Start

Requires Node.js 20 or newer. No `npm install` step is needed.

```bash
# 1. Verify tests and offline benchmark harness
npm test
npm run bench:demo

# 2. Launch the Local Trace & Eval Studio (starts with starter DAG fixtures)
npm start
# Open http://127.0.0.1:4173

# 3. Switch to live xAI inference
export XAI_API_KEY="xai-..."
node ./bin/grok-lens.mjs ask "Compare streaming SSE vs WebSocket latency" -m grok-4.7 -t web_search,x_search
```

## CLI Reference

```bash
# Stream a response with native server-side tools and chain from a prior turn
grok-lens ask "Generate a patch for CRLF SSE framing" \
  -m grok-build-0.1 \
  -t code_execution \
  --prev resp_demo_root_01

# Benchmark grok-4.7 vs grok-build-0.1 vs grok-4.6 and export Markdown report
grok-lens bench ./examples/coding-eval.json -o ./reports/coding-eval.md

# Inspect recorded previous_response_id branches and cache hit telemetry
grok-lens trace tree
grok-lens trace stats

# Launch the local Trace & Eval Studio
grok-lens ui --port 4173

# Start the stdio MCP server
grok-lens mcp

# Check environment, endpoint routing, and local ledger health
grok-lens doctor
```

## MCP Server Configuration

Add `grok-lens` to any MCP-compatible editor or coding agent (see [`examples/mcp-client-config.json`](./examples/mcp-client-config.json)):

```json
{
  "mcpServers": {
    "grok-lens": {
      "command": "node",
      "args": ["./bin/grok-lens.mjs", "mcp"],
      "env": {
        "XAI_API_KEY": "xai-your-api-key-here",
        "XAI_REGION": "global"
      }
    }
  }
}
```

Exposed MCP tools:
- `grok_ask`: Query `grok-4.7`, `grok-4.6`, or `grok-build-0.1` with optional `previous_response_id` chaining and native tools.
- `grok_x_search`: Live X research grounded through xAI's native `x_search` tool with citations.
- `grok_web_search`: Live web research grounded through xAI's native `web_search` tool with citations.
- `grok_trace_inspect`: Query local latency, token caching, and tool-call history from `.grok-lens/traces.jsonl`.

## Programmatic SDK Usage

```js
import { TraceStore, XaiClient } from 'grok-lens';

const traceStore = new TraceStore('./.grok-lens');
const client = new XaiClient({
  apiKey: process.env.XAI_API_KEY,
  region: 'global',
  traceStore
});

const root = await client.streamResponse(
  {
    model: 'grok-4.7',
    input: 'Audit this retry handler for HTTP 429 edge cases.',
    tools: ['web_search']
  },
  {
    onDelta: (chunk) => process.stdout.write(chunk)
  }
);

const patch = await client.createResponse({
  model: 'grok-build-0.1',
  previousResponseId: root.id,
  input: 'Write the minimal patch and verify it in code_execution.',
  tools: ['code_execution']
});
```

## Roadmap

- Live token-by-token SSE streaming relay inside the Studio Responses runner.
- Batch API (`/v1/batches`) eval job submission and polling for large 500+ case regression suites.
- Native Grok Build CLI session trace ingestion (`~/.grok/` trajectory diffs alongside `/v1/responses` calls).
- Automated GitHub Action PR comment publisher for regression deltas between `grok-4.7` and `grok-build-0.1`.

## License

MIT
