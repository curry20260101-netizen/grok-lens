export type NativeToolName = 'web_search' | 'x_search' | 'code_execution';
export type XaiRegion = 'global' | 'us';

export interface XaiClientOptions {
  apiKey?: string;
  baseUrl?: string;
  region?: XaiRegion;
  defaultModel?: string;
  dataDir?: string;
  timeoutMs?: number;
  maxRetries?: number;
  mock?: boolean;
  traceStore?: TraceStore;
  fetchImpl?: typeof fetch;
}

export interface CreateResponseOptions {
  model?: string;
  input: string | Array<Record<string, unknown>>;
  instructions?: string;
  previousResponseId?: string;
  tools?: Array<NativeToolName | Record<string, unknown>>;
  temperature?: number;
  maxOutputTokens?: number;
  store?: boolean;
  mock?: boolean;
  recordTrace?: boolean;
  tags?: string[];
  metadata?: Record<string, string>;
}

export interface TraceCitation {
  url: string;
  title: string;
  source: string;
  snippet?: string;
}

export interface TraceToolCall {
  id: string;
  tool: string;
  rawType: string;
  status: string;
  query: string;
  code: string;
  output: string;
  stderr: string;
  durationMs: number | null;
}

export interface NormalizedUsage {
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
}

export interface TraceRecord {
  id: string;
  parentId: string | null;
  timestamp: string;
  model: string;
  region: XaiRegion;
  endpoint: string;
  streamed: boolean;
  mocked: boolean;
  status: string;
  prompt: string;
  instructions: string;
  requestedTools: string[];
  outputText: string;
  toolCalls: TraceToolCall[];
  citations: TraceCitation[];
  usage: NormalizedUsage;
  ttftMs: number;
  latencyMs: number;
  estimatedCostUsd: number;
  tags: string[];
}

export interface ResponseResult {
  id: string;
  model: string;
  text: string;
  citations: TraceCitation[];
  toolCalls: TraceToolCall[];
  usage: NormalizedUsage;
  ttftMs: number;
  latencyMs: number;
  estimatedCostUsd: number;
  mocked: boolean;
  raw: Record<string, unknown>;
  trace: TraceRecord;
}

export class XaiApiError extends Error {
  status: number;
  code: string;
  body: unknown;
  retryAfterMs: number | null;
}

export class XaiClient {
  constructor(options?: XaiClientOptions);
  createResponse(options: CreateResponseOptions): Promise<ResponseResult>;
  streamResponse(
    options: CreateResponseOptions,
    callbacks?: {
      onDelta?: (delta: string) => void;
      onEvent?: (frame: { event: string; data: unknown }) => void;
    }
  ): Promise<ResponseResult>;
  listModels(options?: { mock?: boolean }): Promise<{ source: string; data: unknown[] }>;
}

export class TraceStore {
  constructor(dataDir: string);
  append(trace: TraceRecord): TraceRecord;
  list(filter?: { limit?: number; model?: string; tool?: string; query?: string }): TraceRecord[];
  getById(id: string): TraceRecord | null;
  clear(): void;
  seedDemoTracesIfEmpty(): boolean;
}

export class GrokMcpServer {
  constructor(options?: { client: XaiClient; traceStore?: TraceStore });
  handleMessage(msg: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  listen(input?: NodeJS.ReadableStream, output?: NodeJS.WritableStream): () => void;
}

export function buildResponsesPayload(options: CreateResponseOptions & { stream?: boolean }): Record<string, unknown>;
export function loadEvalSuite(filePath: string): Record<string, unknown>;
export function runEvalSuite(options: Record<string, unknown>): Promise<Record<string, unknown>>;
export function formatEvalMarkdown(report: Record<string, unknown>): string;
export function formatEvalTerminal(report: Record<string, unknown>): string;
export function startStudioServer(options?: {
  host?: string;
  port?: number;
  mock?: boolean;
  dataDir?: string;
  seedDemo?: boolean;
}): Promise<{ server: unknown; host: string; port: number; url: string }>;
