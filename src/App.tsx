import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CorpusSidebar } from './components/CorpusSidebar';
import { InspectorPane } from './components/InspectorPane';
import { ReadingCanvas } from './components/ReadingCanvas';
import {
  CorpusDocument,
  CorpusOverviewDocument,
  CorpusStats,
  EvaluationReport,
  IngestRequest,
  QueryResponse,
  RetrievalEngine,
  SAMPLE_ENGINEERING_QUERIES,
  SuggestionItem
} from './engine/index';
import {
  executeHybridQuery,
  fetchCorpusOverview,
  fetchEvaluationReport,
  fetchSuggestions,
  ingestDocumentViaApi
} from './lib/apiClient';

const STORAGE_KEY = 'citegraph_custom_docs_v1';

type MobilePane = 'reader' | 'corpus' | 'inspector';

function loadSavedCustomDocs(): CorpusDocument[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CorpusDocument[]) : [];
  } catch {
    return [];
  }
}

export const App: React.FC = () => {
  const [customDocs, setCustomDocs] = useState<CorpusDocument[]>(() => loadSavedCustomDocs());
  const [baseOverview, setBaseOverview] = useState<{
    stats: CorpusStats;
    documents: CorpusOverviewDocument[];
  }>(() => new RetrievalEngine().getCorpusOverview());

  const [selectedDocId, setSelectedDocId] = useState<string | null>('doc-raft');
  const [queryText, setQueryText] = useState<string>(SAMPLE_ENGINEERING_QUERIES[0]);
  const [activeQuery, setActiveQuery] = useState<string>(SAMPLE_ENGINEERING_QUERIES[0]);
  const [alpha, setAlpha] = useState<number>(0.5);
  const [topK, setTopK] = useState<number>(5);

  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([]);
  const [queryResponse, setQueryResponse] = useState<QueryResponse | null>(null);
  const [loadingQuery, setLoadingQuery] = useState<boolean>(false);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [activeChunkId, setActiveChunkId] = useState<string | null>(null);
  const [scrollSignal, setScrollSignal] = useState<number>(0);

  const [inspectorMode, setInspectorMode] = useState<'scoring' | 'benchmark'>('scoring');
  const [evaluationReport, setEvaluationReport] = useState<EvaluationReport | null>(null);
  const [evalLoading, setEvalLoading] = useState<boolean>(false);

  const [mobilePane, setMobilePane] = useState<MobilePane>('reader');

  const querySeqRef = useRef(0);

  // Sync base corpus overview from API
  useEffect(() => {
    let active = true;
    fetchCorpusOverview().then((overview) => {
      if (active) {
        setBaseOverview(overview);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Recompute unified corpus overview whenever custom docs change
  const mergedCorpus = useMemo(() => {
    if (customDocs.length === 0) return baseOverview;
    return new RetrievalEngine(customDocs).getCorpusOverview();
  }, [baseOverview, customDocs]);

  // Persist custom documents locally across page refreshes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(customDocs));
    } catch {
      // Ignore storage quota restrictions
    }
  }, [customDocs]);

  const runSearch = useCallback(
    async (queryToRun: string, nextAlpha: number, nextTopK: number, docs: CorpusDocument[]) => {
      const clean = queryToRun.trim();
      if (clean.length < 2) {
        setQueryError('Enter at least 2 characters to search the corpus.');
        return;
      }

      const seq = ++querySeqRef.current;
      setLoadingQuery(true);
      setQueryError(null);

      try {
        const result = await executeHybridQuery({
          query: clean,
          alpha: nextAlpha,
          topK: nextTopK,
          customDocs: docs
        });
        if (seq !== querySeqRef.current) return;
        setQueryResponse(result);
        setActiveChunkId(result.results[0]?.chunkId ?? null);
      } catch (err) {
        if (seq !== querySeqRef.current) return;
        setQueryError(err instanceof Error ? err.message : 'Unable to execute query.');
      } finally {
        if (seq === querySeqRef.current) {
          setLoadingQuery(false);
        }
      }
    },
    []
  );

  // Execute search on activeQuery, alpha, topK, or customDocs changes
  useEffect(() => {
    runSearch(activeQuery, alpha, topK, customDocs);
  }, [activeQuery, alpha, topK, customDocs, runSearch]);

  // Live Trie prefix autocomplete
  useEffect(() => {
    const trimmed = queryText.trim();
    if (!trimmed || trimmed === activeQuery) {
      setSuggestions([]);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      fetchSuggestions(trimmed, customDocs).then((items) => {
        if (!cancelled) {
          setSuggestions(items);
        }
      });
    }, 80);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [queryText, activeQuery, customDocs]);

  const handleRunEvaluation = useCallback(async () => {
    setEvalLoading(true);
    try {
      const report = await fetchEvaluationReport(alpha);
      setEvaluationReport(report);
    } finally {
      setEvalLoading(false);
    }
  }, [alpha]);

  useEffect(() => {
    if (inspectorMode === 'benchmark' && !evaluationReport && !evalLoading) {
      handleRunEvaluation();
    }
  }, [inspectorMode, evaluationReport, evalLoading, handleRunEvaluation]);

  const handleIngestDocument = async (payload: IngestRequest) => {
    const ingested = await ingestDocumentViaApi(payload);
    setCustomDocs((prev) => [
      ...prev.filter((d) => d.id !== ingested.document.id),
      ingested.document
    ]);
    setSelectedDocId(ingested.document.id);
    return {
      addedChunks: ingested.statsDelta.addedChunks,
      sanitizedCharsRemoved: ingested.statsDelta.sanitizedCharsRemoved
    };
  };

  const handleQueryDocument = (doc: CorpusOverviewDocument) => {
    const nextQ = doc.title;
    setQueryText(nextQ);
    setActiveQuery(nextQ);
    setSuggestions([]);
    setMobilePane('reader');
  };

  return (
    <div className="desk-shell">
      {/* Tablet & Mobile Header + Underlined Mode Switcher (< 1100px) */}
      <header className="mobile-header">
        <div className="mobile-brand-row">
          <h1 className="mobile-brand-title">CiteGraph</h1>
          <span className="mobile-brand-meta">
            {mergedCorpus.stats.documentCount} docs / {mergedCorpus.stats.chunkCount} chunks
          </span>
        </div>

        <nav className="mobile-mode-tabs" aria-label="Workspace panes">
          <button
            type="button"
            className="underlined-tab"
            aria-selected={mobilePane === 'reader'}
            onClick={() => setMobilePane('reader')}
          >
            Reader
          </button>
          <button
            type="button"
            className="underlined-tab"
            aria-selected={mobilePane === 'corpus'}
            onClick={() => setMobilePane('corpus')}
          >
            Corpus
          </button>
          <button
            type="button"
            className="underlined-tab"
            aria-selected={mobilePane === 'inspector'}
            onClick={() => setMobilePane('inspector')}
          >
            Scoring &amp; Eval
          </button>
        </nav>
      </header>

      <div className="desk-grid">
        <CorpusSidebar
          stats={mergedCorpus.stats}
          documents={mergedCorpus.documents}
          selectedDocId={selectedDocId}
          onSelectDoc={setSelectedDocId}
          onQueryDocument={handleQueryDocument}
          onIngestDocument={handleIngestDocument}
          isHiddenMobile={mobilePane !== 'corpus'}
        />

        <ReadingCanvas
          queryText={queryText}
          onQueryTextChange={setQueryText}
          onRunQuery={(override) => {
            const target = (override ?? queryText).trim();
            if (target === activeQuery) {
              runSearch(target, alpha, topK, customDocs);
            } else {
              setActiveQuery(target);
            }
          }}
          suggestions={suggestions}
          onClearSuggestions={() => setSuggestions([])}
          alpha={alpha}
          onAlphaChange={setAlpha}
          topK={topK}
          onTopKChange={setTopK}
          queryResponse={queryResponse}
          loading={loadingQuery}
          errorMsg={queryError}
          activeChunkId={activeChunkId}
          scrollSignal={scrollSignal}
          onSelectChunk={setActiveChunkId}
          isHiddenMobile={mobilePane !== 'reader'}
        />

        <InspectorPane
          mode={inspectorMode}
          onModeChange={setInspectorMode}
          alpha={alpha}
          results={queryResponse?.results ?? []}
          activeChunkId={activeChunkId}
          onSelectChunk={(chunkId) => {
            setActiveChunkId(chunkId);
            setScrollSignal((n) => n + 1);
            setMobilePane('reader');
          }}
          evaluationReport={evaluationReport}
          evalLoading={evalLoading}
          onRunEvaluation={handleRunEvaluation}
          isHiddenMobile={mobilePane !== 'inspector'}
        />
      </div>

      <footer className="colophon-footer">
        <span className="colophon-note">
          BM25 (k1=1.5, b=0.75) + Sparse Trigram Cosine + RRF (k=60), Extractive Claim Grounding
        </span>
        <a
          className="colophon-credit"
          href="https://github.com/TejdeepKodati/citegraph"
          target="_blank"
          rel="noopener noreferrer"
        >
          made with <span className="colophon-heart" aria-hidden="true">&#x2665;</span> by Tejdeep
        </a>
      </footer>
    </div>
  );
};

export default App;
