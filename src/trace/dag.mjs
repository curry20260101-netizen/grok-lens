/**
 * Reconstructs conversation trees / DAGs from previous_response_id links
 * and aggregates telemetry metrics across traces.
 */

export function buildTraceForest(traces = []) {
  const byId = new Map();
  for (const trace of traces) {
    byId.set(trace.id, {
      ...trace,
      children: []
    });
  }

  const roots = [];
  for (const node of byId.values()) {
    if (node.parentId && byId.has(node.parentId) && node.parentId !== node.id) {
      byId.get(node.parentId).children.push(node);
    } else {
      roots.push(node);
    }
  }

  const sortByTime = (a, b) => Date.parse(a.timestamp || 0) - Date.parse(b.timestamp || 0);
  const sortRecursive = (nodes) => {
    nodes.sort(sortByTime);
    for (const n of nodes) {
      sortRecursive(n.children);
    }
  };
  sortRecursive(roots);

  return {
    roots,
    totalNodes: byId.size,
    branchPoints: Array.from(byId.values()).filter((n) => n.children.length > 1).length
  };
}

/**
 * Flatten a forest into ordered rows with depth annotations for tree list rendering.
 */
export function flattenTraceForest(forest) {
  const rows = [];
  const visit = (node, depth, branchIndex, siblingCount) => {
    rows.push({
      id: node.id,
      parentId: node.parentId,
      depth,
      branchIndex,
      siblingCount,
      hasChildren: node.children.length > 0,
      childCount: node.children.length,
      model: node.model,
      region: node.region,
      timestamp: node.timestamp,
      prompt: node.prompt,
      ttftMs: node.ttftMs,
      latencyMs: node.latencyMs,
      estimatedCostUsd: node.estimatedCostUsd,
      usage: node.usage,
      requestedTools: node.requestedTools || [],
      toolCount: (node.toolCalls || []).length,
      citationCount: (node.citations || []).length,
      mocked: Boolean(node.mocked)
    });
    node.children.forEach((child, idx) => visit(child, depth + 1, idx, node.children.length));
  };

  (forest.roots || []).forEach((root, idx) => visit(root, 0, idx, forest.roots.length));
  return rows;
}

/**
 * Compute aggregate latency, token, cache-hit, tool, and cost summary for a list of traces.
 */
export function summarizeTraces(traces = []) {
  if (traces.length === 0) {
    return {
      count: 0,
      avgLatencyMs: 0,
      avgTtftMs: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCachedTokens: 0,
      cacheHitRate: 0,
      totalCostUsd: 0,
      byModel: {},
      byTool: {}
    };
  }

  let latencySum = 0;
  let ttftSum = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCachedTokens = 0;
  let totalCostUsd = 0;
  const byModel = {};
  const byTool = {};

  for (const t of traces) {
    latencySum += Number(t.latencyMs || 0);
    ttftSum += Number(t.ttftMs || t.latencyMs || 0);
    totalInputTokens += Number(t.usage?.input_tokens || 0);
    totalOutputTokens += Number(t.usage?.output_tokens || 0);
    totalCachedTokens += Number(t.usage?.cached_tokens || 0);
    totalCostUsd += Number(t.estimatedCostUsd || 0);

    const modelKey = t.model || 'unknown';
    byModel[modelKey] = (byModel[modelKey] || 0) + 1;

    for (const call of t.toolCalls || []) {
      const toolKey = call.tool || 'unknown';
      byTool[toolKey] = (byTool[toolKey] || 0) + 1;
    }
  }

  return {
    count: traces.length,
    avgLatencyMs: Math.round(latencySum / traces.length),
    avgTtftMs: Math.round(ttftSum / traces.length),
    totalInputTokens,
    totalOutputTokens,
    totalCachedTokens,
    cacheHitRate: totalInputTokens > 0 ? Number((totalCachedTokens / totalInputTokens).toFixed(3)) : 0,
    totalCostUsd: Number(totalCostUsd.toFixed(6)),
    byModel,
    byTool
  };
}
