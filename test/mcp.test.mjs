import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { GrokMcpServer } from '../src/mcp/server.mjs';
import { TraceStore } from '../src/trace/store.mjs';
import { XaiClient } from '../src/xai/client.mjs';

test('GrokMcpServer handles initialize, tools/list, grok_x_search, and grok_trace_inspect', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-lens-mcp-'));
  try {
    const traceStore = new TraceStore(tmpDir);
    const client = new XaiClient({ mock: true, traceStore });
    const mcp = new GrokMcpServer({ client, traceStore });

    const init = await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    assert.equal(init.result.serverInfo.name, 'grok-lens');

    const list = await mcp.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.equal(list.result.tools.length, 4);

    const searchCall = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'grok_x_search',
        arguments: { query: 'Grok Build updates', model: 'grok-4.7' }
      }
    });
    assert.equal(searchCall.result.isError, false);
    assert.match(searchCall.result.content[0].text, /Citations:/);

    const inspectCall = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'grok_trace_inspect',
        arguments: { limit: 5 }
      }
    });
    const parsed = JSON.parse(inspectCall.result.content[0].text);
    assert.equal(parsed.summary.count, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
