/**
 * Manifest schema, stable ID derivation and validation for archived Markdown.
 * Zero-dependency ESM module; types are documented in manifest.d.ts.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';

export const SCHEMA_VERSION = 1;
export const ID_ALGORITHM = 'sha256(normalizedFilename).slice(0,12)';
export const NORMALIZATION_RULES = ['strip U+FEFF (BOM)', 'strip U+E000-U+F8FF (Private Use Area)'];
export const UNDATED_BUCKET = 'undated';

const BOM = /\uFEFF/g;
const PUA = /[\uE000-\uF8FF]/g;

/** Normalize a filename so invisible BOM/PUA characters cannot split identity. */
export function normalizeFilename(name) {
  if (typeof name !== 'string' || name.length === 0) {
    throw new TypeError('filename must be a non-empty string');
  }
  return name.replace(BOM, '').replace(PUA, '').trim();
}

/** Deterministic, collision-resistant stable ID derived from the normalized filename. */
export function makeStableId(name) {
  const digest = createHash('sha256').update(normalizeFilename(name), 'utf8').digest('hex');
  return `doc-${digest.slice(0, 12)}`;
}

/** Extract a 4-digit year bucket from the leading token of a filename. */
export function extractYear(name) {
  const normalized = normalizeFilename(name);
  const match = /^(19|20)\d{2}(?=$|[^0-9])/.exec(normalized);
  return match ? match[0] : UNDATED_BUCKET;
}

/** Compute SHA-256 hex digest of raw file bytes. */
export function hashBytes(bytes) {
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) {
    throw new TypeError('hashBytes expects Buffer or Uint8Array');
  }
  return createHash('sha256').update(bytes).digest('hex');
}

/** Build a manifest entry from a source filename and its raw bytes. */
export function createEntry(originalName, bytes) {
  const normalizedName = normalizeFilename(originalName);
  if (!normalizedName.toLowerCase().endsWith('.md')) {
    throw new Error(`unsupported file type (expected .md): ${originalName}`);
  }
  const id = makeStableId(normalizedName);
  const year = extractYear(normalizedName);
  const relativePath = path.posix.join('content', year, `${id}.md`);
  return {
    id,
    year,
    originalName,
    normalizedName,
    relativePath,
    sha256: hashBytes(bytes),
    sizeBytes: bytes.byteLength,
  };
}

/**
 * Construct a manifest from a list of { name, bytes } records.
 * Throws on duplicate IDs or duplicate original names so migration is never lossy.
 */
export function createManifest(records, options = {}) {
  if (!Array.isArray(records)) {
    throw new TypeError('records must be an array');
  }
  const contentRoot = options.contentRoot ?? 'content';
  const documents = [];
  const seenIds = new Map();
  const seenNames = new Map();

  for (const record of records) {
    if (!record || typeof record.name !== 'string') {
      throw new TypeError('each record must have a string name');
    }
    const entry = createEntry(record.name, record.bytes);
    if (seenIds.has(entry.id)) {
      throw new Error(`duplicate stable ID (collision) for "${entry.originalName}" and "${seenIds.get(entry.id)}"`);
    }
    if (seenNames.has(entry.normalizedName)) {
      throw new Error(`duplicate normalized filename "${entry.normalizedName}"`);
    }
    seenIds.set(entry.id, entry.originalName);
    seenNames.set(entry.normalizedName, entry.originalName);
    if (contentRoot !== 'content') {
      entry.relativePath = path.posix.join(contentRoot, entry.year, `${entry.id}.md`);
    }
    documents.push(entry);
  }

  documents.sort((a, b) => a.originalName.localeCompare(b.originalName, 'zh-Hans-CN'));

  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    idAlgorithm: ID_ALGORITHM,
    normalization: NORMALIZATION_RULES,
    documentCount: documents.length,
    documents,
    maps: {
      originalToPath: Object.fromEntries(documents.map((d) => [d.originalName, d.relativePath])),
      idToOriginal: Object.fromEntries(documents.map((d) => [d.id, d.originalName])),
    },
  };
}

/** Validate manifest structure, uniqueness and path safety. Returns array of error strings. */
export function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object') return ['manifest must be an object'];
  if (manifest.schemaVersion !== SCHEMA_VERSION) {
    errors.push(`unsupported schemaVersion: ${String(manifest.schemaVersion)}`);
  }
  if (!Array.isArray(manifest.documents)) {
    return [...errors, 'documents must be an array'];
  }
  if (manifest.documentCount !== manifest.documents.length) {
    errors.push(`documentCount ${manifest.documentCount} != documents.length ${manifest.documents.length}`);
  }
  const ids = new Set();
  const names = new Set();
  const paths = new Set();
  for (const [index, doc] of manifest.documents.entries()) {
    const prefix = `documents[${index}]`;
    if (typeof doc.id !== 'string' || !/^doc-[0-9a-f]{12}$/.test(doc.id)) {
      errors.push(`${prefix}.id is invalid`);
    } else if (ids.has(doc.id)) {
      errors.push(`${prefix}.id duplicates ${doc.id}`);
    } else {
      ids.add(doc.id);
    }
    if (typeof doc.originalName !== 'string' || doc.originalName.length === 0) {
      errors.push(`${prefix}.originalName must be a non-empty string`);
    } else if (names.has(doc.originalName)) {
      errors.push(`${prefix}.originalName duplicates ${doc.originalName}`);
    } else {
      names.add(doc.originalName);
    }
    if (typeof doc.relativePath !== 'string' || doc.relativePath.includes('..') || path.isAbsolute(doc.relativePath)) {
      errors.push(`${prefix}.relativePath is unsafe: ${String(doc.relativePath)}`);
    } else if (paths.has(doc.relativePath)) {
      errors.push(`${prefix}.relativePath duplicates ${doc.relativePath}`);
    } else {
      paths.add(doc.relativePath);
    }
    if (typeof doc.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(doc.sha256)) {
      errors.push(`${prefix}.sha256 is invalid`);
    }
    if (!Number.isInteger(doc.sizeBytes) || doc.sizeBytes < 0) {
      errors.push(`${prefix}.sizeBytes is invalid`);
    }
    if (doc.id && doc.originalName && makeStableId(doc.originalName) !== doc.id) {
      errors.push(`${prefix}.id does not match stable ID of originalName`);
    }
  }
  if (manifest.maps) {
    if (Object.keys(manifest.maps.originalToPath ?? {}).length !== manifest.documents.length) {
      errors.push('maps.originalToPath does not cover all documents');
    }
    if (Object.keys(manifest.maps.idToOriginal ?? {}).length !== manifest.documents.length) {
      errors.push('maps.idToOriginal does not cover all documents');
    }
  }
  return errors;
}

export function findById(manifest, id) {
  return manifest.documents.find((doc) => doc.id === id) ?? null;
}

export function findByOriginalName(manifest, originalName) {
  return manifest.documents.find((doc) => doc.originalName === originalName) ?? null;
}

/** Build the ordered list of file operations required to roll back to root filenames. */
export function rollbackPlan(manifest, targetRoot = '.') {
  const errors = validateManifest(manifest);
  if (errors.length > 0) throw new Error(`invalid manifest: ${errors.join('; ')}`);
  return manifest.documents.map((doc) => ({
    from: doc.relativePath,
    to: path.posix.join(targetRoot, doc.originalName),
    sha256: doc.sha256,
  }));
}
