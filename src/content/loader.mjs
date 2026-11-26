/**
 * Reusable loading and parsing of archived Markdown documents.
 * Consolidates the file-reading logic previously duplicated across migration scripts.
 * Zero-dependency ESM module; types are declared in content/loader.d.ts.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  isFile,
  listMarkdownFiles,
  readBytesFile,
  readJsonFile,
  readTextFile,
  resolveInside,
} from '../utils/fs.mjs';
import { cleanMarkdown, loadRules, loadSchema, parseFrontMatter, validateFrontMatter } from '../frontmatter.mjs';
import { hashBytes, validateManifest } from '../manifest.mjs';

export const CATALOG_VERSION = 1;
export const CONTENT_EXTENSION = '.md';

/** Load and validate content/manifest.json inside `root`. */
export function loadManifest(root, relativePath = 'content/manifest.json') {
  const target = resolveInside(root, relativePath);
  if (!isFile(target)) throw new Error(`manifest not found: ${target}`);
  const manifest = readJsonFile(target);
  const errors = validateManifest(manifest);
  if (errors.length > 0) throw new Error(`invalid manifest: ${errors.join('; ')}`);
  return manifest;
}

/**
 * Parse one Markdown document into structured parts.
 * Returns { id, relativePath, metadata, body, title, cleanedBody, raw, sha256, sizeBytes, dirty }.
 */
export function parseDocument(raw, relativePath, options = {}) {
  if (typeof raw !== 'string') throw new TypeError('raw must be a string');
  if (typeof relativePath !== 'string' || relativePath.length === 0) {
    throw new TypeError('relativePath must be a non-empty string');
  }
  const schema = options.schema ?? loadSchema();
  const { metadata, body } = parseFrontMatter(raw);
  const cleanedBody = cleanMarkdown(body);
  const errors = metadata ? validateFrontMatter(metadata, schema) : ['front matter missing or malformed'];
  const stem = path.posix.basename(relativePath).replace(/\.md$/i, '');
  return {
    id: options.id ?? (metadata && typeof metadata.id === 'string' ? metadata.id : null),
    relativePath,
    metadata,
    errors,
    body,
    cleanedBody,
    title: metadata && typeof metadata.title === 'string' && metadata.title.length > 0
      ? metadata.title
      : stem,
    raw,
    sha256: createHash('sha256').update(Buffer.from(raw, 'utf8')).digest('hex'),
    sizeBytes: Buffer.byteLength(raw, 'utf8'),
    dirty: cleanedBody !== body,
  };
}

/** Load and parse a single Markdown file from `root` using a POSIX-relative path. */
export function loadDocument(root, relativePath, options = {}) {
  const target = resolveInside(root, relativePath);
  if (!isFile(target)) throw new Error(`document not found: ${relativePath}`);
  const bytes = readBytesFile(target);
  const raw = bytes.toString('utf8');
  const parsed = parseDocument(raw, relativePath.replace(/\\/g, '/'), options);
  return {
    ...parsed,
    absolutePath: target,
    sourceSha256: hashBytes(bytes),
    sha256: hashBytes(bytes),
    sizeBytes: bytes.byteLength,
  };
}

/**
 * Discover and parse all Markdown documents under a directory.
 * Returns { documents, problems, scanned } where each problem is `${relativePath}: ${message}`.
 * Parsing errors are collected instead of aborting the batch so callers can report them.
 */
export function loadDocuments(dir, options = {}) {
  const files = listMarkdownFiles(dir, { recursive: options.recursive ?? true });
  const schema = options.schema ?? loadSchema();
  const documents = [];
  const problems = [];
  for (const relativePath of files) {
    try {
      const doc = loadDocument(dir, relativePath, { schema });
      documents.push(doc);
      if (doc.errors.length > 0) problems.push(`${relativePath}: ${doc.errors.join('; ')}`);
      if (doc.dirty) problems.push(`${relativePath}: body is not clean`);
    } catch (error) {
      problems.push(`${relativePath}: ${error.message}`);
    }
  }
  return { documents, problems, scanned: files.length };
}

/**
 * Load documents referenced by a validated manifest, checking IDs and digests.
 * Returns { documents, problems, total } where `total` is the number of manifest entries.
 */
export function loadManifestDocuments(root, manifest = loadManifest(root), options = {}) {
  const schema = options.schema ?? loadSchema();
  const documents = [];
  const problems = [];
  for (const entry of manifest.documents) {
    try {
      const doc = loadDocument(root, entry.relativePath, { schema, id: entry.id });
      if (doc.id !== entry.id) problems.push(`${entry.relativePath}: id does not match manifest`);
      if (doc.metadata && doc.metadata.source_sha256 !== entry.sha256) {
        problems.push(`${entry.relativePath}: source_sha256 does not match manifest`);
      }
      documents.push({ ...doc, entry });
    } catch (error) {
      problems.push(`${entry.relativePath}: ${error.message}`);
    }
  }
  return { documents, problems, total: manifest.documents.length };
}

/** Load rules and schema together for callers that need both. */
export function loadConfig(options = {}) {
  return {
    rules: options.rules ?? loadRules(options.rulesPath),
    schema: options.schema ?? loadSchema(options.schemaPath),
  };
}

/** Read raw UTF-8 text of a manifest-listed document (used by scripts before normalization). */
export function readDocumentText(root, relativePath) {
  const target = resolveInside(root, relativePath);
  if (!isFile(target)) throw new Error(`document not found: ${relativePath}`);
  return readTextFile(target);
}
