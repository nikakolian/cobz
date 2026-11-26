/**
 * Risk lexicon loading and defensive text normalization.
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

export const DEFAULT_LEXICON = Object.freeze({
  version: 1,
  categories: [],
  classification: { maxLabels: 6, maxEvidencePerCategory: 5, maxEvidenceTotal: 24, levels: { high: 8, medium: 4 }, reviewScoreThreshold: 8, reviewCategories: [] },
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
  if (cfg.foldMathematicalAlphanumerics !== false) value = value.replace(MATH_FONT_RE, (ch) => String.fromCodePoint(ch.codePointAt(0) % 0x1d400 + 0x41 > 0x5a && ch.codePointAt(0) >= 0x1d400 && ch.codePointAt(0) <= 0x1d433 ? ch.codePointAt(0) - 0x1d400 + 0x41 : ch.codePointAt(0) >= 0x1d434 && ch.codePointAt(0) <= 0x1d467 ? ch.codePointAt(0) - 0x1d434 + 0x61 : ch.codePointAt(0) >= 0x1d7ce && ch.codePointAt(0) <= 0x1d7ff ? ch.codePointAt(0) - 0x1d7ce + 0x30 : ch.codePointAt(0)));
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

/** Validate the structure of a loaded risk lexicon and return normalized config. */
export function validateLexicon(lexicon) {
  if (!lexicon || typeof lexicon !== 'object' || Array.isArray(lexicon)) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, 'risk lexicon must be an object');
  }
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
    if (!category || typeof category !== 'object') {
      throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `${prefix} must be an object`, { field: prefix });
    }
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
  if (!lexicon.classification || typeof lexicon.classification !== 'object'
    || !Number.isFinite(lexicon.classification.reviewScoreThreshold)) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, 'classification.reviewScoreThreshold is required', {
      field: 'classification',
    });
  }
  if (!lexicon.qualityGate || typeof lexicon.qualityGate !== 'object') {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, 'qualityGate section is required', { field: 'qualityGate' });
  }
  if (!lexicon.review || typeof lexicon.review !== 'object') {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, 'review section is required', { field: 'review' });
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
