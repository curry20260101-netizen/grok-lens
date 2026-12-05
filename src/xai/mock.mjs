import crypto from 'node:crypto';
import { MODEL_CATALOG } from '../config.mjs';

/**
 * Deterministic offline mock/replay engine for xAI /v1/responses.
 * Allows developers, reviewers, and CI pipelines to test tracing, branching DAGs,
 * eval graders, MCP tools, and the visual studio without exposing or requiring a live key.
 */
export function buildMockResponse(payload = {}) {
  const model = payload.model || 'grok-4.7';
  const inputText = stringifyInput(payload.input);
  const tools = normalizeRequestedTools(payload.tools);
  const previousId = payload.previous_response_id || null;
  const seed = crypto
    .createHash('sha256')
    .update(`${model}|${inputText}|${tools.join(',')}|${previousId || ''}`)
    .digest('hex')
    .slice(0, 12);

  const responseId = `resp_mock_${seed}`;
  const lower = inputText.toLowerCase();
  const output = [];
  const citations = [];

  if (tools.includes('x_search')) {
    output.push({
      id: `xs_${seed.slice(0, 6)}`,
      type: 'x_search_call',
      status: 'completed',
      action: { query: deriveSearchQuery(inputText, 'x') },
      duration_ms: 310,
      results: [
        {
          title: '@xai on X: Responses API & Grok Build developer updates',
          url: 'https://x.com/xai/status/2001000000000000001',
          snippet: 'Native web_search, x_search, and code_execution with previous_response_id chaining on /v1/responses.'
        }
      ]
    });
    citations.push({
      url: 'https://x.com/xai/status/2001000000000000001',
      title: '@xai: Responses API & Grok Build developer updates',
      source: 'x_search'
    });
  }

  if (tools.includes('web_search')) {
    output.push({
      id: `ws_${seed.slice(0, 6)}`,
      type: 'web_search_call',
      status: 'completed',
      action: { query: deriveSearchQuery(inputText, 'web') },
      duration_ms: 265,
      results: [
        {
          title: 'xAI API Documentation: Responses Endpoint',
          url: 'https://docs.x.ai/docs/api-reference#responses',
          snippet: 'POST https://api.x.ai/v1/responses supports stateful multi-turn execution and server-side tools.'
        }
      ]
    });
    citations.push({
      url: 'https://docs.x.ai/docs/api-reference#responses',
      title: 'xAI API Documentation: Responses Endpoint',
      source: 'web_search'
    });
  }

  if (tools.includes('code_execution')) {
    const snippet = lower.includes('median')
      ? 'const nums = [10, 2, 30, 4];\nnums.sort((a, b) => a - b);\nconst mid = Math.floor(nums.length / 2);\nconsole.log((nums[mid - 1] + nums[mid]) / 2);'
      : 'const lat = [420, 385, 410];\nconst avg = lat.reduce((a, b) => a + b, 0) / lat.length;\nconsole.log(avg.toFixed(1));';
    const stdout = lower.includes('median') ? '7\n' : '405.0\n';

    output.push({
      id: `ce_${seed.slice(0, 6)}`,
      type: 'code_execution_call',
      status: 'completed',
      code: snippet,
      output: stdout,
      stderr: '',
      duration_ms: 190
    });
  }

  const answerText = synthesizeMockAnswer({ model, inputText, lower, tools, previousId });
  const annotations = citations.map((c) => ({
    type: 'url_citation',
    url: c.url,
    title: c.title
  }));

  output.push({
    id: `msg_${seed.slice(0, 6)}`,
    type: 'message',
    role: 'assistant',
    status: 'completed',
    content: [
      {
        type: 'output_text',
        text: answerText,
        annotations
      }
    ]
  });

  const inputTokens = Math.max(24, Math.ceil(inputText.length / 3.4) + (previousId ? 180 : 0));
  const cachedTokens = previousId ? Math.floor(inputTokens * 0.65) : 0;
  const outputTokens = Math.max(36, Math.ceil(answerText.length / 3.6));
  const reasoningTokens = model === 'grok-4.7' ? 140 : model === 'grok-build-0.1' ? 88 : 110;

  return {
    id: responseId,
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    status: 'completed',
    model,
    previous_response_id: previousId,
    output_text: answerText,
    output,
    citations,
    usage: {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      total_tokens: inputTokens + outputTokens,
      input_tokens_details: {
        cached_tokens: cachedTokens
      },
      output_tokens_details: {
        reasoning_tokens: reasoningTokens
      }
    },
    meta: {
      mock: true,
      model_tier: MODEL_CATALOG[model]?.tier || 'custom'
    }
  };
}

/**
 * Create an async iterable of SSE-like events from a mock response for streaming tests.
 */
export async function* streamMockEvents(mockResponse, { delayMs = 8 } = {}) {
  const text = mockResponse.output_text || '';
  const chunks = text.match(/.{1,24}/gs) || [text];

  yield {
    event: 'response.created',
    data: { type: 'response.created', response: { id: mockResponse.id, model: mockResponse.model } }
  };

  for (const item of mockResponse.output || []) {
    if (item.type !== 'message') {
      yield {
        event: `response.${item.type}.completed`,
        data: { type: `response.${item.type}.completed`, item }
      };
    }
  }

  for (const delta of chunks) {
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    yield {
      event: 'response.output_text.delta',
      data: { type: 'response.output_text.delta', delta }
    };
  }

  yield {
    event: 'response.completed',
    data: { type: 'response.completed', response: mockResponse }
  };
  yield { event: 'done', data: null };
}

function synthesizeMockAnswer({ model, inputText, lower, tools, previousId }) {
  if (lower.includes('json') && (lower.includes('schema') || lower.includes('strict') || lower.includes('return only'))) {
    return JSON.stringify(
      {
        status: 'ok',
        model,
        endpoint: '/v1/responses',
        tools,
        stateful: Boolean(previousId),
        recommendation:
          model === 'grok-build-0.1'
            ? 'Use grok-build-0.1 for high-velocity repository edits and automated patch synthesis.'
            : 'Use grok-4.7 for multi-step architectural reasoning and tool-grounded verification.'
      },
      null,
      2
    );
  }

  if (lower.includes('median')) {
    return [
      'Two bugs break the original JavaScript median function:',
      '1. Array.prototype.sort() without a numeric comparator sorts values lexicographically, placing 10 before 2.',
      '2. a[a.length / 2] fails on odd-length arrays because a.length / 2 is fractional, and on even-length arrays it skips averaging the two middle values.',
      '',
      '```js',
      'export function median(values) {',
      '  if (!Array.isArray(values) || values.length === 0) {',
      '    throw new RangeError("median requires a non-empty array");',
      '  }',
      '  const sorted = [...values].sort((a, b) => a - b);',
      '  const mid = Math.floor(sorted.length / 2);',
      '  return sorted.length % 2 === 1',
      '    ? sorted[mid]',
      '    : (sorted[mid - 1] + sorted[mid]) / 2;',
      '}',
      '```'
    ].join('\n');
  }

  if (lower.includes('rate limit') || lower.includes('retry') || lower.includes('backoff')) {
    return [
      'Implement bounded exponential backoff with full jitter and respect Retry-After headers on HTTP 429 and 5xx responses:',
      '- Never retry 400, 401, 403, or 422 client errors.',
      '- Compute delay = min(maxDelayMs, baseDelayMs * 2^attempt) * random(0.5, 1.0).',
      '- Preserve idempotency and propagate AbortSignal timeouts cleanly across attempts.'
    ].join('\n');
  }

  const branchNote = previousId
    ? `Continuing from previous_response_id ${previousId} with cached context reuse. `
    : '';
  const toolNote =
    tools.length > 0
      ? `Executed native xAI server-side tools (${tools.join(', ')}) and attached citations. `
      : '';

  return `${branchNote}${toolNote}[${model} offline replay] Processed prompt: "${inputText.slice(0, 140)}". Configure XAI_API_KEY in your environment to switch this exact request pipeline to live inference against https://api.x.ai/v1/responses.`;
}

function stringifyInput(input) {
  if (typeof input === 'string') return input;
  if (Array.isArray(input)) {
    return input
      .map((item) => (typeof item === 'string' ? item : item?.content || JSON.stringify(item)))
      .join('\n');
  }
  return String(input ?? '');
}

function normalizeRequestedTools(tools) {
  if (!Array.isArray(tools)) return [];
  return tools
    .map((t) => (typeof t === 'string' ? t : t?.type))
    .filter(Boolean);
}

function deriveSearchQuery(text, channel) {
  const cleaned = text.replace(/\s+/g, ' ').trim().slice(0, 72);
  return channel === 'x' ? `${cleaned} lang:en` : cleaned;
}
