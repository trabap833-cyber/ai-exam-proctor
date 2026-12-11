export function toHumanReadableError(
  err: unknown,
  fallback = 'An unexpected error occurred. Please try again.'
): string {
  const seen = new Set<unknown>();

  const extract = (val: unknown, depth = 0): string | null => {
    if (val === null || val === undefined || depth > 5) return null;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (!trimmed || trimmed === '[object Object]') return null;
      if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
        try {
          const parsed: unknown = JSON.parse(trimmed);
          const nested = extract(parsed, depth + 1);
          if (nested) return nested;
        } catch {
          // Not JSON, keep string
        }
      }
      return trimmed;
    }
    if (typeof val === 'number' || typeof val === 'boolean') {
      return String(val);
    }
    if (val instanceof Error) {
      const msg = extract(val.message, depth + 1);
      if (msg) return msg;
      const cause = 'cause' in val ? extract((val as { cause?: unknown }).cause, depth + 1) : null;
      if (cause) return cause;
      return null;
    }
    if (typeof val === 'object') {
      if (seen.has(val)) return null;
      seen.add(val);
      const record = val as Record<string, unknown>;
      for (const key of ['error', 'message', 'detail', 'details', 'statusText', 'reason']) {
        if (key in record && record[key] !== undefined) {
          const extracted = extract(record[key], depth + 1);
          if (extracted) return extracted;
        }
      }
      return null;
    }
    return null;
  };

  const raw = extract(err) || fallback;
  const lower = raw.toLowerCase();

  if (lower.includes('client is offline') || lower.includes('code=unavailable') || lower === 'unavailable') {
    return 'Unable to reach Cloud Firestore right now. Please check your internet connection and tap Retry Analysis.';
  }
  if (lower.includes('missing or insufficient permissions') || lower.includes('permission-denied')) {
    return 'Database permission denied for this action. Please make sure you are signed in with a verified account.';
  }
  if (lower.includes('unauthenticated') || lower.includes('session expired')) {
    return 'Your sign-in session expired. Please sign out and sign in again.';
  }
  if (lower.includes('503') || lower.includes('high demand') || lower.includes('unavailable') || lower.includes('overloaded')) {
    return 'The AI examiner service is experiencing temporary high demand. Please tap Retry Analysis in a moment.';
  }
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('rate limit')) {
    return 'AI grading rate limit reached momentarily. Please wait a few seconds and tap Retry Analysis.';
  }
  if (lower.includes('504') || lower.includes('deadline_exceeded') || lower.includes('timed out')) {
    return 'The grading request timed out. Please tap Retry Analysis.';
  }
  if (raw === '[object Object]') {
    return fallback;
  }

  return raw;
}
