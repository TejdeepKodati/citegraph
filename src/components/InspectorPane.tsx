import React from 'react';
import { EvaluationReport, ScoredChunk } from '../engine/types';
import { BarChartIcon } from './Icons';

interface InspectorPaneProps {
  mode: 'scoring' | 'benchmark';
  onModeChange: (mode: 'scoring' | 'benchmark') => void;
  alpha: number;
  results: ScoredChunk[];
  activeChunkId: string | null;
  onSelectChunk: (chunkId: string) => void;
  evaluationReport: EvaluationReport | null;
  evalLoading: boolean;
  onRunEvaluation: () => void;
  isHiddenMobile: boolean;
}

const StrategyChart: React.FC<{ report: EvaluationReport }> = ({ report }) => {
  const metrics: Array<{ key: 'recallAt3' | 'mrr' | 'ndcgAt5'; label: string }> = [
    { key: 'recallAt3', label: 'Recall@3' },
    { key: 'mrr', label: 'MRR' },
    { key: 'ndcgAt5', label: 'NDCG@5' }
  ];

  const colors: Record<string, string> = {
    BM25: '#57534E',
    Vector: '#B45309',
    'Hybrid RRF': '#166534'
  };

  return (
    <div className="eval-chart-box">
      <div className="legend-row" style={{ marginBottom: '10px' }}>
        {report.strategies.map((s) => (
          <span key={s.strategy} className="legend-item">
            <span className="legend-swatch" style={{ background: colors[s.strategy] }} />
            <span>{s.strategy}</span>
          </span>
        ))}
      </div>

      <svg
        width="100%"
        viewBox="0 0 280 126"
        role="img"
        aria-label="Grouped comparison of Recall@3, MRR, and NDCG@5 across BM25, Vector, and Hybrid RRF"
      >
        {metrics.map((m, groupIdx) => {
          const yBase = groupIdx * 42;
          return (
            <g key={m.key} transform={`translate(0, ${yBase})`}>
              <text
                x="0"
                y="11"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
                fill="#57534E"
              >
                {m.label}
              </text>
              {report.strategies.map((s, sIdx) => {
                const val = s[m.key];
                const barY = 15 + sIdx * 7;
                const maxBarWidth = 185;
                const width = Math.max(2, val * maxBarWidth);
                return (
                  <g key={s.strategy}>
                    <rect
                      x="54"
                      y={barY}
                      width={maxBarWidth}
                      height="5"
                      rx="1"
                      fill="#F3EFE6"
                    />
                    <rect
                      x="54"
                      y={barY}
                      width={width}
                      height="5"
                      rx="1"
                      fill={colors[s.strategy]}
                    />
                    <text
                      x="245"
                      y={barY + 5}
                      fontSize="8.5"
                      fontFamily="JetBrains Mono, monospace"
                      fill="#1C1917"
                    >
                      {val.toFixed(3)}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export const InspectorPane: React.FC<InspectorPaneProps> = ({
  mode,
  onModeChange,
  alpha,
  results,
  activeChunkId,
  onSelectChunk,
  evaluationReport,
  evalLoading,
  onRunEvaluation,
  isHiddenMobile
}) => {
  const hybridStrategy = evaluationReport?.strategies.find((s) => s.strategy === 'Hybrid RRF');

  return (
    <aside
      className={`inspector-pane ${isHiddenMobile ? 'pane-hidden-mobile' : ''}`}
      aria-label="Retrieval Scoring and Benchmark Inspector"
    >
      <div className="inspector-tabs" role="tablist" aria-label="Inspector view">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'scoring'}
          className="underlined-tab"
          onClick={() => onModeChange('scoring')}
        >
          Chunk Scoring
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'benchmark'}
          className="underlined-tab"
          onClick={() => onModeChange('benchmark')}
        >
          IR Benchmark Suite
        </button>
      </div>

      {mode === 'scoring' ? (
        <>
          <div className="formula-note">
            RRF = {alpha.toFixed(2)}/(60 + r_bm25) + {(1 - alpha).toFixed(2)}/(60 + r_vec)
          </div>

          <div className="legend-row">
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: 'var(--accent-spruce)' }} />
              <span>BM25 share</span>
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: 'var(--accent-ochre)' }} />
              <span>Vector share</span>
            </span>
          </div>

          <div className="score-list">
            {results.length === 0 ? (
              <p className="pane-subtitle">
                Submit a query to inspect per-chunk BM25, cosine vector, and RRF rank contributions.
              </p>
            ) : (
              results.map((item) => {
                const total = item.bm25Contribution + item.vectorContribution || 1;
                const bm25Pct = (item.bm25Contribution / total) * 100;
                const vectorPct = (item.vectorContribution / total) * 100;
                const isActive = item.chunkId === activeChunkId;

                return (
                  <button
                    key={item.chunkId}
                    type="button"
                    className={`score-row ${isActive ? 'is-active' : ''}`}
                    onClick={() => onSelectChunk(item.chunkId)}
                  >
                    <div className="score-row-top">
                      <span className="score-row-id">
                        #{item.rrfRank} {item.chunkId}
                      </span>
                      <span className="score-row-rrf">RRF {item.rrfScore.toFixed(5)}</span>
                    </div>

                    <div className="score-row-doc">{item.docTitle}</div>

                    <div className="score-metrics-grid">
                      <span>
                        BM25: {item.bm25Score.toFixed(2)}{' '}
                        {item.bm25Rank ? `(r${item.bm25Rank})` : '(—)'}
                      </span>
                      <span>
                        Vec: {item.vectorScore.toFixed(3)}{' '}
                        {item.vectorRank ? `(r${item.vectorRank})` : '(—)'}
                      </span>
                    </div>

                    <div className="contrib-bar-track" aria-hidden="true">
                      <div className="contrib-bar-bm25" style={{ width: `${bm25Pct}%` }} />
                      <div className="contrib-bar-vector" style={{ width: `${vectorPct}%` }} />
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </>
      ) : (
        <div className="eval-panel">
          <div>
            <p className="pane-subtitle" style={{ marginTop: 0 }}>
              12-query systems-engineering benchmark suite comparing lexical BM25, sparse trigram Vector, and Hybrid RRF (α={alpha.toFixed(2)}, k=60).
            </p>
          </div>

          <button
            type="button"
            className="btn-primary"
            onClick={onRunEvaluation}
            disabled={evalLoading}
          >
            <BarChartIcon size={15} />
            <span>{evalLoading ? 'Evaluating 12 Queries...' : 'Run 12-Query Evaluation'}</span>
          </button>

          {evaluationReport && (
            <>
              <table className="eval-table" aria-label="IR Ablation Benchmark Results">
                <thead>
                  <tr>
                    <th>Strategy</th>
                    <th>R@3</th>
                    <th>MRR</th>
                    <th>NDCG@5</th>
                    <th>ms</th>
                  </tr>
                </thead>
                <tbody>
                  {evaluationReport.strategies.map((s) => (
                    <tr
                      key={s.strategy}
                      className={s.strategy === 'Hybrid RRF' ? 'eval-row-hybrid' : undefined}
                    >
                      <td>{s.strategy}</td>
                      <td>{s.recallAt3.toFixed(3)}</td>
                      <td>{s.mrr.toFixed(3)}</td>
                      <td>{s.ndcgAt5.toFixed(3)}</td>
                      <td>{s.avgLatencyMs.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <StrategyChart report={evaluationReport} />

              {hybridStrategy && (
                <div className="field-group" style={{ gap: '6px' }}>
                  <span className="field-label">
                    Per-Query Hybrid RRF Audit ({hybridStrategy.perQuery.length} queries)
                  </span>
                  <div className="eval-query-list">
                    {hybridStrategy.perQuery.map((pq) => (
                      <div key={pq.id} className="eval-query-item">
                        <span className="eval-query-title">
                          {pq.topic}: {pq.query}
                        </span>
                        <div className="eval-query-metrics">
                          <span>Top: {pq.topRetrievedChunkId ?? 'none'}</span>
                          <span>
                            RR {pq.reciprocalRank.toFixed(2)}, NDCG {pq.ndcgAt5.toFixed(2)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </aside>
  );
};
