#!/usr/bin/env node
/**
 * Normalize archived Markdown documents:
 * - clean BOM, invisible characters and abnormal whitespace from body text
 * - derive year/column/topic/source/risk metadata from the manifest's normalized filename
 * - prepend schema-valid YAML front matter
 *
 * Supports --dry-run, --root <dir>, --verify, --limit <n> and --file <relativePath>.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cleanMarkdown,
  extractMetadata,
  normalizeDocument,
  parseFrontMatter,
  validateFrontMatter,
} from '../../src/frontmatter.mjs';
import { loadConfig, readDocumentText } from '../../src/content/loader.mjs';
import { isFile, resolveInside, writeTextFile } from '../../src/utils/fs.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '../..');
const MANIFEST_REL = path.posix.join('content', 'manifest.json');

export function parseArgs(argv) {
  const options = {
    root: DEFAULT_ROOT,
    dryRun: false,
    verify: false,
    limit: null,
    file: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--verify') options.verify = true;
    else if (arg === '--limit') {
      const value = argv[++i];
      if (!value || !/^\d+$/.test(value)) throw new Error('--limit requires a non-negative integer');
      options.limit = Number(value);
    } else if (arg === '--file') {
      const value = argv[++i];
      if (!value) throw new Error('--file requires a relative path');
      options.file = value;
    } else if (arg === '--root') {
      const value = argv[++i];
      if (!value) throw new Error('--root requires a directory path');
      options.root = path.resolve(value);
    } else {
      throw new Error(`unknown option: ${arg}`);
    }
  }
  return options;
}

export function readDocumentManifest(root) {
  const manifestPath = resolveInside(root, MANIFEST_REL);
  if (!isFile(manifestPath)) {
    throw new Error(`manifest not found: ${manifestPath}`);
  }
  const manifest = JSON.parse(readDocumentText(root, MANIFEST_REL));
  if (!manifest || !Array.isArray(manifest.documents)) {
    throw new Error('invalid manifest: documents must be an array');
  }
  return manifest;
}

function resolveDocumentPath(root, relativePath) {
  return resolveInside(root, relativePath);
}

/** Build a per-document normalization plan without modifying files. */
export function buildNormalizationPlan(root, options = {}) {
  const manifest = readDocumentManifest(root);
  const config = loadConfig(options);
  const rules = config.rules;
  const schema = config.schema;
  const normalizedAt = options.normalizedAt;
  const docs = options.file
    ? manifest.documents.filter((doc) => doc.relativePath === options.file)
    : manifest.documents;
  if (options.file && docs.length === 0) {
    throw new Error(`document not found in manifest: ${options.file}`);
  }
  const selected = typeof options.limit === 'number' ? docs.slice(0, options.limit) : docs;

  const plan = [];
  const problems = [];
  // Default execution order: only untouched documents need normalization.
  // An explicit --file or --limit targets the corresponding prefix of that worklist.
  const needsWork = typeof options.limit === 'number'
    ? selected
    : selected.filter((doc) => {
      if (typeof options.file === 'string') return doc.relativePath === options.file;
      const target = resolveDocumentPath(root, doc.relativePath);
      if (!isFile(target)) return true;
      const raw = readDocumentText(root, doc.relativePath);
      const { metadata, body } = parseFrontMatter(raw);
      if (!metadata) return true;
      return cleanMarkdown(body) !== body;
    });
  for (const doc of needsWork) {
    const target = resolveDocumentPath(root, doc.relativePath);
    if (!isFile(target)) {
      problems.push(`missing: ${doc.relativePath}`);
      continue;
    }
    const raw = readDocumentText(root, doc.relativePath);
    const { metadata: existing, body } = parseFrontMatter(raw);
    if (existing) {
      const errors = validateFrontMatter(existing, schema);
      if (errors.length > 0) {
        problems.push(`${doc.relativePath}: ${errors.join('; ')}`);
        continue;
      }
      if (existing.source_sha256 !== doc.sha256) {
        problems.push(`${doc.relativePath}: source_sha256 does not match manifest sha256`);
        continue;
      }
      if (cleanMarkdown(body) !== body) {
        problems.push(`${doc.relativePath}: body contains dirt after front matter`);
        continue;
      }
      plan.push({ doc, target, content: raw, metadata: existing, changed: false });
      continue;
    }
    try {
      const result = normalizeDocument(raw, {
        id: doc.id,
        year: doc.year,
        originalName: doc.originalName,
        sourceSha256: doc.sha256,
        normalizedName: doc.normalizedName ?? doc.originalName,
      }, { rules, schema, normalizedAt });
      plan.push({ doc, target, content: result.content, metadata: result.metadata, changed: result.changed });
    } catch (error) {
      problems.push(`${doc.relativePath}: ${error.message}`);
    }
  }
  return { plan, problems, total: needsWork.length };
}

/** Apply (or dry-run) front matter normalization to selected documents. */
export function applyNormalization(root, options = {}) {
  const dryRun = options.dryRun ?? false;
  const { plan, problems, total } = buildNormalizationPlan(root, options);
  let updated = 0;
  let unchanged = 0;
  for (const item of plan) {
    if (!item.changed) {
      unchanged += 1;
      continue;
    }
    if (!dryRun) {
      writeTextFile(item.target, item.content);
    }
    updated += 1;
  }
  return { total, updated, unchanged, problems, documents: plan.map((p) => p.doc.relativePath) };
}

/** Verify every document's front matter against schemas/content.schema.json and body cleanliness. */
export function verifyNormalization(root, options = {}) {
  const schema = loadConfig(options).schema;
  const manifest = readDocumentManifest(root);
  const problems = [];
  let checked = 0;
  for (const doc of manifest.documents) {
    const target = resolveDocumentPath(root, doc.relativePath);
    if (!isFile(target)) {
      problems.push(`missing: ${doc.relativePath}`);
      continue;
    }
    const raw = readDocumentText(root, doc.relativePath);
    const { metadata, body } = parseFrontMatter(raw);
    checked += 1;
    if (!metadata) {
      problems.push(`${doc.relativePath}: front matter missing or malformed`);
      continue;
    }
    problems.push(...validateFrontMatter(metadata, schema).map((e) => `${doc.relativePath}: ${e}`));
    if (metadata.id !== doc.id) problems.push(`${doc.relativePath}: id does not match manifest`);
    if (metadata.source_sha256 !== doc.sha256) problems.push(`${doc.relativePath}: source_sha256 mismatch`);
    if (cleanMarkdown(body) !== body) problems.push(`${doc.relativePath}: body is not clean`);
  }
  return { checked, problems };
}

export function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.verify) {
    const { checked, problems } = verifyNormalization(options.root);
    if (problems.length > 0) {
      console.error(`Verification failed (${problems.length} issue(s)):\n${problems.slice(0, 20).join('\n')}`);
      return 1;
    }
    console.log(`Verified front matter and body cleanliness for ${checked} documents.`);
    return 0;
  }
  const result = applyNormalization(options.root, options);
  if (result.problems.length > 0) {
    console.error(`Normalization issues (${result.problems.length}):\n${result.problems.slice(0, 20).join('\n')}`);
    return 1;
  }
  console.log(
    `${options.dryRun ? '[dry-run] ' : ''}Normalization: ${result.updated} updated, ${result.unchanged} unchanged, ${result.total} scanned.`,
  );
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`normalize_frontmatter failed: ${error.message}`);
    process.exitCode = 1;
  }
}
