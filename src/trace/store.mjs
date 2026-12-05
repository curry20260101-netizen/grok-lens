import fs from 'node:fs';
import path from 'node:path';

/**
 * Append-only JSONL ledger for xAI Responses API traces.
 * Keeps local developer telemetry human-readable, diffable, and zero-dependency.
 */
export class TraceStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.filePath = path.join(dataDir, 'traces.jsonl');
  }

  ensureDir() {
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  append(trace) {
    this.ensureDir();
    const line = JSON.stringify(trace);
    fs.appendFileSync(this.filePath, `${line}\n`, 'utf8');
    return trace;
  }

  list({ limit = 200, model, tool, query } = {}) {
    if (!fs.existsSync(this.filePath)) return [];
    const raw = fs.readFileSync(this.filePath, 'utf8');
    const items = [];

    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        items.push(JSON.parse(trimmed));
      } catch {
        // Ignore partially written trailing lines
      }
    }

    let filtered = items;
    if (model) {
      filtered = filtered.filter((t) => t.model === model);
    }
    if (tool) {
      filtered = filtered.filter(
        (t) =>
          (t.requestedTools || []).includes(tool) ||
          (t.toolCalls || []).some((call) => call.tool === tool)
      );
    }
    if (query) {
      const q = query.toLowerCase();
      filtered = filtered.filter(
        (t) =>
          String(t.id || '').toLowerCase().includes(q) ||
          String(t.prompt || '').toLowerCase().includes(q) ||
          String(t.outputText || '').toLowerCase().includes(q)
      );
    }

    return filtered.slice(-Math.max(1, Number(limit) || 200));
  }

  getById(id) {
    return this.list({ limit: 5000 }).find((t) => t.id === id) || null;
  }

  clear() {
    if (fs.existsSync(this.filePath)) {
      fs.unlinkSync(this.filePath);
    }
  }

  /**
   * Populate realistic starter traces when a brand-new workspace opens the Studio
   * so branching previous_response_id chains, tool calls, and citations are immediately visible.
   */
  seedDemoTracesIfEmpty() {
    const existing = this.list({ limit: 1 });
    if (existing.length > 0) return false;

    const baseTime = Date.now() - 1000 * 60 * 18;
    const demoTraces = [
      {
        id: 'resp_demo_root_01',
        parentId: null,
        timestamp: new Date(baseTime).toISOString(),
        model: 'grok-4.7',
        region: 'global',
        endpoint: '/v1/responses',
        streamed: true,
        mocked: true,
        status: 'completed',
        prompt: 'Audit our Node.js SSE stream parser for chunk boundary bugs and verify current xAI Responses API streaming event names.',
        instructions: 'Act as a senior systems engineer. Cite official xAI docs when verifying event types.',
        requestedTools: ['web_search'],
        outputText:
          'Found two edge cases in naive SSE parsers: split UTF-8 multibyte code points across TCP packets and CRLF delimiters from reverse proxies. Always decode with TextDecoder({ stream: true }), normalize CRLF to LF before splitting on blank lines, and consume response.output_text.delta plus response.completed events from POST /v1/responses.',
        toolCalls: [
          {
            id: 'ws_demo_01',
            tool: 'web_search',
            rawType: 'web_search_call',
            status: 'completed',
            query: 'xAI API responses streaming response.output_text.delta',
            code: '',
            output: 'Matched xAI Responses API reference for SSE event schemas.',
            stderr: '',
            durationMs: 248
          }
        ],
        citations: [
          {
            url: 'https://docs.x.ai/docs/api-reference#responses',
            title: 'xAI API Reference: Responses Streaming Events',
            source: 'web_search',
            snippet: 'Stream incremental output via response.output_text.delta and final state via response.completed.'
          }
        ],
        usage: {
          input_tokens: 412,
          output_tokens: 186,
          cached_tokens: 0,
          reasoning_tokens: 164,
          total_tokens: 598
        },
        ttftMs: 410,
        latencyMs: 1420,
        estimatedCostUsd: 0.004026,
        tags: ['demo', 'architecture'],
        rawRequest: {
          model: 'grok-4.7',
          input: 'Audit our Node.js SSE stream parser for chunk boundary bugs and verify current xAI Responses API streaming event names.',
          tools: [{ type: 'web_search' }],
          stream: true
        },
        rawResponse: {
          id: 'resp_demo_root_01',
          model: 'grok-4.7',
          status: 'completed'
        }
      },
      {
        id: 'resp_demo_branch_a',
        parentId: 'resp_demo_root_01',
        timestamp: new Date(baseTime + 1000 * 60 * 4).toISOString(),
        model: 'grok-build-0.1',
        region: 'global',
        endpoint: '/v1/responses',
        streamed: true,
        mocked: true,
        status: 'completed',
        prompt: 'Generate a zero-dependency patch and regression test covering split UTF-8 bytes and CRLF frames.',
        instructions: 'Return concise ESM code and verify edge-case output in code_execution.',
        requestedTools: ['code_execution'],
        outputText:
          'Implemented streaming TextDecoder buffering with CRLF normalization and verified a split 4-byte emoji frame inside code_execution. All assertions passed with zero corrupted replacement characters.',
        toolCalls: [
          {
            id: 'ce_demo_02',
            tool: 'code_execution',
            rawType: 'code_execution_call',
            status: 'completed',
            query: '',
            code: 'const dec = new TextDecoder("utf-8");\nconst bytes = new TextEncoder().encode("data: {\\"delta\\":\\"ok\\"}\\r\\n\\r\\n");\nconst p1 = dec.decode(bytes.slice(0, 11), { stream: true });\nconst p2 = dec.decode(bytes.slice(11));\nconsole.log((p1 + p2).includes("\\"delta\\":\\"ok\\""));',
            output: 'true\n',
            stderr: '',
            durationMs: 172
          }
        ],
        citations: [],
        usage: {
          input_tokens: 635,
          output_tokens: 248,
          cached_tokens: 398,
          reasoning_tokens: 92,
          total_tokens: 883
        },
        ttftMs: 265,
        latencyMs: 980,
        estimatedCostUsd: 0.002479,
        tags: ['demo', 'patch', 'grok-build'],
        rawRequest: {
          model: 'grok-build-0.1',
          previous_response_id: 'resp_demo_root_01',
          input: 'Generate a zero-dependency patch and regression test covering split UTF-8 bytes and CRLF frames.',
          tools: [{ type: 'code_execution' }],
          stream: true
        },
        rawResponse: {
          id: 'resp_demo_branch_a',
          previous_response_id: 'resp_demo_root_01',
          model: 'grok-build-0.1',
          status: 'completed'
        }
      },
      {
        id: 'resp_demo_branch_b',
        parentId: 'resp_demo_root_01',
        timestamp: new Date(baseTime + 1000 * 60 * 9).toISOString(),
        model: 'grok-4.7',
        region: 'us',
        endpoint: '/v1/responses',
        streamed: true,
        mocked: true,
        status: 'completed',
        prompt: 'Check recent developer reports on X regarding xAI /v1/responses cached token hit rates on multi-turn branches.',
        instructions: 'Summarize real developer observations with X post citations.',
        requestedTools: ['x_search'],
        outputText:
          'Developers chaining previous_response_id report 55% to 75% prompt-cache hit rates on multi-turn agent loops when system instructions and tool definitions remain stable across turns. Routing through us.api.x.ai preserves US data residency at a 10% token multiplier.',
        toolCalls: [
          {
            id: 'xs_demo_03',
            tool: 'x_search',
            rawType: 'x_search_call',
            status: 'completed',
            query: 'xAI previous_response_id cache hit rate responses api',
            code: '',
            output: 'Indexed 6 recent builder posts on X.',
            stderr: '',
            durationMs: 325
          }
        ],
        citations: [
          {
            url: 'https://x.com/xai/status/2001000000000000001',
            title: '@xai: Stateful conversation caching on /v1/responses',
            source: 'x_search',
            snippet: 'Automatic conversation caching reduces repeated prompt tokens across chained turns.'
          }
        ],
        usage: {
          input_tokens: 710,
          output_tokens: 152,
          cached_tokens: 412,
          reasoning_tokens: 128,
          total_tokens: 862
        },
        ttftMs: 445,
        latencyMs: 1580,
        estimatedCostUsd: 0.003831,
        tags: ['demo', 'x-search', 'us-region'],
        rawRequest: {
          model: 'grok-4.7',
          previous_response_id: 'resp_demo_root_01',
          input: 'Check recent developer reports on X regarding xAI /v1/responses cached token hit rates on multi-turn branches.',
          tools: [{ type: 'x_search' }],
          stream: true
        },
        rawResponse: {
          id: 'resp_demo_branch_b',
          previous_response_id: 'resp_demo_root_01',
          model: 'grok-4.7',
          status: 'completed'
        }
      },
      {
        id: 'resp_demo_leaf_04',
        parentId: 'resp_demo_branch_a',
        timestamp: new Date(baseTime + 1000 * 60 * 14).toISOString(),
        model: 'grok-4.6',
        region: 'global',
        endpoint: '/v1/responses',
        streamed: false,
        mocked: true,
        status: 'completed',
        prompt: 'Write a concise CHANGELOG entry and release summary for the SSE parser fix.',
        instructions: 'Keep output crisp and ready for GitHub Releases.',
        requestedTools: [],
        outputText:
          'Fixed streaming SSE decoding across chunked UTF-8 boundaries and CRLF proxy frames. Added regression coverage verifying multi-byte glyphs and incomplete trailing buffers.',
        toolCalls: [],
        citations: [],
        usage: {
          input_tokens: 820,
          output_tokens: 68,
          cached_tokens: 590,
          reasoning_tokens: 40,
          total_tokens: 888
        },
        ttftMs: 520,
        latencyMs: 520,
        estimatedCostUsd: 0.001435,
        tags: ['demo', 'release-notes'],
        rawRequest: {
          model: 'grok-4.6',
          previous_response_id: 'resp_demo_branch_a',
          input: 'Write a concise CHANGELOG entry and release summary for the SSE parser fix.',
          stream: false
        },
        rawResponse: {
          id: 'resp_demo_leaf_04',
          previous_response_id: 'resp_demo_branch_a',
          model: 'grok-4.6',
          status: 'completed'
        }
      }
    ];

    for (const trace of demoTraces) {
      this.append(trace);
    }
    return true;
  }
}
