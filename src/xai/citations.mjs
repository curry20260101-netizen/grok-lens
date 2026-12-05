/**
 * Extract structured output text, server-side tool invocations (web_search,
 * x_search, code_execution), and verified citations from an xAI Responses API payload.
 */

export function extractOutputText(response) {
  if (!response || typeof response !== 'object') return '';
  if (typeof response.output_text === 'string' && response.output_text.length > 0) {
    return response.output_text;
  }

  const parts = [];
  const outputItems = Array.isArray(response.output) ? response.output : [];
  for (const item of outputItems) {
    if (item?.type === 'message' && Array.isArray(item.content)) {
      for (const block of item.content) {
        if ((block?.type === 'output_text' || block?.type === 'text') && typeof block.text === 'string') {
          parts.push(block.text);
        }
      }
    }
  }

  if (parts.length > 0) return parts.join('\n').trim();

  // Compatibility fallback for legacy /v1/chat/completions responses
  const choiceText = response.choices?.[0]?.message?.content;
  if (typeof choiceText === 'string') return choiceText;
  return '';
}

export function extractCitations(response) {
  const seen = new Set();
  const citations = [];

  const pushCitation = (entry) => {
    const url = entry?.url || entry?.uri || '';
    if (!url || seen.has(url)) return;
    seen.add(url);
    citations.push({
      url,
      title: entry?.title || entry?.label || deriveHostTitle(url),
      source: entry?.source || (isXUrl(url) ? 'x_search' : 'web_search'),
      snippet: entry?.snippet || entry?.excerpt || ''
    });
  };

  // Top-level citations array (returned by xAI Responses API)
  if (Array.isArray(response?.citations)) {
    for (const item of response.citations) {
      if (typeof item === 'string') {
        pushCitation({ url: item });
      } else if (item && typeof item === 'object') {
        pushCitation(item);
      }
    }
  }

  // Inline annotations inside message content blocks
  const outputItems = Array.isArray(response?.output) ? response.output : [];
  for (const item of outputItems) {
    if (item?.type === 'message' && Array.isArray(item.content)) {
      for (const block of item.content) {
        if (Array.isArray(block?.annotations)) {
          for (const ann of block.annotations) {
            if (ann?.url || ann?.url_citation?.url) {
              pushCitation({
                url: ann.url || ann.url_citation?.url,
                title: ann.title || ann.url_citation?.title,
                snippet: ann.snippet || ann.url_citation?.snippet
              });
            }
          }
        }
      }
    }

    // Tool result arrays may also contain source URLs
    if (Array.isArray(item?.results)) {
      for (const res of item.results) {
        if (res?.url) {
          pushCitation({
            url: res.url,
            title: res.title,
            source: item.type?.includes('x_search') ? 'x_search' : 'web_search',
            snippet: res.snippet || res.text
          });
        }
      }
    }
  }

  return citations;
}

export function extractToolCalls(response) {
  const toolCalls = [];
  const outputItems = Array.isArray(response?.output) ? response.output : [];

  for (const item of outputItems) {
    if (!item || typeof item !== 'object') continue;
    const type = String(item.type || '');

    if (
      type === 'web_search_call' ||
      type === 'x_search_call' ||
      type === 'code_execution_call' ||
      type === 'code_interpreter_call' ||
      type === 'function_call' ||
      type === 'custom_tool_call'
    ) {
      const normalizedTool = normalizeToolName(type, item.name);
      toolCalls.push({
        id: item.id || item.call_id || `tool_${toolCalls.length + 1}`,
        tool: normalizedTool,
        rawType: type,
        status: item.status || 'completed',
        query: item.action?.query || item.query || item.arguments || '',
        code: item.code || item.action?.code || '',
        output: item.output || item.stdout || item.result || '',
        stderr: item.stderr || '',
        durationMs: Number(item.duration_ms ?? 0) || null
      });
    }
  }

  return toolCalls;
}

export function normalizeUsage(response) {
  const raw = response?.usage || {};
  const inputTokens = Number(raw.input_tokens ?? raw.prompt_tokens ?? 0);
  const outputTokens = Number(raw.output_tokens ?? raw.completion_tokens ?? 0);
  const cachedTokens = Number(
    raw.input_tokens_details?.cached_tokens ??
    raw.prompt_tokens_details?.cached_tokens ??
    0
  );
  const reasoningTokens = Number(
    raw.output_tokens_details?.reasoning_tokens ??
    raw.completion_tokens_details?.reasoning_tokens ??
    0
  );
  const totalTokens = Number(raw.total_tokens ?? inputTokens + outputTokens);

  return {
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cached_tokens: cachedTokens,
    reasoning_tokens: reasoningTokens,
    total_tokens: totalTokens
  };
}

function normalizeToolName(rawType, fnName) {
  if (rawType.startsWith('web_search')) return 'web_search';
  if (rawType.startsWith('x_search')) return 'x_search';
  if (rawType.startsWith('code_execution') || rawType.startsWith('code_interpreter')) {
    return 'code_execution';
  }
  return fnName || rawType;
}

function isXUrl(url) {
  return /^https?:\/\/(www\.)?(x\.com|twitter\.com)\//i.test(url);
}

function deriveHostTitle(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname + (parsed.pathname !== '/' ? parsed.pathname : '');
  } catch {
    return url;
  }
}
