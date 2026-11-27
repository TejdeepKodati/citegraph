import http from 'node:http';
import { URL } from 'node:url';
import { ApiRequest, ApiResponse, sendError } from './api/_shared';
import corpusHandler from './api/corpus';
import evaluateHandler from './api/evaluate';
import healthHandler from './api/health';
import ingestHandler from './api/ingest';
import queryHandler from './api/query';
import suggestHandler from './api/suggest';

const PORT = Number(process.env.PORT || 3003);
const MAX_BODY_BYTES = 128 * 1024;

function createResponseAdapter(res: http.ServerResponse): ApiResponse {
  let statusCode = 200;
  const adapter: ApiResponse = {
    setHeader(name: string, value: string) {
      res.setHeader(name, value);
    },
    status(code: number) {
      statusCode = code;
      return adapter;
    },
    json(payload: unknown) {
      res.statusCode = statusCode;
      if (statusCode === 204) {
        res.end();
        return;
      }
      res.end(JSON.stringify(payload));
    },
    end(chunk?: string) {
      res.statusCode = statusCode;
      res.end(chunk);
    }
  };
  return adapter;
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', (err) => reject(err));
  });
}

const server = http.createServer(async (req, res) => {
  const host = req.headers.host || `localhost:${PORT}`;
  const parsedUrl = new URL(req.url || '/', `http://${host}`);
  const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';

  const queryObj: Record<string, string> = {};
  parsedUrl.searchParams.forEach((value, key) => {
    queryObj[key] = value;
  });

  const resAdapter = createResponseAdapter(res);

  let rawBody = '';
  if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
    try {
      rawBody = await readBody(req);
    } catch (err) {
      const isTooLarge = err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE';
      sendError(
        resAdapter,
        isTooLarge ? 413 : 400,
        isTooLarge ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
        isTooLarge ? 'Request payload exceeds 128KB limit.' : 'Unable to read request body.'
      );
      return;
    }
  }

  const reqAdapter: ApiRequest = {
    method: req.method,
    url: req.url,
    query: queryObj,
    body: rawBody,
    headers: req.headers as Record<string, string | string[] | undefined>
  };

  try {
    switch (pathname) {
      case '/api/health':
        healthHandler(reqAdapter, resAdapter);
        break;
      case '/api/corpus':
        corpusHandler(reqAdapter, resAdapter);
        break;
      case '/api/suggest':
        suggestHandler(reqAdapter, resAdapter);
        break;
      case '/api/query':
        await queryHandler(reqAdapter, resAdapter);
        break;
      case '/api/ingest':
        ingestHandler(reqAdapter, resAdapter);
        break;
      case '/api/evaluate':
        evaluateHandler(reqAdapter, resAdapter);
        break;
      default:
        sendError(resAdapter, 404, 'NOT_FOUND', `Route ${pathname} was not found.`);
    }
  } catch {
    if (!res.headersSent) {
      sendError(resAdapter, 500, 'INTERNAL_ERROR', 'Unexpected server error.');
    }
  }
});

server.listen(PORT, () => {
  console.log(`CiteGraph API server listening on http://localhost:${PORT}`);
});

const shutdown = (): void => {
  server.close(() => process.exit(0));
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
