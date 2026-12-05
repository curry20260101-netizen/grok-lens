#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { MODEL_CATALOG, resolveConfig } from '../src/config.mjs';
import { formatEvalMarkdown, formatEvalTerminal } from '../src/eval/reporter.mjs';
import { loadEvalSuite, runEvalSuite } from '../src/eval/runner.mjs';
import { GrokMcpServer } from '../src/mcp/server.mjs';
import { startStudioServer } from '../src/studio/server.mjs';
import { buildTraceForest, flattenTraceForest, summarizeTraces } from '../src/trace/dag.mjs';
import { TraceStore } from '../src/trace/store.mjs';
import { XaiClient } from '../src/xai/client.mjs';

const VERSION = '0.3.0';

function parseArgs(argv) {
  const positional = [];
  const flags = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('-')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg.startsWith('-') && arg.length === 2) {
      const shortMap = {
        m: 'model',
        p: 'port',
        t: 'tools',
        o: 'out',
        h: 'help',
        v: 'version'
      };
      const key = shortMap[arg[1]] || arg[1];
      const next = argv[i + 1];
      if (key !== 'help' && key !== 'version' && next && !next.startsWith('-')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(arg);
    }
  }

  return { command: positional[0] || 'help', args: positional.slice(1), flags };
}

function printHelp() {
  console.log(`grok-lens v${VERSION} - Developer workbench, trace inspector, eval runner, and MCP server for xAI Responses API

Usage:
  grok-lens ask "<prompt>" [options]       Run a prompt on /v1/responses (supports streaming, chaining, native tools)
  grok-lens bench <suite.json> [options]   Compare xAI models side-by-side with deterministic graders
  grok-lens trace [list|tree|stats|clear]  Inspect recorded traces and previous_response_id DAG branches
  grok-lens ui [--port 4173] [--mock]      Launch the local Trace & Eval Studio web workbench
  grok-lens mcp [--mock]                   Start stdio JSON-RPC 2.0 MCP server for coding agents
  grok-lens models [--mock]                Show supported xAI models and estimated token pricing
  grok-lens doctor                         Verify environment variables, endpoint routing, and local store

Common Options:
  -m, --model <id>         Target model (grok-4.7, grok-4.6, grok-build-0.1)
  -t, --tools <list>       Comma-separated native tools (web_search,x_search,code_execution)
      --prev <response_id> Chain from a previous_response_id
      --region <global|us> Route via https://api.x.ai/v1 or https://us.api.x.ai/v1
      --instructions <txt> System instructions
      --no-stream          Disable SSE streaming for ask/bench
      --mock               Run offline deterministic replay without requiring XAI_API_KEY
  -o, --out <file.md>      Write Markdown eval report to disk (bench command)
      --json               Output machine-readable JSON
  -p, --port <number>      Port for local studio server (default: 4173)
`);
}

async function runAsk(args, flags, config, traceStore) {
  const prompt = args.join(' ').trim();
  if (!prompt) {
    console.error('Error: Please provide a prompt. Example: grok-lens ask "Explain SSE framing" --mock');
    process.exitCode = 1;
    return;
  }

  const tools = flags.tools
    ? String(flags.tools)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const useMock = Boolean(flags.mock);
  const client = new XaiClient({
    ...config,
    region: flags.region || config.region,
    mock: useMock,
    traceStore
  });

  const stream = !flags['no-stream'];
  const result = stream
    ? await client.streamResponse(
        {
          model: flags.model || config.defaultModel,
          input: prompt,
          instructions: flags.instructions,
          previousResponseId: flags.prev,
          tools,
          tags: ['cli']
        },
        {
          onDelta: (delta) => {
            if (!flags.json) process.stdout.write(delta);
          }
        }
      )
    : await client.createResponse({
        model: flags.model || config.defaultModel,
        input: prompt,
        instructions: flags.instructions,
        previousResponseId: flags.prev,
        tools,
        tags: ['cli']
      });

  if (flags.json) {
    console.log(JSON.stringify(result.trace, null, 2));
    return;
  }

  if (!stream) {
    console.log(result.text);
  } else {
    process.stdout.write('\n');
  }

  if (result.citations.length > 0) {
    console.log('\nCitations:');
    for (const c of result.citations) {
      console.log(`  - [${c.source}] ${c.title} (${c.url})`);
    }
  }

  console.log(
    `\n[id=${result.id} | model=${result.model} | ttft=${result.ttftMs}ms | total=${result.latencyMs}ms | in=${result.usage.input_tokens} (cached=${result.usage.cached_tokens}) | out=${result.usage.output_tokens} | est=$${result.estimatedCostUsd.toFixed(6)}${result.mocked ? ' | mock' : ''}]`
  );
}

async function runBench(args, flags, config, traceStore) {
  const suiteFile = args[0];
  if (!suiteFile) {
    console.error('Error: Specify an eval suite JSON file. Example: grok-lens bench ./examples/coding-eval.json --mock');
    process.exitCode = 1;
    return;
  }

  const suite = loadEvalSuite(suiteFile);
  const models = flags.models
    ? String(flags.models)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;

  const useMock = Boolean(flags.mock);
  const client = new XaiClient({
    ...config,
    region: flags.region || config.region,
    mock: useMock,
    traceStore
  });

  const report = await runEvalSuite({
    suite,
    client,
    models,
    mock: useMock,
    stream: !flags['no-stream'],
    concurrency: Number(flags.concurrency || 3)
  });

  if (flags.out) {
    const outPath = path.resolve(String(flags.out));
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const content = outPath.endsWith('.json')
      ? JSON.stringify(report, null, 2)
      : formatEvalMarkdown(report);
    fs.writeFileSync(outPath, content, 'utf8');
    console.log(`Saved report to ${outPath}`);
  }

  if (flags.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatEvalTerminal(report));
  }
}

function runTrace(args, flags, traceStore) {
  const sub = args[0] || 'tree';
  if (sub === 'clear') {
    traceStore.clear();
    console.log('Cleared local trace ledger.');
    return;
  }

  const traces = traceStore.list({ limit: Number(flags.limit || 50), model: flags.model });
  if (flags.json) {
    console.log(JSON.stringify({ summary: summarizeTraces(traces), traces }, null, 2));
    return;
  }

  if (sub === 'stats') {
    const stats = summarizeTraces(traces);
    console.log(JSON.stringify(stats, null, 2));
    return;
  }

  if (traces.length === 0) {
    console.log('No recorded traces yet. Run `grok-lens ask "hello" --mock` or `grok-lens ui` to inspect demo traces.');
    return;
  }

  const forest = buildTraceForest(traces);
  const rows = flattenTraceForest(forest);
  for (const r of rows) {
    const indent = '  '.repeat(r.depth) + (r.depth > 0 ? '└─ ' : '');
    const promptPreview = String(r.prompt || '').replace(/\s+/g, ' ').slice(0, 56);
    console.log(
      `${indent}${r.id}  [${r.model}]  ${r.latencyMs}ms  $${Number(r.estimatedCostUsd || 0).toFixed(5)}  "${promptPreview}"`
    );
  }
}

async function runUi(flags, config, traceStore) {
  const port = Number(flags.port ?? 4173);
  const host = String(flags.host || '127.0.0.1');
  const useMock = flags.mock !== undefined ? Boolean(flags.mock) : !config.hasApiKey;

  const started = await startStudioServer({
    ...config,
    host,
    port,
    mock: useMock,
    traceStore
  });

  console.log(`Grok Lens Studio running at ${started.url}`);
  console.log(`Mode: ${useMock ? 'Offline Replay (set XAI_API_KEY for live inference)' : 'Live xAI API'} | Endpoint: ${config.baseUrl}`);
  console.log('Press Ctrl+C to stop.');
}

function runMcp(flags, config, traceStore) {
  const useMock = flags.mock !== undefined ? Boolean(flags.mock) : !config.hasApiKey;
  const client = new XaiClient({
    ...config,
    region: flags.region || config.region,
    mock: useMock,
    traceStore
  });
  const server = new GrokMcpServer({ client, traceStore });
  server.listen(process.stdin, process.stdout);
}

async function runModels(flags, config) {
  const client = new XaiClient({ ...config, mock: Boolean(flags.mock) });
  const list = await client.listModels({ mock: Boolean(flags.mock) });
  if (flags.json) {
    console.log(JSON.stringify(list, null, 2));
    return;
  }
  console.log(`Model catalog source: ${list.source}`);
  for (const m of Object.values(MODEL_CATALOG)) {
    console.log(
      `  ${m.id.padEnd(16)} tier=${m.tier.padEnd(9)} us_region=${String(m.supportsRegionalUs).padEnd(5)} est=$${m.estimatedInputPer1M}/$${m.estimatedOutputPer1M} per 1M`
    );
  }
}

function runDoctor(config, traceStore) {
  const traces = traceStore.list({ limit: 500 });
  console.log(`grok-lens v${VERSION} diagnostics`);
  console.log(`  Node.js:       ${process.version}`);
  console.log(`  Base URL:      ${config.baseUrl} (region=${config.region})`);
  console.log(`  Default model: ${config.defaultModel}`);
  console.log(`  XAI_API_KEY:   ${config.hasApiKey ? 'configured' : 'not set (offline --mock mode available)'}`);
  console.log(`  Trace store:   ${traceStore.filePath} (${traces.length} traces)`);
}

async function main() {
  const { command, args, flags } = parseArgs(process.argv.slice(2));
  if (flags.version) {
    console.log(VERSION);
    return;
  }
  if (flags.help || command === 'help') {
    printHelp();
    return;
  }

  const config = resolveConfig({
    region: flags.region,
    dataDir: flags['data-dir']
  });
  const traceStore = new TraceStore(config.dataDir);

  switch (command) {
    case 'ask':
      await runAsk(args, flags, config, traceStore);
      break;
    case 'bench':
      await runBench(args, flags, config, traceStore);
      break;
    case 'trace':
      runTrace(args, flags, traceStore);
      break;
    case 'ui':
      await runUi(flags, config, traceStore);
      break;
    case 'mcp':
      runMcp(flags, config, traceStore);
      break;
    case 'models':
      await runModels(flags, config);
      break;
    case 'doctor':
      runDoctor(config, traceStore);
      break;
    default:
      console.error(`Unknown command: ${command}\n`);
      printHelp();
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`Error: ${err?.message || String(err)}`);
  process.exitCode = 1;
});
