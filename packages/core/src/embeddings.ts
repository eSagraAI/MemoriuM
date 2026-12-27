import type { Settings } from './config.js';
import { MemoriumError } from './errors.js';

export type EmbeddingProvider = Settings['embedding_provider'];

export interface EmbeddingConfig {
  provider: EmbeddingProvider;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  batchSize: number;
  enabled: boolean;
  reason: string | null;
}

export interface EmbeddingStatus {
  enabled: boolean;
  provider: EmbeddingProvider;
  model: string;
  base_url_configured: boolean;
  reason: string | null;
  stored_vectors: number;
  eligible_observations: number;
  missing_vectors: number;
  stale_vectors: number;
  storage: 'sqlite-vec' | 'in_process_cosine';
  min_cosine: number;
}

export function resolveEmbeddingConfig(
  settings: Settings,
  env: Record<string, string | undefined> = process.env,
): EmbeddingConfig {
  const envProvider = env.MEMORIUM_EMBEDDING_PROVIDER?.trim().toLowerCase();
  const providerRaw =
    settings.embedding_provider !== 'none'
      ? settings.embedding_provider
      : envProvider === 'ollama' || envProvider === 'openai-compatible'
        ? envProvider
        : 'none';
  const baseUrl = (settings.embedding_base_url || env.MEMORIUM_EMBEDDING_BASE_URL || '').trim().replace(/\/+$/, '');
  const model = (settings.embedding_model || env.MEMORIUM_EMBEDDING_MODEL || '').trim();
  const batchSize = settings.embedding_batch_size;
  if (providerRaw === 'none') {
    return {
      provider: 'none',
      baseUrl,
      model,
      timeoutMs: settings.embedding_timeout_ms,
      batchSize,
      enabled: false,
      reason: 'disabled_by_default',
    };
  }
  if (!baseUrl) {
    return {
      provider: providerRaw,
      baseUrl,
      model,
      timeoutMs: settings.embedding_timeout_ms,
      batchSize,
      enabled: false,
      reason: 'base_url_missing',
    };
  }
  if (!model) {
    return {
      provider: providerRaw,
      baseUrl,
      model,
      timeoutMs: settings.embedding_timeout_ms,
      batchSize,
      enabled: false,
      reason: 'model_missing',
    };
  }
  return {
    provider: providerRaw,
    baseUrl,
    model,
    timeoutMs: settings.embedding_timeout_ms,
    batchSize,
    enabled: true,
    reason: null,
  };
}

export class EmbeddingProviderError extends MemoriumError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(
      'unavailable',
      `Local embedding provider failed: ${message}`,
      'Check that the local embedding endpoint is running and reachable, or disable embeddings to use lexical search.',
      details,
    );
  }
}

/**
 * Maximum accepted embedding dimensions and response size from the local provider.
 * Protects against a compromised endpoint returning huge vectors or JSON.
 */
export const MAX_EMBEDDING_DIMENSIONS = 8192;
export const MAX_EMBEDDING_RESPONSE_BYTES = 2 * 1024 * 1024;

function asNumberArray(value: unknown, field: string): number[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new EmbeddingProviderError(`response is missing ${field}.`);
  }
  if (value.length > MAX_EMBEDDING_DIMENSIONS) {
    throw new EmbeddingProviderError(
      `response ${field} exceeds the maximum supported dimensions (${value.length} > ${MAX_EMBEDDING_DIMENSIONS}).`,
    );
  }
  const out: number[] = [];
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isFinite(item)) {
      throw new EmbeddingProviderError(`response ${field} contains non-finite values.`);
    }
    out.push(item);
  }
  return out;
}

function safeHost(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.host;
  } catch {
    return 'invalid-url';
  }
}

export async function embedText(
  config: EmbeddingConfig,
  text: string,
  options: {
    fetchImpl?: typeof fetch;
    env?: Record<string, string | undefined>;
    timeoutMs?: number;
  } = {},
): Promise<number[]> {
  if (!config.enabled) {
    throw new EmbeddingProviderError(`embeddings are not enabled (${config.reason ?? 'disabled'}).`);
  }
  const env = options.env ?? process.env;
  const timeoutMs = options.timeoutMs ?? config.timeoutMs;
  const envAuth = env.MEMORIUM_EMBEDDING_API_KEY?.trim();
  const authHeaders: Record<string, string> = envAuth ? { authorization: `Bearer ${envAuth}` } : {};
  const fetchImpl = options.fetchImpl ?? fetch;
  const runPost = async (
    url: string,
    body: Record<string, unknown>,
  ): Promise<{ ok: boolean; status: number; payload: unknown }> => {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeaders },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new EmbeddingProviderError(
        error instanceof Error ? error.message : 'request failed',
        { base_url_host: safeHost(url) },
      );
    }
    let payload: unknown = null;
    try {
      const text = await response.text();
      if (text.length > MAX_EMBEDDING_RESPONSE_BYTES) {
        throw new EmbeddingProviderError('response exceeds the size limit.', {
          limit_bytes: MAX_EMBEDDING_RESPONSE_BYTES,
        });
      }
      payload = JSON.parse(text) as unknown;
    } catch (error) {
      if (error instanceof EmbeddingProviderError) throw error;
      payload = null;
    }
    return { ok: response.ok, status: response.status, payload };
  };

  if (config.provider === 'openai-compatible') {
    const base = config.baseUrl.replace(/\/+$/, '');
    const url = /\/v\d+$/.test(base) ? `${base}/embeddings` : `${base}/v1/embeddings`;
    const result = await runPost(url, { model: config.model, input: text });
    if (!result.ok) {
      throw new EmbeddingProviderError(`HTTP ${result.status} from embeddings endpoint.`, {
        status: result.status,
      });
    }
    const payload = result.payload as Record<string, unknown> | null;
    const data = payload && Array.isArray(payload.data) ? (payload.data as unknown[]) : [];
    const first = data[0] as Record<string, unknown> | undefined;
    return asNumberArray(first?.embedding, 'data[0].embedding');
  }

  // Ollama: /api/embed (batch-capable) with legacy /api/embeddings fallback.
  const embedUrl = `${config.baseUrl.replace(/\/+$/, '')}/api/embed`;
  let result = await runPost(embedUrl, { model: config.model, input: text });
  if (!result.ok && result.status === 404) {
    result = await runPost(`${config.baseUrl.replace(/\/+$/, '')}/api/embeddings`, {
      model: config.model,
      prompt: text,
    });
  }
  if (!result.ok) {
    throw new EmbeddingProviderError(`HTTP ${result.status} from Ollama embeddings endpoint.`, {
      status: result.status,
    });
  }
  const payload = result.payload as Record<string, unknown> | null;
  if (payload && Array.isArray(payload.embeddings)) {
    const list = payload.embeddings as unknown[];
    return asNumberArray(list[0], 'embeddings[0]');
  }
  if (payload && Array.isArray(payload.embedding)) {
    return asNumberArray(payload.embedding, 'embedding');
  }
  throw new EmbeddingProviderError('Ollama response is missing embeddings.');
}

export function encodeVector(vector: readonly number[]): Uint8Array {
  const buffer = Buffer.allocUnsafe(vector.length * 4);
  for (let index = 0; index < vector.length; index += 1) {
    buffer.writeFloatLE(vector[index] ?? 0, index * 4);
  }
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

export function decodeVector(bytes: Uint8Array, dimensions?: number): number[] {
  const dims = dimensions ?? Math.floor(bytes.byteLength / 4);
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: number[] = new Array<number>(dims);
  for (let index = 0; index < dims; index += 1) {
    out[index] = view.readFloatLE(index * 4);
  }
  return out;
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const length = Math.min(a.length, b.length);
  if (length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < length; index += 1) {
    const va = a[index] ?? 0;
    const vb = b[index] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  const value = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
}

export interface RrfFusionItem {
  id: string;
  rrf: number;
  ranks: number[];
  lexical_rank: number | null;
  vector_rank: number | null;
  cosine: number | null;
}

export function fuseRrf(
  lexicalIds: readonly string[],
  vectorIds: readonly string[],
  k: number,
  cosineById?: ReadonlyMap<string, number>,
): Map<string, RrfFusionItem> {
  const out = new Map<string, RrfFusionItem>();
  const ensure = (id: string): RrfFusionItem => {
    let item = out.get(id);
    if (!item) {
      item = {
        id,
        rrf: 0,
        ranks: [],
        lexical_rank: null,
        vector_rank: null,
        cosine: cosineById?.get(id) ?? null,
      };
      out.set(id, item);
    }
    return item;
  };
  lexicalIds.forEach((id, index) => {
    const item = ensure(id);
    const rank = index + 1;
    item.lexical_rank = rank;
    item.ranks.push(rank);
    item.rrf += 1 / (k + rank);
  });
  vectorIds.forEach((id, index) => {
    const item = ensure(id);
    const rank = index + 1;
    item.vector_rank = rank;
    item.ranks.push(rank);
    item.rrf += 1 / (k + rank);
  });
  return out;
}
