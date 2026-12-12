/**
 * Read-only keyword and regex rule engine for high-risk expression classification.
 * Produces stable risk labels, category evidence, numeric scores and a risk level.
 * Original document text and front matter are never rewritten.
 * Zero-dependency ESM module; types are declared in classification/rules.d.ts.
 */
import { compilePattern, normalizeText, validateLexicon, loadLexicon } from './lexicon.mjs';

export const RISK_LEVELS = Object.freeze(['low', 'medium', 'high']);
export const HIGH_RISK_CATEGORIES = Object.freeze(['return_promise', 'mentor_guidance', 'platform_promotion']);

function compileCategories(lexicon) {
  return lexicon.categories.map((cat) => ({
    ...cat,
    normalizedKeywords: [...new Set(cat.keywords.map((k) => normalizeText(k)))].filter(Boolean),
    compiledPatterns: cat.patterns.map((p, i) => compilePattern(p, `${cat.id}.patterns[${i}]`)),
  }));
}

function uniqueStrings(values) {
  return [...new Set(values.filter((v) => typeof v === 'string' && v.length > 0))];
}

/** Collect deterministic, bounded evidence for one category from normalized text. */
function collectEvidence(text, category, maxEvidence) {
  const found = [];
  const seen = new Set();
  for (const keyword of category.normalizedKeywords) {
    if (found.length >= maxEvidence) break;
    if (text.includes(keyword) && !seen.has(keyword)) {
      seen.add(keyword);
      found.push({ type: 'keyword', value: keyword });
    }
  }
  for (const regex of category.compiledPatterns) {
    if (found.length >= maxEvidence) break;
    regex.lastIndex = 0;
    const match = regex.exec(text);
    if (match) {
      const value = normalizeText(match[0]).slice(0, 60);
      if (value && !seen.has(value)) {
        seen.add(value);
        found.push({ type: 'pattern', value });
      }
    }
  }
  return found;
}

/** Build a reusable compiled rule engine from a lexicon object or config path. */
export function createRuleEngine(lexicon = loadLexicon()) {
  const cfg = validateLexicon(lexicon);
  const categories = compileCategories(cfg);
  const normalization = cfg.normalization ?? {};
  const limits = cfg.classification ?? {};
  const maxLabels = Number.isInteger(limits.maxLabels) && limits.maxLabels > 0 ? limits.maxLabels : 6;
  const maxEvidencePerCategory = Number.isInteger(limits.maxEvidencePerCategory) && limits.maxEvidencePerCategory > 0
    ? limits.maxEvidencePerCategory : 5;
  const maxEvidenceTotal = Number.isInteger(limits.maxEvidenceTotal) && limits.maxEvidenceTotal > 0
    ? limits.maxEvidenceTotal : 24;
  const levels = { high: 8, medium: 4, ...(limits.levels ?? {}) };
  const reviewScoreThreshold = Number.isFinite(limits.reviewScoreThreshold) ? limits.reviewScoreThreshold : 8;
  const reviewCategories = uniqueStrings(limits.reviewCategories ?? HIGH_RISK_CATEGORIES);

  function classifyText(text) {
    if (typeof text !== 'string') throw new TypeError('text must be a string');
    const normalized = normalizeText(text, normalization);
    const matchedCategories = [];
    const labels = [];
    const evidence = [];
    const keywords = [];
    let score = 0;

    for (const category of categories) {
      const hits = collectEvidence(normalized, category, maxEvidencePerCategory);
      if (hits.length === 0) continue;
      const contribution = hits.length * category.weight;
      score += contribution;
      matchedCategories.push({
        id: category.id,
        label: category.label,
        severity: category.severity,
        weight: category.weight,
        hits: hits.length,
        score: contribution,
      });
      labels.push(category.label);
      for (const hit of hits) {
        if (evidence.length >= maxEvidenceTotal) break;
        evidence.push({ category: category.id, ...hit });
        if (hit.type === 'keyword' && !keywords.includes(hit.value)) keywords.push(hit.value);
      }
    }

    const riskLevel = score >= levels.high ? 'high' : score >= levels.medium ? 'medium' : 'low';
    const needsReview = score >= reviewScoreThreshold
      || matchedCategories.some((c) => reviewCategories.includes(c.id) && c.severity === 'high');

    return {
      labels: labels.slice(0, maxLabels),
      categories: matchedCategories,
      evidence,
      keywords,
      score,
      risk_level: riskLevel,
      needs_review: needsReview,
    };
  }

  /** Classify a parsed document (title + body) and merge with front matter risk. */
  function classifyDocument(doc, options = {}) {
    if (!doc || typeof doc !== 'object') throw new TypeError('document must be an object');
    const id = typeof doc.id === 'string' ? doc.id : null;
    const relativePath = typeof doc.relativePath === 'string' ? doc.relativePath
      : (typeof doc.relative_path === 'string' ? doc.relative_path : null);
    if (!id || !relativePath) throw new Error('document requires id and relativePath');
    const title = typeof doc.title === 'string' ? doc.title : '';
    const body = typeof doc.body === 'string' ? doc.body
      : (typeof doc.cleanedBody === 'string' ? doc.cleanedBody : '');
    const parts = [options.includeTitle === false ? '' : title, body].filter(Boolean);
    const result = classifyText(parts.join('\n'));
    const frontMatterLevel = typeof doc.risk_level === 'string' ? doc.risk_level
      : (typeof doc.metadata?.risk_level === 'string' ? doc.metadata.risk_level : null);
    const mergedLevel = mergeRiskLevel(frontMatterLevel, result.risk_level);
    return {
      id,
      relative_path: relativePath,
      title,
      ...result,
      front_matter_risk_level: frontMatterLevel,
      rule_risk_level: result.risk_level,
      risk_level: mergedLevel,
      needs_review: result.needs_review || mergedLevel === 'high',
    };
  }

  return {
    config: cfg,
    categories,
    classifyText,
    classifyDocument,
  };
}

/** Convenience one-shot classification using the default lexicon. */
export function classifyText(text, options = {}) {
  return createRuleEngine(options.lexicon ?? loadLexicon()).classifyText(text);
}

/** Convenience one-shot document classification using the default lexicon. */
export function classifyDocument(doc, options = {}) {
  return createRuleEngine(options.lexicon ?? loadLexicon()).classifyDocument(doc, options);
}

/** Merge rule-engine risk level with existing front matter risk without downgrading. */
export function mergeRiskLevel(frontMatterLevel, ruleLevel) {
  const rank = { low: 0, medium: 1, high: 2 };
  const a = rank[String(frontMatterLevel ?? '').toLowerCase()] ?? 0;
  const b = rank[String(ruleLevel ?? '').toLowerCase()] ?? 0;
  return RISK_LEVELS[a >= b ? a : b];
}
