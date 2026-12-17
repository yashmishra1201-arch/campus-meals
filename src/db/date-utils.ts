/**
 * Reusable date and timestamp normalization helpers for Drizzle PostgreSQL writes
 * and JSON-to-PostgreSQL imports.
 */

export interface TimestampNormalizeOptions {
  /** Allow numeric epoch milliseconds (e.g., OAuth expiresAt). */
  allowEpochMs?: boolean;
}

/**
 * Normalizes an optional timestamp value into a valid `Date` or `null`.
 * Rejects invalid strings, NaN Dates, booleans, objects, or disallowed numbers
 * with a descriptive error.
 */
export function normalizeOptionalTimestamp(
  value: unknown,
  fieldName: string,
  options: TimestampNormalizeOptions = {}
): Date | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new Error(`Invalid Date object for ${fieldName}.`);
    }
    return value;
  }

  if (typeof value === 'number') {
    if (!options.allowEpochMs || !Number.isFinite(value) || value <= 0) {
      throw new Error(`Invalid numeric timestamp for ${fieldName}: ${String(value)}`);
    }
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) {
      throw new Error(`Invalid epoch timestamp for ${fieldName}: ${String(value)}`);
    }
    return d;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    // Require ISO-like date/datetime prefix so arbitrary strings are rejected cleanly
    if (!/^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(trimmed)) {
      throw new Error(`Invalid ISO timestamp string for ${fieldName}: "${trimmed}"`);
    }
    const d = new Date(trimmed);
    if (Number.isNaN(d.getTime())) {
      throw new Error(`Unparseable timestamp string for ${fieldName}: "${trimmed}"`);
    }
    return d;
  }

  throw new Error(`Unsupported timestamp type (${typeof value}) for ${fieldName}.`);
}

/**
 * Normalizes a required timestamp value into a valid `Date`, falling back to
 * `fallback` (default `new Date()`) only when the input is `undefined` or `null`.
 */
export function normalizeRequiredTimestamp(
  value: unknown,
  fieldName: string,
  options: TimestampNormalizeOptions = {},
  fallback: Date = new Date()
): Date {
  const parsed = normalizeOptionalTimestamp(value, fieldName, options);
  return parsed ?? fallback;
}

/**
 * Normalizes a PostgreSQL date-only (`YYYY-MM-DD`) string field.
 * Preserves `null` when optional.
 */
export function normalizeOptionalDateOnly(value: unknown, fieldName: string): string | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new Error(`Invalid Date object for date-only field ${fieldName}.`);
    }
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
      const d = new Date(trimmed);
      if (!Number.isNaN(d.getTime())) {
        return d.toISOString().slice(0, 10);
      }
    }
    throw new Error(`Invalid date-only string for ${fieldName}: "${trimmed}"`);
  }
  throw new Error(`Unsupported date-only type (${typeof value}) for ${fieldName}.`);
}

/**
 * Normalizes a required date-only (`YYYY-MM-DD`) field, using `fallback` only
 * when the input is `undefined` or `null`.
 */
export function normalizeDateOnly(value: unknown, fieldName: string, fallback?: string): string {
  const parsed = normalizeOptionalDateOnly(value, fieldName);
  if (parsed !== null) return parsed;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required date-only value for ${fieldName}.`);
}
