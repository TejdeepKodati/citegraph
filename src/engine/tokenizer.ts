const STOPWORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'also', 'am', 'an',
  'and', 'any', 'are', 'as', 'at', 'be', 'because', 'been', 'before', 'being',
  'below', 'between', 'both', 'but', 'by', 'can', 'could', 'did', 'do', 'does',
  'doing', 'down', 'during', 'each', 'few', 'for', 'from', 'further', 'had',
  'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him',
  'himself', 'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself',
  'just', 'me', 'more', 'most', 'my', 'myself', 'no', 'nor', 'not', 'now', 'of',
  'off', 'on', 'once', 'only', 'or', 'other', 'our', 'ours', 'ourselves', 'out',
  'over', 'own', 'same', 'she', 'should', 'so', 'some', 'such', 'than', 'that',
  'the', 'their', 'theirs', 'them', 'themselves', 'then', 'there', 'these',
  'they', 'this', 'those', 'through', 'to', 'too', 'under', 'until', 'up',
  'very', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who',
  'whom', 'why', 'will', 'with', 'would', 'you', 'your', 'yours', 'yourself',
  'yourselves', 'using', 'used', 'via', 'within', 'across', 'per', 'may', 'might'
]);

const SUFFIX_RULES: Array<[RegExp, string, number]> = [
  [/ational$/, 'ate', 4],
  [/tional$/, 'tion', 4],
  [/ization$/, 'ize', 4],
  [/fulness$/, 'ful', 4],
  [/iveness$/, 'ive', 4],
  [/ousness$/, 'ous', 4],
  [/biliti$/, 'ble', 4],
  [/ities$/, 'y', 3],
  [/ences$/, 'ence', 4],
  [/ances$/, 'ance', 4],
  [/ments$/, 'ment', 4],
  [/iness$/, 'y', 3],
  [/ying$/, 'y', 3],
  [/ies$/, 'y', 3],
  [/ied$/, 'y', 3],
  [/ing$/, '', 4],
  [/ers$/, '', 4],
  [/ion$/, '', 4],
  [/ive$/, '', 4],
  [/ize$/, '', 4],
  [/ise$/, '', 4],
  [/ous$/, '', 4],
  [/ment$/, '', 4],
  [/ness$/, '', 4],
  [/able$/, '', 4],
  [/ible$/, '', 4],
  [/ed$/, '', 4],
  [/er$/, '', 4],
  [/es$/, '', 4],
  [/ly$/, '', 4],
  [/s$/, '', 4]
];

/**
 * Deterministic lightweight suffix stemmer tailored for technical terminology.
 * Preserves short protocol/system identifiers (raft, wal, quic, lsm, tls, mvcc).
 */
export function stemToken(raw: string): string {
  const token = raw.toLowerCase().trim();
  if (token.length <= 3 || /^\d+$/.test(token)) {
    return token;
  }

  let current = token;
  for (const [pattern, replacement, minStemLen] of SUFFIX_RULES) {
    if (pattern.test(current)) {
      const candidate = current.replace(pattern, replacement);
      if (candidate.length >= minStemLen) {
        current = candidate;
        break;
      }
    }
  }

  // Collapse doubled trailing consonant after -ing/-ed removal (e.g. "stopping" -> "stopp" -> "stop")
  if (current.length >= 4 && /([bcdfghjklmnpqrstvwxz])\1$/.test(current) && !/(ss|ll|ff|zz)$/.test(current)) {
    current = current.slice(0, -1);
  }

  // Normalize silent trailing 'e' on longer stems so "replicate" and "replication" converge
  if (current.length >= 5 && current.endsWith('e') && !/(ee|ie|oe|ue|ye)$/.test(current)) {
    current = current.slice(0, -1);
  }

  return current;
}

/**
 * Normalize raw text into clean lowercase alphanumeric words (preserving version numbers and hyphen components).
 */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201C\u201D]/g, "'")
    .replace(/[^a-z0-9\s./_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractRawWords(text: string): string[] {
  const normalized = normalizeText(text);
  if (!normalized) return [];

  const matches = normalized.match(/[a-z0-9]+/g);
  return matches ? matches.filter((w) => w.length > 0) : [];
}

export function isStopword(word: string): boolean {
  return STOPWORDS.has(word.toLowerCase());
}

/**
 * Extract normalized, stopword-filtered, stemmed tokens suitable for BM25 and sparse TF-IDF.
 */
export function extractTokens(text: string): string[] {
  const rawWords = extractRawWords(text);
  const tokens: string[] = [];

  for (const word of rawWords) {
    if (word.length === 1 && !/^\d$/.test(word)) continue;
    if (STOPWORDS.has(word)) continue;
    const stemmed = stemToken(word);
    if (stemmed.length > 0 && !STOPWORDS.has(stemmed)) {
      tokens.push(stemmed);
    }
  }

  return tokens;
}

/**
 * Extract adjacent stemmed token bigrams for phrase-level discrimination.
 */
export function extractTokenBigrams(tokens: string[]): string[] {
  const bigrams: string[] = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    bigrams.push(`${tokens[i]}_${tokens[i + 1]}`);
  }
  return bigrams;
}

/**
 * Extract padded character n-grams (default n=3) from content words for subword similarity.
 */
export function extractCharNgrams(text: string, n = 3): string[] {
  const rawWords = extractRawWords(text);
  const ngrams: string[] = [];

  for (const word of rawWords) {
    if (word.length < 2 || STOPWORDS.has(word)) continue;
    const padded = `^${word}$`;
    if (padded.length < n) {
      ngrams.push(padded);
      continue;
    }
    for (let i = 0; i <= padded.length - n; i++) {
      ngrams.push(padded.slice(i, i + n));
    }
  }

  return ngrams;
}

/**
 * Extract clean 2-word and 3-word readable technical phrases for Trie autocomplete.
 */
export function extractPhrases(text: string): string[] {
  const sentences = text.split(/[.!?;:\n]+/);
  const phrases: string[] = [];

  for (const sentence of sentences) {
    const words = extractRawWords(sentence);
    for (let i = 0; i < words.length; i++) {
      const w1 = words[i];
      if (w1.length < 2 || STOPWORDS.has(w1)) continue;

      if (i + 1 < words.length) {
        const w2 = words[i + 1];
        if (w2.length >= 2 && !STOPWORDS.has(w2)) {
          phrases.push(`${w1} ${w2}`);
        }
        if (i + 2 < words.length) {
          const w3 = words[i + 2];
          if (w3.length >= 2 && !STOPWORDS.has(w3) && (!STOPWORDS.has(w2) || w2 === 'of' || w2 === 'and' || w2 === 'in')) {
            phrases.push(`${w1} ${w2} ${w3}`);
          }
        }
      }
    }
  }

  return phrases;
}

/**
 * Extract entities, numeric constants, acronyms, and domain identifiers for grounding verification.
 */
export function extractEntities(text: string): string[] {
  const entities = new Set<string>();
  const rawMatches = text.match(/\b(?:[A-Z0-9][A-Za-z0-9._-]{1,}|[0-9]+(?:\.[0-9]+)?%?)\b/g) ?? [];

  for (const m of rawMatches) {
    const clean = m.toLowerCase().replace(/^[._-]+|[._-]+$/g, '');
    if (clean.length >= 2 && !STOPWORDS.has(clean)) {
      entities.add(stemToken(clean));
    }
  }

  // Also include numeric tokens explicitly
  const nums = text.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  for (const num of nums) {
    entities.add(num);
  }

  return Array.from(entities);
}
