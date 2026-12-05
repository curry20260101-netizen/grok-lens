/**
 * Incremental Server-Sent Events (SSE) parser for xAI /v1/responses streaming.
 * Handles chunked UTF-8 frames across arbitrary TCP boundaries and captures
 * TTFT (time to first output token), tool events, and final response payload.
 */

export async function* parseSseStream(readableStream) {
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  for await (const chunk of readableStream) {
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    buffer = buffer.replace(/\r\n/g, '\n');

    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      const rawEvent = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const parsed = parseSseBlock(rawEvent);
      if (parsed) yield parsed;
      boundary = buffer.indexOf('\n\n');
    }
  }

  buffer += decoder.decode();
  const tail = parseSseBlock(buffer.trim());
  if (tail) yield tail;
}

export function parseSseBlock(block) {
  if (!block || !block.trim()) return null;
  let eventName = 'message';
  const dataLines = [];

  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }

  if (dataLines.length === 0) return null;
  const rawData = dataLines.join('\n');
  if (rawData === '[DONE]') {
    return { event: 'done', data: null, raw: rawData };
  }

  try {
    const json = JSON.parse(rawData);
    return {
      event: json.type || eventName,
      data: json,
      raw: rawData
    };
  } catch {
    return {
      event: eventName,
      data: rawData,
      raw: rawData
    };
  }
}

/**
 * Consume an SSE event stream and assemble a unified response + streaming telemetry.
 */
export async function collectSseResponse(eventIterator, { startedAt = Date.now(), onDelta, onEvent } = {}) {
  let ttftMs = null;
  let text = '';
  let finalResponse = null;
  const toolEvents = [];

  for await (const frame of eventIterator) {
    if (onEvent) onEvent(frame);
    if (frame.event === 'done' || !frame.data || typeof frame.data !== 'object') {
      continue;
    }

    const evtType = frame.event;
    const payload = frame.data;

    if (evtType === 'response.output_text.delta' && typeof payload.delta === 'string') {
      if (ttftMs === null) {
        ttftMs = Math.max(1, Date.now() - startedAt);
      }
      text += payload.delta;
      if (onDelta) onDelta(payload.delta);
    } else if (evtType === 'response.completed' && payload.response) {
      finalResponse = payload.response;
    } else if (
      evtType.includes('web_search') ||
      evtType.includes('x_search') ||
      evtType.includes('code_execution') ||
      evtType.includes('tool')
    ) {
      toolEvents.push({
        event: evtType,
        atMs: Date.now() - startedAt,
        item: payload.item || payload
      });
    }
  }

  const totalLatencyMs = Math.max(1, Date.now() - startedAt);

  if (!finalResponse) {
    finalResponse = {
      id: `resp_stream_${Date.now().toString(36)}`,
      object: 'response',
      status: 'completed',
      output_text: text,
      output: [
        {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text }]
        }
      ],
      usage: {
        input_tokens: 0,
        output_tokens: Math.ceil(text.length / 4),
        total_tokens: Math.ceil(text.length / 4)
      }
    };
  } else if (!finalResponse.output_text && text) {
    finalResponse.output_text = text;
  }

  return {
    response: finalResponse,
    text: finalResponse.output_text || text,
    ttftMs: ttftMs ?? totalLatencyMs,
    latencyMs: totalLatencyMs,
    toolEvents
  };
}
