import { extractEntities, extractTokenBigrams, extractTokens } from './tokenizer.js';
import { CitationEntry, GroundedSentence, GroundingStatus, ScoredChunk } from './types.js';

export interface SynthesisResult {
  answerSentences: GroundedSentence[];
  citations: CitationEntry[];
  overallGroundingScore: number;
  ungroundedCount: number;
  llmAdapterUsed: boolean;
}

/**
 * Split a passage into well-formed sentences while avoiding false splits on decimal numbers (e.g. "1.3", "0.75").
 */
export function splitIntoSentences(text: string): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];

  const parts = cleaned.split(/(?<!\d)\.(?!\d)\s+|(?<=[!?])\s+/);
  return parts
    .map((s) => s.trim())
    .filter((s) => s.length >= 20)
    .map((s) => (/[.!?]$/.test(s) ? s : `${s}.`));
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union > 0 ? intersection / union : 0;
}

/**
 * Verify a single claim sentence against its cited source chunk(s) using lexical token overlap
 * and technical entity/numeric overlap.
 */
export function verifySentenceAgainstChunks(
  sentenceText: string,
  citedChunks: ScoredChunk[],
  queryTokens: string[] = []
): {
  supportScore: number;
  lexicalOverlap: number;
  entityOverlap: number;
  status: GroundingStatus;
  matchedTerms: string[];
} {
  const sentenceTokens = extractTokens(sentenceText);
  const sentenceEntities = extractEntities(sentenceText);

  const chunkTokenSet = new Set<string>();
  const chunkEntitySet = new Set<string>();

  for (const chunk of citedChunks) {
    for (const t of extractTokens(chunk.text)) {
      chunkTokenSet.add(t);
    }
    for (const e of extractEntities(chunk.text)) {
      chunkEntitySet.add(e);
    }
  }

  const uniqueTokens = Array.from(new Set(sentenceTokens));
  const supportedTokens = uniqueTokens.filter((t) => chunkTokenSet.has(t));
  const lexicalOverlap =
    uniqueTokens.length > 0 ? supportedTokens.length / uniqueTokens.length : 0;

  const uniqueEntities = Array.from(new Set(sentenceEntities));
  const supportedEntities = uniqueEntities.filter((e) => chunkEntitySet.has(e));
  const entityOverlap =
    uniqueEntities.length > 0 ? supportedEntities.length / uniqueEntities.length : lexicalOverlap;

  const supportScore = Number((0.6 * lexicalOverlap + 0.4 * entityOverlap).toFixed(4));

  let status: GroundingStatus = 'ungrounded';
  if (supportScore >= 0.72) {
    status = 'verified';
  } else if (supportScore >= 0.4) {
    status = 'partial';
  }

  const querySet = new Set(queryTokens);
  const matchedTerms = Array.from(
    new Set(uniqueTokens.filter((t) => querySet.has(t) && chunkTokenSet.has(t)))
  );

  return {
    supportScore,
    lexicalOverlap: Number(lexicalOverlap.toFixed(4)),
    entityOverlap: Number(entityOverlap.toFixed(4)),
    status,
    matchedTerms
  };
}

/**
 * Verify an arbitrary list of sentences (e.g., from an external LLM or manual draft)
 * against retrieved chunks and assign citations + grounding status.
 */
export function verifyClaimsAgainstChunks(
  claims: string[],
  chunks: ScoredChunk[],
  queryTokens: string[] = []
): GroundedSentence[] {
  return claims
    .map((text, idx) => {
      const clean = text.trim();
      if (!clean) return null;

      // Find the chunk with highest lexical + entity support for this claim
      let bestIdx = 0;
      let bestCheck = verifySentenceAgainstChunks(clean, chunks.slice(0, 1), queryTokens);

      for (let i = 1; i < chunks.length; i++) {
        const check = verifySentenceAgainstChunks(clean, [chunks[i]], queryTokens);
        if (check.supportScore > bestCheck.supportScore) {
          bestCheck = check;
          bestIdx = i;
        }
      }

      const citedChunk = chunks[bestIdx];
      const hasAnySupport = bestCheck.supportScore >= 0.25 && citedChunk !== undefined;

      return {
        index: idx,
        text: clean,
        citationNumbers: hasAnySupport ? [bestIdx + 1] : [],
        citedChunkIds: hasAnySupport ? [citedChunk.chunkId] : [],
        supportScore: bestCheck.supportScore,
        lexicalOverlap: bestCheck.lexicalOverlap,
        entityOverlap: bestCheck.entityOverlap,
        status: bestCheck.status,
        matchedTerms: bestCheck.matchedTerms
      } satisfies GroundedSentence;
    })
    .filter((item): item is GroundedSentence => item !== null);
}

/**
 * Optional local-only adapter hook for external OpenAI-compatible LLM synthesis.
 * Never required; only activates if both CITEGRAPH_LLM_API_KEY and CITEGRAPH_LLM_ENDPOINT are explicitly provided in env.
 * Any synthesized output is still strictly verified sentence-by-sentence via verifyClaimsAgainstChunks.
 */
async function tryOptionalLLMSynthesis(
  query: string,
  chunks: ScoredChunk[]
): Promise<string[] | null> {
  const apiKey = typeof process !== 'undefined' ? process.env?.CITEGRAPH_LLM_API_KEY : undefined;
  const endpoint = typeof process !== 'undefined' ? process.env?.CITEGRAPH_LLM_ENDPOINT : undefined;
  if (!apiKey || !endpoint || chunks.length === 0) {
    return null;
  }

  try {
    const contextBlock = chunks
      .slice(0, 4)
      .map((c, idx) => `[${idx + 1}] (${c.docTitle}): ${c.text}`)
      .join('\n\n');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: process.env?.CITEGRAPH_LLM_MODEL || 'gpt-4o-mini',
        temperature: 0.1,
        messages: [
          {
            role: 'system',
            content:
              'Answer strictly using the provided numbered sources. Output 3-4 concise technical sentences without inventing facts.'
          },
          {
            role: 'user',
            content: `Question: ${query}\n\nSources:\n${contextBlock}`
          }
        ]
      })
    });
    clearTimeout(timer);

    if (!response.ok) return null;
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = payload.choices?.[0]?.message?.content;
    if (!rawContent) return null;
    const sentences = splitIntoSentences(rawContent).slice(0, 4);
    return sentences.length > 0 ? sentences : null;
  } catch {
    return null;
  }
}

/**
 * Extractive sentence-level grounded synthesis with Maximal Marginal Relevance deduplication,
 * sequential inline citation numbering [1], [2], and per-sentence support verification.
 */
export function synthesizeGroundedAnswer(
  query: string,
  rankedChunks: ScoredChunk[],
  maxSentences = 4
): SynthesisResult {
  const queryTokens = extractTokens(query);
  const queryTokenSet = new Set(queryTokens);
  const queryBigrams = new Set(extractTokenBigrams(queryTokens));

  if (rankedChunks.length === 0) {
    return {
      answerSentences: [],
      citations: [],
      overallGroundingScore: 0,
      ungroundedCount: 0,
      llmAdapterUsed: false
    };
  }

  interface CandidateSentence {
    text: string;
    chunk: ScoredChunk;
    chunkOrder: number;
    sentenceOrder: number;
    tokens: Set<string>;
    score: number;
  }

  const candidates: CandidateSentence[] = [];
  const maxRrf = rankedChunks[0]?.rrfScore || 1;

  for (let cIdx = 0; cIdx < rankedChunks.length; cIdx++) {
    const chunk = rankedChunks[cIdx];
    const sentences = splitIntoSentences(chunk.text);
    const normalizedChunkScore = maxRrf > 0 ? chunk.rrfScore / maxRrf : 0;

    for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
      const sentText = sentences[sIdx];
      const sTokens = extractTokens(sentText);
      const sTokenSet = new Set(sTokens);
      if (sTokenSet.size < 4) continue;

      let termHits = 0;
      for (const qt of queryTokenSet) {
        if (sTokenSet.has(qt)) termHits += 1;
      }

      const sBigrams = new Set(extractTokenBigrams(sTokens));
      let bigramHits = 0;
      for (const bg of queryBigrams) {
        if (sBigrams.has(bg)) bigramHits += 1;
      }

      const queryCoverage = queryTokenSet.size > 0 ? termHits / queryTokenSet.size : 0;
      const lengthBonus = sentText.length >= 65 && sentText.length <= 280 ? 0.12 : 0.04;
      const leadSentenceBonus = sIdx === 0 ? 0.05 : 0;

      const relevanceScore =
        0.52 * queryCoverage +
        0.18 * Math.min(1, bigramHits * 0.5) +
        0.25 * normalizedChunkScore +
        lengthBonus +
        leadSentenceBonus;

      candidates.push({
        text: sentText,
        chunk,
        chunkOrder: cIdx,
        sentenceOrder: sIdx,
        tokens: sTokenSet,
        score: relevanceScore
      });
    }
  }

  // MMR selection to avoid repeating overlapping boundary sentences
  const selected: CandidateSentence[] = [];
  const remaining = [...candidates];

  while (selected.length < maxSentences && remaining.length > 0) {
    let bestIdx = 0;
    let bestMmr = -Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      let maxSim = 0;
      for (const chosen of selected) {
        const sim = jaccardSimilarity(cand.tokens, chosen.tokens);
        if (sim > maxSim) maxSim = sim;
      }
      // Prefer diversity across distinct top chunks while respecting strong single-chunk answers
      const sameChunkPenalty = selected.filter((s) => s.chunk.chunkId === cand.chunk.chunkId).length >= 2 ? 0.14 : 0;
      const mmrScore = 0.78 * cand.score - 0.35 * maxSim - sameChunkPenalty;

      if (mmrScore > bestMmr) {
        bestMmr = mmrScore;
        bestIdx = i;
      }
    }

    const picked = remaining.splice(bestIdx, 1)[0];
    if (picked) {
      selected.push(picked);
    }
  }

  // Preserve logical reading order: primary chunk rank first, then original sentence order within a chunk
  selected.sort((a, b) => {
    if (a.chunkOrder !== b.chunkOrder) return a.chunkOrder - b.chunkOrder;
    return a.sentenceOrder - b.sentenceOrder;
  });

  // Assign sequential citation numbers [1], [2], ... for every unique cited chunk
  const citationMap = new Map<string, number>();
  const citations: CitationEntry[] = [];

  const ensureCitationNumber = (chunk: ScoredChunk): number => {
    const existing = citationMap.get(chunk.chunkId);
    if (existing !== undefined) return existing;
    const num = citations.length + 1;
    citationMap.set(chunk.chunkId, num);
    citations.push({
      number: num,
      chunkId: chunk.chunkId,
      docId: chunk.docId,
      docTitle: chunk.docTitle,
      domain: chunk.domain,
      chunkIndex: chunk.chunkIndex,
      text: chunk.text,
      rrfScore: chunk.rrfScore,
      bm25Score: chunk.bm25Score,
      vectorScore: chunk.vectorScore,
      matchedTerms: chunk.matchedTerms
    });
    return num;
  };

  const answerSentences: GroundedSentence[] = selected.map((cand, idx) => {
    const citationNum = ensureCitationNumber(cand.chunk);
    const verification = verifySentenceAgainstChunks(cand.text, [cand.chunk], queryTokens);
    return {
      index: idx,
      text: cand.text,
      citationNumbers: [citationNum],
      citedChunkIds: [cand.chunk.chunkId],
      supportScore: verification.supportScore,
      lexicalOverlap: verification.lexicalOverlap,
      entityOverlap: verification.entityOverlap,
      status: verification.status,
      matchedTerms: verification.matchedTerms
    };
  });

  // Also include remaining top retrieved chunks in citations list? Keep citations strictly to cited chunks,
  // while results[] holds all top-K retrieved chunks.
  const overallGroundingScore =
    answerSentences.length > 0
      ? Number(
          (
            answerSentences.reduce((sum, s) => sum + s.supportScore, 0) / answerSentences.length
          ).toFixed(4)
        )
      : 0;

  const ungroundedCount = answerSentences.filter((s) => s.status === 'ungrounded').length;

  return {
    answerSentences,
    citations,
    overallGroundingScore,
    ungroundedCount,
    llmAdapterUsed: false
  };
}

/**
 * Async wrapper supporting the optional env-gated LLM adapter hook with automatic grounding verification.
 */
export async function synthesizeGroundedAnswerWithOptionalLLM(
  query: string,
  rankedChunks: ScoredChunk[],
  maxSentences = 4
): Promise<SynthesisResult> {
  const llmClaims = await tryOptionalLLMSynthesis(query, rankedChunks);
  if (!llmClaims) {
    return synthesizeGroundedAnswer(query, rankedChunks, maxSentences);
  }

  const queryTokens = extractTokens(query);
  const verified = verifyClaimsAgainstChunks(llmClaims, rankedChunks, queryTokens);

  const citations: CitationEntry[] = [];
  const chunkNumMap = new Map<string, number>();

  for (const sent of verified) {
    const updatedNums: number[] = [];
    for (const cid of sent.citedChunkIds) {
      const chunk = rankedChunks.find((c) => c.chunkId === cid);
      if (!chunk) continue;
      let num = chunkNumMap.get(cid);
      if (num === undefined) {
        num = citations.length + 1;
        chunkNumMap.set(cid, num);
        citations.push({
          number: num,
          chunkId: chunk.chunkId,
          docId: chunk.docId,
          docTitle: chunk.docTitle,
          domain: chunk.domain,
          chunkIndex: chunk.chunkIndex,
          text: chunk.text,
          rrfScore: chunk.rrfScore,
          bm25Score: chunk.bm25Score,
          vectorScore: chunk.vectorScore,
          matchedTerms: chunk.matchedTerms
        });
      }
      updatedNums.push(num);
    }
    sent.citationNumbers = updatedNums;
  }

  const overallGroundingScore =
    verified.length > 0
      ? Number((verified.reduce((sum, s) => sum + s.supportScore, 0) / verified.length).toFixed(4))
      : 0;
  const ungroundedCount = verified.filter((s) => s.status === 'ungrounded').length;

  return {
    answerSentences: verified,
    citations,
    overallGroundingScore,
    ungroundedCount,
    llmAdapterUsed: true
  };
}
