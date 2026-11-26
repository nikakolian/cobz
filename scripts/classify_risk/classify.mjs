#!/usr/bin/env node
/**
 * Run read-only risk classification and quality gate checks over the archived corpus,
 * emitting reports/quality-gate/{classification.json, quality-gate.json, review-queue.json, review-queue.md}.
 *
 * Supports --root <dir>, --dry-run, --output <dir>, --lexicon <path>.
 * Original Markdown documents and front matter are never rewritten.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLexicon } from '../../src/classification/lexicon.mjs';
import { createRuleEngine } from '../../src/classification/rules.mjs';
import { evaluateQualityGate } from '../../src/classification/quality-gate.mjs';
import { buildReviewQueue, writeReviewQueue } from '../../src/classification/review.mjs';
import { loadManifestDocuments } from '../../src/content/loader.mjs';
import { writeJsonFile } from '../../src/utils/fs.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '../..');

export function parseArgs(argv) {
  const options = { root: DEFAULT_ROOT, output: null, lexiconPath: null, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--root' || arg === '--output' || arg === '--lexicon') {
      const value = argv[++i];
      if (!value) throw new Error(`${arg} requires a path`);
      if (arg === '--root') options.root = path.resolve(value);
      else if (arg === '--output') options.output = path.resolve(value);
      else options.lexiconPath = path.resolve(value);
    } else {
      throw new Error(`unknown option: ${arg}`);
    }
  }
  return options;
}

/** Run the full classification + quality gate pipeline in memory. */
export function analyzeCorpus(root, options = {}) {
  const lexicon = loadLexicon(options.lexiconPath ?? path.resolve(root, 'config/risk-lexicon.json'));
  const engine = createRuleEngine(lexicon);
  const loaded = loadManifestDocuments(root);
  const documents = loaded.documents;
  const classifications = documents.map((doc) => engine.classifyDocument(doc));
  const gate = evaluateQualityGate(documents, { lexicon });
  const queue = buildReviewQueue(classifications, gate.results, { lexicon, generatedAt: options.generatedAt });
  return { documents, problems: loaded.problems, classifications, gate, queue, lexicon };
}

/** Write all report artifacts; when dryRun is true, return the payload without writing. */
export function runClassification(options = {}) {
  const root = options.root ?? DEFAULT_ROOT;
  const outputDir = options.output ?? path.join(root, 'reports/quality-gate');
  const { documents, problems, classifications, gate, queue } = analyzeCorpus(root, options);
  const byRiskLevel = { high: 0, medium: 0, low: 0 };
  for (const item of classifications) byRiskLevel[item.risk_level] += 1;
  const classificationReport = {
    schemaVersion: 1,
    generatedAt: queue.generatedAt,
    documentCount: documents.length,
    byRiskLevel,
    loadedProblems: problems,
    classifications,
  };
  const qualityReport = {
    schemaVersion: 1,
    generatedAt: queue.generatedAt,
    ...gate,
    results: gate.results.map(({ id, relative_path, verdict, passed, findings }) => ({
      id, relative_path, verdict, passed, findings,
    })),
  };
  if (!options.dryRun) {
    writeJsonFile(path.join(outputDir, 'classification.json'), classificationReport);
    writeJsonFile(path.join(outputDir, 'quality-gate.json'), qualityReport);
    writeReviewQueue(queue, outputDir);
  }
  return { classificationReport, qualityReport, queue };
}

export function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  const { classificationReport, qualityReport, queue } = runClassification(options);
  console.log(
    `${options.dryRun ? '[dry-run] ' : ''}Risk classification: ${classificationReport.documentCount} documents, `
    + `${queue.totalFlagged} flagged for review; quality gate: ${qualityReport.failed} failed, `
    + `${qualityReport.summary.counts.QG_DUPLICATE_CONTENT ?? 0} duplicate findings.`,
  );
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`classify_risk failed: ${error.message}`);
    process.exitCode = 1;
  }
}
