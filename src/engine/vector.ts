import { MinHeap } from './bm25.js';
import { extractCharNgrams, extractTokenBigrams, extractTokens } from './tokenizer.js';
import { DocumentChunk } from './types.js';

export interface VectorHit {
  chunk: DocumentChunk;
  score: number;
  rank: number;
  matchedTerms: string[];
}

/**
 * Deterministic conceptual projection groups bridging related systems vocabulary
 * in the sparse semantic feature space (zero external APIs).
 */
const SEMANTIC_CONCEPT_MAP: Record<string, string[]> = {
  failov: ['c_availability', 'c_recovery'],
  recoveri: ['c_availability', 'c_recovery'],
  crash: ['c_recovery', 'c_durability'],
  durabl: ['c_durability', 'c_storage'],
  persist: ['c_durability', 'c_storage'],
  overload: ['c_resilience', 'c_throttling'],
  cascad: ['c_resilience', 'c_circuit'],
  throttl: ['c_resilience', 'c_throttling'],
  shed: ['c_resilience', 'c_throttling'],
  saturat: ['c_resilience', 'c_circuit'],
  stall: ['c_latency', 'c_transport'],
  skew: ['c_isolation', 'c_loadbalance'],
  anomal: ['c_isolation', 'c_concurrency'],
  invariant: ['c_isolation', 'c_concurrency'],
  disjoint: ['c_isolation', 'c_concurrency'],
  serializ: ['c_isolation', 'c_concurrency'],
  concurr: ['c_concurrency', 'c_isolation'],
  compress: ['c_compression', 'c_quantization'],
  shrink: ['c_compression', 'c_quantization'],
  embed: ['c_vector', 'c_quantization'],
  codebook: ['c_vector', 'c_quantization'],
  centroid: ['c_vector', 'c_quantization'],
  approxim: ['c_vector', 'c_probabilistic'],
  memori: ['c_memory', 'c_compression'],
  probabilist: ['c_probabilistic', 'c_membership'],
  membership: ['c_probabilistic', 'c_membership'],
  fals: ['c_probabilistic', 'c_accuracy'],
  shuffl: ['c_routing', 'c_placement'],
  hotspot: ['c_routing', 'c_loadbalance'],
  zipfian: ['c_routing', 'c_loadbalance'],
  rebalanc: ['c_routing', 'c_streaming'],
  revok: ['c_streaming', 'c_availability'],
  rolling: ['c_streaming', 'c_availability'],
  multiplex: ['c_transport', 'c_network'],
  head: ['c_transport', 'c_latency'],
  migrat: ['c_transport', 'c_mobility'],
  cellular: ['c_transport', 'c_mobility'],
  resumpt: ['c_handshake', 'c_crypto'],
  repla: ['c_handshake', 'c_security'],
  idempoten: ['c_handshake', 'c_security'],
  amplif: ['c_storage', 'c_compaction'],
  tombston: ['c_storage', 'c_compaction'],
  bin: ['c_scheduling', 'c_placement'],
  pack: ['c_scheduling', 'c_placement'],
  affinit: ['c_scheduling', 'c_placement'],
  preempt: ['c_scheduling', 'c_availability']
};

function buildFeatureCounts(text: string, precomputedTokens?: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  const tokens = precomputedTokens ?? extractTokens(text);

  for (const token of tokens) {
    const key = `w:${token}`;
    counts.set(key, (counts.get(key) ?? 0) + 1.0);

    const concepts = SEMANTIC_CONCEPT_MAP[token];
    if (concepts) {
      for (const concept of concepts) {
        const cKey = `s:${concept}`;
        counts.set(cKey, (counts.get(cKey) ?? 0) + 0.45);
      }
    }
  }

  const bigrams = extractTokenBigrams(tokens);
  for (const bg of bigrams) {
    const key = `b:${bg}`;
    counts.set(key, (counts.get(key) ?? 0) + 0.65);
  }

  const charNgrams = extractCharNgrams(text, 3);
  for (const ng of charNgrams) {
    const key = `c:${ng}`;
    counts.set(key, (counts.get(key) ?? 0) + 0.35);
  }

  return counts;
}

/**
 * Sparse TF-IDF + Character Trigram + Bigram Semantic Vector Scorer using
 * L2-normalized Cosine Similarity and an inverted feature posting list.
 */
export class VectorIndex {
  private chunks: DocumentChunk[] = [];
  private featureIdf = new Map<string, number>();
  private featurePostings = new Map<string, Array<{ chunkIdx: number; weight: number }>>();
  private chunkRawTokenSets: Set<string>[] = [];

  constructor(chunks: DocumentChunk[] = []) {
    this.build(chunks);
  }

  build(chunks: DocumentChunk[]): void {
    this.chunks = chunks;
    this.featureIdf.clear();
    this.featurePostings.clear();
    this.chunkRawTokenSets = [];

    if (chunks.length === 0) return;

    const rawVectors: Array<Map<string, number>> = [];
    const df = new Map<string, number>();

    for (const chunk of chunks) {
      const counts = buildFeatureCounts(chunk.text, chunk.tokens);
      rawVectors.push(counts);
      this.chunkRawTokenSets.push(new Set(chunk.tokens));

      for (const feature of counts.keys()) {
        df.set(feature, (df.get(feature) ?? 0) + 1);
      }
    }

    const n = chunks.length;
    for (const [feature, freq] of df.entries()) {
      const idf = Math.log(1 + (n - freq + 0.5) / (freq + 0.5));
      this.featureIdf.set(feature, idf);
    }

    for (let idx = 0; idx < rawVectors.length; idx++) {
      const counts = rawVectors[idx];
      const weighted = new Map<string, number>();
      let normSq = 0;

      for (const [feature, rawVal] of counts.entries()) {
        const idf = this.featureIdf.get(feature) ?? 0;
        if (idf <= 0) continue;
        const tfWeight = 1 + Math.log(rawVal);
        const w = tfWeight * idf;
        weighted.set(feature, w);
        normSq += w * w;
      }

      const norm = Math.sqrt(normSq) || 1;
      for (const [feature, w] of weighted.entries()) {
        const unitWeight = w / norm;
        let postings = this.featurePostings.get(feature);
        if (!postings) {
          postings = [];
          this.featurePostings.set(feature, postings);
        }
        postings.push({ chunkIdx: idx, weight: unitWeight });
      }
    }
  }

  /**
   * Compute L2-normalized cosine similarity against all matching chunks and return top-K via Min-Heap.
   */
  search(query: string, topK = 10): VectorHit[] {
    if (this.chunks.length === 0 || topK <= 0) return [];

    const qTokens = extractTokens(query);
    const qCounts = buildFeatureCounts(query, qTokens);
    if (qCounts.size === 0) return [];

    const qWeighted = new Map<string, number>();
    let qNormSq = 0;

    for (const [feature, rawVal] of qCounts.entries()) {
      // Fallback mild IDF for unseen query trigrams/stems while preferring known features
      const idf = this.featureIdf.get(feature) ?? 0;
      if (idf <= 0) continue;
      const w = (1 + Math.log(rawVal)) * idf;
      qWeighted.set(feature, w);
      qNormSq += w * w;
    }

    if (qNormSq <= 0) return [];
    const qNorm = Math.sqrt(qNormSq);

    const cosineScores = new Map<number, number>();
    for (const [feature, qWeight] of qWeighted.entries()) {
      const unitQ = qWeight / qNorm;
      const postings = this.featurePostings.get(feature);
      if (!postings) continue;

      for (const posting of postings) {
        cosineScores.set(
          posting.chunkIdx,
          (cosineScores.get(posting.chunkIdx) ?? 0) + unitQ * posting.weight
        );
      }
    }

    interface HeapEntry {
      chunkIdx: number;
      score: number;
    }

    const heap = new MinHeap<HeapEntry>((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      return b.chunkIdx - a.chunkIdx;
    });

    for (const [chunkIdx, score] of cosineScores.entries()) {
      if (score > 0.0001) {
        const clamped = Math.min(1, Math.max(0, score));
        heap.pushBounded({ chunkIdx, score: clamped }, topK);
      }
    }

    const uniqueQueryTokens = Array.from(new Set(qTokens));
    const topEntries = heap.toSortedDesc();

    return topEntries.map((entry, idx) => {
      const tokenSet = this.chunkRawTokenSets[entry.chunkIdx];
      const matchedTerms = uniqueQueryTokens.filter((t) => tokenSet.has(t));
      return {
        chunk: this.chunks[entry.chunkIdx],
        score: Number(entry.score.toFixed(6)),
        rank: idx + 1,
        matchedTerms
      };
    });
  }
}
