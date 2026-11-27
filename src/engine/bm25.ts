import { extractTokens } from './tokenizer.js';
import { DocumentChunk } from './types.js';

export interface Posting {
  chunkIdx: number;
  tf: number;
}

export interface BM25Hit {
  chunk: DocumentChunk;
  score: number;
  rank: number;
  matchedTerms: string[];
}

/**
 * Generic from-scratch binary Min-Heap priority queue.
 * Maintains the smallest element (according to `compare`) at index 0,
 * allowing O(M log K) top-K extraction without sorting all M candidates.
 */
export class MinHeap<T> {
  private data: T[] = [];

  /**
   * @param compare Returns negative if a < b (a has lower priority / should be evicted first).
   */
  constructor(private readonly compare: (a: T, b: T) => number) {}

  get size(): number {
    return this.data.length;
  }

  peek(): T | undefined {
    return this.data[0];
  }

  push(item: T): void {
    this.data.push(item);
    this.siftUp(this.data.length - 1);
  }

  pop(): T | undefined {
    if (this.data.length === 0) return undefined;
    const top = this.data[0];
    const last = this.data.pop()!;
    if (this.data.length > 0) {
      this.data[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  /**
   * Bounded push for Top-K selection: keeps at most `capacity` largest items.
   */
  pushBounded(item: T, capacity: number): void {
    if (capacity <= 0) return;
    if (this.data.length < capacity) {
      this.push(item);
      return;
    }
    if (this.compare(item, this.data[0]) > 0) {
      this.data[0] = item;
      this.siftDown(0);
    }
  }

  /**
   * Drain heap in descending order (highest priority first) in O(K log K).
   */
  toSortedDesc(): T[] {
    const asc: T[] = [];
    while (this.data.length > 0) {
      asc.push(this.pop()!);
    }
    return asc.reverse();
  }

  private siftUp(index: number): void {
    let idx = index;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.compare(this.data[idx], this.data[parent]) >= 0) {
        break;
      }
      [this.data[idx], this.data[parent]] = [this.data[parent], this.data[idx]];
      idx = parent;
    }
  }

  private siftDown(index: number): void {
    let idx = index;
    const n = this.data.length;
    while (true) {
      const left = idx * 2 + 1;
      const right = idx * 2 + 2;
      let smallest = idx;

      if (left < n && this.compare(this.data[left], this.data[smallest]) < 0) {
        smallest = left;
      }
      if (right < n && this.compare(this.data[right], this.data[smallest]) < 0) {
        smallest = right;
      }
      if (smallest === idx) break;

      [this.data[idx], this.data[smallest]] = [this.data[smallest], this.data[idx]];
      idx = smallest;
    }
  }
}

/**
 * Inverted Index + Okapi BM25 Scorer (k1 = 1.5, b = 0.75).
 */
export class BM25Index {
  private readonly k1: number;
  private readonly b: number;
  private chunks: DocumentChunk[] = [];
  private postings = new Map<string, Posting[]>();
  private docFreq = new Map<string, number>();
  private docLengths: number[] = [];
  private avgDocLength = 0;

  constructor(chunks: DocumentChunk[] = [], k1 = 1.5, b = 0.75) {
    this.k1 = k1;
    this.b = b;
    this.build(chunks);
  }

  build(chunks: DocumentChunk[]): void {
    this.chunks = chunks;
    this.postings.clear();
    this.docFreq.clear();
    this.docLengths = new Array(chunks.length).fill(0);

    let totalLen = 0;

    for (let i = 0; i < chunks.length; i++) {
      const tokens = chunks[i].tokens;
      this.docLengths[i] = tokens.length;
      totalLen += tokens.length;

      const tfMap = new Map<string, number>();
      for (const token of tokens) {
        tfMap.set(token, (tfMap.get(token) ?? 0) + 1);
      }

      for (const [term, tf] of tfMap.entries()) {
        this.docFreq.set(term, (this.docFreq.get(term) ?? 0) + 1);
        let list = this.postings.get(term);
        if (!list) {
          list = [];
          this.postings.set(term, list);
        }
        list.push({ chunkIdx: i, tf });
      }
    }

    this.avgDocLength = chunks.length > 0 ? totalLen / chunks.length : 1;
  }

  get vocabularySize(): number {
    return this.docFreq.size;
  }

  getIDF(term: string): number {
    const n = this.chunks.length;
    if (n === 0) return 0;
    const df = this.docFreq.get(term) ?? 0;
    if (df === 0) return 0;
    // Lucene/BM25 smoothed IDF guaranteeing strictly positive weights
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  getDocFrequency(term: string): number {
    return this.docFreq.get(term) ?? 0;
  }

  /**
   * Search the inverted index using Okapi BM25 and select top-K results
   * via an O(M log K) Min-Heap priority queue (no full array sort).
   */
  search(query: string, topK = 10): BM25Hit[] {
    if (this.chunks.length === 0 || topK <= 0) return [];

    const queryTokens = extractTokens(query);
    if (queryTokens.length === 0) return [];

    // Deduplicate query terms while preserving query term weight if repeated
    const queryTermWeights = new Map<string, number>();
    for (const token of queryTokens) {
      queryTermWeights.set(token, (queryTermWeights.get(token) ?? 0) + 1);
    }

    const candidateScores = new Map<number, number>();
    const candidateMatched = new Map<number, string[]>();

    for (const [term, qWeight] of queryTermWeights.entries()) {
      const idf = this.getIDF(term);
      if (idf <= 0) continue;

      const termPostings = this.postings.get(term);
      if (!termPostings) continue;

      for (const posting of termPostings) {
        const dl = this.docLengths[posting.chunkIdx] || 1;
        const tfNorm =
          (posting.tf * (this.k1 + 1)) /
          (posting.tf + this.k1 * (1 - this.b + this.b * (dl / this.avgDocLength)));
        const termContribution = idf * tfNorm * (1 + Math.log(qWeight));

        candidateScores.set(
          posting.chunkIdx,
          (candidateScores.get(posting.chunkIdx) ?? 0) + termContribution
        );

        let matched = candidateMatched.get(posting.chunkIdx);
        if (!matched) {
          matched = [];
          candidateMatched.set(posting.chunkIdx, matched);
        }
        matched.push(term);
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

    for (const [chunkIdx, score] of candidateScores.entries()) {
      if (score > 0) {
        heap.pushBounded({ chunkIdx, score }, topK);
      }
    }

    const topEntries = heap.toSortedDesc();
    return topEntries.map((entry, idx) => ({
      chunk: this.chunks[entry.chunkIdx],
      score: Number(entry.score.toFixed(6)),
      rank: idx + 1,
      matchedTerms: candidateMatched.get(entry.chunkIdx) ?? []
    }));
  }
}
