import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateAssertion } from '../src/eval/graders.mjs';
import { formatEvalMarkdown, formatEvalTerminal } from '../src/eval/reporter.mjs';
import { loadEvalSuite, runEvalSuite } from '../src/eval/runner.mjs';
import { XaiClient } from '../src/xai/client.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('evaluateAssertion grades JSON contracts, citations, latency, and tools', () => {
  const result = {
    text: '```json\n{"status":"ok","endpoint":"/v1/responses"}\n```',
    latencyMs: 320,
    citations: [{ url: 'https://docs.x.ai' }],
    toolCalls: [{ tool: 'web_search' }]
  };

  assert.equal(evaluateAssertion({ type: 'json_valid' }, result).passed, true);
  assert.equal(evaluateAssertion({ type: 'json_keys', keys: ['status', 'endpoint'] }, result).passed, true);
  assert.equal(evaluateAssertion({ type: 'min_citations', value: 1 }, result).passed, true);
  assert.equal(evaluateAssertion({ type: 'tool_used', value: 'web_search' }, result).passed, true);
  assert.equal(evaluateAssertion({ type: 'max_latency_ms', value: 500 }, result).passed, true);
  assert.equal(evaluateAssertion({ type: 'not_contains', value: 'forbidden' }, result).passed, true);
});

test('runEvalSuite runs coding-eval.json in mock mode with 100% pass rate and Markdown output', async () => {
  const suitePath = path.resolve(__dirname, '../examples/coding-eval.json');
  const suite = loadEvalSuite(suitePath);
  const client = new XaiClient({ mock: true });

  const report = await runEvalSuite({
    suite,
    client,
    mock: true,
    stream: true,
    concurrency: 2
  });

  assert.equal(report.modelSummaries.length, 3);
  for (const summary of report.modelSummaries) {
    assert.equal(summary.passRate, 1, `Expected 100% pass rate for ${summary.model}`);
  }

  const md = formatEvalMarkdown(report);
  assert.match(md, /# Grok Lens Eval Report: coding-eval/);
  assert.match(md, /\| grok-4\.7 \|/);
  assert.match(formatEvalTerminal(report), /\[PASS\]/);
});
