import { ApiRequest, ApiResponse, applyStandardHeaders, getDefaultEngine, sendError } from './_shared.js';

export default function handler(req: ApiRequest, res: ApiResponse): void {
  if (req.method === 'OPTIONS') {
    applyStandardHeaders(res);
    res.status(204).json({});
    return;
  }

  if (req.method !== 'GET') {
    sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported on /api/corpus.');
    return;
  }

  applyStandardHeaders(res);
  const overview = getDefaultEngine().getCorpusOverview();
  res.status(200).json(overview);
}
