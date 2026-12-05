import { TraceStore, XaiClient, buildTraceForest } from '../src/index.mjs';

const traceStore = new TraceStore('./.grok-lens');
const client = new XaiClient({
  mock: !process.env.XAI_API_KEY,
  traceStore
});

// Turn 1: Root architecture check with grok-4.7 + web_search
const root = await client.createResponse({
  model: 'grok-4.7',
  input: 'Review xAI /v1/responses stateful previous_response_id caching best practices.',
  tools: ['web_search']
});

// Branch A: Fast patch synthesis with grok-build-0.1 chained from root
const branchPatch = await client.createResponse({
  model: 'grok-build-0.1',
  previousResponseId: root.id,
  input: 'Fix this function: function median(a){a.sort();return a[a.length/2]}',
  tools: ['code_execution']
});

// Branch B: Parallel X developer sentiment check from the exact same root
const branchX = await client.createResponse({
  model: 'grok-4.7',
  previousResponseId: root.id,
  input: 'Summarize recent developer threads on X discussing /v1/responses cache hit rates.',
  tools: ['x_search']
});

const forest = buildTraceForest([root.trace, branchPatch.trace, branchX.trace]);
console.log(`Created root ${root.id} with ${forest.branchPoints} branch point(s).`);
console.log(`Branch A (${branchPatch.model}): ${branchPatch.id}`);
console.log(`Branch B (${branchX.model}): ${branchX.id}`);
