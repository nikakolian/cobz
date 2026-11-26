/**
 * Pipeline summary and machine-readable JSON report generation.
 *
 * Summaries are deterministic (sorted keys, fixed field order) and suitable for
 * both human-readable terminal output and automated consumption.
 *
 * Zero-dependency ESM module; types are declared in pipeline/report.d.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ERROR_CODES, ValidationError } from '../errors/index.mjs';

export const PIPELINE_REPORT_SCHEMA_VERSION = 1;
export const DEFAULT_REPORT_RELATIVE_PATH = 'reports/pipeline/summary.json';

/** Build a JSON-serializable summary from pipeline step results. */
export function buildSummary(results, options = {}) {
  if (!Array.isArray(results)) throw new TypeError('results must be an array');
  const steps = results.map((result) => ({
    name: result.name,
    status: result.status,
    ...(typeof result.durationMs === 'number' ? { durationMs: result.durationMs } : {}),
    ...(result.details && typeof result.details === 'object' ? { details: result.details } : {}),
  }));
  const counts = {};
  for (const step of steps) counts[step.name] = (counts[step.name] ?? 0) + 1;
  const errorCount = steps.filter((step) => step.status === 'error').length;
  const skippedCount = steps.filter((step) => step.status === 'skipped').length;
  return {
    schemaVersion: PIPELINE_REPORT_SCHEMA_VERSION,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    root: options.root ?? null,
    mode: options.mode ?? 'full',
    incremental: options.incremental === true,
    dryRun: options.dryRun === true,
    status: errorCount > 0 ? 'failed' : 'ok',
    totals: {
      steps: steps.length,
      ok: steps.filter((step) => step.status === 'ok').length,
      skipped: skippedCount,
      changed: steps.filter((step) => step.status === 'changed').length,
      error: errorCount,
      byStep: counts,
    },
    steps,
    ...(options.problems && options.problems.length > 0 ? { problems: [...options.problems] } : {}),
  };
}

/** Format a compact, human-readable summary for stdout/stderr. */
export function formatSummary(summary) {
  const lines = [
    `Pipeline ${summary.status} (${summary.mode}${summary.incremental ? ', incremental' : ''}${summary.dryRun ? ', dry-run' : ''}): `
      + `${summary.totals.steps} step(s), ${summary.totals.changed} changed, `
      + `${summary.totals.skipped} skipped, ${summary.totals.error} error(s)`,
  ];
  for (const step of summary.steps) {
    lines.push(`  - ${step.name}: ${step.status}${step.durationMs !== undefined ? ` (${step.durationMs}ms)` : ''}`);
  }
  for (const problem of summary.problems ?? []) lines.push(`  ! ${problem}`);
  return lines.join('\n');
}

/** Write the machine-readable JSON summary to disk. */
export function writeSummary(filePath, summary) {
  if (typeof filePath !== 'string' || filePath.length === 0) {
    throw new ValidationError(ERROR_CODES.INVALID_ARGUMENT, 'report path must be a non-empty string');
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  return filePath;
}

/** Parse a JSON report file with contextual error reporting. */
export function readSummary(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `failed to read summary ${filePath}: ${error.message}`, {
      relativePath: filePath,
      cause: error,
    });
  }
}
