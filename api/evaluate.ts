import {
  ApiRequest,
  ApiResponse,
  applyStandardHeaders,
  getDefaultEngine,
  getQueryParam,
  sendError
} from './_shared.js';

export default function handler(req: ApiRequest, res: ApiResponse): void {
  if (req.method === 'OPTIONS') {
    applyStandardHeaders(res);
    res.status(204).json({});
    return;
  }

  if (req.method !== 'GET') {
    sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported on /api/evaluate.');
    return;
  }

  const alphaRaw = getQueryParam(req, 'alpha');
  const parsedAlpha = alphaRaw ? Number(alphaRaw) : 0.5;
  const alpha = Number.isFinite(parsedAlpha) ? Math.min(1, Math.max(0, parsedAlpha)) : 0.5;

  applyStandardHeaders(res);
  const report = getDefaultEngine().evaluate(alpha, 60);
  res.status(200).json(report);
}
