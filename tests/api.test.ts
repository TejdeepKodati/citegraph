import { describe, expect, it } from 'vitest';
import { ApiRequest, ApiResponse } from '../api/_shared';
import corpusHandler from '../api/corpus';
import evaluateHandler from '../api/evaluate';
import healthHandler from '../api/health';
import ingestHandler from '../api/ingest';
import queryHandler from '../api/query';
import suggestHandler from '../api/suggest';
import { EvaluationReport, IngestResponse, QueryResponse } from '../src/engine/types';

function invokeHandler(
  handler: (req: ApiRequest, res: ApiResponse) => void | Promise<void>,
  req: ApiRequest
): Promise<{ statusCode: number; body: unknown; headers: Record<string, string> }> {
  return new Promise((resolve) => {
    let statusCode = 200;
    const headers: Record<string, string> = {};

    const res: ApiResponse = {
      setHeader(name: string, value: string) {
        headers[name] = value;
      },
      status(code: number) {
        statusCode = code;
        return res;
      },
      json(payload: unknown) {
        resolve({ statusCode, body: payload, headers });
      }
    };

    Promise.resolve(handler(req, res)).catch((err) => {
      resolve({ statusCode: 500, body: { error: String(err) }, headers });
    });
  });
}

describe('CiteGraph API Endpoints', () => {
  it('GET /api/health returns service ok and corpus summary', async () => {
    const res = await invokeHandler(healthHandler, { method: 'GET' });
    expect(res.statusCode).toBe(200);
    const body = res.body as { status: string; corpus: { documents: number; chunks: number } };
    expect(body.status).toBe('ok');
    expect(body.corpus.documents).toBe(12);
    expect(body.corpus.chunks).toBe(36);
  });

  it('GET /api/corpus returns all 12 built-in documents and index statistics', async () => {
    const res = await invokeHandler(corpusHandler, { method: 'GET' });
    expect(res.statusCode).toBe(200);
    const body = res.body as { stats: { vocabularySize: number }; documents: unknown[] };
    expect(body.documents).toHaveLength(12);
    expect(body.stats.vocabularySize).toBeGreaterThan(200);
  });

  it('GET /api/suggest returns Trie prefix suggestions and validates excessive query lengths', async () => {
    const okRes = await invokeHandler(suggestHandler, {
      method: 'GET',
      query: { q: 'cons', limit: '5' }
    });
    expect(okRes.statusCode).toBe(200);
    const okBody = okRes.body as { suggestions: Array<{ term: string }> };
    expect(okBody.suggestions.length).toBeGreaterThan(0);
    expect(okBody.suggestions[0].term.startsWith('cons')).toBe(true);

    const tooLong = await invokeHandler(suggestHandler, {
      method: 'GET',
      query: { q: 'a'.repeat(550) }
    });
    expect(tooLong.statusCode).toBe(400);
  });

  it('POST /api/ingest validates and strips unsafe HTML, then POST /api/query cites the stateless custom doc', async () => {
    const ingestRes = await invokeHandler(ingestHandler, {
      method: 'POST',
      body: {
        title: 'eBPF XDP Packet Processing',
        domain: 'Kernel Networking',
        content:
          '<script>alert(1)</script>eBPF Express Data Path (XDP) executes verified bytecode inside the NIC driver ring buffer before sk_buff allocation, enabling line-rate DDoS packet dropping.'
      }
    });

    expect(ingestRes.statusCode).toBe(201);
    const ingested = ingestRes.body as IngestResponse;
    expect(ingested.document.title).toBe('eBPF XDP Packet Processing');
    expect(ingested.document.content).not.toContain('<script>');
    expect(ingested.statsDelta.sanitizedCharsRemoved).toBeGreaterThan(0);

    const queryRes = await invokeHandler(queryHandler, {
      method: 'POST',
      body: {
        query: 'How does XDP process packets before sk_buff allocation?',
        alpha: 0.5,
        topK: 4,
        customDocs: [ingested.document]
      }
    });

    expect(queryRes.statusCode).toBe(200);
    const queryBody = queryRes.body as QueryResponse;
    expect(queryBody.results[0].docId).toBe(ingested.document.id);
    expect(queryBody.citations.some((c) => c.docId === ingested.document.id)).toBe(true);
    expect(queryBody.overallGroundingScore).toBeGreaterThan(0.75);
  });

  it('POST /api/query rejects invalid JSON, empty queries, and wrong HTTP methods', async () => {
    const badMethod = await invokeHandler(queryHandler, { method: 'GET' });
    expect(badMethod.statusCode).toBe(405);

    const badJson = await invokeHandler(queryHandler, { method: 'POST', body: '{not-valid-json' });
    expect(badJson.statusCode).toBe(400);

    const emptyQuery = await invokeHandler(queryHandler, { method: 'POST', body: { query: ' ' } });
    expect(emptyQuery.statusCode).toBe(400);
  });

  it('POST /api/ingest rejects documents below minimum character threshold', async () => {
    const badDoc = await invokeHandler(ingestHandler, {
      method: 'POST',
      body: { title: 'Short', content: 'Too brief.' }
    });
    expect(badDoc.statusCode).toBe(400);
  });

  it('GET /api/evaluate executes full 12-query IR ablation report', async () => {
    const evalRes = await invokeHandler(evaluateHandler, {
      method: 'GET',
      query: { alpha: '0.5' }
    });
    expect(evalRes.statusCode).toBe(200);
    const report = evalRes.body as EvaluationReport;
    expect(report.queryCount).toBe(12);
    expect(report.strategies).toHaveLength(3);
  });
});
