# Changelog

## 0.3.0 - 2026-12-06

- Initial public open-source release of Grok Lens.
- Added zero-dependency xAI `/v1/responses` client supporting `grok-4.7`, `grok-4.6`, and `grok-build-0.1`, global and US regional routing (`api.x.ai` / `us.api.x.ai`), exponential backoff with `Retry-After`, and SSE streaming TTFT capture.
- Added `previous_response_id` branching DAG ledger in `.grok-lens/traces.jsonl`.
- Added deterministic multi-model benchmark runner (`grok-lens bench`) with Markdown report export.
- Added JSON-RPC 2.0 stdio MCP server (`grok-lens mcp`) exposing `grok_ask`, `grok_x_search`, `grok_web_search`, and `grok_trace_inspect`.
- Added Local Trace & Eval Studio (`grok-lens ui`) with offline replay mode and responsive eval matrix.
