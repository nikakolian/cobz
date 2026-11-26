#!/usr/bin/env node
/**
 * One-time migration: move root-level Markdown files into content/<year>/<stable-id>.md
 * and generate content/manifest.json with an exact original-filename mapping.
 *
 * Supports --dry-run, --root <dir>, --rollback, --apply-rollback, --verify.
 * Idempotent: re-running with no pending root Markdown files is a no-op.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ID_ALGORITHM,
  NORMALIZATION_RULES,
  SCHEMA_VERSION,
  createEntry,
  createManifest,
  hashBytes,
  rollbackPlan,
  validateManifest,
} from '../../src/manifest.mjs';
import {
  isFile,
  listMarkdownFiles,
  readBytesFile,
  readJsonFile,
  readTextFile,
  resolveInside,
  writeJsonFile,
  writeTextFile,
} from '../../src/utils/fs.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '../..');
const MANIFEST_REL = path.posix.join('content', 'manifest.json');

export function parseArgs(argv) {
  const options = {
    root: DEFAULT_ROOT,
    dryRun: false,
    rollback: false,
    applyRollback: false,
    verify: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--rollback') options.rollback = true;
    else if (arg === '--apply-rollback') {
      options.rollback = true;
      options.applyRollback = true;
    } else if (arg === '--verify') options.verify = true;
    else if (arg === '--root') {
      const value = argv[++i];
      if (!value) throw new Error('--root requires a directory path');
      options.root = path.resolve(value);
    } else {
      throw new Error(`unknown option: ${arg}`);
    }
  }
  return options;
}

export function readManifest(root) {
  const manifestPath = path.join(root, MANIFEST_REL);
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`manifest not found: ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const errors = validateManifest(manifest);
  if (errors.length > 0) {
    throw new Error(`invalid manifest: ${errors.join('; ')}`);
  }
  return manifest;
}

export function listRootMarkdown(root) {
  if (!fs.existsSync(root)) throw new Error(`root directory not found: ${root}`);
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
}

/** Verify every archived file against its manifest digest and size. */
export function verifyArchive(root, manifest = readManifest(root)) {
  const problems = [];
  for (const doc of manifest.documents) {
    const target = path.join(root, doc.relativePath);
    if (!fs.existsSync(target)) {
      problems.push(`missing: ${doc.relativePath}`);
      continue;
    }
    const bytes = fs.readFileSync(target);
    if (hashBytes(bytes) !== doc.sha256 || bytes.byteLength !== doc.sizeBytes) {
      problems.push(`content mismatch: ${doc.relativePath}`);
    }
  }
  return problems;
}

/**
 * Compute the migration plan for root Markdown files.
 * Returns { manifest, moves, skipped } where moves are { from, to, bytes, entry }.
 */
/**
 * Build a migration plan from root Markdown files plus any existing archive.
 * A manifest entry is kept for an archived document even if its root original is gone,
 * preserving the full original-filename mapping for rollback and incremental runs.
 */
export function buildMigrationPlan(root) {
  const names = listRootMarkdown(root);
  const existingManifestPath = path.join(root, MANIFEST_REL);
  const existing = fs.existsSync(existingManifestPath)
    ? JSON.parse(fs.readFileSync(existingManifestPath, 'utf8'))
    : null;
  if (existing) {
    const errors = validateManifest(existing);
    if (errors.length > 0) throw new Error(`invalid existing manifest: ${errors.join('; ')}`);
  }
  const known = new Map((existing?.documents ?? []).map((doc) => [doc.originalName, doc]));

  const records = new Map();
  const moves = [];
  const skipped = [];

  // First collect archived documents so their manifest entries survive incremental runs.
  if (existing) {
    for (const doc of existing.documents) {
      const archived = path.join(root, doc.relativePath);
      if (!fs.existsSync(archived)) {
        throw new Error(`archived file missing but present in manifest: ${doc.relativePath}`);
      }
      const bytes = fs.readFileSync(archived);
      if (hashBytes(bytes) !== doc.sha256) {
        throw new Error(`archived file checksum mismatch: ${doc.relativePath}`);
      }
      records.set(doc.originalName, bytes);
    }
  }

  for (const name of names) {
    const bytes = fs.readFileSync(path.join(root, name));
    const entry = createEntry(name, bytes);
    const prior = known.get(name);
    if (prior) {
      if (prior.id !== entry.id || prior.relativePath !== entry.relativePath) {
        throw new Error(`conflicting existing manifest entry for "${name}"`);
      }
      const archived = path.join(root, prior.relativePath);
      if (fs.existsSync(archived) && hashBytes(fs.readFileSync(archived)) === prior.sha256) {
        skipped.push(name);
        continue;
      }
      // Root original changed after migration: refresh archive and digest.
      moves.push({ from: name, to: prior.relativePath, bytes, entry: prior });
      records.set(name, bytes);
      continue;
    }
    moves.push({ from: name, to: entry.relativePath, bytes, entry });
    records.set(name, bytes);
  }

  const manifest = records.size > 0
    ? createManifest(
        [...records].map(([name, bytes]) => ({ name, bytes })),
        { generatedAt: existing?.generatedAt ?? new Date().toISOString() },
      )
    : existing;

  const finalById = new Map((manifest?.documents ?? []).map((doc) => [doc.id, doc]));
  for (const move of moves) {
    move.entry = finalById.get(move.entry.id) ?? move.entry;
    move.to = move.entry.relativePath;
  }
  return { manifest, moves, skipped };
}

function ensureUniqueTargets(moves) {
  const seen = new Set();
  for (const move of moves) {
    if (seen.has(move.to)) throw new Error(`collision writing to ${move.to}`);
    seen.add(move.to);
  }
}

export function applyMigration(root, options = {}) {
  const dryRun = options.dryRun ?? false;
  const { manifest, moves, skipped } = buildMigrationPlan(root);
  ensureUniqueTargets(moves);
  if (manifest) {
    const errors = validateManifest(manifest);
    if (errors.length > 0) throw new Error(`invalid manifest: ${errors.join('; ')}`);
  }

  for (const move of moves) {
    const destination = path.join(root, move.to);
    if (!dryRun) {
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      if (fs.existsSync(destination)) {
        const existingBytes = fs.readFileSync(destination);
        if (hashBytes(existingBytes) !== move.entry.sha256) {
          throw new Error(`refusing to overwrite differing archive: ${move.to}`);
        }
      } else {
        fs.writeFileSync(destination, move.bytes);
      }
    }
  }

  if (!dryRun) {
    for (const move of moves) {
      const source = path.join(root, move.from);
      if (fs.existsSync(source)) fs.unlinkSync(source);
    }
    if (manifest) {
      fs.mkdirSync(path.join(root, 'content'), { recursive: true });
      fs.writeFileSync(
        path.join(root, MANIFEST_REL),
        `${JSON.stringify(manifest, null, 2)}\n`,
        'utf8',
      );
    }
  }

  return {
    moved: moves.length,
    skipped: skipped.length,
    documentCount: manifest?.documentCount ?? 0,
    moves: moves.map((m) => ({ from: m.from, to: m.to })),
  };
}

export function applyRollback(root, options = {}) {
  const dryRun = options.dryRun ?? false;
  const manifest = readManifest(root);
  const problems = verifyArchive(root, manifest);
  if (problems.length > 0) {
    throw new Error(`archive verification failed before rollback: ${problems.slice(0, 5).join('; ')}`);
  }
  const operations = rollbackPlan(manifest, '.');
  const rootNames = new Set(listRootMarkdown(root));
  for (const op of operations) {
    if (op.to.includes('/') || op.to.includes('\\')) {
      throw new Error(`unsafe rollback target: ${op.to}`);
    }
    if (rootNames.has(op.to) && op.from !== op.to) {
      throw new Error(`rollback target already exists: ${op.to}`);
    }
  }
  if (!dryRun) {
    for (const op of operations) {
      const target = path.join(root, op.to);
      if (!fs.existsSync(target)) fs.copyFileSync(path.join(root, op.from), target);
    }
    for (const op of operations) {
      const archived = path.join(root, op.from);
      if (fs.existsSync(archived)) fs.unlinkSync(archived);
    }
    fs.rmSync(path.join(root, 'content'), { recursive: true, force: true });
  }
  return { restored: operations.length, operations: operations.map((o) => ({ from: o.from, to: o.to })) };
}

export function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.verify) {
    const problems = verifyArchive(options.root);
    if (problems.length > 0) {
      console.error(`Verification failed (${problems.length} issue(s)):\n${problems.slice(0, 20).join('\n')}`);
      return 1;
    }
    const manifest = readManifest(options.root);
    console.log(`Verified ${manifest.documentCount} archived documents.`);
    return 0;
  }
  if (options.rollback) {
    const result = applyRollback(options.root, { dryRun: options.dryRun });
    console.log(
      `${options.dryRun ? '[dry-run] ' : ''}Rollback: ${result.restored} file(s) would be restored to root.`,
    );
    return 0;
  }
  const result = applyMigration(options.root, { dryRun: options.dryRun });
  console.log(
    `${options.dryRun ? '[dry-run] ' : ''}Migration: ${result.moved} moved, ${result.skipped} skipped, ${result.documentCount} total in manifest.`,
  );
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`migrate_markdown failed: ${error.message}`);
    process.exitCode = 1;
  }
}
