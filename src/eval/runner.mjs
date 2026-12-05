import fs from 'node:fs';
import path from 'node:path';
import { gradeCase } from './graders.mjs';

/**
 * Load a JSON evaluation suite from disk and validate its structure.
 */
export function loadEvalSuite(filePath) {
  const resolved = path.resolve(filePath);
  const raw = fs.readFileSync(resolved, 'utf8');
  const suite = JSON.parse(raw);
  if (!suite || !Array.isArray(suite.cases) || suite.cases.length === 0) {
    throw new Error(`Eval suite at ${resolved} must define a non-empty "cases" array.`);
  }
  return {
    name: suite.name || path.basename(resolved, path.extname(resolved)),
    description: suite.description || '',
    models: Array.isArray(suite.models) && suite.models.length > 0
      ? suite.models
      : ['grok-4.7', 'grok-build-0.1'],
    cases: suite.cases
  };
}

/**
 * Execute an eval suite across multiple xAI models and aggregate per-model
 * pass rates, latency, TTFT, citations, tool calls, and cost metrics.
 */
export async function runEvalSuite({
  suite,
  client,
  models,
  mock,
  stream = true,
  concurrency = 3,
  onProgress
}) {
  const targetModels = models && models.length > 0 ? models : suite.models;
  const startedAt = new Date().toISOString();
  const tasks = [];

  for (const testCase of suite.cases) {
    for (const model of targetModels) {
      tasks.push({ testCase, model });
    }
  }

  const results = new Array(tasks.length);
  let cursor = 0;

  async function worker() {
    while (cursor < tasks.length) {
      const idx = cursor++;
      const { testCase, model } = tasks[idx];
      const runOptions = {
        model,
        input: testCase.input,
        instructions: testCase.instructions,
        tools: testCase.tools || [],
        temperature: testCase.temperature,
        maxOutputTokens: testCase.maxOutputTokens,
        mock,
        tags: ['eval', suite.name, testCase.id]
      };

      let entry;
      try {
        const res = stream
          ? await client.streamResponse(runOptions)
          : await client.createResponse(runOptions);
        const grading = gradeCase(testCase.assertions || [], res);

        entry = {
          caseId: testCase.id,
          caseName: testCase.name || testCase.id,
          model,
          traceId: res.id,
          passed: grading.passed,
          score: grading.score,
          passedCount: grading.passedCount,
          totalCount: grading.totalCount,
          checks: grading.checks,
          ttftMs: res.ttftMs,
          latencyMs: res.latencyMs,
          estimatedCostUsd: res.estimatedCostUsd,
          usage: res.usage,
          citationCount: res.citations.length,
          toolCalls: res.toolCalls.map((c) => c.tool),
          outputPreview: res.text.slice(0, 260),
          outputText: res.text,
          error: null
        };
      } catch (err) {
        entry = {
          caseId: testCase.id,
          caseName: testCase.name || testCase.id,
          model,
          traceId: null,
          passed: false,
          score: 0,
          passedCount: 0,
          totalCount: (testCase.assertions || []).length,
          checks: [],
          ttftMs: 0,
          latencyMs: 0,
          estimatedCostUsd: 0,
          usage: { input_tokens: 0, output_tokens: 0, cached_tokens: 0, total_tokens: 0 },
          citationCount: 0,
          toolCalls: [],
          outputPreview: '',
          outputText: '',
          error: err?.message || String(err)
        };
      }

      results[idx] = entry;
      if (onProgress) {
        onProgress(entry, idx + 1, tasks.length);
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker());
  await Promise.all(workers);

  const modelSummaries = targetModels.map((model) => {
    const modelRuns = results.filter((r) => r.model === model);
    const passedCases = modelRuns.filter((r) => r.passed).length;
    const avgLatencyMs = Math.round(
      modelRuns.reduce((s, r) => s + r.latencyMs, 0) / Math.max(1, modelRuns.length)
    );
    const avgTtftMs = Math.round(
      modelRuns.reduce((s, r) => s + r.ttftMs, 0) / Math.max(1, modelRuns.length)
    );
    const totalCostUsd = Number(
      modelRuns.reduce((s, r) => s + r.estimatedCostUsd, 0).toFixed(6)
    );
    const avgScore = Number(
      (modelRuns.reduce((s, r) => s + r.score, 0) / Math.max(1, modelRuns.length)).toFixed(3)
    );

    return {
      model,
      passedCases,
      totalCases: modelRuns.length,
      passRate: Number((passedCases / Math.max(1, modelRuns.length)).toFixed(3)),
      avgScore,
      avgTtftMs,
      avgLatencyMs,
      totalCostUsd
    };
  });

  return {
    suiteName: suite.name,
    description: suite.description,
    startedAt,
    completedAt: new Date().toISOString(),
    mocked: Boolean(mock ?? client.mock),
    models: targetModels,
    modelSummaries,
    results
  };
}
