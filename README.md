# CiteGraph

An editorial archival retrieval desk for inspecting **hybrid BM25 + sparse vector search**, **Reciprocal Rank Fusion (RRF)**, **sentence-level citation grounding**, and **information retrieval (IR) benchmark ablations** over systems-engineering documentation.

Built with TypeScript, React 18, Vite, and Node/Vercel serverless API handlers — zero external paid APIs or vector databases required.

---

## Architecture & Retrieval Pipeline

```
Query ──▶ Prefix Trie Autocomplete (O(L + K log K))
   │
   ├──▶ Inverted Index + Okapi BM25 (k1=1.5, b=0.75) ──▶ Min-Heap Top-K ──┐
   │                                                                        ├──▶ RRF Fusion (k=60, α ∈ [0,1])
   └──▶ Sparse TF-IDF + Char Trigram + Concept Cosine ──▶ Min-Heap Top-K ──┘         │
                                                                                     ▼
                                                Extractive MMR Synthesis + Claim Grounding Verifier
                                                (Sequential [1], [2] citations & low-support audit)
```

### Core Engine Modules (`src/engine/`)

1. **`tokenizer.ts` — Normalization, Morphology & N-Grams**
   - NFKC normalization, stopword filtering tuned to preserve systems identifiers (`wal`, `raft`, `lsm`, `quic`, `mvcc`), deterministic suffix stemming, adjacent token bigrams, padded character trigrams (`^wor`, `ord`, `rd$`), and entity/numeric token extraction.
2. **`trie.ts` — Frequency-Ranked Prefix Trie**
   - Indexes corpus terms and multi-word technical phrases (`2,808` entries on the default corpus).
   - Maintains bounded subtree top-candidate caches (`NODE_CACHE_LIMIT = 24`) plus min-heap subtree fallback and multi-word trailing token completion.
3. **`bm25.ts` — Inverted Index, Okapi BM25 & From-Scratch Min-Heap**
   - Inverted postings map `term -> [{ chunkIdx, tf }]` paired with Robertson–Sparck Jones smoothed IDF weights and Okapi BM25 saturation (`k1 = 1.5`, `b = 0.75`).
   - Top-K selection uses a generic from-scratch binary `MinHeap<T>` (`pushBounded`) rather than sorting all candidate hits.
4. **`vector.ts` — Sparse TF-IDF + Character Trigram Cosine Scorer**
   - Combines sublinear TF-IDF word features, adjacent stemmed bigrams, padded character trigrams, and deterministic systems-domain concept projections into L2-normalized sparse vectors evaluated via inverted feature postings and cosine similarity.
5. **`fusion.ts` — Reciprocal Rank Fusion (RRF)**
   - Blends BM25 and Vector rankings via tunable weight `alpha` (`0.0 = Vector only`, `0.5 = Balanced Hybrid`, `1.0 = BM25 only`) and rank smoothing constant `k = 60`:
     $$\text{RRF}(d) = \frac{\alpha}{60 + r_{\text{BM25}}(d)} + \frac{1 - \alpha}{60 + r_{\text{Vec}}(d)}$$
6. **`grounding.ts` — Sentence-Level Synthesis & Grounding Verifier**
   - Selects 3–4 informative, non-redundant sentences across top-ranked passages using Maximal Marginal Relevance (MMR), assigns sequential citation anchors `[1]`, `[2]`, and computes per-sentence `supportScore = 0.6 * lexicalOverlap + 0.4 * entityOverlap`.
   - Classifies claims into `verified` (`>= 0.72`), `partial` (`0.40–0.71`), or `ungrounded` (`< 0.40`).
   - Includes `synthesizeGroundedAnswerWithOptionalLLM`, an optional env-gated adapter (`CITEGRAPH_LLM_API_KEY`, `CITEGRAPH_LLM_ENDPOINT`) whose output is always re-audited sentence by sentence through `verifyClaimsAgainstChunks`.
7. **`corpus.ts` & `evaluator.ts` — Built-In Systems Corpus, Sanitization & 12-Query Benchmark**
   - **12 engineering briefs (36 overlapping chunks, 824 vocabulary terms)** covering Raft Consensus, LSM-Tree Compaction, TLS 1.3 0-RTT, Consistent Hashing with Bounded Loads, Adaptive Circuit Breaking, Kubernetes Pod Scheduling, Write-Ahead Logging (ARIES), MVCC & Snapshot Isolation, Kafka Partitioning & Cooperative Rebalancing, Bloom Filters, Vector Quantization & HNSW, and HTTP/3 QUIC.
   - Custom document ingestion validates character bounds (`40..24,000` chars), strips `<script>`/`<style>` blocks, HTML tags, and unsafe control characters, chunks deterministically, and persists custom docs statelessly across API calls.

---

## Data Structures & Complexity Analysis

| Component | Data Structure | Time Complexity | Space Complexity |
|---|---|---|---|
| Prefix Autocomplete | Prefix Trie + Node Top-K Cache + Min-Heap | `O(L + K log K)` per prefix query of length `L` | `O(V * L_avg)` |
| Lexical Retrieval | Inverted Postings Index + Binary Min-Heap | `O(\sum_{t \in Q} df(t) + M log K)` | `O(\sum_{d} |d|)` |
| Vector Retrieval | L2-Normalized Sparse Feature Postings + Min-Heap | `O(\sum_{f \in Q} df(f) + M log K)` | `O(|F|)` |
| Rank Fusion | Hash Map Merge + Min-Heap (`k=60`) | `O(C log K)` over `C <= 2 * depth` candidates | `O(C)` |
| Sentence Grounding | MMR Greedy Selection + Set Overlap | `O(S^2 + S * |W_chunk|)` over `S` candidate sentences | `O(S)` |

---

## 12-Query IR Benchmark Ablation (`GET /api/evaluate`)

Measured directly across the 12-query systems-engineering evaluation suite (`Recall@3`, `MRR`, `NDCG@5`, average per-query latency):

| Strategy | Recall@3 | MRR | NDCG@5 | Avg Latency (ms) |
|---|---:|---:|---:|---:|
| **BM25 (`alpha = 1.0`)** | `0.917` | `1.000` | `0.978` | `~0.14–0.18` |
| **Vector (`alpha = 0.0`)** | `0.917` | `1.000` | `0.980` | `~0.40–0.47` |
| **Hybrid RRF (`alpha = 0.5, k = 60`)** | `0.917` | `1.000` | `0.977` | `~0.45–0.58` |

---

## API Reference (`api/*.ts` & `server.ts`)

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/health` | `GET` | Service health check and indexed corpus counts |
| `/api/corpus` | `GET` | Full document list, chunk counts, and inverted-index stats |
| `/api/suggest?q=...&limit=6` | `GET` | Trie prefix autocomplete suggestions |
| `/api/query` | `POST` | Hybrid BM25 + Vector + RRF query, grounded synthesis, and score breakdown (supports stateless `customDocs` payload) |
| `/api/ingest` | `POST` | Validates, sanitizes HTML/scripts/control chars, and chunks a custom engineering note |
| `/api/evaluate?alpha=0.5` | `GET` | Executes the 12-query IR ablation benchmark across BM25, Vector, and Hybrid RRF |

---

## Local Development & Verification

```bash
# 1. Install dependencies
npm install

# 2. Run TypeScript checks and Vitest suite (20 tests across engine + API)
npm run typecheck
npm test

# 3. Start local Node API server (port 3003) and Vite dev server (port 5173)
npm run dev:api
npm run dev

# 4. Production build (outputs dist/ for static hosting + api/*.ts for Vercel serverless)
npm run build
```

### Optional Local LLM Adapter

CiteGraph runs 100% deterministically out of the box with zero external API calls. To test optional external synthesis while retaining strict local claim-level verification, set both environment variables locally (never commit keys):

```bash
CITEGRAPH_LLM_API_KEY=...
CITEGRAPH_LLM_ENDPOINT=https://api.openai.com/v1/chat/completions
CITEGRAPH_LLM_MODEL=gpt-4o-mini
```
