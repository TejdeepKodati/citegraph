export interface CorpusDocument {
  id: string;
  title: string;
  domain: string;
  author: string;
  year: number;
  summary: string;
  content: string;
  isCustom?: boolean;
}

export interface DocumentChunk {
  chunkId: string;
  docId: string;
  docTitle: string;
  domain: string;
  chunkIndex: number;
  text: string;
  tokens: string[];
  tokenCount: number;
  charCount: number;
}

export interface SuggestionItem {
  term: string;
  frequency: number;
  kind: 'term' | 'phrase';
}

export interface ScoredChunk {
  chunkId: string;
  docId: string;
  docTitle: string;
  domain: string;
  chunkIndex: number;
  text: string;
  bm25Score: number;
  bm25Rank: number | null;
  vectorScore: number;
  vectorRank: number | null;
  rrfScore: number;
  rrfRank: number;
  bm25Contribution: number;
  vectorContribution: number;
  matchedTerms: string[];
}

export type GroundingStatus = 'verified' | 'partial' | 'ungrounded';

export interface GroundedSentence {
  index: number;
  text: string;
  citationNumbers: number[];
  citedChunkIds: string[];
  supportScore: number;
  lexicalOverlap: number;
  entityOverlap: number;
  status: GroundingStatus;
  matchedTerms: string[];
}

export interface CitationEntry {
  number: number;
  chunkId: string;
  docId: string;
  docTitle: string;
  domain: string;
  chunkIndex: number;
  text: string;
  rrfScore: number;
  bm25Score: number;
  vectorScore: number;
  matchedTerms: string[];
}

export interface QueryResponse {
  query: string;
  alpha: number;
  topK: number;
  latencyMs: number;
  queryTokens: string[];
  answerSentences: GroundedSentence[];
  overallGroundingScore: number;
  ungroundedCount: number;
  results: ScoredChunk[];
  citations: CitationEntry[];
  llmAdapterUsed: boolean;
}

export interface CorpusStats {
  documentCount: number;
  builtInDocumentCount: number;
  customDocumentCount: number;
  chunkCount: number;
  vocabularySize: number;
  trieEntryCount: number;
  avgChunkTokens: number;
}

export interface CorpusOverviewDocument {
  id: string;
  title: string;
  domain: string;
  author: string;
  year: number;
  summary: string;
  chunkCount: number;
  isCustom: boolean;
  chunks: Array<{
    chunkId: string;
    chunkIndex: number;
    text: string;
    tokenCount: number;
  }>;
}

export interface CorpusResponse {
  stats: CorpusStats;
  documents: CorpusOverviewDocument[];
}

export interface IngestRequest {
  title: string;
  domain?: string;
  author?: string;
  content: string;
}

export interface IngestResponse {
  document: CorpusDocument;
  chunks: DocumentChunk[];
  overview: CorpusOverviewDocument;
  statsDelta: {
    addedChunks: number;
    sanitizedCharsRemoved: number;
  };
}

export interface BenchmarkQuery {
  id: string;
  query: string;
  topic: string;
  relevantChunks: Record<string, number>;
}

export interface PerQueryMetric {
  id: string;
  query: string;
  topic: string;
  recallAt3: number;
  reciprocalRank: number;
  ndcgAt5: number;
  topRetrievedChunkId: string | null;
  hitAt1: boolean;
  latencyMs: number;
}

export interface StrategyMetrics {
  strategy: 'BM25' | 'Vector' | 'Hybrid RRF';
  recallAt3: number;
  mrr: number;
  ndcgAt5: number;
  avgLatencyMs: number;
  perQuery: PerQueryMetric[];
}

export interface EvaluationReport {
  corpusStats: CorpusStats;
  queryCount: number;
  rrfAlpha: number;
  rrfK: number;
  strategies: StrategyMetrics[];
  timestamp: string;
}
