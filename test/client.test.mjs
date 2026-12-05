import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateCostUsd } from '../src/config.mjs';
import { extractCitations, extractOutputText, extractToolCalls } from '../src/xai/citations.mjs';
import { XaiApiError, XaiClient, buildResponsesPayload, parseRetryAfterMs } from '../src/xai/client.mjs';
import { collectSseResponse, parseSseStream } from '../src/xai/sse.mjs';

test('buildResponsesPayload builds valid xAI /v1/responses request body', () => {
  const payload = buildResponsesPayload({
    model: 'grok-4.7',
    input: 'Audit SSE framing',
    previousResponseId: 'resp_prev_123',
    tools: ['web_search', 'x_search', 'code_execution'],
    temperature: 0.2,
    maxOutputTokens: 1024,
    stream: true
  });

  assert.equal(payload.model, 'grok-4.7');
  assert.equal(payload.previous_response_id, 'resp_prev_123');
  assert.deepEqual(payload.tools, [
    { type: 'web_search' },
    { type: 'x_search' },
    { type: 'code_execution' }
  ]);
  assert.equal(payload.stream, true);
  assert.equal(payload.max_output_tokens, 1024);
});

test('parseSseStream handles split UTF-8 chunks and CRLF delimiters', async () => {
  const encoder = new TextEncoder();
  const payload =
    'event: response.output_text.delta\r\n' +
    'data: {"type":"response.output_text.delta","delta":"Hello 🚀 "}\r\n\r\n' +
    'event: response.output_text.delta\r\n' +
    'data: {"type":"response.output_text.delta","delta":"Grok"}\r\n\r\n' +
    'data: [DONE]\r\n\r\n';
  const bytes = encoder.encode(payload);

  // Split directly inside the 4-byte emoji sequence
  const chunks = [bytes.slice(0, 68), bytes.slice(68, 125), bytes.slice(125)];
  async function* gen() {
    for (const c of chunks) yield c;
  }

  const collected = await collectSseResponse(parseSseStream(gen()));
  assert.equal(collected.text, 'Hello 🚀 Grok');
  assert.ok(collected.ttftMs >= 1);
});

test('XaiClient retries on HTTP 429 and respects regional US endpoint routing', async () => {
  let calls = 0;
  let capturedUrl = '';
  const mockFetch = async (url) => {
    calls++;
    capturedUrl = url;
    if (calls === 1) {
      return new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
        status: 429,
        headers: { 'retry-after': '0' }
      });
    }
    return new Response(
      JSON.stringify({
        id: 'resp_live_01',
        model: 'grok-4.7',
        status: 'completed',
        output_text: 'Recovered cleanly after backoff',
        citations: [{ url: 'https://docs.x.ai/docs/api-reference', title: 'xAI Docs' }],
        output: [
          {
            id: 'ws_1',
            type: 'web_search_call',
            status: 'completed',
            action: { query: 'xai responses api' }
          }
        ],
        usage: {
          input_tokens: 1000,
          output_tokens: 200,
          input_tokens_details: { cached_tokens: 500 }
        }
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  const client = new XaiClient({
    apiKey: 'xai-test-key',
    region: 'us',
    maxRetries: 2,
    fetchImpl: mockFetch
  });

  const res = await client.createResponse({
    model: 'grok-4.7',
    input: 'Test US routing and retry',
    tools: ['web_search']
  });

  assert.equal(calls, 2);
  assert.equal(capturedUrl, 'https://us.api.x.ai/v1/responses');
  assert.equal(res.text, 'Recovered cleanly after backoff');
  assert.equal(res.citations.length, 1);
  assert.equal(res.toolCalls[0].tool, 'web_search');

  const globalCost = estimateCostUsd('grok-4.7', res.usage, 'global');
  assert.ok(res.estimatedCostUsd > globalCost, 'US region should apply 10% premium');
});

test('XaiClient fails fast on missing API key in live mode', async () => {
  const client = new XaiClient({ apiKey: '', mock: false });
  await assert.rejects(
    () => client.createResponse({ input: 'hi' }),
    (err) => err instanceof XaiApiError && err.code === 'missing_api_key'
  );
});

test('citation and tool extraction deduplicates URLs across annotations and top-level citations', () => {
  const sample = {
    citations: ['https://docs.x.ai/docs/api-reference'],
    output: [
      {
        type: 'x_search_call',
        status: 'completed',
        action: { query: 'grok build' },
        results: [{ url: 'https://x.com/xai/status/123', title: '@xai post' }]
      },
      {
        type: 'message',
        content: [
          {
            type: 'output_text',
            text: 'Summary text',
            annotations: [{ url: 'https://docs.x.ai/docs/api-reference', title: 'Duplicate URL' }]
          }
        ]
      }
    ]
  };

  assert.equal(extractOutputText(sample), 'Summary text');
  const citations = extractCitations(sample);
  assert.equal(citations.length, 2);
  assert.equal(extractToolCalls(sample)[0].tool, 'x_search');
  assert.equal(parseRetryAfterMs('2'), 2000);
});
