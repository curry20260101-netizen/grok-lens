import { MODEL_CATALOG } from '../config.mjs';
import { summarizeTraces } from '../trace/dag.mjs';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export const MCP_TOOLS = [
  {
    name: 'grok_ask',
    description:
      'Query xAI Grok models (grok-4.7, grok-4.6, grok-build-0.1) via POST /v1/responses with optional previous_response_id chaining and native server-side tools.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'User prompt or task to send to Grok.' },
        model: {
          type: 'string',
          enum: Object.keys(MODEL_CATALOG),
          default: 'grok-4.7',
          description: 'Target xAI model identifier.'
        },
        instructions: {
          type: 'string',
          description: 'Optional system instructions.'
        },
        previous_response_id: {
          type: 'string',
          description: 'Optional previous response ID to branch or continue stateful conversation.'
        },
        tools: {
          type: 'array',
          items: { type: 'string', enum: ['web_search', 'x_search', 'code_execution'] },
          description: 'Optional xAI server-side tools to enable.'
        }
      },
      required: ['prompt']
    }
  },
  {
    name: 'grok_x_search',
    description:
      'Run live X (Twitter) grounded research using xAI native server-side x_search on /v1/responses and return the synthesized answer with verified citations.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Research question to investigate on X.' },
        model: {
          type: 'string',
          enum: Object.keys(MODEL_CATALOG),
          default: 'grok-4.7'
        }
      },
      required: ['query']
    }
  },
  {
    name: 'grok_web_search',
    description:
      'Run live web grounded research using xAI native server-side web_search on /v1/responses and return the answer with extracted URL citations.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Web research question.' },
        model: {
          type: 'string',
          enum: Object.keys(MODEL_CATALOG),
          default: 'grok-4.7'
        }
      },
      required: ['query']
    }
  },
  {
    name: 'grok_trace_inspect',
    description:
      'Inspect recent local xAI Responses API traces, latency telemetry, cache hit rate, and tool invocations recorded in .grok-lens/traces.jsonl.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', default: 10, description: 'Maximum number of recent traces to return.' },
        model: { type: 'string', description: 'Optional model ID filter.' }
      }
    }
  }
];

/**
 * Pure JSON-RPC 2.0 MCP request dispatcher (easy to test directly and pipe over stdio).
 */
export class GrokMcpServer {
  constructor({ client, traceStore, serverInfo } = {}) {
    this.client = client;
    this.traceStore = traceStore;
    this.serverInfo = serverInfo || {
      name: 'grok-lens',
      version: '0.3.0'
    };
  }

  async handleMessage(msg) {
    if (!msg || typeof msg !== 'object') {
      return jsonRpcError(null, -32600, 'Invalid Request');
    }

    const { id, method, params } = msg;

    // Notifications without id receive no JSON-RPC response
    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return null;
    }

    try {
      switch (method) {
        case 'initialize':
          return jsonRpcResult(id, {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: {}
            },
            serverInfo: this.serverInfo
          });

        case 'ping':
          return jsonRpcResult(id, {});

        case 'tools/list':
          return jsonRpcResult(id, { tools: MCP_TOOLS });

        case 'tools/call':
          return await this._handleToolCall(id, params || {});

        default:
          if (id === undefined) return null;
          return jsonRpcError(id, -32601, `Method not found: ${method}`);
      }
    } catch (err) {
      if (id === undefined) return null;
      return jsonRpcError(id, -32000, err?.message || String(err));
    }
  }

  async _handleToolCall(id, params) {
    const name = params.name;
    const args = params.arguments || {};

    if (name === 'grok_ask') {
      const res = await this.client.createResponse({
        model: args.model || 'grok-4.7',
        input: args.prompt,
        instructions: args.instructions,
        previousResponseId: args.previous_response_id,
        tools: args.tools || [],
        tags: ['mcp', 'grok_ask']
      });
      return jsonRpcResult(id, formatToolPayload(res));
    }

    if (name === 'grok_x_search') {
      const res = await this.client.createResponse({
        model: args.model || 'grok-4.7',
        input: args.query,
        instructions: 'Use x_search to verify facts from X posts and include concise source citations.',
        tools: ['x_search'],
        tags: ['mcp', 'grok_x_search']
      });
      return jsonRpcResult(id, formatToolPayload(res));
    }

    if (name === 'grok_web_search') {
      const res = await this.client.createResponse({
        model: args.model || 'grok-4.7',
        input: args.query,
        instructions: 'Use web_search to verify current documentation and cite authoritative URLs.',
        tools: ['web_search'],
        tags: ['mcp', 'grok_web_search']
      });
      return jsonRpcResult(id, formatToolPayload(res));
    }

    if (name === 'grok_trace_inspect') {
      const traces = this.traceStore
        ? this.traceStore.list({ limit: args.limit || 10, model: args.model })
        : [];
      const summary = summarizeTraces(traces);
      return jsonRpcResult(id, {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                summary,
                traces: traces.map((t) => ({
                  id: t.id,
                  parentId: t.parentId,
                  model: t.model,
                  latencyMs: t.latencyMs,
                  ttftMs: t.ttftMs,
                  estimatedCostUsd: t.estimatedCostUsd,
                  tools: (t.toolCalls || []).map((c) => c.tool),
                  citationCount: (t.citations || []).length,
                  prompt: String(t.prompt || '').slice(0, 120)
                }))
              },
              null,
              2
            )
          }
        ]
      });
    }

    return jsonRpcError(id, -32602, `Unknown tool: ${name}`);
  }

  /**
   * Attach line-delimited JSON-RPC 2.0 transport over Node streams (stdin/stdout).
   */
  listen(input = process.stdin, output = process.stdout) {
    let buffer = '';
    input.setEncoding('utf8');

    const onData = async (chunk) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let msg;
        try {
          msg = JSON.parse(trimmed);
        } catch {
          output.write(`${JSON.stringify(jsonRpcError(null, -32700, 'Parse error'))}\n`);
          continue;
        }
        const reply = await this.handleMessage(msg);
        if (reply !== null) {
          output.write(`${JSON.stringify(reply)}\n`);
        }
      }
    };

    input.on('data', onData);
    return () => input.off('data', onData);
  }
}

function formatToolPayload(res) {
  const citationLines = (res.citations || []).map((c) => `- ${c.title}: ${c.url}`);
  const summaryFooter = [
    `response_id: ${res.id}`,
    `model: ${res.model}`,
    `latency_ms: ${res.latencyMs}`,
    `tokens: in=${res.usage.input_tokens} cached=${res.usage.cached_tokens} out=${res.usage.output_tokens}`,
    `est_cost_usd: $${res.estimatedCostUsd.toFixed(6)}`
  ].join(' | ');

  const parts = [res.text];
  if (citationLines.length > 0) {
    parts.push('\nCitations:\n' + citationLines.join('\n'));
  }
  parts.push(`\n[${summaryFooter}]`);

  return {
    content: [{ type: 'text', text: parts.join('\n') }],
    isError: false
  };
}

function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}
