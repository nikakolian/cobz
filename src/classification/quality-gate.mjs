/**
 * Read-only quality gate for archived corpus documents.
 * Checks missing source, inducement titles, abnormal near-duplicate bodies,
 * thin content and front matter integrity. Emits findings but never rewrites
 * original document text or factual content.
 * Zero-dependency ESM module; types are declared in classification/quality-gate.d.ts.
 */
import { createHash } from 'node:crypto';
import { compilePattern, normalizeText, validateLexicon, loadLexicon } from './lexicon.mjs';

const MARKUP_RE = /!\[[^\]]*\]\([^)]*\)|\[([^\]]*)\]\([^)]*\)|<[^>]+>|https?:\/\/\S+/giu;
const TOKEN_RE = /[\p{Script=Han}]|[a-z0-9]+/giu;
const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;

/** Extract the body text from a parsed document or raw Markdown string. */
export function extractBody(doc) {
  if (typeof doc === 'string') {
    const match = FRONTMATTER_RE.exec(doc);
    return match ? doc.slice(match[0].length) : doc;
  }
  if (!doc || typeof doc !== 'object') return '';
  if (typeof doc.body === 'string') return doc.body;
  if (typeof doc.cleanedBody === 'string') return doc.cleanedBody;
  if (typeof doc.raw === 'string') return extractBody(doc.raw);
  return '';
}

/** Extract a title from a parsed document or raw Markdown front matter. */
export function extractTitle(doc) {
  if (typeof doc === 'string') {
    const match = /^title:\s*(.+)$/m.exec(doc);
    return match ? match[1].trim().replace(/^"|"$/g, '') : '';
  }
  if (!doc || typeof doc !== 'object') return '';
  const title = doc.title ?? doc.metadata?.title;
  return typeof title === 'string' ? title : '';
}

/** Normalize body text for duplicate comparison, stripping markup and boilerplate stamps. */
export function normalizeForComparison(body, cfg = {}) {
  if (typeof body !== 'string') throw new TypeError('body must be a string');
  let text = body;
  if (cfg.stripMarkup !== false) text = text.replace(MARKUP_RE, ' ');
  text = normalizeText(text, {
    stripInvisible: true,
    stripCombiningMarks: true,
    foldFullWidth: true,
    foldMathematicalAlphanumerics: true,
    lowercase: true,
    collapseWhitespace: true,
  });
  const boilerplate = Array.isArray(cfg.boilerplatePatterns)
    ? cfg.boilerplatePatterns.map((p, i) => compilePattern(p, `boilerplatePatterns[${i}]`))
    : [];
  return text.split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !boilerplate.some((re) => { re.lastIndex = 0; return re.test(line); }))
    .join('\n');
}

/** Compute a SHA-256 fingerprint of the normalized comparison text. */
export function fingerprintBody(body, cfg = {}) {
  return createHash('sha256').update(normalizeForComparison(body, cfg), 'utf8').digest('hex');
}

/** Build a set of character/token n-gram shingles from body text. */
export function bodyShingles(body, size = 5, cfg = {}) {
  if (!Number.isInteger(size) || size < 1) throw new RangeError('shingle size must be a positive integer');
  const normalized = normalizeForComparison(body, cfg).replace(/\s+/g, '');
  const tokens = normalized.match(TOKEN_RE) ?? [];
  const shingles = new Set();
  for (let i = 0; i + size <= tokens.length; i += 1) {
    shingles.add(tokens.slice(i, i + size).join(''));
  }
  return shingles;
}

/** Compute Jaccard similarity between two shingle sets. */
export function shingleJaccard(a, b) {
  if (!(a instanceof Set) || !(b instanceof Set)) throw new TypeError('shingleJaccard expects two Sets');
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of small) if (large.has(item)) intersection += 1;
  return intersection / (a.size + b.size - intersection);
}

function makeFinding(code, severity, message, details = {}) {
  return { code, severity, message, ...details };
}

function compileTitleInducement(cfg) {
  return {
    keywords: (cfg.keywords ?? []).map((k) => normalizeText(k)).filter(Boolean),
    patterns: (cfg.patterns ?? []).map((p, i) => compilePattern(p, `inducementTitle.patterns[${i}]`)),
  };
}

function checkTitle(title, cfg) {
  const findings = [];
  if (!cfg || cfg.enabled === false) return findings;
  const normalized = normalizeText(title);
  if (normalized.length === 0) return findings;
  const maxLength = Number.isInteger(cfg.maxTitleLength) ? cfg.maxTitleLength : 120;
  if (title.length > maxLength) {
    findings.push(makeFinding(cfg.code ?? 'QG_INDUCEMENT_TITLE', cfg.severity ?? 'high',
      `title exceeds ${maxLength} characters`, { field: 'title', evidence: [`length=${title.length}`] }));
  }
  const compiled = compileTitleInducement(cfg);
  const matched = [];
  for (const keyword of compiled.keywords) {
    if (normalized.includes(keyword) && !matched.includes(keyword)) matched.push(keyword);
  }
  for (const regex of compiled.patterns) {
    regex.lastIndex = 0;
    const hit = regex.exec(normalized);
    if (hit) {
      const value = normalizeText(hit[0]).slice(0, 60);
      if (value && !matched.includes(value)) matched.push(value);
    }
  }
  if (matched.length > 0) {
    findings.push(makeFinding(cfg.code ?? 'QG_INDUCEMENT_TITLE', cfg.severity ?? 'high',
      'title contains inducement or return-promise language', { field: 'title', evidence: matched.slice(0, 6) }));
  }
  return findings;
}

/** Build an inverted shingle index for efficient near-duplicate detection. */
export function buildSimilarityIndex(documents, options = {}) {
  const cfg = options.duplicateContent ?? options.qualityGate?.duplicateContent ?? {};
  const size = Number.isInteger(cfg.shingleSize) ? cfg.shingleSize : 5;
  const minBodyChars = Number.isInteger(cfg.minBodyChars) ? cfg.minBodyChars : 120;
  const items = [];
  const byShingle = new Map();
  for (const doc of documents) {
    const id = typeof doc.id === 'string' ? doc.id : null;
    const relativePath = doc?.relativePath ?? doc?.relative_path ?? null;
    if (!id || typeof relativePath !== 'string') {
      throw new Error('duplicate index requires id and relativePath on every document');
    }
    const body = extractBody(doc);
    if (normalizeForComparison(body, cfg).length < minBodyChars) continue;
    const shingles = bodyShingles(body, size, cfg);
    const index = items.length;
    items.push({ id, relativePath, shingles, fingerprint: fingerprintBody(body, cfg) });
    for (const shingle of shingles) {
      let list = byShingle.get(shingle);
      if (!list) {
        list = [];
        byShingle.set(shingle, list);
      }
      list.push(index);
    }
  }
  return { items, byShingle, config: cfg };
}

/** Rank candidate duplicates for a document using the inverted shingle index. */
export function findSimilarCandidates(doc, index, options = {}) {
  if (!index || !index.byShingle) return [];
  const cfg = options.duplicateContent ?? index.config ?? {};
  const size = Number.isInteger(cfg.shingleSize) ? cfg.shingleSize : 5;
  const maxComparisons = Number.isInteger(cfg.maxComparisonsPerDocument) ? cfg.maxComparisonsPerDocument : 400;
  const id = typeof doc?.id === 'string' ? doc.id : null;
  const shingles = bodyShingles(extractBody(doc), size, cfg);
  const counts = new Map();
  for (const shingle of shingles) {
    for (const idx of index.byShingle.get(shingle) ?? []) {
      if (index.items[idx].id === id) continue;
      counts.set(idx, (counts.get(idx) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, maxComparisons)
    .map(([idx]) => index.items[idx]);
}

/**
 * Evaluate a single document against all enabled quality gate rules.
 * Returns { id, relative_path, findings, passed, fingerprint, verdict }.
 */
export function evaluateDocument(doc, options = {}) {
  if (!doc || typeof doc !== 'object') throw new TypeError('document must be an object');
  const id = typeof doc.id === 'string' ? doc.id : null;
  const relativePath = doc.relativePath ?? doc.relative_path ?? null;
  if (!id || typeof relativePath !== 'string') throw new Error('document requires id and relativePath');
  const gate = (options.lexicon ?? loadLexicon()).qualityGate;
  const meta = doc.metadata && typeof doc.metadata === 'object' ? doc.metadata : doc;
  const title = extractTitle(doc);
  const body = extractBody(doc);
  const findings = [];

  const src = gate.missingSource;
  if (src && src.enabled !== false) {
    const indicators = Array.isArray(src.indicators) ? src.indicators : ['', '未知来源', 'N/A', 'null'];
    const sourceValue = typeof meta.source === 'string' ? meta.source.trim() : '';
    if (indicators.includes(sourceValue)) {
      findings.push(makeFinding(src.code ?? 'QG_MISSING_SOURCE', src.severity ?? 'medium',
        'document has no identified source', { field: 'source', evidence: [sourceValue || '(empty)'] }));
    }
  }

  findings.push(...checkTitle(title, gate.inducementTitle));

  const dup = gate.duplicateContent;
  if (dup && dup.enabled !== false) {
    const minBodyChars = Number.isInteger(dup.minBodyChars) ? dup.minBodyChars : 120;
    if (normalizeForComparison(body, dup).length >= minBodyChars) {
      const threshold = Number.isFinite(dup.nearDuplicateThreshold) ? dup.nearDuplicateThreshold : 0.9;
      const minShared = Number.isInteger(dup.minSharedShingles) ? dup.minSharedShingles : 3;
      const size = Number.isInteger(dup.shingleSize) ? dup.shingleSize : 5;
      const own = bodyShingles(body, size, dup);
      const ownFingerprint = fingerprintBody(body, dup);
      for (const candidate of options.similarCandidates ?? []) {
        if (!candidate || candidate.id === id) continue;
        if (candidate.fingerprint && candidate.fingerprint === ownFingerprint) {
          findings.push(makeFinding(dup.code ?? 'QG_DUPLICATE_CONTENT', dup.severity ?? 'high',
            'exact duplicate body after normalization', { duplicate_of: candidate.id, similarity: 1 }));
          break;
        }
        const other = candidate.shingles instanceof Set ? candidate.shingles
          : bodyShingles(extractBody(candidate), size, dup);
        const shared = [...own].filter((s) => other.has(s)).length;
        if (shared < minShared) continue;
        const similarity = shingleJaccard(own, other);
        if (similarity >= threshold) {
          findings.push(makeFinding(dup.code ?? 'QG_DUPLICATE_CONTENT', dup.severity ?? 'high',
            'near-duplicate body content detected', {
              duplicate_of: candidate.id,
              similarity: Math.round(similarity * 1000) / 1000,
            }));
          break;
        }
      }
    }
  }

  const integrity = gate.bodyIntegrity;
  if (integrity && integrity.enabled !== false) {
    const minChars = Number.isInteger(integrity.minBodyChars) ? integrity.minBodyChars : 40;
    const length = body.trim().length;
    if (length < minChars) {
      findings.push(makeFinding(integrity.code ?? 'QG_THIN_CONTENT', integrity.severity ?? 'medium',
        `body shorter than ${minChars} characters`, { field: 'body', evidence: [`length=${length}`] }));
    }
  }

  const fm = gate.frontMatterIntegrity;
  if (fm && fm.enabled !== false && doc.errors && doc.errors.length > 0) {
    findings.push(makeFinding(fm.code ?? 'QG_FRONTMATTER_INVALID', fm.severity ?? 'high',
      'front matter validation failed', { field: 'front_matter', evidence: doc.errors.slice(0, 5) }));
  }

  const severe = findings.some((f) => f.severity === 'high');
  return {
    id,
    relative_path: relativePath,
    findings,
    passed: findings.length === 0,
    verdict: severe ? 'reject' : (findings.length > 0 ? 'review' : 'pass'),
    fingerprint: fingerprintBody(body, gate.duplicateContent ?? {}),
  };
}

/**
 * Run the quality gate across all documents, including global near-duplicate detection.
 * Returns { checked, passed, failed, findings, results, summary }.
 */
export function evaluateQualityGate(documents, options = {}) {
  if (!Array.isArray(documents)) throw new TypeError('documents must be an array');
  const lexicon = options.lexicon ?? loadLexicon();
  const cfg = validateLexicon(lexicon).qualityGate;
  const dup = cfg.duplicateContent ?? {};
  const index = buildSimilarityIndex(documents, { duplicateContent: dup });
  const maxComparisons = Number.isInteger(dup.maxComparisonsPerDocument) ? dup.maxComparisonsPerDocument : 400;
  const byShingle = index.byShingle;
  const items = index.items;

  const results = [];
  for (const doc of documents) {
    const candidates = [];
    if (dup.enabled !== false) {
      const body = extractBody(doc);
      const shingles = bodyShingles(body, dup.shingleSize ?? 5, dup);
      const counts = new Map();
      for (const shingle of shingles) {
        for (const idx of byShingle.get(shingle) ?? []) {
          counts.set(idx, (counts.get(idx) ?? 0) + 1);
        }
      }
      const ranked = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, maxComparisons)
        .map(([idx]) => items[idx]);
      candidates.push(...ranked);
    }
    results.push(evaluateDocument(doc, { ...options, lexicon, similarCandidates: candidates }));
  }

  const findings = results.flatMap((r) => r.findings.map((f) => ({ id: r.id, relative_path: r.relative_path, ...f })));
  const counts = {};
  for (const finding of findings) counts[finding.code] = (counts[finding.code] ?? 0) + 1;
  return {
    checked: results.length,
    passed: results.filter((r) => r.passed).length,
    failed: results.filter((r) => !r.passed).length,
    findings,
    results,
    summary: { counts, verdicts: {
      pass: results.filter((r) => r.verdict === 'pass').length,
      review: results.filter((r) => r.verdict === 'review').length,
      reject: results.filter((r) => r.verdict === 'reject').length,
    } },
  };
}
