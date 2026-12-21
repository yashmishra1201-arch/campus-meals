export interface RateLimitEntry {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  maxAttempts?: number;
  windowMs?: number;
  now?: number;
}

export const DEFAULT_MAX_FAILED_ATTEMPTS = 5;
export const DEFAULT_RATE_WINDOW_MS = 15 * 60 * 1000;

const attemptsByKey = new Map<string, RateLimitEntry>();

export function buildRateLimitKey(scope: 'portal' | 'super_admin', identifier: string, ip: string): string {
  const cleanId = (identifier || 'unknown').trim().toLowerCase() || 'unknown';
  const cleanIp = (ip || 'unknown').trim() || 'unknown';
  return `${scope}:${cleanId}:${cleanIp}`;
}

export function isRateLimited(
  key: string,
  options: RateLimitOptions = {}
): { limited: boolean; remainingAttempts: number; retryAfterMs: number } {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_FAILED_ATTEMPTS;
  const now = options.now ?? Date.now();
  const entry = attemptsByKey.get(key);

  if (!entry) {
    return { limited: false, remainingAttempts: maxAttempts, retryAfterMs: 0 };
  }

  if (entry.resetAt <= now) {
    attemptsByKey.delete(key);
    return { limited: false, remainingAttempts: maxAttempts, retryAfterMs: 0 };
  }

  if (entry.count >= maxAttempts) {
    return {
      limited: true,
      remainingAttempts: 0,
      retryAfterMs: entry.resetAt - now,
    };
  }

  return {
    limited: false,
    remainingAttempts: Math.max(0, maxAttempts - entry.count),
    retryAfterMs: 0,
  };
}

export function recordFailedAttempt(key: string, options: RateLimitOptions = {}): RateLimitEntry {
  const windowMs = options.windowMs ?? DEFAULT_RATE_WINDOW_MS;
  const now = options.now ?? Date.now();
  const existing = attemptsByKey.get(key);

  if (!existing || existing.resetAt <= now) {
    const fresh: RateLimitEntry = { count: 1, resetAt: now + windowMs };
    attemptsByKey.set(key, fresh);
    return fresh;
  }

  existing.count += 1;
  attemptsByKey.set(key, existing);
  return existing;
}

export function resetRateLimit(...keys: string[]): void {
  for (const key of keys) {
    if (key) attemptsByKey.delete(key);
  }
}

export function clearAllRateLimits(): void {
  attemptsByKey.clear();
}
