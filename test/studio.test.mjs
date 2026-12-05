import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startStudioServer } from '../src/studio/server.mjs';

test('Studio HTTP server serves UI assets, trace DAG API, playground run, and benchmark API', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-lens-studio-'));
  const started = await startStudioServer({
    host: '127.0.0.1',
    port: 0,
    mock: true,
    dataDir: tmpDir
  });

  try {
    const htmlRes = await fetch(`${started.url}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /Grok Lens Studio/);

    const healthRes = await fetch(`${started.url}/api/health`);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.mockMode, true);

    const tracesRes = await fetch(`${started.url}/api/traces`);
    const tracesData = await tracesRes.json();
    assert.equal(tracesData.traces.length, 4);
    assert.equal(tracesData.branchPoints, 1);

    const runRes = await fetch(`${started.url}/api/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'grok-build-0.1',
        previousResponseId: 'resp_demo_root_01',
        input: 'Fix this function: function median(a){a.sort();return a[a.length/2]}',
        tools: ['code_execution'],
        stream: true
      })
    });
    assert.equal(runRes.status, 200);
    const runData = await runRes.json();
    assert.equal(runData.trace.parentId, 'resp_demo_root_01');
    assert.equal(runData.trace.toolCalls[0].tool, 'code_execution');

    const benchRes = await fetch(`${started.url}/api/bench`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        suite: 'search-eval.json',
        models: ['grok-4.7']
      })
    });
    assert.equal(benchRes.status, 200);
    const benchData = await benchRes.json();
    assert.equal(benchData.report.modelSummaries[0].passRate, 1);
    assert.match(benchData.markdown, /search-grounding-eval/);
  } finally {
    await new Promise((resolve) => started.server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
