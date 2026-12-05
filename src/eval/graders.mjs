/**
 * Deterministic assertion graders for xAI Responses API evaluations.
 * Supported assertion types:
 * - contains: output text contains target substring (case-insensitive by default)
 * - not_contains: output text does not contain target substring
 * - regex: output text matches regular expression
 * - json_valid: output text (or fenced JSON block) parses cleanly as JSON
 * - json_keys: parsed JSON object contains all required top-level keys
 * - max_latency_ms: total latency <= threshold
 * - min_citations: extracted citation count >= threshold
 * - tool_used: server-side tool (web_search, x_search, code_execution) was executed
 */

export function evaluateAssertion(assertion, result) {
  const type = assertion?.type;
  const text = String(result?.text || '');

  switch (type) {
    case 'contains': {
      const needle = String(assertion.value ?? '');
      const caseSensitive = Boolean(assertion.caseSensitive);
      const haystack = caseSensitive ? text : text.toLowerCase();
      const target = caseSensitive ? needle : needle.toLowerCase();
      const passed = haystack.includes(target);
      return {
        type,
        passed,
        label: `contains("${needle}")`,
        detail: passed ? 'Matched substring.' : `Missing substring "${needle}".`
      };
    }

    case 'not_contains': {
      const needle = String(assertion.value ?? '');
      const caseSensitive = Boolean(assertion.caseSensitive);
      const haystack = caseSensitive ? text : text.toLowerCase();
      const target = caseSensitive ? needle : needle.toLowerCase();
      const passed = !haystack.includes(target);
      return {
        type,
        passed,
        label: `not_contains("${needle}")`,
        detail: passed ? 'Forbidden substring absent.' : `Unexpectedly found "${needle}".`
      };
    }

    case 'regex': {
      const pattern = String(assertion.pattern ?? assertion.value ?? '');
      const flags = String(assertion.flags ?? 'i');
      const rx = new RegExp(pattern, flags);
      const passed = rx.test(text);
      return {
        type,
        passed,
        label: `regex(/${pattern}/${flags})`,
        detail: passed ? 'Pattern matched.' : `Did not match /${pattern}/${flags}.`
      };
    }

    case 'json_valid': {
      const parsed = tryParseJsonBlock(text);
      const passed = parsed.ok;
      return {
        type,
        passed,
        label: 'json_valid',
        detail: passed ? 'Valid JSON payload.' : `JSON parse error: ${parsed.error}`
      };
    }

    case 'json_keys': {
      const requiredKeys = Array.isArray(assertion.keys) ? assertion.keys : [];
      const parsed = tryParseJsonBlock(text);
      if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
        return {
          type,
          passed: false,
          label: `json_keys([${requiredKeys.join(', ')}])`,
          detail: 'Output is not a valid JSON object.'
        };
      }
      const missing = requiredKeys.filter((k) => !(k in parsed.value));
      const passed = missing.length === 0;
      return {
        type,
        passed,
        label: `json_keys([${requiredKeys.join(', ')}])`,
        detail: passed ? 'All required JSON keys present.' : `Missing keys: ${missing.join(', ')}.`
      };
    }

    case 'max_latency_ms': {
      const limit = Number(assertion.value ?? 10000);
      const actual = Number(result?.latencyMs ?? 0);
      const passed = actual <= limit;
      return {
        type,
        passed,
        label: `max_latency_ms(${limit})`,
        detail: `Observed ${actual}ms (budget ${limit}ms).`
      };
    }

    case 'min_citations': {
      const minCount = Number(assertion.value ?? 1);
      const actual = (result?.citations || []).length;
      const passed = actual >= minCount;
      return {
        type,
        passed,
        label: `min_citations(${minCount})`,
        detail: `Found ${actual} citation(s) (required >= ${minCount}).`
      };
    }

    case 'tool_used': {
      const expectedTool = String(assertion.value ?? '');
      const toolsUsed = (result?.toolCalls || []).map((c) => c.tool);
      const passed = toolsUsed.includes(expectedTool);
      return {
        type,
        passed,
        label: `tool_used("${expectedTool}")`,
        detail: passed
          ? `Server-side tool ${expectedTool} executed.`
          : `Expected ${expectedTool}; observed [${toolsUsed.join(', ') || 'none'}].`
      };
    }

    default:
      return {
        type: String(type || 'unknown'),
        passed: false,
        label: `unknown(${type})`,
        detail: `Unsupported assertion type "${type}".`
      };
  }
}

export function gradeCase(assertions = [], result) {
  const checks = assertions.map((a) => evaluateAssertion(a, result));
  const passedCount = checks.filter((c) => c.passed).length;
  const totalCount = checks.length;
  const score = totalCount === 0 ? 1 : Number((passedCount / totalCount).toFixed(3));
  return {
    passed: passedCount === totalCount,
    passedCount,
    totalCount,
    score,
    checks
  };
}

export function tryParseJsonBlock(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return { ok: false, error: 'empty string' };
  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch (directErr) {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      try {
        return { ok: true, value: JSON.parse(fenced[1].trim()) };
      } catch (innerErr) {
        return { ok: false, error: innerErr.message };
      }
    }
    return { ok: false, error: directErr.message };
  }
}
