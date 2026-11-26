/**
 * Structured error codes, typed validation errors and failure report aggregation.
 * Zero-dependency ESM module; types are declared in errors/index.d.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_VALIDATION_CONFIG = path.resolve(SRC_DIR, '../../config/validation.json');

export const ERROR_CODES = Object.freeze({
  FILE_READ: 'E_FILE_READ',
  FILE_TOO_LARGE: 'E_FILE_TOO_LARGE',
  EMPTY_FILE: 'E_EMPTY_FILE',
  INVALID_ENCODING: 'E_INVALID_ENCODING',
  PATH_UNSAFE: 'E_PATH_UNSAFE',
  PATH_ESCAPE: 'E_PATH_ESCAPE',
  UNSUPPORTED_EXTENSION: 'E_UNSUPPORTED_EXTENSION',
  FRONTMATTER_MISSING: 'E_FRONTMATTER_MISSING',
  FRONTMATTER_UNCLOSED: 'E_FRONTMATTER_UNCLOSED',
  FRONTMATTER_SYNTAX: 'E_FRONTMATTER_SYNTAX',
  SCHEMA_INVALID: 'E_SCHEMA_INVALID',
  SCHEMA_LOAD: 'E_SCHEMA_LOAD',
  DUPLICATE_ID: 'E_DUPLICATE_ID',
  DUPLICATE_PATH: 'E_DUPLICATE_PATH',
  ID_MISMATCH: 'E_ID_MISMATCH',
  HASH_MISMATCH: 'E_HASH_MISMATCH',
  MANIFEST_INVALID: 'E_MANIFEST_INVALID',
  BODY_DIRTY: 'E_BODY_DIRTY',
  INVALID_ARGUMENT: 'E_INVALID_ARGUMENT',
});

export const FAIL_FAST = 'fail-fast';
export const CONTINUE_ON_ERROR = 'continue-on-error';
export const EXECUTION_MODES = Object.freeze([FAIL_FAST, CONTINUE_ON_ERROR]);

/** Load validation configuration with defaults for missing optional sections. */
export function loadValidationConfig(configPath = DEFAULT_VALIDATION_CONFIG) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (error) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `failed to load validation config: ${error.message}`, {
      filePath: configPath,
      cause: error,
    });
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.limits || !parsed.errorCodes) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, 'invalid validation config: missing limits/errorCodes', {
      filePath: configPath,
    });
  }
  return parsed;
}

/** Structured error carrying a stable code, contextual location and optional cause. */
export class ValidationError extends Error {
  constructor(code, message, context = {}) {
    super(message);
    this.name = 'ValidationError';
    this.code = Object.values(ERROR_CODES).includes(code) ? code : ERROR_CODES.INVALID_ARGUMENT;
    this.relativePath = typeof context.relativePath === 'string' ? context.relativePath : null;
    this.field = typeof context.field === 'string' ? context.field : null;
    this.details = context.details === undefined ? null : context.details;
    this.cause = context.cause ?? null;
  }

  toIssue() {
    return {
      code: this.code,
      message: this.message,
      ...(this.relativePath === null ? {} : { relativePath: this.relativePath }),
      ...(this.field === null ? {} : { field: this.field }),
      ...(this.details === null ? {} : { details: this.details }),
    };
  }
}

/** Normalize an arbitrary thrown value into a structured issue object. */
export function toIssue(error, fallbackCode = ERROR_CODES.INVALID_ARGUMENT, context = {}) {
  if (error instanceof ValidationError) return error.toIssue();
  const message = error instanceof Error ? error.message : String(error);
  const code = typeof error?.code === 'string' && Object.values(ERROR_CODES).includes(error.code)
    ? error.code
    : fallbackCode;
  return {
    code,
    message,
    ...(context.relativePath ? { relativePath: context.relativePath } : {}),
    ...(context.field ? { field: context.field } : {}),
    ...(error?.cause ? { cause: error.cause instanceof Error ? error.cause.message : String(error.cause) } : {}),
  };
}

/** Validate and normalize an execution mode. */
export function normalizeMode(mode) {
  if (mode === undefined || mode === null) return FAIL_FAST;
  if (!EXECUTION_MODES.includes(mode)) {
    throw new ValidationError(
      ERROR_CODES.INVALID_ARGUMENT,
      `invalid execution mode: ${String(mode)} (expected ${EXECUTION_MODES.join(' or ')})`,
    );
  }
  return mode;
}

/**
 * Incremental collector of structured issues supporting fail-fast and continue-on-error.
 * A "fail-fast" collector records only the first issue and marks `aborted = true`.
 */
export class FailureReport {
  constructor(options = {}) {
    this.mode = normalizeMode(options.mode);
    this.limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 1000;
    this.issues = [];
    this.aborted = false;
    this.truncated = false;
    this.checked = 0;
    this.startedAt = options.startedAt ?? new Date().toISOString();
  }

  /** Record a ValidationError, Error, or plain structured issue; returns the recorded issue or null. */
  add(error, context = {}) {
    if (this.aborted) return null;
    const issue = error && typeof error === 'object' && typeof error.code === 'string' && typeof error.message === 'string'
      ? {
          code: Object.values(ERROR_CODES).includes(error.code) ? error.code : ERROR_CODES.INVALID_ARGUMENT,
          message: error.message,
          ...(error.relativePath ? { relativePath: error.relativePath } : {}),
          ...(error.field ? { field: error.field } : {}),
          ...(error.details !== undefined && error.details !== null ? { details: error.details } : {}),
        }
      : toIssue(error, ERROR_CODES.INVALID_ARGUMENT, context);
    if (context.relativePath && !issue.relativePath) issue.relativePath = context.relativePath;
    if (context.field && !issue.field) issue.field = context.field;
    if (this.issues.length >= this.limit) {
      this.truncated = true;
      if (this.mode === FAIL_FAST) this.aborted = true;
      return null;
    }
    this.issues.push(issue);
    if (this.mode === FAIL_FAST) this.aborted = true;
    return issue;
  }

  /** Run `fn` for an item; in continue-on-error mode catches thrown errors into the report. */
  run(fn, context = {}) {
    if (this.aborted) return null;
    try {
      return fn();
    } catch (error) {
      this.add(error, context);
      return null;
    } finally {
      if (!this.aborted) this.checked += 1;
    }
  }

  /** Throw the first recorded issue as a ValidationError when the report has failures. */
  throwIfFailed() {
    if (this.issues.length === 0) return;
    const first = this.issues[0];
    throw new ValidationError(first.code, first.message, {
      relativePath: first.relativePath,
      field: first.field,
      details: first.details,
    });
  }

  /** Serialize a deterministic, JSON-friendly summary. */
  toJSON() {
    const counts = {};
    for (const issue of this.issues) counts[issue.code] = (counts[issue.code] ?? 0) + 1;
    return {
      mode: this.mode,
      status: this.issues.length === 0 ? 'ok' : (this.aborted ? 'failed-fast' : 'completed-with-errors'),
      checked: this.checked,
      errorCount: this.issues.length,
      counts,
      truncated: this.truncated,
      startedAt: this.startedAt,
      generatedAt: new Date().toISOString(),
      issues: [...this.issues],
    };
  }
}

/** Render a report as human-readable lines suitable for console or report files. */
export function formatReport(report) {
  const summary = report && typeof report.toJSON === 'function' ? report.toJSON() : report;
  const lines = [
    `Validation ${summary.status} (${summary.mode}): ${summary.checked} checked, ${summary.errorCount} error(s)`,
  ];
  for (const issue of summary.issues) {
    const location = issue.relativePath ? `${issue.relativePath}: ` : '';
    lines.push(`  [${issue.code}] ${location}${issue.message}`);
  }
  if (summary.truncated) lines.push(`  ... additional issues omitted (limit ${summary.issues.length})`);
  return lines.join('\n');
}

/** Write a structured report to disk as pretty-printed JSON. */
export function writeReport(report, filePath) {
  const summary = report && typeof report.toJSON === 'function' ? report.toJSON() : report;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  return filePath;
}
