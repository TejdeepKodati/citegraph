import React, { useState } from 'react';
import { CorpusOverviewDocument, CorpusStats, IngestRequest } from '../engine/types';
import { BookIcon, PlusIcon } from './Icons';

interface CorpusSidebarProps {
  stats: CorpusStats;
  documents: CorpusOverviewDocument[];
  selectedDocId: string | null;
  onSelectDoc: (docId: string) => void;
  onQueryDocument: (doc: CorpusOverviewDocument) => void;
  onIngestDocument: (payload: IngestRequest) => Promise<{ addedChunks: number; sanitizedCharsRemoved: number }>;
  isHiddenMobile: boolean;
}

export const CorpusSidebar: React.FC<CorpusSidebarProps> = ({
  stats,
  documents,
  selectedDocId,
  onSelectDoc,
  onQueryDocument,
  onIngestDocument,
  isHiddenMobile
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [domain, setDomain] = useState('Distributed Systems');
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const selectedDoc = documents.find((d) => d.id === selectedDocId) ?? documents[0] ?? null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);

    try {
      const result = await onIngestDocument({
        title: title.trim(),
        domain: domain.trim() || 'Custom Note',
        content: content.trim()
      });
      setSuccessMsg(
        `Indexed ${result.addedChunks} chunk${result.addedChunks === 1 ? '' : 's'}${
          result.sanitizedCharsRemoved > 0
            ? ` (${result.sanitizedCharsRemoved} unsafe chars stripped)`
            : ''
        }.`
      );
      setTitle('');
      setContent('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to ingest document.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <aside
      className={`corpus-pane ${isHiddenMobile ? 'pane-hidden-mobile' : ''}`}
      aria-label="Corpus and Inverted Index Sidebar"
    >
      <div>
        <h2 className="pane-heading">Archival Corpus</h2>
        <p className="pane-subtitle">
          Indexed engineering briefs &amp; live overlapping chunks.
        </p>
      </div>

      <dl className="index-ledger" aria-label="Inverted index statistics">
        <div className="ledger-row">
          <dt className="ledger-label">Documents</dt>
          <dd className="ledger-value" style={{ margin: 0 }}>
            {stats.documentCount}
            {stats.customDocumentCount > 0 ? ` (+${stats.customDocumentCount})` : ''}
          </dd>
        </div>
        <div className="ledger-row">
          <dt className="ledger-label">Chunks</dt>
          <dd className="ledger-value" style={{ margin: 0 }}>
            {stats.chunkCount}
          </dd>
        </div>
        <div className="ledger-row">
          <dt className="ledger-label">Vocab Terms</dt>
          <dd className="ledger-value" style={{ margin: 0 }}>
            {stats.vocabularySize.toLocaleString()}
          </dd>
        </div>
        <div className="ledger-row">
          <dt className="ledger-label">Trie Entries</dt>
          <dd className="ledger-value" style={{ margin: 0 }}>
            {stats.trieEntryCount.toLocaleString()}
          </dd>
        </div>
      </dl>

      <button
        type="button"
        className="btn-secondary"
        aria-expanded={drawerOpen}
        onClick={() => {
          setDrawerOpen((v) => !v);
          setErrorMsg(null);
          setSuccessMsg(null);
        }}
      >
        <PlusIcon size={15} />
        <span>{drawerOpen ? 'Close Note Drawer' : 'Add Engineering Note'}</span>
      </button>

      {drawerOpen && (
        <form className="ingest-drawer" onSubmit={handleSubmit} noValidate>
          <div className="field-group">
            <label htmlFor="ingest-title" className="field-label">
              Note Title
            </label>
            <input
              id="ingest-title"
              type="text"
              className="field-input"
              placeholder="e.g. Gossip Protocol Failure Detection"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={140}
              required
            />
          </div>

          <div className="field-group">
            <label htmlFor="ingest-domain" className="field-label">
              Domain
            </label>
            <input
              id="ingest-domain"
              type="text"
              className="field-input"
              placeholder="Distributed Systems"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              maxLength={60}
            />
          </div>

          <div className="field-group">
            <label htmlFor="ingest-content" className="field-label">
              Passage Text (min 40 chars)
            </label>
            <textarea
              id="ingest-content"
              className="field-textarea"
              placeholder="Paste technical prose or architectural notes. HTML/scripts are automatically sanitized."
              value={content}
              onChange={(e) => setContent(e.target.value)}
              required
            />
          </div>

          {errorMsg && (
            <p className="field-error" role="alert">
              {errorMsg}
            </p>
          )}
          {successMsg && (
            <p className="field-success" role="status">
              {successMsg}
            </p>
          )}

          <button type="submit" className="btn-primary" disabled={submitting}>
            {submitting ? 'Indexing...' : 'Index & Chunk Note'}
          </button>
        </form>
      )}

      <div className="field-group" style={{ gap: '8px' }}>
        <span className="field-label" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <BookIcon size={13} />
          <span>Indexed Briefs ({documents.length})</span>
        </span>

        <ul className="corpus-list" aria-label="Corpus documents">
          {documents.map((doc) => {
            const isActive = selectedDoc?.id === doc.id;
            return (
              <li key={doc.id}>
                <button
                  type="button"
                  className={`corpus-item-btn ${isActive ? 'is-active' : ''}`}
                  onClick={() => onSelectDoc(doc.id)}
                  aria-current={isActive ? 'true' : undefined}
                >
                  <span className="corpus-item-title">{doc.title}</span>
                  <span className="corpus-item-meta">
                    <span>{doc.isCustom ? `Custom (${doc.domain})` : doc.domain}</span>
                    <span>{doc.chunkCount} chunks</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {selectedDoc && (
        <div className="corpus-preview-box" aria-label="Selected document metadata">
          <div className="corpus-preview-header">
            <h3 className="corpus-preview-title">{selectedDoc.title}</h3>
          </div>
          <p className="corpus-preview-summary">{selectedDoc.summary}</p>
          <span className="passage-chunk-id">
            {selectedDoc.author} ({selectedDoc.year})
          </span>
          <button
            type="button"
            className="corpus-query-link"
            onClick={() => onQueryDocument(selectedDoc)}
          >
            Query this brief
          </button>
        </div>
      )}
    </aside>
  );
};
