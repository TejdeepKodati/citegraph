import { ApiRequest, ApiResponse, applyStandardHeaders, getDefaultEngine, sendError } from './_shared.js';

export default function handler(req: ApiRequest, res: ApiResponse): void {
  if (req.method === 'OPTIONS') {
    applyStandardHeaders(res);
    res.status(204).json({});
    return;
  }

  if (req.method !== 'GET') {
    sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported on /api/health.');
    return;
  }

  applyStandardHeaders(res);
  const stats = getDefaultEngine().getStats();
  res.status(200).json({
    status: 'ok',
    service: 'citegraph-api',
    timestamp: new Date().toISOString(),
    corpus: {
      documents: stats.documentCount,
      chunks: stats.chunkCount,
      vocabulary: stats.vocabularySize
    }
  });
}
