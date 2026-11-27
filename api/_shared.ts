import {
  CorpusDocument,
  MAX_DOC_CHARS,
  MAX_DOMAIN_CHARS,
  MAX_TITLE_CHARS,
  MIN_DOC_CHARS,
  RetrievalEngine,
  createEngineWithCustomDocs,
  sanitizeDocumentInput
} from '../src/engine/index.js';

export const MAX_QUERY_LENGTH = 500;
export const MAX_CUSTOM_DOCS_PER_REQUEST = 12;

export interface ApiRequest {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
}

export interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (payload: unknown) => void;
  setHeader: (name: string, value: string) => void;
  end?: (chunk?: string) => void;
}

let cachedDefaultEngine: RetrievalEngine | null = null;

export function getDefaultEngine(): RetrievalEngine {
  if (!cachedDefaultEngine) {
    cachedDefaultEngine = new RetrievalEngine();
  }
  return cachedDefaultEngine;
}

export function applyStandardHeaders(res: ApiResponse): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

export function sendError(res: ApiResponse, statusCode: number, code: string, message: string): void {
  applyStandardHeaders(res);
  res.status(statusCode).json({
    error: message,
    code
  });
}

export function parseBodyObject(body: unknown): Record<string, unknown> {
  if (body === null || body === undefined) return {};
  if (typeof body === 'string') {
    if (!body.trim()) return {};
    try {
      const parsed = JSON.parse(body);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      throw new Error('INVALID_JSON');
    }
  }
  if (typeof body === 'object' && !Array.isArray(body)) {
    return body as Record<string, unknown>;
  }
  throw new Error('INVALID_JSON');
}

export function getQueryParam(req: ApiRequest, key: string): string {
  const raw = req.query?.[key];
  if (Array.isArray(raw)) return raw[0] ?? '';
  if (typeof raw === 'string') return raw;
  return '';
}

export function sanitizeSessionCustomDocs(rawCustomDocs: unknown): CorpusDocument[] {
  if (!Array.isArray(rawCustomDocs) || rawCustomDocs.length === 0) {
    return [];
  }

  const bounded = rawCustomDocs.slice(0, MAX_CUSTOM_DOCS_PER_REQUEST);
  const validated: CorpusDocument[] = [];

  for (const item of bounded) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const rawId = typeof record.id === 'string' ? record.id.trim() : '';
    const rawTitle = typeof record.title === 'string' ? record.title : '';
    const rawDomain = typeof record.domain === 'string' ? record.domain : 'Custom Note';
    const rawAuthor = typeof record.author === 'string' ? record.author : 'Local Workspace Note';
    const rawContent = typeof record.content === 'string' ? record.content : '';

    if (!rawId || rawContent.length > MAX_DOC_CHARS * 1.5) continue;

    const cleanTitle = sanitizeDocumentInput(rawTitle).sanitized.slice(0, MAX_TITLE_CHARS).trim();
    const cleanDomain =
      sanitizeDocumentInput(rawDomain).sanitized.slice(0, MAX_DOMAIN_CHARS).trim() || 'Custom Note';
    const cleanAuthor =
      sanitizeDocumentInput(rawAuthor).sanitized.slice(0, MAX_DOMAIN_CHARS).trim() || 'Local Workspace Note';
    const cleanContent = sanitizeDocumentInput(rawContent).sanitized.slice(0, MAX_DOC_CHARS).trim();

    if (cleanTitle.length < 3 || cleanContent.length < MIN_DOC_CHARS) continue;

    validated.push({
      id: rawId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || `custom-${validated.length + 1}`,
      title: cleanTitle,
      domain: cleanDomain,
      author: cleanAuthor,
      year: typeof record.year === 'number' ? record.year : new Date().getFullYear(),
      summary:
        typeof record.summary === 'string'
          ? sanitizeDocumentInput(record.summary).sanitized.slice(0, 160)
          : cleanContent.slice(0, 140),
      content: cleanContent,
      isCustom: true
    });
  }

  return validated;
}

export function resolveEngine(customDocs?: unknown): RetrievalEngine {
  const sanitizedDocs = sanitizeSessionCustomDocs(customDocs);
  if (sanitizedDocs.length === 0) {
    return getDefaultEngine();
  }
  return createEngineWithCustomDocs(sanitizedDocs);
}

export function sanitizeQueryInput(rawQuery: string): string {
  return sanitizeDocumentInput(rawQuery).sanitized.slice(0, MAX_QUERY_LENGTH).trim();
}
