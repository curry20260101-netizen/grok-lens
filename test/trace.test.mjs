import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildTraceForest, flattenTraceForest, summarizeTraces } from '../src/trace/dag.mjs';
import { TraceStore } from '../src/trace/store.mjs';

test('TraceStore persists JSONL records and builds branching previous_response_id DAG', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-lens-trace-'));
  try {
    const store = new TraceStore(tmpDir);
    assert.equal(store.seedDemoTracesIfEmpty(), true);
    assert.equal(store.seedDemoTracesIfEmpty(), false);

    const traces = store.list();
    assert.equal(traces.length, 4);

    const forest = buildTraceForest(traces);
    assert.equal(forest.roots.length, 1);
    assert.equal(forest.branchPoints, 1);

    const rows = flattenTraceForest(forest);
    assert.equal(rows[0].depth, 0);
    assert.equal(rows[1].depth, 1);
    assert.ok(rows.some((r) => r.depth === 2));

    const summary = summarizeTraces(traces);
    assert.equal(summary.count, 4);
    assert.ok(summary.cacheHitRate > 0.4);
    assert.equal(summary.byTool.web_search, 1);
    assert.equal(summary.byTool.x_search, 1);
    assert.equal(summary.byTool.code_execution, 1);

    const filtered = store.list({ model: 'grok-build-0.1' });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].id, 'resp_demo_branch_a');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
