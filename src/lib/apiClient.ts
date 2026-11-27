import {
  CorpusDocument,
  CorpusResponse,
  EvaluationReport,
  IngestRequest,
  IngestResponse,
  QueryResponse,
  RetrievalEngine,
  SuggestionItem
} from '../engine/index';

let fallbackEngine: RetrievalEngine | null = null;

function getFallbackEngine(customDocs: CorpusDocument[] = []): RetrievalEngine {
  if (!fallbackEngine || customDocs.length > 0) {
    fallbackEngine = new RetrievalEngine(customDocs);
  }
  return fallbackEngine;
}

async function parseErrorMessage(res: Response, defaultMsg: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    return data.error || defaultMsg;
  } catch {
    return defaultMsg;
  }
}

export async function fetchCorpusOverview(): Promise<CorpusResponse> {
  try {
    const res = await fetch('/api/corpus');
    if (!res.ok) throw new Error('Corpus fetch failed');
    return (await res.json()) as CorpusResponse;
  } catch {
    return getFallbackEngine().getCorpusOverview();
  }
}

export async function fetchSuggestions(
  prefix: string,
  customDocs: CorpusDocument[] = []
): Promise<SuggestionItem[]> {
  const clean = prefix.trim();
  if (clean.length < 1) return [];

  if (customDocs.length > 0) {
    return new RetrievalEngine(customDocs).suggest(clean, 6);
  }

  try {
    const res = await fetch(`/api/suggest?q=${encodeURIComponent(clean)}&limit=6`);
    if (!res.ok) throw new Error('Suggest failed');
    const data = (await res.json()) as { suggestions?: SuggestionItem[] };
    return data.suggestions ?? [];
  } catch {
    return getFallbackEngine().suggest(clean, 6);
  }
}

export async function executeHybridQuery(params: {
  query: string;
  alpha: number;
  topK: number;
  customDocs: CorpusDocument[];
}): Promise<QueryResponse> {
  try {
    const res = await fetch('/api/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: params.query,
        alpha: params.alpha,
        topK: params.topK,
        customDocs: params.customDocs
      })
    });
    if (!res.ok) {
      const msg = await parseErrorMessage(res, 'Query execution failed');
      throw new Error(msg);
    }
    return (await res.json()) as QueryResponse;
  } catch (err) {
    if (err instanceof Error && err.message !== 'Failed to fetch' && !err.message.includes('NetworkError')) {
      throw err;
    }
    return getFallbackEngine(params.customDocs).query(params.query, {
      alpha: params.alpha,
      topK: params.topK
    });
  }
}

export async function ingestDocumentViaApi(payload: IngestRequest): Promise<IngestResponse> {
  const res = await fetch('/api/ingest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).catch(() => null);

  if (!res) {
    // Graceful offline/static preview fallback using shared validation engine
    return getFallbackEngine().ingestCustomDocument(payload);
  }

  if (!res.ok) {
    const msg = await parseErrorMessage(res, 'Unable to ingest document.');
    throw new Error(msg);
  }

  return (await res.json()) as IngestResponse;
}

export async function fetchEvaluationReport(alpha = 0.5): Promise<EvaluationReport> {
  try {
    const res = await fetch(`/api/evaluate?alpha=${encodeURIComponent(String(alpha))}`);
    if (!res.ok) throw new Error('Evaluation failed');
    return (await res.json()) as EvaluationReport;
  } catch {
    return getFallbackEngine().evaluate(alpha, 60);
  }
}
