import { BM25Index } from './bm25.js';
import { BUILTIN_DOCUMENTS, buildDocumentOverview, chunkDocument, validateAndIngestDocument } from './corpus.js';
import { runBenchmarkEvaluation } from './evaluator.js';
import { DEFAULT_RRF_K, fuseRankings } from './fusion.js';
import { synthesizeGroundedAnswer, synthesizeGroundedAnswerWithOptionalLLM } from './grounding.js';
import { extractPhrases, extractRawWords, extractTokens, isStopword } from './tokenizer.js';
import { PrefixTrie } from './trie.js';
import {
  CorpusDocument,
  CorpusOverviewDocument,
  CorpusResponse,
  CorpusStats,
  DocumentChunk,
  EvaluationReport,
  IngestRequest,
  IngestResponse,
  QueryResponse,
  SuggestionItem
} from './types.js';
import { VectorIndex } from './vector.js';

export * from './types.js';
export * from './tokenizer.js';
export * from './trie.js';
export * from './bm25.js';
export * from './vector.js';
export * from './fusion.js';
export * from './grounding.js';
export * from './corpus.js';
export * from './evaluator.js';

export const SAMPLE_ENGINEERING_QUERIES: string[] = [
  'How does Raft prevent split votes during leader election?',
  'Compare leveled and tiered LSM compaction write amplification',
  'How does MVCC prevent write skew anomalies?',
  'Why does HTTP/3 QUIC eliminate head-of-line blocking?',
  'How does bounded-load consistent hashing avoid Zipfian hotspots?',
  'Explain ARIES crash recovery redo and CLR undo passes'
];

export class RetrievalEngine {
  private documents: CorpusDocument[] = [];
  private chunks: DocumentChunk[] = [];
  private bm25 = new BM25Index();
  private vector = new VectorIndex();
  private trie = new PrefixTrie();

  constructor(customDocuments: CorpusDocument[] = []) {
    this.rebuild(customDocuments);
  }

  rebuild(customDocuments: CorpusDocument[] = []): void {
    const validCustom = customDocuments.filter(
      (d) => d && typeof d.id === 'string' && typeof d.title === 'string' && typeof d.content === 'string'
    );
    this.documents = [...BUILTIN_DOCUMENTS, ...validCustom];

    const allChunks: DocumentChunk[] = [];
    for (const doc of this.documents) {
      allChunks.push(...chunkDocument(doc));
    }
    this.chunks = allChunks;

    this.bm25.build(this.chunks);
    this.vector.build(this.chunks);
    this.rebuildTrie();
  }

  private rebuildTrie(): void {
    const trie = new PrefixTrie();

    // Seed single content terms & readable phrases across the corpus
    for (const chunk of this.chunks) {
      const rawWords = extractRawWords(`${chunk.docTitle} ${chunk.text}`);
      for (const word of rawWords) {
        if (word.length >= 2 && !isStopword(word) && !/^\d+$/.test(word)) {
          trie.insert(word, 1, 'term');
        }
      }

      const phrases = extractPhrases(`${chunk.docTitle}. ${chunk.text}`);
      for (const phrase of phrases) {
        trie.insert(phrase, 1, 'phrase');
      }
    }

    // Boost canonical engineering sample query prefixes for responsive discovery
    for (const q of SAMPLE_ENGINEERING_QUERIES) {
      const phrases = extractPhrases(q);
      for (const p of phrases) {
        trie.insert(p, 2, 'phrase');
      }
    }

    this.trie = trie;
  }

  getStats(): CorpusStats {
    const totalTokens = this.chunks.reduce((sum, c) => sum + c.tokenCount, 0);
    const customCount = this.documents.filter((d) => d.isCustom).length;
    return {
      documentCount: this.documents.length,
      builtInDocumentCount: BUILTIN_DOCUMENTS.length,
      customDocumentCount: customCount,
      chunkCount: this.chunks.length,
      vocabularySize: this.bm25.vocabularySize,
      trieEntryCount: this.trie.size(),
      avgChunkTokens: this.chunks.length > 0 ? Number((totalTokens / this.chunks.length).toFixed(1)) : 0
    };
  }

  getCorpusOverview(): CorpusResponse {
    const chunksByDoc = new Map<string, DocumentChunk[]>();
    for (const chunk of this.chunks) {
      let arr = chunksByDoc.get(chunk.docId);
      if (!arr) {
        arr = [];
        chunksByDoc.set(chunk.docId, arr);
      }
      arr.push(chunk);
    }

    const overviewDocs: CorpusOverviewDocument[] = this.documents.map((doc) =>
      buildDocumentOverview(doc, chunksByDoc.get(doc.id) ?? [])
    );

    return {
      stats: this.getStats(),
      documents: overviewDocs
    };
  }

  suggest(prefix: string, limit = 6): SuggestionItem[] {
    const clampedLimit = Math.min(20, Math.max(1, Math.floor(limit)));
    return this.trie.suggest(prefix, clampedLimit);
  }

  ingestCustomDocument(input: IngestRequest): IngestResponse {
    const ingested = validateAndIngestDocument(input);
    const existingCustom = this.documents.filter((d) => d.isCustom && d.id !== ingested.document.id);
    this.rebuild([...existingCustom, ingested.document]);
    return ingested;
  }

  query(rawQuery: string, options: { alpha?: number; topK?: number; rrfK?: number } = {}): QueryResponse {
    const start =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

    const cleanQuery = rawQuery.trim();
    const alpha = Math.min(1, Math.max(0, options.alpha ?? 0.5));
    const topK = Math.min(12, Math.max(1, Math.floor(options.topK ?? 5)));
    const rrfK = Math.max(1, options.rrfK ?? DEFAULT_RRF_K);

    const candidateDepth = Math.max(15, topK * 3);
    const bm25Hits = alpha > 0 ? this.bm25.search(cleanQuery, candidateDepth) : [];
    const vectorHits = alpha < 1 ? this.vector.search(cleanQuery, candidateDepth) : [];

    const fused = fuseRankings(bm25Hits, vectorHits, { alpha, k: rrfK, topK });
    const synthesis = synthesizeGroundedAnswer(cleanQuery, fused, 4);

    const end =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

    return {
      query: cleanQuery,
      alpha,
      topK,
      latencyMs: Number(Math.max(0.05, end - start).toFixed(2)),
      queryTokens: extractTokens(cleanQuery),
      answerSentences: synthesis.answerSentences,
      overallGroundingScore: synthesis.overallGroundingScore,
      ungroundedCount: synthesis.ungroundedCount,
      results: fused,
      citations: synthesis.citations,
      llmAdapterUsed: synthesis.llmAdapterUsed
    };
  }

  async queryAsync(
    rawQuery: string,
    options: { alpha?: number; topK?: number; rrfK?: number } = {}
  ): Promise<QueryResponse> {
    const start =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

    const cleanQuery = rawQuery.trim();
    const alpha = Math.min(1, Math.max(0, options.alpha ?? 0.5));
    const topK = Math.min(12, Math.max(1, Math.floor(options.topK ?? 5)));
    const rrfK = Math.max(1, options.rrfK ?? DEFAULT_RRF_K);

    const candidateDepth = Math.max(15, topK * 3);
    const bm25Hits = alpha > 0 ? this.bm25.search(cleanQuery, candidateDepth) : [];
    const vectorHits = alpha < 1 ? this.vector.search(cleanQuery, candidateDepth) : [];

    const fused = fuseRankings(bm25Hits, vectorHits, { alpha, k: rrfK, topK });
    const synthesis = await synthesizeGroundedAnswerWithOptionalLLM(cleanQuery, fused, 4);

    const end =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

    return {
      query: cleanQuery,
      alpha,
      topK,
      latencyMs: Number(Math.max(0.05, end - start).toFixed(2)),
      queryTokens: extractTokens(cleanQuery),
      answerSentences: synthesis.answerSentences,
      overallGroundingScore: synthesis.overallGroundingScore,
      ungroundedCount: synthesis.ungroundedCount,
      results: fused,
      citations: synthesis.citations,
      llmAdapterUsed: synthesis.llmAdapterUsed
    };
  }

  evaluate(rrfAlpha = 0.5, rrfK = DEFAULT_RRF_K): EvaluationReport {
    return runBenchmarkEvaluation(this.bm25, this.vector, this.getStats(), rrfAlpha, rrfK);
  }
}

export function createEngineWithCustomDocs(customDocs: CorpusDocument[] = []): RetrievalEngine {
  return new RetrievalEngine(customDocs);
}
