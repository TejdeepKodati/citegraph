import { SuggestionItem } from './types.js';

interface TrieNode {
  children: Map<string, TrieNode>;
  isEnd: boolean;
  frequency: number;
  term: string | null;
  kind: 'term' | 'phrase';
  /** Bounded top candidates cached in subtree for O(L + K log K) autocomplete */
  topCandidates: SuggestionItem[];
}

const NODE_CACHE_LIMIT = 24;

function compareSuggestions(a: SuggestionItem, b: SuggestionItem): number {
  if (b.frequency !== a.frequency) {
    return b.frequency - a.frequency;
  }
  if (a.kind !== b.kind) {
    return a.kind === 'phrase' ? -1 : 1;
  }
  return a.term.localeCompare(b.term);
}

/**
 * Prefix Trie storing corpus vocabulary terms and technical phrases.
 *
 * Complexity:
 * - insert(term, freq): O(L * M log M) where L is term length and M <= 24 is bounded per-node cache.
 * - suggest(prefix, k): O(L + K log K) using cached top candidates at the prefix node
 *   (with bounded subtree min-heap fallback only if k > 24).
 */
export class PrefixTrie {
  private root: TrieNode;
  private totalEntries = 0;

  constructor() {
    this.root = this.createNode();
  }

  private createNode(): TrieNode {
    return {
      children: new Map(),
      isEnd: false,
      frequency: 0,
      term: null,
      kind: 'term',
      topCandidates: []
    };
  }

  private updateNodeCache(node: TrieNode, item: SuggestionItem): void {
    const existingIdx = node.topCandidates.findIndex((c) => c.term === item.term);
    if (existingIdx >= 0) {
      node.topCandidates[existingIdx] = item;
    } else {
      node.topCandidates.push(item);
    }

    node.topCandidates.sort(compareSuggestions);
    if (node.topCandidates.length > NODE_CACHE_LIMIT) {
      node.topCandidates.length = NODE_CACHE_LIMIT;
    }
  }

  insert(rawTerm: string, frequencyDelta = 1, kind: 'term' | 'phrase' = 'term'): void {
    const normalized = rawTerm.toLowerCase().trim().replace(/\s+/g, ' ');
    if (normalized.length < 2) return;

    const path: TrieNode[] = [this.root];
    let current = this.root;

    for (const ch of normalized) {
      let next = current.children.get(ch);
      if (!next) {
        next = this.createNode();
        current.children.set(ch, next);
      }
      current = next;
      path.push(current);
    }

    if (!current.isEnd) {
      this.totalEntries += 1;
      current.isEnd = true;
      current.term = normalized;
      current.kind = kind;
    }
    current.frequency += frequencyDelta;

    const item: SuggestionItem = {
      term: current.term!,
      frequency: current.frequency,
      kind: current.kind
    };

    for (const node of path) {
      this.updateNodeCache(node, item);
    }
  }

  private findPrefixNode(prefix: string): TrieNode | null {
    let current = this.root;
    for (const ch of prefix) {
      const next = current.children.get(ch);
      if (!next) return null;
      current = next;
    }
    return current;
  }

  private collectSubtree(node: TrieNode, k: number): SuggestionItem[] {
    // Min-heap ordered by worst candidate at root so we maintain top-K in O(N_sub log K)
    const heap: SuggestionItem[] = [];

    const isBetter = (a: SuggestionItem, b: SuggestionItem): boolean => compareSuggestions(a, b) < 0;

    const pushHeap = (item: SuggestionItem): void => {
      if (heap.length < k) {
        heap.push(item);
        let idx = heap.length - 1;
        while (idx > 0) {
          const parent = (idx - 1) >> 1;
          if (isBetter(heap[idx], heap[parent])) break;
          [heap[idx], heap[parent]] = [heap[parent], heap[idx]];
          idx = parent;
        }
      } else if (heap.length > 0 && isBetter(item, heap[0])) {
        heap[0] = item;
        let idx = 0;
        while (true) {
          const left = idx * 2 + 1;
          const right = idx * 2 + 2;
          let worst = idx;
          if (left < heap.length && isBetter(heap[worst], heap[left])) worst = left;
          if (right < heap.length && isBetter(heap[worst], heap[right])) worst = right;
          if (worst === idx) break;
          [heap[idx], heap[worst]] = [heap[worst], heap[idx]];
          idx = worst;
        }
      }
    };

    const stack: TrieNode[] = [node];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (curr.isEnd && curr.term) {
        pushHeap({ term: curr.term, frequency: curr.frequency, kind: curr.kind });
      }
      for (const child of curr.children.values()) {
        stack.push(child);
      }
    }

    return heap.sort(compareSuggestions);
  }

  /**
   * Retrieve top-K frequency-ranked completions for a given prefix in O(L + K log K).
   * For multi-word queries where the full phrase is unseen, completes the trailing token
   * and preserves the leading query context.
   */
  suggest(rawPrefix: string, k = 6): SuggestionItem[] {
    const clean = rawPrefix.toLowerCase().replace(/\s+/g, ' ').trimStart();
    if (!clean || k <= 0) return [];

    const directNode = this.findPrefixNode(clean);
    const results: SuggestionItem[] = [];
    const seen = new Set<string>();

    if (directNode) {
      const candidates =
        k <= NODE_CACHE_LIMIT && directNode.topCandidates.length > 0
          ? directNode.topCandidates.slice(0, k)
          : this.collectSubtree(directNode, k);

      for (const item of candidates) {
        if (!seen.has(item.term)) {
          seen.add(item.term);
          results.push(item);
        }
      }
    }

    // Multi-word tail completion fallback: e.g. "how does raft elect" -> "how does raft election"
    if (results.length < k && clean.includes(' ')) {
      const lastSpace = clean.lastIndexOf(' ');
      const leading = clean.slice(0, lastSpace + 1);
      const tail = clean.slice(lastSpace + 1);
      if (tail.length >= 2) {
        const tailNode = this.findPrefixNode(tail);
        if (tailNode) {
          const tailCandidates =
            k <= NODE_CACHE_LIMIT
              ? tailNode.topCandidates.slice(0, k)
              : this.collectSubtree(tailNode, k);
          for (const item of tailCandidates) {
            const combined = `${leading}${item.term}`;
            if (!seen.has(combined)) {
              seen.add(combined);
              results.push({
                term: combined,
                frequency: item.frequency,
                kind: 'phrase'
              });
              if (results.length >= k) break;
            }
          }
        }
      }
    }

    return results.slice(0, k);
  }

  size(): number {
    return this.totalEntries;
  }
}
