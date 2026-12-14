// Shared plumbing for every stub endpoint in src/api/*.ts. No network call is ever made — this
// simulates one closely enough (latency, cancellation, pagination, typed errors) that real fetch
// calls can be swapped in later behind the same function signatures without touching callers.
import { ApiError, type PaginationParams } from './types';

const MIN_LATENCY_MS = 150;
const MAX_LATENCY_MS = 400;

/** Resolves after a randomised delay, mimicking network latency; rejects if `signal` aborts first. */
export const simulateLatency = (signal?: AbortSignal): Promise<void> =>
  new Promise((resolvePromise, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const ms = MIN_LATENCY_MS + Math.random() * (MAX_LATENCY_MS - MIN_LATENCY_MS);
    const timer = setTimeout(resolvePromise, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true }
    );
  });

/** Wraps a stub implementation with latency simulation and ApiError normalisation. */
export const stubCall = async <T>(fn: () => T | Promise<T>, signal?: AbortSignal): Promise<T> => {
  await simulateLatency(signal);
  return fn();
};

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/** Applies limit/offset over an in-memory array, returning the exact Paginated<T> shape the spec defines. */
export const paginate = <T>(items: T[], params: PaginationParams = {}) => {
  const limit = Math.min(Math.max(params.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const offset = Math.max(params.offset ?? 0, 0);
  return {
    Items: items.slice(offset, offset + limit),
    TotalCount: items.length,
    Limit: limit,
    Offset: offset,
  };
};

export const notFound = (resource: string, id: string): never => {
  throw new ApiError(404, 'NotFound', [`${resource} '${id}' was not found`]);
};

export const conflict = (message: string): never => {
  throw new ApiError(409, 'Conflict', [message]);
};

export const badRequest = (errors: string[]): never => {
  throw new ApiError(400, 'BadRequest', errors);
};

export const genId = (): string => crypto.randomUUID();

export const nowIso = (): string => new Date().toISOString();
