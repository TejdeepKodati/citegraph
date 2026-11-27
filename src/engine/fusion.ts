import { BM25Hit, MinHeap } from './bm25.js';
import { ScoredChunk } from './types.js';
import { VectorHit } from './vector.js';

export const DEFAULT_RRF_K = 60;

export interface FusionOptions {
  alpha?: number;
  k?: number;
  topK?: number;
}

/**
 * Reciprocal Rank Fusion (RRF) blending BM25 and Vector rankings with tunable alpha:
 *   RRF(d) = alpha * (1 / (k + r_bm25(d))) + (1 - alpha) * (1 / (k + r_vec(d)))
 * where alpha = 1.0 uses BM25 only, alpha = 0.0 uses Vector only, and alpha = 0.5 balances both.
 */
export function fuseRankings(
  bm25Hits: BM25Hit[],
  vectorHits: VectorHit[],
  options: FusionOptions = {}
): ScoredChunk[] {
  const alpha = Math.min(1, Math.max(0, options.alpha ?? 0.5));
  const k = Math.max(1, options.k ?? DEFAULT_RRF_K);
  const topK = Math.max(1, options.topK ?? 5);

  interface CandidateAcc {
    chunk: BM25Hit['chunk'];
    bm25Score: number;
    bm25Rank: number | null;
    vectorScore: number;
    vectorRank: number | null;
    matchedTerms: Set<string>;
  }

  const byChunkId = new Map<string, CandidateAcc>();

  for (const hit of bm25Hits) {
    byChunkId.set(hit.chunk.chunkId, {
      chunk: hit.chunk,
      bm25Score: hit.score,
      bm25Rank: hit.rank,
      vectorScore: 0,
      vectorRank: null,
      matchedTerms: new Set(hit.matchedTerms)
    });
  }

  for (const hit of vectorHits) {
    const existing = byChunkId.get(hit.chunk.chunkId);
    if (existing) {
      existing.vectorScore = hit.score;
      existing.vectorRank = hit.rank;
      for (const term of hit.matchedTerms) {
        existing.matchedTerms.add(term);
      }
    } else {
      byChunkId.set(hit.chunk.chunkId, {
        chunk: hit.chunk,
        bm25Score: 0,
        bm25Rank: null,
        vectorScore: hit.score,
        vectorRank: hit.rank,
        matchedTerms: new Set(hit.matchedTerms)
      });
    }
  }

  interface FusedItem {
    chunkId: string;
    acc: CandidateAcc;
    bm25Contribution: number;
    vectorContribution: number;
    rrfScore: number;
  }

  const heap = new MinHeap<FusedItem>((a, b) => {
    if (a.rrfScore !== b.rrfScore) return a.rrfScore - b.rrfScore;
    const rawA = a.acc.bm25Score + a.acc.vectorScore;
    const rawB = b.acc.bm25Score + b.acc.vectorScore;
    if (rawA !== rawB) return rawA - rawB;
    return b.chunkId.localeCompare(a.chunkId);
  });

  for (const [chunkId, acc] of byChunkId.entries()) {
    const bm25Contribution =
      acc.bm25Rank !== null && alpha > 0 ? alpha * (1 / (k + acc.bm25Rank)) : 0;
    const vectorContribution =
      acc.vectorRank !== null && alpha < 1 ? (1 - alpha) * (1 / (k + acc.vectorRank)) : 0;

    const rrfScore = bm25Contribution + vectorContribution;
    if (rrfScore <= 0) continue;

    heap.pushBounded(
      {
        chunkId,
        acc,
        bm25Contribution,
        vectorContribution,
        rrfScore
      },
      topK
    );
  }

  const topItems = heap.toSortedDesc();
  return topItems.map((item, idx) => ({
    chunkId: item.acc.chunk.chunkId,
    docId: item.acc.chunk.docId,
    docTitle: item.acc.chunk.docTitle,
    domain: item.acc.chunk.domain,
    chunkIndex: item.acc.chunk.chunkIndex,
    text: item.acc.chunk.text,
    bm25Score: Number(item.acc.bm25Score.toFixed(4)),
    bm25Rank: item.acc.bm25Rank,
    vectorScore: Number(item.acc.vectorScore.toFixed(4)),
    vectorRank: item.acc.vectorRank,
    rrfScore: Number(item.rrfScore.toFixed(6)),
    rrfRank: idx + 1,
    bm25Contribution: Number(item.bm25Contribution.toFixed(6)),
    vectorContribution: Number(item.vectorContribution.toFixed(6)),
    matchedTerms: Array.from(item.acc.matchedTerms)
  }));
}
