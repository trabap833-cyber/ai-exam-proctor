import { toHumanReadableError } from './errorUtils';

export function buildApiUrl(routePath: string): string {
  const normalizedPath = routePath.startsWith('/') ? routePath : `/${routePath}`;
  const rawBase = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  return rawBase ? `${rawBase}${normalizedPath}` : normalizedPath;
}

export async function extractApiError(
  resp: Response,
  endpointPath: string,
  fallbackMessage: string
): Promise<string> {
  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  const rawBody = await resp.text().catch(() => '');
  const trimmedBody = rawBody.trim();
  const looksLikeHtml = contentType.includes('text/html') || trimmedBody.startsWith('<');

  let payload: Record<string, unknown> = {};
  if (!looksLikeHtml && trimmedBody) {
    try {
      const parsed: unknown = JSON.parse(trimmedBody);
      if (parsed && typeof parsed === 'object') {
        payload = parsed as Record<string, unknown>;
      }
    } catch {
      payload = {};
    }
  }

  const jsonError = typeof payload.error === 'string' ? payload.error.trim() : '';

  if (resp.status === 404) {
    if (jsonError && !jsonError.toLowerCase().includes('the page could not be found')) {
      return toHumanReadableError(jsonError, fallbackMessage);
    }
    return `Grading API endpoint (${endpointPath}) returned 404 Not Found. Verify that backend API routes are deployed and active.`;
  }

  if (resp.status === 405) {
    return jsonError || `API endpoint (${endpointPath}) rejected the request method (HTTP 405).`;
  }

  if (resp.status === 413) {
    return jsonError || 'The uploaded PDF exceeds the 4.5 MB serverless upload limit. Please compress the PDF or upload fewer pages.';
  }

  if (resp.status === 502 || resp.status === 504) {
    return jsonError || 'The grading request timed out due to heavy server load. Please tap Retry Analysis.';
  }

  const candidate =
    payload.error ??
    (looksLikeHtml || trimmedBody.toLowerCase().includes('the page could not be found') ? '' : trimmedBody);

  return toHumanReadableError(candidate, fallbackMessage);
}

export async function parseApiJsonResponse<T>(
  resp: Response,
  endpointPath: string,
  fallbackMessage: string
): Promise<T> {
  if (!resp.ok) {
    const errMsg = await extractApiError(resp, endpointPath, fallbackMessage);
    throw new Error(errMsg);
  }

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  const rawBody = await resp.text();
  const trimmedBody = rawBody.trim();
  const looksLikeHtml = contentType.includes('text/html') || trimmedBody.startsWith('<');

  if (looksLikeHtml) {
    throw new Error(
      `API endpoint (${endpointPath}) returned an HTML page instead of JSON. Please verify backend deployment routing.`
    );
  }

  if (!trimmedBody) {
    throw new Error(`Empty response received from ${endpointPath} (HTTP ${resp.status}).`);
  }

  try {
    return JSON.parse(trimmedBody) as T;
  } catch {
    throw new Error(`Invalid JSON response received from ${endpointPath} (HTTP ${resp.status}).`);
  }
}
