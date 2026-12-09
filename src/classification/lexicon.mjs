/**
 * Risk lexicon loading, validation and defensive text normalization.
 * Obfuscation used in archived ads (underlined/mathematical/full-width glyphs,
 * zero-width characters) is neutralized for matching only; stored document text
 * is never modified.
 * Zero-dependency ESM module; types are declared in classification/lexicon.d.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ERROR_CODES, ValidationError } from '../errors/index.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_LEXICON_PATH = path.resolve(SRC_DIR, '../../config/risk-lexicon.json');

const INVISIBLE_RE = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\uE000-\uF8FF\uFFF9-\uFFFB]/g;
const COMBINING_RE = /[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]/g;
const COMBINING_DOT_RE = /\u0332/g;
const WHITESPACE_RE = /[\s\u3000]+/g;
const MATH_LETTER_RE = /[\u{1D400}-\u{1D6A3}]/gu;
const MATH_DIGIT_RE = /[\u{1D7CE}-\u{1D7FF}]/gu;

/** Fold a mathematical alphanumeric letter block (26 uppercase + 26 lowercase) to ASCII. */
function foldMathLetter(ch) {
  const offset = (ch.codePointAt(0) - 0x1D400) % 52;
  return String.fromCharCode(0x41 + (offset < 26 ? offset : offset - 26));
}

/** Fold a mathematical digit block (5 styles of 10 digits) to ASCII. */
function foldMathDigit(ch) {
  return String.fromCharCode(0x30 + ((ch.codePointAt(0) - 0x1D7CE) % 10));
}

export const DEFAULT_LEXICON = Object.freeze({
  version: 1,
  normalization: {},
  categories: [],
  classification: {
    maxLabels: 6,
    maxEvidencePerCategory: 5,
    maxEvidenceTotal: 24,
    levels: { high: 8, medium: 4 },
    reviewScoreThreshold: 8,
    reviewCategories: [],
  },
  qualityGate: {},
  review: { maxItems: 500, priorityRules: {}, defaultPriority: 'P3' },
});

/** Fold obfuscated characters for classification without touching source content. */
export function normalizeText(text, options = {}) {
  if (typeof text !== 'string') {
    throw new TypeError('text must be a string');
  }
  const cfg = options.normalization ?? {};
  let value = text;
  if (cfg.stripInvisible !== false) value = value.replace(INVISIBLE_RE, '');
  if (cfg.stripCombiningMarks !== false) value = value.replace(COMBINING_RE, '');
  if (cfg.foldMathematicalAlphanumerics !== false) {
    value = value.replace(MATH_LETTER_RE, foldMathLetter).replace(MATH_DIGIT_RE, foldMathDigit);
  }
  if (cfg.foldFullWidth !== false || cfg.foldMathematicalAlphanumerics !== false) {
    value = value.normalize('NFKC');
  }
  if (cfg.stripCombiningMarks !== false) value = value.replace(COMBINING_DOT_RE, '');
  if (cfg.lowercase !== false) value = value.toLowerCase();
  if (cfg.collapseWhitespace !== false) value = value.replace(WHITESPACE_RE, ' ').trim();
  return value;
}

/** Compile a safe regex from a configured pattern string, or throw a structured error. */
export function compilePattern(pattern, label = 'pattern') {
  if (typeof pattern !== 'string' || pattern.length === 0) {
    throw new ValidationError(ERROR_CODES.INVALID_ARGUMENT, `${label} must be a non-empty regex string`);
  }
  try {
    return new RegExp(pattern, 'giu');
  } catch (error) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `invalid ${label} "${pattern}": ${error.message}`, {
      field: label,
      cause: error,
    });
  }
}

function assertStringArray(value, field, { allowEmpty = true } = {}) {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)
    || value.some((item) => typeof item !== 'string' || (allowEmpty ? false : item.length === 0))) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `${field} must be an array of strings`, { field });
  }
}

function assertPlainObject(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `${field} must be an object`, { field });
  }
}

/** Validate the structure of a loaded risk lexicon and return normalized config. */
export function validateLexicon(lexicon) {
  assertPlainObject(lexicon, 'risk lexicon');
  if (!Number.isInteger(lexicon.version) || lexicon.version < 1) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, 'risk lexicon version must be a positive integer', {
      field: 'version',
    });
  }
  if (!Array.isArray(lexicon.categories) || lexicon.categories.length === 0) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, 'risk lexicon requires a non-empty categories array', {
      field: 'categories',
    });
  }
  const seenIds = new Set();
  for (const [index, category] of lexicon.categories.entries()) {
    const prefix = `categories[${index}]`;
    assertPlainObject(category, prefix);
    if (typeof category.id !== 'string' || category.id.length === 0 || seenIds.has(category.id)) {
      throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `${prefix}.id must be a unique non-empty string`, {
        field: `${prefix}.id`,
      });
    }
    seenIds.add(category.id);
    if (typeof category.label !== 'string' || category.label.length === 0) {
      throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `${prefix}.label must be a non-empty string`, {
        field: `${prefix}.label`,
      });
    }
    if (!['high', 'medium', 'low', 'info'].includes(category.severity)) {
      throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `${prefix}.severity is invalid`, {
        field: `${prefix}.severity`,
      });
    }
    if (!Number.isFinite(category.weight) || category.weight < 0) {
      throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `${prefix}.weight must be a non-negative number`, {
        field: `${prefix}.weight`,
      });
    }
    assertStringArray(category.keywords, `${prefix}.keywords`);
    assertStringArray(category.patterns, `${prefix}.patterns`);
  }

  if (lexicon.normalization !== undefined) assertPlainObject(lexicon.normalization, 'normalization');
  assertPlainObject(lexicon.classification, 'classification');
  const clf = lexicon.classification;
  if (!Number.isFinite(clf.reviewScoreThreshold) || clf.reviewScoreThreshold < 0) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, 'classification.reviewScoreThreshold must be non-negative', {
      field: 'classification.reviewScoreThreshold',
    });
  }
  if (clf.levels !== undefined) {
    assertPlainObject(clf.levels, 'classification.levels');
    for (const level of ['high', 'medium']) {
      if (clf.levels[level] !== undefined && (!Number.isFinite(clf.levels[level]) || clf.levels[level] < 0)) {
        throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `classification.levels.${level} must be non-negative`, {
          field: `classification.levels.${level}`,
        });
      }
    }
  }
  assertStringArray(clf.reviewCategories, 'classification.reviewCategories');
  for (const key of ['maxLabels', 'maxEvidencePerCategory', 'maxEvidenceTotal']) {
    if (clf[key] !== undefined && (!Number.isInteger(clf[key]) || clf[key] < 1)) {
      throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `classification.${key} must be a positive integer`, {
        field: `classification.${key}`,
      });
    }
  }

  assertPlainObject(lexicon.qualityGate, 'qualityGate');
  for (const [rule, cfg] of Object.entries(lexicon.qualityGate)) {
    assertPlainObject(cfg, `qualityGate.${rule}`);
    for (const key of ['keywords', 'indicators', 'boilerplatePatterns']) {
      if (cfg[key] !== undefined) assertStringArray(cfg[key], `qualityGate.${rule}.${key}`);
    }
    for (const key of ['patterns']) {
      if (cfg[key] !== undefined) assertStringArray(cfg[key], `qualityGate.${rule}.${key}`);
    }
  }

  assertPlainObject(lexicon.review, 'review');
  if (lexicon.review.maxItems !== undefined
    && (!Number.isInteger(lexicon.review.maxItems) || lexicon.review.maxItems < 1)) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, 'review.maxItems must be a positive integer', {
      field: 'review.maxItems',
    });
  }
  for (const priority of ['P1', 'P2']) {
    const rule = lexicon.review.priorityRules?.[priority];
    if (rule === undefined) continue;
    assertPlainObject(rule, `review.priorityRules.${priority}`);
    assertStringArray(rule.codes, `review.priorityRules.${priority}.codes`);
  }
  return lexicon;
}

/** Load and validate config/risk-lexicon.json (or a caller-supplied path). */
export function loadLexicon(lexiconPath = DEFAULT_LEXICON_PATH) {
  if (lexiconPath && typeof lexiconPath === 'object') return validateLexicon(lexiconPath);
  const target = typeof lexiconPath === 'string' ? lexiconPath : DEFAULT_LEXICON_PATH;
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch (error) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `failed to load risk lexicon: ${error.message}`, {
      relativePath: target,
      cause: error,
    });
  }
  return validateLexicon(parsed);
}

/** Return the absolute path of the default lexicon file. */
export function lexiconPath(root) {
  return typeof root === 'string' && root.length > 0
    ? path.resolve(root, 'config/risk-lexicon.json')
    : DEFAULT_LEXICON_PATH;
}
