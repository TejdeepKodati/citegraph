import {
  ApiRequest,
  ApiResponse,
  MAX_QUERY_LENGTH,
  applyStandardHeaders,
  getDefaultEngine,
  getQueryParam,
  sanitizeQueryInput,
  sendError
} from './_shared.js';

export default function handler(req: ApiRequest, res: ApiResponse): void {
  if (req.method === 'OPTIONS') {
    applyStandardHeaders(res);
    res.status(204).json({});
    return;
  }

  if (req.method !== 'GET') {
    sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported on /api/suggest.');
    return;
  }

  const rawQ = getQueryParam(req, 'q');
  if (rawQ.length > MAX_QUERY_LENGTH) {
    sendError(res, 400, 'QUERY_TOO_LONG', `Prefix query exceeds ${MAX_QUERY_LENGTH} characters.`);
    return;
  }

  const limitParam = Number(getQueryParam(req, 'limit') || '6');
  const limit = Number.isFinite(limitParam) ? Math.min(12, Math.max(1, Math.floor(limitParam))) : 6;
  const cleanPrefix = sanitizeQueryInput(rawQ);

  applyStandardHeaders(res);
  if (!cleanPrefix) {
    res.status(200).json({ prefix: '', suggestions: [] });
    return;
  }

  const suggestions = getDefaultEngine().suggest(cleanPrefix, limit);
  res.status(200).json({
    prefix: cleanPrefix,
    suggestions
  });
}
