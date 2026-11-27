import React, { useEffect, useId, useRef, useState } from 'react';
import { SAMPLE_ENGINEERING_QUERIES } from '../engine/index';
import { stemToken } from '../engine/tokenizer';
import { QueryResponse, SuggestionItem } from '../engine/types';
import { AlertTriangleIcon, CheckCircleIcon, SearchIcon } from './Icons';

interface ReadingCanvasProps {
  queryText: string;
  onQueryTextChange: (value: string) => void;
  onRunQuery: (queryOverride?: string) => void;
  suggestions: SuggestionItem[];
  onClearSuggestions: () => void;
  alpha: number;
  onAlphaChange: (nextAlpha: number) => void;
  topK: number;
  onTopKChange: (nextTopK: number) => void;
  queryResponse: QueryResponse | null;
  loading: boolean;
  errorMsg: string | null;
  activeChunkId: string | null;
  scrollSignal: number;
  onSelectChunk: (chunkId: string) => void;
  isHiddenMobile: boolean;
}

/**
 * Highlight tokens in passage prose matching query terms or stemmed matchedTerms using warm ochre tint.
 */
function renderHighlightedProse(text: string, matchedTerms: string[], queryTokens: string[]): React.ReactNode {
  const targetStems = new Set([...matchedTerms, ...queryTokens].map((t) => t.toLowerCase()));
  if (targetStems.size === 0) return text;

  const segments = text.split(/([A-Za-z0-9._-]+)/);
  return segments.map((part, idx) => {
    if (!part || !/^[A-Za-z0-9]/.test(part)) {
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    }
    const clean = part.toLowerCase().replace(/^[._-]+|[._-]+$/g, '');
    const stemmed = stemToken(clean);
    if (clean.length >= 2 && (targetStems.has(clean) || targetStems.has(stemmed))) {
      return (
        <mark key={idx} className="term-highlight">
          {part}
        </mark>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const ReadingCanvas: React.FC<ReadingCanvasProps> = ({
  queryText,
  onQueryTextChange,
  onRunQuery,
  suggestions,
  onClearSuggestions,
  alpha,
  onAlphaChange,
  topK,
  onTopKChange,
  queryResponse,
  loading,
  errorMsg,
  activeChunkId,
  scrollSignal,
  onSelectChunk,
  isHiddenMobile
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const listboxId = useId();
  const passageRefs = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    setFocusedIndex(-1);
    setDropdownOpen(suggestions.length > 0);
  }, [suggestions]);

  useEffect(() => {
    if (scrollSignal === 0 || !activeChunkId) return;
    const targetEl = passageRefs.current[activeChunkId];
    if (targetEl) {
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      targetEl.scrollIntoView({
        behavior: reducedMotion ? 'auto' : 'smooth',
        block: 'center'
      });
    }
  }, [scrollSignal, activeChunkId]);

  const handleCitationClick = (chunkId: string) => {
    onSelectChunk(chunkId);
    const targetEl = passageRefs.current[chunkId];
    if (targetEl) {
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      targetEl.scrollIntoView({
        behavior: reducedMotion ? 'auto' : 'smooth',
        block: 'center'
      });
    }
  };

  const applySuggestion = (term: string) => {
    onQueryTextChange(term);
    setDropdownOpen(false);
    onClearSuggestions();
    onRunQuery(term);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!dropdownOpen || suggestions.length === 0) {
      if (e.key === 'Escape') {
        setDropdownOpen(false);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setFocusedIndex((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setFocusedIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && focusedIndex >= 0) {
      e.preventDefault();
      applySuggestion(suggestions[focusedIndex].term);
    } else if (e.key === 'Escape') {
      setDropdownOpen(false);
      setFocusedIndex(-1);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setDropdownOpen(false);
    onRunQuery();
  };

  const bm25Pct = Math.round(alpha * 100);
  const vectorPct = 100 - bm25Pct;

  const citationNumberByChunkId = new Map<string, number>();
  queryResponse?.citations.forEach((cit) => {
    citationNumberByChunkId.set(cit.chunkId, cit.number);
  });

  return (
    <main
      className={`reading-pane ${isHiddenMobile ? 'pane-hidden-mobile' : ''}`}
      aria-label="Editorial Reading and Grounding Canvas"
    >
      <div className="reading-measure">
        <header className="desk-masthead">
          <div>
            <h1 className="desk-title">CiteGraph</h1>
            <p className="desk-subtitle">
              Archival hybrid retrieval desk with BM25 + vector rank fusion and sentence-level citation verification.
            </p>
          </div>
          {queryResponse && (
            <div className="desk-telemetry" aria-live="polite">
              <div>{queryResponse.latencyMs.toFixed(2)} ms query</div>
              <div>{queryResponse.results.length} chunks ranked</div>
            </div>
          )}
        </header>

        <section className="query-panel" aria-label="Search and fusion controls">
          <form className="query-form" onSubmit={handleFormSubmit} role="search">
            <div className="query-input-wrap">
              <span className="query-input-icon">
                <SearchIcon size={16} />
              </span>
              <input
                type="text"
                className="query-input"
                value={queryText}
                onChange={(e) => {
                  onQueryTextChange(e.target.value);
                  setDropdownOpen(true);
                }}
                onKeyDown={handleInputKeyDown}
                onBlur={() => {
                  setTimeout(() => setDropdownOpen(false), 160);
                }}
                placeholder="Ask a systems engineering question..."
                aria-label="Search systems engineering corpus"
                aria-autocomplete="list"
                aria-controls={dropdownOpen && suggestions.length > 0 ? listboxId : undefined}
                aria-expanded={dropdownOpen && suggestions.length > 0}
                maxLength={500}
              />

              {dropdownOpen && suggestions.length > 0 && (
                <ul id={listboxId} role="listbox" className="suggest-dropdown">
                  {suggestions.map((item, idx) => (
                    <li
                      key={`${item.term}-${idx}`}
                      role="option"
                      aria-selected={focusedIndex === idx}
                      className="suggest-option"
                      onMouseDown={(ev) => {
                        ev.preventDefault();
                        applySuggestion(item.term);
                      }}
                    >
                      <span>{item.term}</span>
                      <span className="suggest-meta">
                        {item.kind}, freq {item.frequency}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? 'Retrieving...' : 'Retrieve & Ground'}
            </button>
          </form>

          <div className="sample-queries" aria-label="Sample engineering queries">
            <span className="sample-label">Try:</span>
            {SAMPLE_ENGINEERING_QUERIES.slice(0, 4).map((sample) => (
              <button
                key={sample}
                type="button"
                className="sample-btn"
                onClick={() => {
                  onQueryTextChange(sample);
                  setDropdownOpen(false);
                  onRunQuery(sample);
                }}
              >
                {sample}
              </button>
            ))}
          </div>

          <div className="fusion-controls">
            <div className="slider-control">
              <label htmlFor="rrf-alpha-slider" className="control-label">
                RRF Fusion (α)
              </label>
              <input
                id="rrf-alpha-slider"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={alpha}
                onChange={(e) => onAlphaChange(Number(e.target.value))}
                className="alpha-slider"
                aria-valuetext={`${bm25Pct}% BM25, ${vectorPct}% Vector`}
              />
              <span className="alpha-readout">
                α={alpha.toFixed(2)} ({bm25Pct}% BM25 / {vectorPct}% Vec)
              </span>
            </div>

            <div className="topk-control">
              <label htmlFor="topk-select" className="control-label">
                Top-K
              </label>
              <select
                id="topk-select"
                className="topk-select"
                value={topK}
                onChange={(e) => onTopKChange(Number(e.target.value))}
              >
                <option value={3}>3 chunks</option>
                <option value={5}>5 chunks</option>
                <option value={8}>8 chunks</option>
              </select>
            </div>
          </div>
        </section>

        {errorMsg && (
          <div className="notice-banner is-error" role="alert">
            {errorMsg}
          </div>
        )}

        {queryResponse && (
          <>
            <section className="manuscript-sheet" aria-label="Grounded synthesis">
              <div className="sheet-header">
                <h2 className="section-heading">Grounded Synthesis</h2>
                <span
                  className={`grounding-summary ${
                    queryResponse.ungroundedCount > 0 ? 'has-warning' : ''
                  }`}
                >
                  {queryResponse.ungroundedCount > 0 ? (
                    <AlertTriangleIcon size={15} />
                  ) : (
                    <CheckCircleIcon size={15} />
                  )}
                  <span>
                    {Math.round(queryResponse.overallGroundingScore * 100)}% claim support across{' '}
                    {queryResponse.answerSentences.length} sentences
                    {queryResponse.ungroundedCount > 0
                      ? ` (${queryResponse.ungroundedCount} ungrounded)`
                      : ' (verified)'}
                  </span>
                </span>
              </div>

              {queryResponse.answerSentences.length === 0 ? (
                <p className="passage-prose" style={{ color: 'var(--text-muted)' }}>
                  No passages matched the query terms strongly enough to synthesize a grounded claim. Try adjusting α or rephrasing your query.
                </p>
              ) : (
                <ol className="synthesis-list">
                  {queryResponse.answerSentences.map((sentence) => (
                    <li
                      key={sentence.index}
                      className={`synthesis-sentence ${
                        sentence.status === 'verified'
                          ? 'is-verified'
                          : sentence.status === 'ungrounded'
                            ? 'is-ungrounded'
                            : ''
                      }`}
                    >
                      <div>
                        <span>{sentence.text}</span>
                        {sentence.citationNumbers.map((num, cIdx) => {
                          const chunkId = sentence.citedChunkIds[cIdx];
                          const isActive = chunkId === activeChunkId;
                          return (
                            <button
                              key={`${sentence.index}-${num}`}
                              type="button"
                              className={`citation-chip ${isActive ? 'is-active' : ''}`}
                              onClick={() => chunkId && handleCitationClick(chunkId)}
                              aria-label={`Jump to citation [${num}]`}
                              title={`Inspect source chunk ${chunkId ?? num}`}
                            >
                              [{num}]
                            </button>
                          );
                        })}
                      </div>

                      <div className="sentence-audit-meta">
                        <span>
                          support {(sentence.supportScore * 100).toFixed(0)}% (lexical{' '}
                          {sentence.lexicalOverlap.toFixed(2)}, entities {sentence.entityOverlap.toFixed(2)})
                        </span>
                        {sentence.status === 'ungrounded' && (
                          <span className="audit-warning">
                            Low source support — verify manually
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section className="sources-section" aria-label="Verified source passages">
              <div className="sources-header">
                <h2 className="section-heading">Verified Source Passages</h2>
                <span className="passage-chunk-id">
                  Ochre marks indicate matched query terms
                </span>
              </div>

              {queryResponse.results.map((chunk) => {
                const citNum = citationNumberByChunkId.get(chunk.chunkId);
                const isHighlighted = activeChunkId === chunk.chunkId;
                return (
                  <article
                    key={chunk.chunkId}
                    ref={(el) => {
                      passageRefs.current[chunk.chunkId] = el;
                    }}
                    className={`passage-card ${isHighlighted ? 'is-highlighted' : ''}`}
                    tabIndex={-1}
                    onClick={() => onSelectChunk(chunk.chunkId)}
                  >
                    <div className="passage-meta-row">
                      <div className="passage-title-group">
                        {citNum !== undefined && (
                          <span className="passage-num-tag">[{citNum}]</span>
                        )}
                        <h3 className="passage-doc-title">{chunk.docTitle}</h3>
                      </div>
                      <span className="passage-chunk-id">
                        Rank #{chunk.rrfRank} | {chunk.chunkId} | {chunk.domain}
                      </span>
                    </div>

                    <p className="passage-prose">
                      {renderHighlightedProse(
                        chunk.text,
                        chunk.matchedTerms,
                        queryResponse.queryTokens
                      )}
                    </p>
                  </article>
                );
              })}
            </section>
          </>
        )}
      </div>
    </main>
  );
};
