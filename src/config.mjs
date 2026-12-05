import fs from 'node:fs';
import path from 'node:path';

export const GLOBAL_BASE_URL = 'https://api.x.ai/v1';
export const US_BASE_URL = 'https://us.api.x.ai/v1';

/**
 * Reference model catalog for xAI Responses API.
 * Pricing figures are illustrative USD per 1M tokens for local telemetry estimation
 * and can be overridden via config or environment variables.
 */
export const MODEL_CATALOG = Object.freeze({
  'grok-4.7': {
    id: 'grok-4.7',
    label: 'Grok 4.7',
    tier: 'flagship',
    contextWindow: 256000,
    supportsResponses: true,
    supportsRegionalUs: true,
    nativeTools: ['web_search', 'x_search', 'code_execution'],
    estimatedInputPer1M: 3.0,
    estimatedCachedInputPer1M: 0.75,
    estimatedOutputPer1M: 15.0,
    description: 'Flagship reasoning, code architecture, and multi-step agentic workflows.'
  },
  'grok-4.6': {
    id: 'grok-4.6',
    label: 'Grok 4.6',
    tier: 'balanced',
    contextWindow: 256000,
    supportsResponses: true,
    supportsRegionalUs: true,
    nativeTools: ['web_search', 'x_search', 'code_execution'],
    estimatedInputPer1M: 2.0,
    estimatedCachedInputPer1M: 0.5,
    estimatedOutputPer1M: 10.0,
    description: 'High-throughput model balanced across global and US regional endpoints.'
  },
  'grok-build-0.1': {
    id: 'grok-build-0.1',
    label: 'Grok Build 0.1',
    tier: 'coding',
    contextWindow: 256000,
    supportsResponses: true,
    supportsRegionalUs: false,
    nativeTools: ['web_search', 'x_search', 'code_execution'],
    estimatedInputPer1M: 1.5,
    estimatedCachedInputPer1M: 0.35,
    estimatedOutputPer1M: 8.0,
    description: 'High-velocity coding, patch synthesis, and repository build specialist.'
  }
});

export const SUPPORTED_NATIVE_TOOLS = Object.freeze([
  'web_search',
  'x_search',
  'code_execution'
]);

/**
 * Load lightweight .env file if present in cwd without overwriting existing env vars.
 * @param {string} [cwd]
 */
export function loadDotEnv(cwd = process.cwd()) {
  const envPath = path.join(cwd, '.env');
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

/**
 * Resolve runtime configuration from options and environment variables.
 * @param {object} [overrides]
 */
export function resolveConfig(overrides = {}) {
  loadDotEnv(overrides.cwd || process.cwd());

  const region = (overrides.region || process.env.XAI_REGION || 'global').toLowerCase();
  const defaultBase = region === 'us' ? US_BASE_URL : GLOBAL_BASE_URL;
  const baseUrl = (overrides.baseUrl || process.env.XAI_BASE_URL || defaultBase).replace(/\/+$/, '');
  const apiKey = overrides.apiKey ?? process.env.XAI_API_KEY ?? '';
  const defaultModel = overrides.defaultModel || process.env.GROK_LENS_MODEL || 'grok-4.7';
  const dataDir = overrides.dataDir || process.env.GROK_LENS_DATA_DIR || path.join(process.cwd(), '.grok-lens');
  const timeoutMs = Number(overrides.timeoutMs ?? process.env.GROK_LENS_TIMEOUT_MS ?? 90000);
  const maxRetries = Number(overrides.maxRetries ?? process.env.GROK_LENS_MAX_RETRIES ?? 3);

  return {
    apiKey,
    baseUrl,
    region: baseUrl.includes('us.api.x.ai') ? 'us' : 'global',
    defaultModel,
    dataDir,
    timeoutMs,
    maxRetries,
    hasApiKey: Boolean(apiKey && apiKey.trim().length > 0)
  };
}

/**
 * Estimate request cost in USD from token counts and model metadata.
 * Applies the ~10% US regional premium when routing through us.api.x.ai.
 */
export function estimateCostUsd(model, usage = {}, region = 'global') {
  const spec = MODEL_CATALOG[model] || MODEL_CATALOG['grok-4.7'];
  const inputTokens = Number(usage.input_tokens ?? usage.prompt_tokens ?? 0);
  const cachedTokens = Number(
    usage.input_tokens_details?.cached_tokens ??
    usage.prompt_tokens_details?.cached_tokens ??
    0
  );
  const uncachedInput = Math.max(0, inputTokens - cachedTokens);
  const outputTokens = Number(usage.output_tokens ?? usage.completion_tokens ?? 0);

  let cost =
    (uncachedInput / 1_000_000) * spec.estimatedInputPer1M +
    (cachedTokens / 1_000_000) * spec.estimatedCachedInputPer1M +
    (outputTokens / 1_000_000) * spec.estimatedOutputPer1M;

  if (region === 'us') {
    cost *= 1.1;
  }

  return Number(cost.toFixed(6));
}
