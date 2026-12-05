import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODEL_CATALOG, resolveConfig } from '../config.mjs';
import { formatEvalMarkdown } from '../eval/reporter.mjs';
import { loadEvalSuite, runEvalSuite } from '../eval/runner.mjs';
import { buildTraceForest, flattenTraceForest, summarizeTraces } from '../trace/dag.mjs';
import { TraceStore } from '../trace/store.mjs';
import { XaiClient } from '../xai/client.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const EXAMPLES_DIR = path.resolve(__dirname, '../../examples');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

export function createStudioServer(options = {}) {
  const config = resolveConfig(options);
  const traceStore = options.traceStore || new TraceStore(config.dataDir);
  if (options.seedDemo !== false) {
    traceStore.seedDemoTracesIfEmpty();
  }

  let runtimeMock = options.mock ?? !config.hasApiKey;
  let lastEvalReport = null;

  const makeClient = (overrides = {}) =>
    new XaiClient({
      ...config,
      ...overrides,
      mock: overrides.mock ?? runtimeMock,
      traceStore
    });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = url.pathname;

      if (pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          version: '0.3.0',
          hasApiKey: config.hasApiKey,
          region: config.region,
          baseUrl: config.baseUrl,
          defaultModel: config.defaultModel,
          mockMode: runtimeMock
        });
      }

      if (pathname === '/api/models' && req.method === 'GET') {
        return sendJson(res, 200, {
          models: Object.values(MODEL_CATALOG)
        });
      }

      if (pathname === '/api/traces' && req.method === 'GET') {
        const model = url.searchParams.get('model') || undefined;
        const tool = url.searchParams.get('tool') || undefined;
        const query = url.searchParams.get('q') || undefined;
        const limit = Number(url.searchParams.get('limit') || 200);

        const traces = traceStore.list({ limit, model, tool, query });
        const forest = buildTraceForest(traces);
        const rows = flattenTraceForest(forest);
        const summary = summarizeTraces(traces);

        return sendJson(res, 200, {
          summary,
          branchPoints: forest.branchPoints,
          rows,
          traces
        });
      }

      if (pathname === '/api/traces/clear' && req.method === 'POST') {
        traceStore.clear();
        const body = await readJsonBody(req);
        if (body?.reseed) {
          traceStore.seedDemoTracesIfEmpty();
        }
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === '/api/run' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const useMock = body.mock !== undefined ? Boolean(body.mock) : runtimeMock;
        const region = body.region || config.region;
        const client = makeClient({ mock: useMock, region });

        const result = body.stream
          ? await client.streamResponse({
              model: body.model || config.defaultModel,
              input: body.input,
              instructions: body.instructions,
              previousResponseId: body.previousResponseId || undefined,
              tools: body.tools || [],
              temperature: body.temperature,
              tags: ['studio']
            })
          : await client.createResponse({
              model: body.model || config.defaultModel,
              input: body.input,
              instructions: body.instructions,
              previousResponseId: body.previousResponseId || undefined,
              tools: body.tools || [],
              temperature: body.temperature,
              tags: ['studio']
            });

        return sendJson(res, 200, {
          trace: result.trace
        });
      }

      if (pathname === '/api/suites' && req.method === 'GET') {
        const suites = listExampleSuites();
        return sendJson(res, 200, { suites, lastReport: lastEvalReport });
      }

      if (pathname === '/api/bench' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const suiteName = String(body.suite || 'coding-eval.json');
        const safeName = path.basename(suiteName);
        const suitePath = path.join(EXAMPLES_DIR, safeName);
        if (!fs.existsSync(suitePath)) {
          return sendJson(res, 404, { error: `Eval suite not found: ${safeName}` });
        }

        const suite = loadEvalSuite(suitePath);
        const useMock = body.mock !== undefined ? Boolean(body.mock) : runtimeMock;
        const models = Array.isArray(body.models) && body.models.length > 0 ? body.models : suite.models;
        const client = makeClient({ mock: useMock });

        const report = await runEvalSuite({
          suite,
          client,
          models,
          mock: useMock,
          stream: true,
          concurrency: 3
        });

        lastEvalReport = report;
        return sendJson(res, 200, {
          report,
          markdown: formatEvalMarkdown(report)
        });
      }

      if (pathname === '/api/settings' && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (typeof body.mockMode === 'boolean') {
          runtimeMock = body.mockMode;
        }
        return sendJson(res, 200, {
          ok: true,
          mockMode: runtimeMock,
          hasApiKey: config.hasApiKey
        });
      }

      // Static frontend assets
      return serveStaticFile(pathname, res);
    } catch (err) {
      return sendJson(res, err?.status && err.status >= 400 ? err.status : 500, {
        error: err?.message || String(err),
        code: err?.code || 'server_error'
      });
    }
  });

  return server;
}

export async function startStudioServer(options = {}) {
  const host = options.host || '127.0.0.1';
  const port = Number(options.port ?? 4173);
  const server = createStudioServer(options);

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  return {
    server,
    host,
    port: actualPort,
    url: `http://${host}:${actualPort}`
  };
}

function listExampleSuites() {
  if (!fs.existsSync(EXAMPLES_DIR)) return [];
  const files = fs.readdirSync(EXAMPLES_DIR).filter((f) => f.endsWith('-eval.json'));
  return files.map((file) => {
    const suite = loadEvalSuite(path.join(EXAMPLES_DIR, file));
    return {
      file,
      name: suite.name,
      description: suite.description,
      models: suite.models,
      caseCount: suite.cases.length
    };
  });
}

function serveStaticFile(pathname, res) {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, relative);
  if (!resolved.startsWith(PUBLIC_DIR) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(resolved).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(resolved).pipe(res);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error('Request payload too large.'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON request body.'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(payload);
}
