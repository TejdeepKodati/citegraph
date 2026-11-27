import { splitIntoSentences } from './grounding.js';
import { extractTokens } from './tokenizer.js';
import { CorpusDocument, CorpusOverviewDocument, DocumentChunk, IngestRequest, IngestResponse } from './types.js';

export const MAX_DOC_CHARS = 24_000;
export const MIN_DOC_CHARS = 40;
export const MAX_TITLE_CHARS = 140;
export const MAX_DOMAIN_CHARS = 60;

export const BUILTIN_DOCUMENTS: CorpusDocument[] = [
  {
    id: 'doc-raft',
    title: 'Raft Consensus & Leader Election Safety',
    domain: 'Consensus',
    author: 'Distributed Systems Monograph',
    year: 2024,
    summary: 'Term-ordered leader election, Pre-Vote split-vote mitigation, and quorum log commitment guarantees.',
    content: [
      'Raft decomposes consensus into leader election, log replication, and safety across monotonically increasing logical terms. Followers wait for randomized election timeouts between 150ms and 300ms before transitioning to candidate state and broadcasting RequestVote RPCs. To prevent disruptive elections caused by partitioned nodes rejoining with stale logs, production deployments enable the Pre-Vote extension so a node only increments its term if a majority confirms it can win.',
      'Once elected, the leader accepts client writes, appends entries locally, and fans out AppendEntries RPCs carrying prevLogIndex and prevLogTerm checks. The Log Matching Property guarantees that if two logs contain an entry with the same index and term, all preceding entries are identical. A leader commits an entry only after replicating it to a majority quorum of cluster voters.',
      'Leader Completeness ensures that every committed entry appears in the logs of all future leaders by rejecting RequestVote requests from candidates whose last log term or index lags behind the voter. Crucially, a Raft leader never directly marks entries from earlier terms as committed solely by counting replicas; it must commit an entry from its current term first so earlier entries commit indirectly without overwriting committed history.'
    ].join('\n\n')
  },
  {
    id: 'doc-lsm',
    title: 'LSM-Tree Storage & Compaction Strategies',
    domain: 'Storage Engines',
    author: 'Storage Internals Note',
    year: 2024,
    summary: 'MemTable buffering, SSTable flush paths, and Size-Tiered vs Leveled compaction trade-offs.',
    content: [
      'Log-Structured Merge-trees convert random write workloads into sequential disk I/O by buffering incoming mutations in an in-memory skip-list MemTable backed by an append-only log. Once a MemTable reaches its memory threshold, it freezes as immutable and flushes asynchronously to disk as a sorted String Table (SSTable) with sparse index blocks and per-SSTable Bloom filters.',
      'Size-Tiered Compaction Strategy (STCS) merges similarly sized SSTables together once a tier accumulates enough files, achieving low write amplification on heavy ingest pipelines. However, STCS suffers from high temporary space amplification—often requiring up to 50% free disk headroom—and retains deleted tombstones across unmerged tiers, degrading point and range read latency.',
      'Leveled Compaction Strategy (LCS) partitions SSTables into exponentially growing levels separated by a 10x size fanout, keeping key ranges strictly non-overlapping within each level above L0. This bounds read amplification to at most one SSTable check per level and reclaims tombstone space rapidly, at the cost of higher background write amplification when cascading merges rewrite overlapping L+1 files.'
    ].join('\n\n')
  },
  {
    id: 'doc-tls13',
    title: 'TLS 1.3 Handshake & 0-RTT Resumption',
    domain: 'Network Security',
    author: 'Cryptography Engineering Brief',
    year: 2024,
    summary: 'Ephemeral 1-RTT key negotiation, encrypted handshake extensions, and PSK 0-RTT replay defenses.',
    content: [
      'TLS 1.3 eliminates legacy static RSA key transport and weak CBC ciphers, compressing full handshake negotiation into a single network round trip (1-RTT). The client speculatively attaches ephemeral ECDHE key shares inside its initial ClientHello message so the server can immediately derive handshake secrets and reply with ServerHello, encrypted extensions, and its certificate in one flight.',
      'Unlike TLS 1.2, every handshake message after ServerHello is encrypted using ephemeral traffic keys derived through the HKDF-Extract and HKDF-Expand schedule, protecting server certificates and ALPN metadata from passive observers. Mandatory ephemeral key exchange guarantees forward secrecy even if long-term signing keys are compromised later.',
      'For returning clients, TLS 1.3 supports Pre-Shared Key (PSK) 0-RTT resumption by sending encrypted early application data inside the first flight alongside a session ticket. Because 0-RTT data lacks forward secrecy and is vulnerable to network replay attacks by active adversaries, servers must restrict 0-RTT endpoints to strictly idempotent operations or enforce single-use ticket strike registers.'
    ].join('\n\n')
  },
  {
    id: 'doc-consistent-hash',
    title: 'Consistent Hashing & Bounded-Load Routing',
    domain: 'Distributed Routing',
    author: 'Load Balancing Systems Note',
    year: 2023,
    summary: 'Hash ring partition stability, virtual node uniformity, and bounded-load hotspot protection.',
    content: [
      'Naive modulo sharding (hash(key) mod N) remaps nearly every key whenever cluster size changes, triggering cache stampedes and expensive state transfers. Consistent hashing maps both keys and backend servers onto a circular 32-bit or 64-bit hash ring, assigning each key clockwise to the nearest node so adding or removing a server only displaces O(K/N) keys.',
      'Assigning only one point per physical server on the ring produces high key skew across shards. Production caches assign hundreds of virtual nodes (vnodes) per physical host—scaled proportionally to machine weight—reducing standard deviation in shard ownership below 5% and ensuring smooth load redistribution when a host fails.',
      'Even uniform key rings collapse under Zipfian hot keys that overwhelm a single shard. Consistent Hashing with Bounded Loads enforces a per-node capacity ceiling of ceil(c * averageLoad), typically with slack factor c = 1.25. When the primary clockwise node reaches its cap, requests spill deterministically to the next under-loaded ring neighbor, eliminating cascading hotspot overload.'
    ].join('\n\n')
  },
  {
    id: 'doc-circuit-breaker',
    title: 'Adaptive Circuit Breaking & Overload Shedding',
    domain: 'Resilience',
    author: 'Service Mesh Architecture Guide',
    year: 2024,
    summary: 'Three-state circuit breakers, outlier ejection, and Little\'s Law adaptive concurrency limits.',
    content: [
      'A circuit breaker isolates failing downstream dependencies by transitioning across Closed, Open, and Half-Open states. When rolling error rates or timeout ratios cross a configured failure threshold, the breaker trips Open and fails fast locally without consuming caller threads or socket pools, periodically allowing a small probe budget in Half-Open to verify recovery.',
      'In modern service proxies like Envoy, circuit breaking combines passive outlier detection—ejecting endpoints after consecutive 5xx responses—with static resource caps such as max_connections and max_pending_requests. Exceeding pending queue limits triggers immediate local 503 overflow shedding rather than letting queued callers accumulate tail latency.',
      'Static limits still struggle when downstream capacity shifts dynamically. Adaptive concurrency limiters apply Little\'s Law (concurrency = throughput * latency) and Vegas RTT gradient tracking to shrink the inflight request limit whenever p90 queuing delay rises above baseline RTT. Combined with capped exponential backoff and full jitter on retries, systems avoid synchronized retry storms.'
    ].join('\n\n')
  },
  {
    id: 'doc-k8s-scheduler',
    title: 'Kubernetes Pod Scheduling & Bin-Packing',
    domain: 'Orchestration',
    author: 'Cluster Scheduler Reference',
    year: 2024,
    summary: 'Filter-and-score scheduling framework, bin-packing vs spreading plugins, and PDB-safe preemption.',
    content: [
      'The Kubernetes scheduler assigns unscheduled pods through a two-stage cycle inside the Scheduling Framework: Filtering and Scoring. Filtering predicates such as NodeResourcesFit and TaintToleration eliminate infeasible nodes that lack CPU or memory capacity or reject pod taints. Only surviving feasible nodes advance to Scoring plugins that rank candidates on a 0-to-100 scale.',
      'Resource allocation scoring determines cluster density versus fault isolation. The default LeastAllocated strategy spreads pods across nodes to balance spare headroom, whereas MostAllocated performs bin-packing onto already-busy machines so the cluster autoscaler can drain and terminate empty nodes for cost savings. TopologySpreadConstraints enforce strict maxSkew bounds across failure zones.',
      'When no node passes Filtering for a critical PriorityClass pod, the scheduler enters Preemption to evict lower-priority workloads. Preemption simulates victim removal while strictly honoring PodDisruptionBudgets (PDB) and inter-pod anti-affinity constraints so high-availability replicas never dip below minimum operational quorum simultaneously.'
    ].join('\n\n')
  },
  {
    id: 'doc-wal',
    title: 'Write-Ahead Logging & ARIES Crash Recovery',
    domain: 'Database Internals',
    author: 'Transaction Recovery Monograph',
    year: 2023,
    summary: 'Steal/no-force buffer durability, fuzzy checkpoints, and ARIES Analysis-Redo-Undo recovery.',
    content: [
      'Database engines achieve ACID durability without synchronous random page flushes by adopting a steal and no-force buffer pool policy guarded by Write-Ahead Logging (WAL). Every page modification appends a sequential log record stamped with a monotonic Log Sequence Number (LSN) and prevLSN pointer, and the WAL record must fsync before either transaction commit returns or a dirty page is stolen to disk.',
      'ARIES crash recovery opens with the Analysis pass scanning forward from the latest fuzzy checkpoint record. Analysis reconstructs the active Transaction Table and the Dirty Page Table (tracking each dirty page\'s recLSN—the oldest LSN that might not have reached disk), identifying which transactions were in flight when power failed.',
      'Next, the Redo pass repeats history forward from the minimum recLSN in the Dirty Page Table, reapplying even aborted updates whose pageLSN trails the log LSN. Finally, the Undo pass walks backward through uncommitted transactions\' prevLSN chains, writing Compensation Log Records (CLRs) with UndoNextLSN pointers so repeated crashes during recovery never re-undo already reverted work.'
    ].join('\n\n')
  },
  {
    id: 'doc-mvcc',
    title: 'MVCC & Snapshot Isolation Anomalies',
    domain: 'Concurrency Control',
    author: 'Relational Engine Internals',
    year: 2024,
    summary: 'Tuple version chains, First-Committer-Wins, and Serializable Snapshot Isolation write-skew detection.',
    content: [
      'Multi-Version Concurrency Control (MVCC) preserves multiple physical versions of a logical tuple tagged with creator transaction ID (xmin) and deleter/obsoleter ID (xmax). Readers evaluate a visibility snapshot taken at statement or transaction start, reading consistent committed versions without acquiring shared row locks—meaning readers never block writers and writers never block readers.',
      'Under Snapshot Isolation (SI), each transaction operates against a frozen point-in-time snapshot and succeeds on commit only if no concurrent transaction modified any of the same rows after its snapshot began (the First-Committer-Wins rule). This eliminates dirty reads, non-repeatable reads, and classic lost updates while maintaining high read concurrency.',
      'However, standard Snapshot Isolation permits the write skew anomaly: two concurrent transactions read an overlapping invariant—such as ensuring at least one on-call engineer remains active—and update disjoint rows, leaving zero active engineers on commit. Serializable Snapshot Isolation (SSI) eliminates write skew without blocking locks by tracking non-blocking SIREAD predicate locks and aborting dangerous rw-antidependency cycles.'
    ].join('\n\n')
  },
  {
    id: 'doc-kafka',
    title: 'Kafka Log Partitioning & Consumer Rebalancing',
    domain: 'Event Streaming',
    author: 'Streaming Infrastructure Brief',
    year: 2024,
    summary: 'Partitioned commit logs, ISR leader epoch fencing, and incremental cooperative consumer rebalancing.',
    content: [
      'Distributed event logs scale throughput horizontally by splitting topics into independent ordered partitions stored as segmented append-only files. Producers hash message keys (typically using Murmur2) to guarantee strict per-key ordering within a single partition, while brokers stream bytes from OS page cache to network sockets via the zero-copy sendfile syscall without user-space memory copies.',
      'Replication durability relies on the In-Sync Replicas (ISR) set tracked by the partition leader and controller quorum. Producers configuring acks=all wait until every replica in the current ISR persists the batch before acknowledging commit. To prevent stale leaders from truncating or diverging committed offsets after network heals, brokers fence follower fetches using monotonically increasing leader epochs.',
      'Traditional eager consumer group rebalancing revokes all partition assignments across every group member during a rolling deployment, causing multi-second processing stalls. Adopting the CooperativeStickyAssignor performs incremental rebalancing across two protocol rounds: existing healthy consumers keep unaffected partitions running while only migrating partitions are revoked and reassigned.'
    ].join('\n\n')
  },
  {
    id: 'doc-bloom',
    title: 'Bloom Filters & Space-Optimal Set Membership',
    domain: 'Data Structures',
    author: 'Probabilistic Structures Note',
    year: 2023,
    summary: 'Bit-array false-positive bounds, cache-blocked LSM filters, and Cuckoo filter deletion support.',
    content: [
      'A Bloom filter represents a static set of n keys in an m-bit array initialized to zeros using k independent hash functions, guaranteeing zero false negatives whenever a membership query tests all k bit positions. If any bit is zero the key is definitely absent; if all k bits are set, the key is probably present with false positive probability p approximately equal to (1 - exp(-kn/m))^k.',
      'Minimizing false positives for a fixed memory budget requires k = (m/n) * ln(2) hash probes, yielding bit allocation m/n = -ln(p) / (ln 2)^2. Achieving a 1% false positive rate demands roughly 9.6 bits per key with k = 7 probes—consuming orders of magnitude less RAM than storing 64-bit keys or full pointers in an open-addressed hash table.',
      'Standard Bloom filters incur k random CPU cache misses per lookup; high-throughput LSM engines therefore use cache-line-blocked Bloom filters where the first hash selects a single 64-byte cache line and subsequent probes stay inside that block. When workloads also need element deletion, engineers turn to Counting Bloom filters or compact Cuckoo filters storing 8-to-12-bit fingerprints.'
    ].join('\n\n')
  },
  {
    id: 'doc-vector-quant',
    title: 'Vector Quantization & HNSW Graph Indexing',
    domain: 'Vector Search',
    author: 'Neural Retrieval Architecture Note',
    year: 2024,
    summary: 'Hierarchical small-world graph traversal, Product Quantization codebooks, and two-stage ADC rescoring.',
    content: [
      'Hierarchical Navigable Small World (HNSW) indexes organize high-dimensional embeddings into layered proximity graphs where sparse upper layers provide long-range skip edges and the dense bottom layer preserves fine-grained local neighborhoods. Querying descends greedily from the top entry point and widens into a dynamic candidate queue of size efSearch on layer zero, achieving O(log N) approximate nearest neighbor latency.',
      'Storing raw float32 vectors for hundreds of millions of passages quickly exhausts host DRAM. Product Quantization (PQ) compresses memory by 16x to 32x by splitting each D-dimensional embedding into M orthogonal subvectors and quantizing each subvector to its nearest centroid among 256 learned codebook clusters—replacing 4 bytes per dimension with a single 1-byte codebook ID.',
      'At search time, Asymmetric Distance Computation (ADC) keeps the query vector uncompressed and builds an M-by-256 lookup table of subvector distances once per query, evaluating candidate distances via fast table additions. Production vector engines pair coarse Scalar Quantization (int8) or PQ traversal with an oversampled float32 exact rescoring stage to recover over 98% recall@10.'
    ].join('\n\n')
  },
  {
    id: 'doc-quic',
    title: 'HTTP/3 & QUIC Transport Multiplexing',
    domain: 'Network Protocols',
    author: 'Transport Layer Engineering Note',
    year: 2024,
    summary: 'Encrypted UDP transport, stream-level head-of-line elimination, and Connection ID path migration.',
    content: [
      'HTTP/3 replaces TCP+TLS with QUIC, a multiplexed transport built over UDP that integrates TLS 1.3 cryptographic negotiation directly into the transport handshake. By combining transport parameter exchange and cryptographic keys into a single flight, QUIC establishes authenticated connections in 1-RTT (or 0-RTT for resumed hosts) while encrypting packet sequence numbers and acknowledgments against middlebox ossification.',
      'Over HTTP/2, a single dropped TCP segment stalls delivery for every multiplexed HTTP stream sharing that connection—a bottleneck known as transport-level head-of-line blocking. QUIC implements independent per-stream flow control and retransmission buffers over UDP datagrams, ensuring packet loss on stream A never pauses delivery of frames arriving cleanly on stream B.',
      'Unlike TCP connections rigidly bound to a source IP and port 4-tuple, QUIC identifies sessions via opaque Connection IDs carried in short packet headers. When a mobile client switches between Wi-Fi and cellular radios, endpoints validate the new network path via PATH_CHALLENGE frames and migrate active HTTP/3 streams seamlessly without dropping TLS session keys.'
    ].join('\n\n')
  }
];

/**
 * Strip HTML/script blocks, tags, and unsafe control characters while preserving prose readability.
 */
export function sanitizeDocumentInput(raw: string): { sanitized: string; removedCount: number } {
  const beforeLen = raw.length;
  let cleaned = raw
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    // Strip ASCII control characters except tab (\x09), LF (\x0A), and CR (\x0D)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const removedCount = Math.max(0, beforeLen - cleaned.length);
  return { sanitized: cleaned, removedCount };
}

/**
 * Deterministic sentence-aware overlapping chunker.
 * Built-in briefs separated by double newlines naturally yield clean paragraph chunks,
 * while arbitrary pasted notes are segmented into overlapping sentence windows.
 */
export function chunkDocument(doc: CorpusDocument, maxChunkChars = 650): DocumentChunk[] {
  const paragraphs = doc.content
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const chunks: DocumentChunk[] = [];

  if (paragraphs.length >= 2 && paragraphs.every((p) => p.length <= maxChunkChars * 1.4)) {
    paragraphs.forEach((para, idx) => {
      const tokens = extractTokens(`${doc.title} ${para}`);
      chunks.push({
        chunkId: `${doc.id}#c${idx}`,
        docId: doc.id,
        docTitle: doc.title,
        domain: doc.domain,
        chunkIndex: idx,
        text: para,
        tokens,
        tokenCount: tokens.length,
        charCount: para.length
      });
    });
    return chunks;
  }

  const sentences = splitIntoSentences(doc.content);
  if (sentences.length === 0) {
    const tokens = extractTokens(`${doc.title} ${doc.content}`);
    return [
      {
        chunkId: `${doc.id}#c0`,
        docId: doc.id,
        docTitle: doc.title,
        domain: doc.domain,
        chunkIndex: 0,
        text: doc.content,
        tokens,
        tokenCount: tokens.length,
        charCount: doc.content.length
      }
    ];
  }

  let idx = 0;
  let chunkCounter = 0;

  while (idx < sentences.length) {
    let buffer = '';
    let endIdx = idx;

    while (endIdx < sentences.length) {
      const nextSent = sentences[endIdx];
      if (buffer.length > 0 && buffer.length + 1 + nextSent.length > maxChunkChars) {
        break;
      }
      buffer = buffer.length > 0 ? `${buffer} ${nextSent}` : nextSent;
      endIdx += 1;
    }

    const tokens = extractTokens(`${doc.title} ${buffer}`);
    chunks.push({
      chunkId: `${doc.id}#c${chunkCounter}`,
      docId: doc.id,
      docTitle: doc.title,
      domain: doc.domain,
      chunkIndex: chunkCounter,
      text: buffer,
      tokens,
      tokenCount: tokens.length,
      charCount: buffer.length
    });
    chunkCounter += 1;

    if (endIdx >= sentences.length) break;
    // 1-sentence overlap between adjacent sliding chunks when chunk spans >= 2 sentences
    idx = endIdx - idx > 1 ? endIdx - 1 : endIdx;
  }

  return chunks;
}

export function buildDocumentOverview(
  doc: CorpusDocument,
  chunks: DocumentChunk[]
): CorpusOverviewDocument {
  return {
    id: doc.id,
    title: doc.title,
    domain: doc.domain,
    author: doc.author,
    year: doc.year,
    summary: doc.summary,
    chunkCount: chunks.length,
    isCustom: Boolean(doc.isCustom),
    chunks: chunks.map((c) => ({
      chunkId: c.chunkId,
      chunkIndex: c.chunkIndex,
      text: c.text,
      tokenCount: c.tokenCount
    }))
  };
}

function slugifyId(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const hash = Math.abs(
    Array.from(title).reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 7)
  )
    .toString(36)
    .slice(0, 5);
  return `custom-${base || 'note'}-${hash}`;
}

export function validateAndIngestDocument(input: IngestRequest): IngestResponse {
  if (!input || typeof input !== 'object') {
    throw new Error('Request payload must be a JSON object.');
  }

  const rawTitle = typeof input.title === 'string' ? input.title : '';
  const rawDomain = typeof input.domain === 'string' && input.domain.trim() ? input.domain : 'Custom Note';
  const rawAuthor = typeof input.author === 'string' && input.author.trim() ? input.author : 'Local Workspace Note';
  const rawContent = typeof input.content === 'string' ? input.content : '';

  if (rawTitle.length > MAX_TITLE_CHARS * 2 || rawContent.length > MAX_DOC_CHARS * 1.5) {
    throw new Error(`Document exceeds maximum allowed payload cap (${MAX_DOC_CHARS} characters).`);
  }

  const titleCheck = sanitizeDocumentInput(rawTitle);
  const domainCheck = sanitizeDocumentInput(rawDomain);
  const authorCheck = sanitizeDocumentInput(rawAuthor);
  const contentCheck = sanitizeDocumentInput(rawContent);

  const cleanTitle = titleCheck.sanitized.slice(0, MAX_TITLE_CHARS).trim();
  const cleanDomain = domainCheck.sanitized.slice(0, MAX_DOMAIN_CHARS).trim() || 'Custom Note';
  const cleanAuthor = authorCheck.sanitized.slice(0, MAX_DOMAIN_CHARS).trim() || 'Local Workspace Note';
  const cleanContent = contentCheck.sanitized;

  if (cleanTitle.length < 3) {
    throw new Error('Document title must contain at least 3 readable characters.');
  }
  if (cleanContent.length < MIN_DOC_CHARS) {
    throw new Error(`Document body must contain at least ${MIN_DOC_CHARS} readable characters after sanitization.`);
  }
  if (cleanContent.length > MAX_DOC_CHARS) {
    throw new Error(`Document body exceeds the ${MAX_DOC_CHARS}-character ingestion limit.`);
  }

  const firstSentence = splitIntoSentences(cleanContent)[0] ?? cleanContent.slice(0, 140);
  const doc: CorpusDocument = {
    id: slugifyId(`${cleanTitle}:${cleanContent.slice(0, 64)}`),
    title: cleanTitle,
    domain: cleanDomain,
    author: cleanAuthor,
    year: new Date().getFullYear(),
    summary: firstSentence.slice(0, 160),
    content: cleanContent,
    isCustom: true
  };

  const chunks = chunkDocument(doc);
  const overview = buildDocumentOverview(doc, chunks);

  return {
    document: doc,
    chunks,
    overview,
    statsDelta: {
      addedChunks: chunks.length,
      sanitizedCharsRemoved:
        titleCheck.removedCount + domainCheck.removedCount + authorCheck.removedCount + contentCheck.removedCount
    }
  };
}
