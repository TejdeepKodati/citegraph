import {
  ApiRequest,
  ApiResponse,
  MAX_QUERY_LENGTH,
  applyStandardHeaders,
  parseBodyObject,
  resolveEngine,
  sanitizeQueryInput,
  sendError
} from './_shared.js';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    applyStandardHeaders(res);
    res.status(204).json({});
    return;
  }

  if (req.method !== 'POST') {
    sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is supported on /api/query.');
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = parseBodyObject(req.body);
  } catch {
    sendError(res, 400, 'INVALID_JSON', 'Request body must be valid JSON.');
    return;
  }

  const rawQuery = typeof body.query === 'string' ? body.query : '';
  if (rawQuery.length > MAX_QUERY_LENGTH * 2) {
    sendError(res, 400, 'QUERY_TOO_LONG', `Query exceeds maximum length of ${MAX_QUERY_LENGTH} characters.`);
    return;
  }

  const cleanQuery = sanitizeQueryInput(rawQuery);
  if (cleanQuery.length < 2) {
    sendError(res, 400, 'INVALID_QUERY', 'Query must contain at least 2 readable characters.');
    return;
  }

  const rawAlpha = typeof body.alpha === 'number' ? body.alpha : Number(body.alpha ?? 0.5);
  const alpha = Number.isFinite(rawAlpha) ? Math.min(1, Math.max(0, rawAlpha)) : 0.5;

  const rawTopK = typeof body.topK === 'number' ? body.topK : Number(body.topK ?? 5);
  const topK = Number.isFinite(rawTopK) ? Math.min(12, Math.max(1, Math.floor(rawTopK))) : 5;

  try {
    const engine = resolveEngine(body.customDocs);
    const result = await engine.queryAsync(cleanQuery, { alpha, topK });
    applyStandardHeaders(res);
    res.status(200).json(result);
  } catch {
    sendError(res, 500, 'RETRIEVAL_ERROR', 'Unable to execute hybrid retrieval query.');
  }
}
