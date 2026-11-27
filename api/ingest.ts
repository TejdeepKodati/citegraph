import { validateAndIngestDocument } from '../src/engine/index.js';
import {
  ApiRequest,
  ApiResponse,
  applyStandardHeaders,
  parseBodyObject,
  sendError
} from './_shared.js';

export default function handler(req: ApiRequest, res: ApiResponse): void {
  if (req.method === 'OPTIONS') {
    applyStandardHeaders(res);
    res.status(204).json({});
    return;
  }

  if (req.method !== 'POST') {
    sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is supported on /api/ingest.');
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = parseBodyObject(req.body);
  } catch {
    sendError(res, 400, 'INVALID_JSON', 'Request body must be valid JSON.');
    return;
  }

  try {
    const ingested = validateAndIngestDocument({
      title: typeof body.title === 'string' ? body.title : '',
      domain: typeof body.domain === 'string' ? body.domain : undefined,
      author: typeof body.author === 'string' ? body.author : undefined,
      content: typeof body.content === 'string' ? body.content : ''
    });

    applyStandardHeaders(res);
    res.status(201).json(ingested);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Document validation failed.';
    sendError(res, 400, 'VALIDATION_ERROR', message);
  }
}
