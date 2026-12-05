import {
  MODEL_CATALOG,
  SUPPORTED_NATIVE_TOOLS,
  estimateCostUsd,
  resolveConfig
} from '../config.mjs';
import {
  extractCitations,
  extractOutputText,
  extractToolCalls,
  normalizeUsage
} from './citations.mjs';
import { buildMockResponse, streamMockEvents } from './mock.mjs';
import { collectSseResponse, parseSseStream } from './sse.mjs';

export class XaiApiError extends Error {
  constructor(message, { status = 0, code = 'xai_error', body = null, retryAfterMs = null } = {}) {
    super(message);
    this.name = 'XaiApiError';
    this.status = status;
    this.code = code;
    this.body = body;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * Normalize shorthand tool names (e.g. ['web_search', 'x_search']) into the
 * xAI /v1/responses tool payload array.
 */
export function buildToolsPayload(tools = []) {
  if (!Array.isArray(tools) || tools.length === 0) return undefined;
  const normalized = [];
  for (const tool of tools) {
    if (!tool) continue;
    if (typeof tool === 'string') {
      const name = tool.trim();
      if (!name) continue;
      if (!SUPPORTED_NATIVE_TOOLS.includes(name)) {
        throw new Error(
          `Unsupported native xAI tool "${name}". Expected one of: ${SUPPORTED_NATIVE_TOOLS.join(', ')}`
        );
      }
      normalized.push({ type: name });
    } else if (typeof tool === 'object' && tool.type) {
      normalized.push(tool);
    }
  }
  return normalized.length > 0 ? normalized : undefined;
}

/**
 * Build a clean JSON request body for POST /v1/responses.
 */
export function buildResponsesPayload(options = {}) {
  const {
    model = 'grok-4.7',
    input,
    instructions,
    previousResponseId,
    previous_response_id,
    tools,
    temperature,
    maxOutputTokens,
    max_output_tokens,
    stream = false,
    store = true,
    metadata
  } = options;

  if (input === undefined || input === null || (typeof input === 'string' && !input.trim())) {
    throw new Error('Responses API requires a non-empty "input" string or message array.');
  }

  const body = {
    model,
    input,
    store
  };

  if (instructions) body.instructions = instructions;
  const prevId = previousResponseId || previous_response_id;
  if (prevId) body.previous_response_id = prevId;

  const builtTools = buildToolsPayload(tools);
  if (builtTools) body.tools = builtTools;

  if (temperature !== undefined && temperature !== null) {
    body.temperature = Number(temperature);
  }
  const maxOut = maxOutputTokens ?? max_output_tokens;
  if (maxOut !== undefined && maxOut !== null) {
    body.max_output_tokens = Number(maxOut);
  }
  if (stream) body.stream = true;
  if (metadata && typeof metadata === 'object') body.metadata = metadata;

  return body;
}

export class XaiClient {
  constructor(options = {}) {
    this.config = resolveConfig(options);
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.mock = Boolean(options.mock);
    this.traceStore = options.traceStore || null;
  }

  /**
   * Execute a request against POST /v1/responses (or deterministic offline replay if mock=true).
   */
  async createResponse(options = {}) {
    const model = options.model || this.config.defaultModel;
    const payload = buildResponsesPayload({ ...options, model, stream: false });
    const useMock = options.mock ?? this.mock;
    const startedAt = Date.now();

    let rawResponse;
    if (useMock) {
      rawResponse = buildMockResponse(payload);
    } else {
      this._assertApiKey();
      rawResponse = await this._requestJson('/responses', {
        method: 'POST',
        body: payload
      });
    }

    const latencyMs = Math.max(1, Date.now() - startedAt);
    const result = this._wrapResult({
      payload,
      rawResponse,
      latencyMs,
      ttftMs: latencyMs,
      streamed: false,
      mocked: useMock,
      tags: options.tags || []
    });

    if (this.traceStore && options.recordTrace !== false) {
      this.traceStore.append(result.trace);
    }

    return result;
  }

  /**
   * Execute a streaming request against POST /v1/responses with SSE parsing and TTFT measurement.
   */
  async streamResponse(options = {}, callbacks = {}) {
    const model = options.model || this.config.defaultModel;
    const payload = buildResponsesPayload({ ...options, model, stream: true });
    const useMock = options.mock ?? this.mock;
    const startedAt = Date.now();

    let collected;
    if (useMock) {
      const mockResponse = buildMockResponse(payload);
      const events = streamMockEvents(mockResponse, { delayMs: options.mockDelayMs ?? 6 });
      collected = await collectSseResponse(events, {
        startedAt,
        onDelta: callbacks.onDelta,
        onEvent: callbacks.onEvent
      });
    } else {
      this._assertApiKey();
      const res = await this._requestRaw('/responses', {
        method: 'POST',
        body: payload
      });
      if (!res.body) {
        throw new XaiApiError('Streaming response returned an empty body.', { status: res.status });
      }
      const events = parseSseStream(res.body);
      collected = await collectSseResponse(events, {
        startedAt,
        onDelta: callbacks.onDelta,
        onEvent: callbacks.onEvent
      });
    }

    const result = this._wrapResult({
      payload,
      rawResponse: collected.response,
      latencyMs: collected.latencyMs,
      ttftMs: collected.ttftMs,
      streamed: true,
      mocked: useMock,
      tags: options.tags || []
    });

    if (this.traceStore && options.recordTrace !== false) {
      this.traceStore.append(result.trace);
    }

    return result;
  }

  /**
   * Fetch available models from GET /v1/models (falls back to built-in catalog in mock mode).
   */
  async listModels({ mock } = {}) {
    const useMock = mock ?? this.mock;
    if (useMock || !this.config.hasApiKey) {
      return {
        source: 'catalog',
        data: Object.values(MODEL_CATALOG)
      };
    }

    const res = await this._requestJson('/models', { method: 'GET' });
    return {
      source: 'live',
      data: Array.isArray(res?.data) ? res.data : []
    };
  }

  _assertApiKey() {
    if (!this.config.hasApiKey) {
      throw new XaiApiError(
        'XAI_API_KEY is not configured. Set XAI_API_KEY in your environment or pass --mock for offline replay mode.',
        { status: 401, code: 'missing_api_key' }
      );
    }
  }

  async _requestJson(endpoint, { method = 'POST', body } = {}) {
    const res = await this._requestRaw(endpoint, { method, body });
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new XaiApiError(`Invalid JSON returned by ${endpoint}`, {
        status: res.status,
        code: 'invalid_json',
        body: text.slice(0, 400)
      });
    }
  }

  async _requestRaw(endpoint, { method = 'POST', body } = {}) {
    const url = `${this.config.baseUrl}${endpoint}`;
    const maxRetries = Math.max(0, this.config.maxRetries);

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);

      try {
        const headers = {
          Authorization: `Bearer ${this.config.apiKey}`,
          Accept: body?.stream ? 'text/event-stream' : 'application/json'
        };
        if (body !== undefined) {
          headers['Content-Type'] = 'application/json';
        }

        const res = await this.fetchImpl(url, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal
        });

        clearTimeout(timer);

        if (res.ok) {
          return res;
        }

        const errorBody = await res.text().catch(() => '');
        const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after'));
        const retryable = res.status === 429 || res.status >= 500;

        if (retryable && attempt < maxRetries) {
          const backoffMs = computeBackoffMs(attempt, retryAfterMs);
          await sleep(backoffMs);
          continue;
        }

        throw new XaiApiError(
          `xAI API request failed (${res.status}) at ${endpoint}: ${extractErrorMessage(errorBody)}`,
          {
            status: res.status,
            code: res.status === 429 ? 'rate_limited' : 'api_error',
            body: errorBody,
            retryAfterMs
          }
        );
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof XaiApiError) throw err;

        const isAbort = err?.name === 'AbortError';
        if (attempt < maxRetries) {
          await sleep(computeBackoffMs(attempt, null));
          continue;
        }

        throw new XaiApiError(
          isAbort
            ? `xAI API request timed out after ${this.config.timeoutMs}ms`
            : `Network error calling ${url}: ${err?.message || String(err)}`,
          { status: 0, code: isAbort ? 'timeout' : 'network_error' }
        );
      }
    }

    throw new XaiApiError('Exceeded maximum retry attempts.', { code: 'retry_exhausted' });
  }

  _wrapResult({ payload, rawResponse, latencyMs, ttftMs, streamed, mocked, tags }) {
    const text = extractOutputText(rawResponse);
    const citations = extractCitations(rawResponse);
    const toolCalls = extractToolCalls(rawResponse);
    const usage = normalizeUsage(rawResponse);
    const model = rawResponse?.model || payload.model;
    const costUsd = estimateCostUsd(model, usage, this.config.region);

    const trace = {
      id: rawResponse?.id || `resp_${Date.now().toString(36)}`,
      parentId: payload.previous_response_id || rawResponse?.previous_response_id || null,
      timestamp: new Date().toISOString(),
      model,
      region: this.config.region,
      endpoint: '/v1/responses',
      streamed,
      mocked,
      status: rawResponse?.status || 'completed',
      prompt: typeof payload.input === 'string' ? payload.input : JSON.stringify(payload.input),
      instructions: payload.instructions || '',
      requestedTools: (payload.tools || []).map((t) => t.type),
      outputText: text,
      toolCalls,
      citations,
      usage,
      ttftMs,
      latencyMs,
      estimatedCostUsd: costUsd,
      tags,
      rawRequest: payload,
      rawResponse
    };

    return {
      id: trace.id,
      model,
      text,
      citations,
      toolCalls,
      usage,
      ttftMs,
      latencyMs,
      estimatedCostUsd: costUsd,
      mocked,
      raw: rawResponse,
      trace
    };
  }
}

export function parseRetryAfterMs(headerValue) {
  if (!headerValue) return null;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

export function computeBackoffMs(attempt, retryAfterMs, { baseMs = 350, maxMs = 8000 } = {}) {
  if (retryAfterMs !== null && Number.isFinite(retryAfterMs)) {
    return Math.min(maxMs, Math.max(50, retryAfterMs));
  }
  const exp = Math.min(maxMs, baseMs * Math.pow(2, attempt));
  const jitter = 0.5 + Math.random() * 0.5;
  return Math.round(exp * jitter);
}

function extractErrorMessage(bodyText) {
  if (!bodyText) return 'empty response body';
  try {
    const parsed = JSON.parse(bodyText);
    return parsed?.error?.message || parsed?.message || bodyText.slice(0, 200);
  } catch {
    return bodyText.slice(0, 200);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
