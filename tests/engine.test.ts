import { describe, expect, it } from 'vitest';
import {
  BENCHMARK_QUERIES,
  BM25Index,
  BUILTIN_DOCUMENTS,
  DEFAULT_RRF_K,
  MAX_DOC_CHARS,
  MinHeap,
  PrefixTrie,
  RetrievalEngine,
  VectorIndex,
  chunkDocument,
  computeNDCGAtK,
  computeRecallAtK,
  computeReciprocalRank,
  extractCharNgrams,
  extractTokens,
  fuseRankings,
  sanitizeDocumentInput,
  stemToken,
  validateAndIngestDocument,
  verifyClaimsAgainstChunks
} from '../src/engine/index';

describe('Tokenizer & Morphology', () => {
  it('preserves technical identifiers while removing stopwords and stemming suffixes', () => {
    const tokens = extractTokens('How does Raft compaction handle partitioning and WAL replication?');
    expect(tokens).toContain('raft');
    expect(tokens).toContain('wal');
    expect(tokens).toContain(stemToken('compacting'));
    expect(tokens).toContain(stemToken('partitions'));
    expect(tokens).toContain(stemToken('replicate'));
    expect(tokens).not.toContain('how');
    expect(tokens).not.toContain('does');
    expect(tokens).not.toContain('and');
  });

  it('extracts padded character trigrams for subword similarity', () => {
    const ngrams = extractCharNgrams('Raft', 3);
    expect(ngrams).toEqual(['^ra', 'raf', 'aft', 'ft$']);
  });
});

describe('PrefixTrie Autocomplete', () => {
  it('returns top-K frequency-ranked completions and supports multi-word tail completion', () => {
    const trie = new PrefixTrie();
    trie.insert('raft', 10, 'term');
    trie.insert('raft consensus', 25, 'phrase');
    trie.insert('raft leader election', 18, 'phrase');
    trie.insert('random write', 5, 'phrase');

    const top2 = trie.suggest('raf', 2);
    expect(top2).toHaveLength(2);
    expect(top2[0].term).toBe('raft consensus');
    expect(top2[1].term).toBe('raft leader election');

    const tailCompleted = trie.suggest('how does raf', 2);
    expect(tailCompleted.some((s) => s.term === 'how does raft consensus')).toBe(true);
    expect(trie.suggest('zzzzunknown', 5)).toEqual([]);
  });
});

describe('MinHeap Top-K Priority Queue', () => {
  it('retains only the largest K elements and drains in descending order', () => {
    const heap = new MinHeap<number>((a, b) => a - b);
    const values = [4, 19, 2, 33, 7, 15, 42, 1, 28, 11];
    for (const v of values) {
      heap.pushBounded(v, 4);
    }

    expect(heap.size).toBe(4);
    expect(heap.toSortedDesc()).toEqual([42, 33, 28, 19]);
  });
});

describe('BM25 Inverted Index & Vector Cosine Scorer', () => {
  const chunks = BUILTIN_DOCUMENTS.flatMap((doc) => chunkDocument(doc));
  const bm25 = new BM25Index(chunks, 1.5, 0.75);
  const vector = new VectorIndex(chunks);

  it('computes strictly higher IDF for rare domain terms than common terms', () => {
    const rareTerm = stemToken('cuckoo');
    const commonTerm = stemToken('key');
    expect(bm25.getDocFrequency(rareTerm)).toBeLessThan(bm25.getDocFrequency(commonTerm));
    expect(bm25.getIDF(rareTerm)).toBeGreaterThan(bm25.getIDF(commonTerm));
  });

  it('retrieves relevant Raft chunk at #1 via Okapi BM25', () => {
    const hits = bm25.search('Pre-Vote RequestVote leader election split vote', 3);
    expect(hits.length).toBe(3);
    expect(hits[0].chunk.chunkId).toBe('doc-raft#c0');
    expect(hits[0].score).toBeGreaterThan(hits[1].score);
  });

  it('produces normalized cosine similarities in [0, 1] for VectorIndex', () => {
    const hits = vector.search('compressing float32 embeddings with 256 codebook clusters', 5);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].chunk.docId).toBe('doc-vector-quant');
    for (const h of hits) {
      expect(h.score).toBeGreaterThan(0);
      expect(h.score).toBeLessThanOrEqual(1);
    }
  });
});

describe('Reciprocal Rank Fusion (RRF)', () => {
  const chunks = BUILTIN_DOCUMENTS.flatMap((doc) => chunkDocument(doc));
  const bm25 = new BM25Index(chunks);
  const vector = new VectorIndex(chunks);

  it('matches pure BM25 at alpha=1.0, pure Vector at alpha=0.0, and computes exact RRF math at alpha=0.5', () => {
    const query = 'snapshot isolation write skew serializable predicate locks';
    const bm25Hits = bm25.search(query, 10);
    const vectorHits = vector.search(query, 10);

    const pureBm25 = fuseRankings(bm25Hits, vectorHits, { alpha: 1.0, k: DEFAULT_RRF_K, topK: 5 });
    expect(pureBm25[0].chunkId).toBe(bm25Hits[0].chunk.chunkId);
    expect(pureBm25[0].vectorContribution).toBe(0);

    const pureVec = fuseRankings(bm25Hits, vectorHits, { alpha: 0.0, k: DEFAULT_RRF_K, topK: 5 });
    expect(pureVec[0].chunkId).toBe(vectorHits[0].chunk.chunkId);
    expect(pureVec[0].bm25Contribution).toBe(0);

    const hybrid = fuseRankings(bm25Hits, vectorHits, { alpha: 0.5, k: 60, topK: 5 });
    const top = hybrid[0];
    const expectedBm25 = top.bm25Rank ? 0.5 / (60 + top.bm25Rank) : 0;
    const expectedVec = top.vectorRank ? 0.5 / (60 + top.vectorRank) : 0;
    expect(top.rrfScore).toBeCloseTo(expectedBm25 + expectedVec, 5);
  });
});

describe('Grounding Synthesis & Hallucination Verifier', () => {
  const engine = new RetrievalEngine();

  it('produces clickable sequential citations [1], [2] with high support for extractive claims', () => {
    const response = engine.query('How does Raft prevent split votes during leader election?', {
      alpha: 0.5,
      topK: 4
    });

    expect(response.answerSentences.length).toBeGreaterThanOrEqual(2);
    expect(response.citations.length).toBeGreaterThanOrEqual(1);
    expect(response.overallGroundingScore).toBeGreaterThan(0.75);
    expect(response.ungroundedCount).toBe(0);

    for (const sentence of response.answerSentences) {
      expect(sentence.status).toBe('verified');
      expect(sentence.citationNumbers.length).toBeGreaterThanOrEqual(1);
      for (const citNum of sentence.citationNumbers) {
        expect(response.citations.some((c) => c.number === citNum)).toBe(true);
      }
    }
  });

  it('flags fabricated claims as ungrounded when lexical and entity support is absent', () => {
    const queryResult = engine.query('TLS 1.3 0-RTT resumption', { topK: 3 });
    const claims = [
      'TLS 1.3 supports Pre-Shared Key (PSK) 0-RTT resumption by sending encrypted early application data.',
      'Quantum hyper-photonic tachyons triple PostgreSQL vacuum bandwidth by 9400 percent.'
    ];

    const verified = verifyClaimsAgainstChunks(claims, queryResult.results);
    expect(verified[0].status).toBe('verified');
    expect(verified[1].status).toBe('ungrounded');
    expect(verified[1].supportScore).toBeLessThan(0.4);
  });
});

describe('Corpus Integrity, Sanitization & Benchmark Evaluator', () => {
  it('contains 12 built-in briefs and valid ground-truth chunk IDs across all benchmark queries', () => {
    const engine = new RetrievalEngine();
    const overview = engine.getCorpusOverview();
    expect(overview.stats.builtInDocumentCount).toBe(12);
    expect(overview.stats.chunkCount).toBe(36);

    const allChunkIds = new Set(overview.documents.flatMap((d) => d.chunks.map((c) => c.chunkId)));
    for (const bq of BENCHMARK_QUERIES) {
      for (const relChunkId of Object.keys(bq.relevantChunks)) {
        expect(allChunkIds.has(relChunkId)).toBe(true);
      }
    }
  });

  it('sanitizes HTML tags, scripts, and control characters on document ingestion and enforces bounds', () => {
    const dirty = '<script>alert("xss")</script><b>Gossip failure detection</b> uses SWIM probes\u0000 to spot failed peers rapidly.';
    const { sanitized, removedCount } = sanitizeDocumentInput(dirty);
    expect(sanitized).not.toContain('<script>');
    expect(sanitized).not.toContain('<b>');
    expect(sanitized).not.toContain('\u0000');
    expect(removedCount).toBeGreaterThan(10);

    const ingested = validateAndIngestDocument({
      title: 'SWIM Gossip Protocol',
      domain: 'Distributed Systems',
      content: `${dirty} Indirect ping probes verify suspected failures before disseminating membership updates.`
    });
    expect(ingested.chunks.length).toBeGreaterThanOrEqual(1);
    expect(ingested.document.isCustom).toBe(true);

    expect(() =>
      validateAndIngestDocument({ title: 'Hi', content: 'Too short body.' })
    ).toThrow();
    expect(() =>
      validateAndIngestDocument({
        title: 'Oversized Note',
        content: 'x'.repeat(MAX_DOC_CHARS + 500)
      })
    ).toThrow();
  });

  it('computes exact Recall@K, MRR, and NDCG@K metrics and executes the 12-query evaluation report', () => {
    const rel = { cA: 2, cB: 1 };
    const retrieved = ['cX', 'cA', 'cB', 'cY', 'cZ'];

    expect(computeRecallAtK(retrieved, rel, 3)).toBe(1);
    expect(computeReciprocalRank(retrieved, rel)).toBe(0.5);

    const expectedDcg = (Math.pow(2, 2) - 1) / Math.log2(3) + (Math.pow(2, 1) - 1) / Math.log2(4);
    const expectedIdcg = (Math.pow(2, 2) - 1) / Math.log2(2) + (Math.pow(2, 1) - 1) / Math.log2(3);
    expect(computeNDCGAtK(retrieved, rel, 5)).toBeCloseTo(expectedDcg / expectedIdcg, 6);

    const report = new RetrievalEngine().evaluate(0.5, 60);
    expect(report.queryCount).toBe(12);
    expect(report.strategies.map((s) => s.strategy)).toEqual(['BM25', 'Vector', 'Hybrid RRF']);
    for (const s of report.strategies) {
      expect(s.recallAt3).toBeGreaterThan(0.7);
      expect(s.mrr).toBeGreaterThan(0.7);
      expect(s.ndcgAt5).toBeGreaterThan(0.7);
    }
  });
});
