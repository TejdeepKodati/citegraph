import { BM25Index } from './bm25.js';
import { DEFAULT_RRF_K, fuseRankings } from './fusion.js';
import { BenchmarkQuery, CorpusStats, EvaluationReport, PerQueryMetric, ScoredChunk, StrategyMetrics } from './types.js';
import { VectorIndex } from './vector.js';

/**
 * 12 realistic systems-engineering evaluation queries with graded ground-truth chunk relevance (2 = primary, 1 = supporting).
 */
export const BENCHMARK_QUERIES: BenchmarkQuery[] = [
  {
    id: 'q-raft',
    query: 'Pre-Vote extension preventing disruptive elections and indirect commit rule for earlier term entries',
    topic: 'Consensus',
    relevantChunks: {
      'doc-raft#c0': 2,
      'doc-raft#c2': 2
    }
  },
  {
    id: 'q-lsm',
    query: 'reclaiming deleted tombstone overhead and bounding read lookup amplification across 10x levels',
    topic: 'Storage Engines',
    relevantChunks: {
      'doc-lsm#c2': 2,
      'doc-lsm#c1': 1
    }
  },
  {
    id: 'q-tls13',
    query: 'preventing network replay attacks on resumed early application data using strike registers',
    topic: 'Network Security',
    relevantChunks: {
      'doc-tls13#c2': 2,
      'doc-tls13#c1': 1
    }
  },
  {
    id: 'q-consistent-hash',
    query: 'spilling requests past capacity ceiling c=1.25 when Zipfian celebrity keys saturate a ring shard',
    topic: 'Distributed Routing',
    relevantChunks: {
      'doc-consistent-hash#c2': 2,
      'doc-consistent-hash#c1': 1
    }
  },
  {
    id: 'q-circuit-breaker',
    query: 'shrinking inflight request concurrency under queuing delay while avoiding retry storms',
    topic: 'Resilience',
    relevantChunks: {
      'doc-circuit-breaker#c2': 2,
      'doc-circuit-breaker#c1': 1
    }
  },
  {
    id: 'q-k8s',
    query: 'autoscaler cost consolidation packing onto busy hosts versus PDB-safe workload eviction',
    topic: 'Orchestration',
    relevantChunks: {
      'doc-k8s-scheduler#c1': 2,
      'doc-k8s-scheduler#c2': 2
    }
  },
  {
    id: 'q-wal',
    query: 'repeating history from minimum recLSN and writing CLR UndoNextLSN pointers after crash',
    topic: 'Database Internals',
    relevantChunks: {
      'doc-wal#c2': 2,
      'doc-wal#c1': 1
    }
  },
  {
    id: 'q-mvcc',
    query: 'detecting rw-antidependency cycles when concurrent transactions update disjoint rows',
    topic: 'Concurrency Control',
    relevantChunks: {
      'doc-mvcc#c2': 2,
      'doc-mvcc#c1': 1
    }
  },
  {
    id: 'q-kafka',
    query: 'avoiding stop-the-world consumer group pauses during rolling partition reassignment',
    topic: 'Event Streaming',
    relevantChunks: {
      'doc-kafka#c2': 2,
      'doc-kafka#c0': 1
    }
  },
  {
    id: 'q-bloom',
    query: 'cache-line blocked 64-byte membership probes and fingerprint deletion structures',
    topic: 'Data Structures',
    relevantChunks: {
      'doc-bloom#c2': 2,
      'doc-bloom#c1': 1
    }
  },
  {
    id: 'q-vector-quant',
    query: 'shrinking float32 embedding memory using 256-cluster codebooks and lookup table rescoring',
    topic: 'Vector Search',
    relevantChunks: {
      'doc-vector-quant#c1': 2,
      'doc-vector-quant#c2': 2
    }
  },
  {
    id: 'q-quic',
    query: 'independent per-stream loss recovery and seamless Wi-Fi to cellular connection migration',
    topic: 'Network Protocols',
    relevantChunks: {
      'doc-quic#c1': 2,
      'doc-quic#c2': 2
    }
  }
];

export function computeRecallAtK(retrievedIds: string[], relevantMap: Record<string, number>, k = 3): number {
  const relevantIds = Object.keys(relevantMap);
  if (relevantIds.length === 0) return 0;

  const topSlice = new Set(retrievedIds.slice(0, k));
  let hits = 0;
  for (const relId of relevantIds) {
    if (topSlice.has(relId)) hits += 1;
  }
  return hits / relevantIds.length;
}

export function computeReciprocalRank(retrievedIds: string[], relevantMap: Record<string, number>): number {
  for (let i = 0; i < retrievedIds.length; i++) {
    if ((relevantMap[retrievedIds[i]] ?? 0) > 0) {
      return 1 / (i + 1);
    }
  }
  return 0;
}

export function computeNDCGAtK(retrievedIds: string[], relevantMap: Record<string, number>, k = 5): number {
  const dcg = retrievedIds.slice(0, k).reduce((sum, chunkId, idx) => {
    const rel = relevantMap[chunkId] ?? 0;
    if (rel <= 0) return sum;
    return sum + (Math.pow(2, rel) - 1) / Math.log2(idx + 2);
  }, 0);

  const idealGrades = Object.values(relevantMap)
    .filter((v) => v > 0)
    .sort((a, b) => b - a)
    .slice(0, k);

  const idcg = idealGrades.reduce((sum, rel, idx) => {
    return sum + (Math.pow(2, rel) - 1) / Math.log2(idx + 2);
  }, 0);

  return idcg > 0 ? dcg / idcg : 0;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function runBenchmarkEvaluation(
  bm25: BM25Index,
  vector: VectorIndex,
  corpusStats: CorpusStats,
  rrfAlpha = 0.5,
  rrfK = DEFAULT_RRF_K
): EvaluationReport {
  const strategies: Array<{ name: StrategyMetrics['strategy']; alpha: number }> = [
    { name: 'BM25', alpha: 1.0 },
    { name: 'Vector', alpha: 0.0 },
    { name: 'Hybrid RRF', alpha: rrfAlpha }
  ];

  const evaluatedStrategies: StrategyMetrics[] = strategies.map(({ name, alpha }) => {
    const perQuery: PerQueryMetric[] = [];

    for (const item of BENCHMARK_QUERIES) {
      const start = nowMs();
      const bm25Hits = alpha > 0 ? bm25.search(item.query, 15) : [];
      const vectorHits = alpha < 1 ? vector.search(item.query, 15) : [];
      const ranked: ScoredChunk[] = fuseRankings(bm25Hits, vectorHits, {
        alpha,
        k: rrfK,
        topK: 10
      });
      const elapsed = Math.max(0.01, nowMs() - start);

      const retrievedIds = ranked.map((r) => r.chunkId);
      const recallAt3 = computeRecallAtK(retrievedIds, item.relevantChunks, 3);
      const reciprocalRank = computeReciprocalRank(retrievedIds, item.relevantChunks);
      const ndcgAt5 = computeNDCGAtK(retrievedIds, item.relevantChunks, 5);
      const topId = retrievedIds[0] ?? null;

      perQuery.push({
        id: item.id,
        query: item.query,
        topic: item.topic,
        recallAt3: Number(recallAt3.toFixed(4)),
        reciprocalRank: Number(reciprocalRank.toFixed(4)),
        ndcgAt5: Number(ndcgAt5.toFixed(4)),
        topRetrievedChunkId: topId,
        hitAt1: topId !== null && (item.relevantChunks[topId] ?? 0) > 0,
        latencyMs: Number(elapsed.toFixed(3))
      });
    }

    const n = perQuery.length || 1;
    const avg = (sel: (q: PerQueryMetric) => number): number =>
      Number((perQuery.reduce((s, q) => s + sel(q), 0) / n).toFixed(4));

    return {
      strategy: name,
      recallAt3: avg((q) => q.recallAt3),
      mrr: avg((q) => q.reciprocalRank),
      ndcgAt5: avg((q) => q.ndcgAt5),
      avgLatencyMs: Number((perQuery.reduce((s, q) => s + q.latencyMs, 0) / n).toFixed(3)),
      perQuery
    };
  });

  return {
    corpusStats,
    queryCount: BENCHMARK_QUERIES.length,
    rrfAlpha,
    rrfK,
    strategies: evaluatedStrategies,
    timestamp: new Date().toISOString()
  };
}
