/**
 * Public entry point for risk classification and quality gate evaluation.
 * Re-exports lexicon loading, rule engine, quality gate and review-queue helpers.
 * Zero-dependency ESM module; types are declared in classification/index.d.ts.
 */
export {
  DEFAULT_LEXICON,
  DEFAULT_LEXICON_PATH,
  compilePattern,
  lexiconPath,
  loadLexicon,
  normalizeText,
  validateLexicon,
} from './lexicon.mjs';
export {
  HIGH_RISK_CATEGORIES,
  RISK_LEVELS,
  classifyDocument,
  classifyText,
  createRuleEngine,
  mergeRiskLevel,
} from './rules.mjs';
export {
  bodyShingles,
  buildSimilarityIndex,
  evaluateDocument,
  evaluateQualityGate,
  extractTitle,
  extractBody,
  findSimilarCandidates,
  fingerprintBody,
  normalizeForComparison,
  shingleJaccard,
} from './quality-gate.mjs';
export {
  assignPriority,
  buildReviewQueue,
  formatReviewMarkdown,
  summarizeReviewQueue,
  writeReviewQueue,
} from './review.mjs';
