# CiteGraph Design Specification

## Visual Concept
**Editorial Archival Retrieval Desk**: A warm, tactile research-desk interface built for inspecting document corpora, hybrid BM25 + vector retrieval rankings, sentence-level citation grounding, and IR benchmark ablations. Styled like a contemporary digital research journal and manuscript reader rather than a generic SaaS dashboard.

## Palette (Semantic Roles)
- **Canvas Background (`--bg-canvas`)**: `#FBF9F5` (warm archival vellum)
- **Manuscript Sheet (`--bg-sheet`)**: `#FFFFFF` (crisp reading surface for grounded synthesis & source chunks)
- **Index Margin (`--bg-margin`)**: `#F3EFE6` (soft warm stone for corpus tree & evaluation drawer)
- **Hairline Rule (`--border-stone`)**: `#E2DDD3` (warm editorial borders and horizontal dividers)
- **Primary Ink (`--text-ink`)**: `#1C1917` (deep charcoal espresso, >14:1 contrast)
- **Muted Stone (`--text-muted`)**: `#57534E` (chunk metadata, doc IDs, explanatory notes, >6.5:1)
- **Editorial Primary (`--accent-spruce`)**: `#166534` (deep forest spruce for primary Ask/Evaluate actions, verified citation badges, and active selection; paired with `#FFFFFF` text)
- **Citation Highlight (`--accent-ochre`)**: `#B45309` (warm ochre for matched query terms, RRF rank fusion indicators, and inline citation markers `[1]`)
- **Unsupported / Unverified (`--status-ungrounded`)**: `#B91C1C` (editorial vermilion for ungrounded claim warnings)

## Typography
- **Display & Section Headings**: `Playfair Display` (600, 700) for calm editorial authority on query titles and synthesis headers.
- **Long-Form Reading & Grounded Prose**: `Source Serif 4` (400, 500, 600) with generous `1.65` line-height and `< 74ch` measure for comfortable inspection of retrieved passages and answers.
- **IR Scores, Algorithms & Token Metrics**: `JetBrains Mono` (400, 500) for BM25 scores, cosine similarity, RRF weights, Recall@K, MRR, and NDCG@K figures.
- **Type Scale**: Page heading `26px / 700`, Document heading `18px / 600`, Grounded prose `15.5px / 400`, UI controls `13.5px / 500`, Score/meta `12px / 400`.

## Layout and Navigation Model
- **Asymmetric 3-Pane Split Desk (Desktop >= 1100px)**:
  - **Left Corpus & Index Sidebar (`272px`)**: Document corpus list, chunk count, inverted-index vocabulary stats, and custom document ingestion drawer.
  - **Center Editorial Reading Canvas (flexible, max-width `760px` centered measure)**: Search/question bar with Trie prefix autocomplete suggestions, RRF fusion weight slider (`alpha` between BM25 and dense n-gram vector), grounded answer prose with clickable inline citation chips `[1]`, and side-by-side verified source passages.
  - **Right Retrieval & Evaluation Inspector (`340px`)**: Toggleable mode between `Chunk Scoring` (per-result BM25, vector, and RRF breakdown) and `IR Benchmark Suite` (live Recall@3, MRR, NDCG@5 ablation comparing BM25 vs Vector vs Hybrid RRF).
- **Tablet & Mobile (`< 1100px`)**: Smoothly collapses from 3 columns into a single top editorial header + pill-free underlined mode switcher (`Reader`, `Corpus`, `Scoring & Eval`) so no pane is squeezed or clipped.
- **Footer Credit**: Placed in the bottom-right colophon strip (`made with ♥ by Tejdeep` linking directly to the GitHub repository).

## Why This Fits CiteGraph
Evaluating hybrid search and grounded Q&A is fundamentally a reading and verification task: comparing generated claims against exact source spans and inspecting ranking formulas. An archival stone-and-spruce manuscript layout with serif prose and monospace scoring telemetry makes source provenance effortless to audit.
