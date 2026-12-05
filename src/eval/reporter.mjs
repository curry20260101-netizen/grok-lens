/**
 * Format benchmark reports as terminal tables or GitHub-flavored Markdown.
 */

export function formatEvalMarkdown(report) {
  const lines = [];
  lines.push(`# Grok Lens Eval Report: ${report.suiteName}`);
  lines.push('');
  if (report.description) {
    lines.push(report.description);
    lines.push('');
  }
  lines.push(
    `- Completed: ${report.completedAt}`,
    `- Mode: ${report.mocked ? 'offline replay (--mock)' : 'live xAI API'}`,
    `- Models: ${report.models.join(', ')}`
  );
  lines.push('');
  lines.push('## Model Summary');
  lines.push('');
  lines.push('| Model | Pass Rate | Avg Score | Avg TTFT | Avg Latency | Est. Cost (USD) |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: |');

  for (const s of report.modelSummaries) {
    lines.push(
      `| ${s.model} | ${s.passedCases}/${s.totalCases} (${Math.round(s.passRate * 100)}%) | ${s.avgScore.toFixed(2)} | ${s.avgTtftMs} ms | ${s.avgLatencyMs} ms | $${s.totalCostUsd.toFixed(6)} |`
    );
  }

  lines.push('');
  lines.push('## Case Matrix');
  lines.push('');
  lines.push('| Case | Model | Status | Checks | Latency | Citations | Tools |');
  lines.push('| --- | --- | --- | ---: | ---: | ---: | --- |');

  for (const r of report.results) {
    const status = r.error ? 'ERROR' : r.passed ? 'PASS' : 'FAIL';
    const tools = r.toolCalls.length > 0 ? r.toolCalls.join(', ') : '-';
    lines.push(
      `| ${r.caseName} | ${r.model} | ${status} | ${r.passedCount}/${r.totalCount} | ${r.latencyMs} ms | ${r.citationCount} | ${tools} |`
    );
  }

  return lines.join('\n');
}

export function formatEvalTerminal(report) {
  const lines = [];
  lines.push(`Suite: ${report.suiteName} (${report.mocked ? 'mock replay' : 'live API'})`);
  lines.push('');
  for (const s of report.modelSummaries) {
    const pct = `${Math.round(s.passRate * 100)}%`.padStart(4);
    lines.push(
      `  ${s.model.padEnd(16)}  pass ${s.passedCases}/${s.totalCases} (${pct})  ttft ${String(s.avgTtftMs).padStart(4)}ms  lat ${String(s.avgLatencyMs).padStart(5)}ms  cost $${s.totalCostUsd.toFixed(6)}`
    );
  }
  lines.push('');
  for (const r of report.results) {
    const badge = r.error ? '[ERR ]' : r.passed ? '[PASS]' : '[FAIL]';
    lines.push(
      `  ${badge} ${r.caseId.padEnd(20)} ${r.model.padEnd(15)} ${r.passedCount}/${r.totalCount} checks  ${r.latencyMs}ms`
    );
    if (!r.passed) {
      if (r.error) {
        lines.push(`         error: ${r.error}`);
      } else {
        for (const c of r.checks.filter((x) => !x.passed)) {
          lines.push(`         failed ${c.label}: ${c.detail}`);
        }
      }
    }
  }
  return lines.join('\n');
}
