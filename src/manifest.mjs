/**
 * Manifest schema, stable ID derivation and validation for archived Markdown.
 * Zero-dependency ESM module; types are documented in manifest.d.ts.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';

export const SCHEMA_VERSION = 1;
export const ID_ALGORITHM = 'sha256(normalizedFilename).slice(0,12)';
export const NORMALIZATION_RULES = [
  'strip U+FEFF (BOM)',
  'strip U+E000-U+F8FF (Private Use Area)',
  'strip zero-width and soft-hyphen characters',
  'strip C0/C1 control characters',
  'normalize CRLF/CR to LF',
  'collapse blank runs and trim trailing whitespace',
];
export const UNDATED_BUCKET = 'undated';
export const DIGEST_ALGORITHM = 'sha256';
export const MANIFEST_FINGERPRINT_FIELDS = ['id', 'originalName', 'normalizedName', 'relativePath', 'sha256', 'sizeBytes'];

const BOM = /\uFEFF/g;
const PUA = /[\uE000-\uF8FF]/g;
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF\uE000-\uF8FF]/g;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const ID_PATTERN = /^doc-[0-9a-f]{12}$/;
const SHA_PATTERN = /^[0-9a-f]{64}$/;
const YEAR_PATTERN = /^(19|20)\d{2}$/;
const FORBIDDEN_SEGMENTS = new Set(['.', '..', '']);

/** Normalize a filename so invisible BOM/PUA/control characters cannot split identity. */
export function normalizeFilename(name) {
  if (typeof name !== 'string' || name.length === 0) {
    throw new TypeError('filename must be a non-empty string');
  }
  return name
    .replace(BOM, '')
    .replace(PUA, '')
    .replace(INVISIBLE, '')
    .replace(CONTROL_CHARS, '')
    .trim();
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
  return createHash(DIGEST_ALGORITHM).update(bytes).digest('hex');
}

/** Compute a canonical SHA-256 digest over the ordered manifest document descriptors. */
export function computeManifestDigest(documents) {
  if (!Array.isArray(documents)) {
    throw new TypeError('documents must be an array');
  }
  const canonical = documents.map((doc) => MANIFEST_FINGERPRINT_FIELDS.map((field) => (
    Array.isArray(doc?.[field]) ? doc[field].join(',') : String(doc?.[field] ?? '')
  )).join('|')).join('\n');
  return hashBytes(Buffer.from(canonical, 'utf8'));
}

/** Check that a POSIX relative path is safe to use inside a content root. */
export function isSafeRelativePath(relativePath, maxLength = 512) {
  if (typeof relativePath !== 'string' || relativePath.length === 0 || relativePath.length > maxLength) {
    return false;
  }
  if (relativePath.includes('\0') || relativePath.includes('\\') || path.posix.isAbsolute(relativePath)) {
    return false;
  }
  if (/^[A-Za-z]:/.test(relativePath)) return false;
  return relativePath.split('/').every((segment) => !FORBIDDEN_SEGMENTS.has(segment));
}

/** Build a manifest entry from a source filename and its raw bytes. */
export function createEntry(originalName, bytes) {
  if (typeof originalName !== 'string' || originalName.length === 0) {
    throw new TypeError('originalName must be a non-empty string');
  }
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) {
    throw new TypeError('bytes must be a Buffer or Uint8Array');
  }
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
  if (!isSafeRelativePath(contentRoot)) {
    throw new Error(`unsafe contentRoot: ${contentRoot}`);
  }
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

  const manifest = {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    idAlgorithm: ID_ALGORITHM,
    digestAlgorithm: DIGEST_ALGORITHM,
    normalization: NORMALIZATION_RULES,
    documentCount: documents.length,
    documents,
    maps: {
      originalToPath: Object.fromEntries(documents.map((d) => [d.originalName, d.relativePath])),
      idToOriginal: Object.fromEntries(documents.map((d) => [d.id, d.originalName])),
    },
    integrity: {
      manifestSha256: computeManifestDigest(documents),
      rollback: {
        strategy: 'restore-original-names',
        targetRoot: options.targetRoot ?? '.',
        verifyDigests: true,
        steps: documents.map((doc) => ({
          from: doc.relativePath,
          to: path.posix.join(options.targetRoot ?? '.', doc.originalName),
          sha256: doc.sha256,
        })),
      },
    },
  };
  return manifest;
}

/** Validate manifest structure, uniqueness, hashes, rollback plan and path safety. Returns array of error strings. */
export function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return ['manifest must be an object'];
  }
  if (manifest.schemaVersion !== SCHEMA_VERSION) {
    errors.push(`unsupported schemaVersion: ${String(manifest.schemaVersion)}`);
  }
  if (!Array.isArray(manifest.documents)) {
    return [...errors, 'documents must be an array'];
  }
  if (manifest.documentCount !== manifest.documents.length) {
    errors.push(`documentCount ${manifest.documentCount} != documents.length ${manifest.documents.length}`);
  }
  if (manifest.digestAlgorithm !== undefined && manifest.digestAlgorithm !== DIGEST_ALGORITHM) {
    errors.push(`unsupported digestAlgorithm: ${String(manifest.digestAlgorithm)}`);
  }
  const ids = new Set();
  const names = new Set();
  const paths = new Set();
  const normalizedNames = new Set();

  for (const [index, doc] of manifest.documents.entries()) {
    const prefix = `documents[${index}]`;
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      errors.push(`${prefix} must be an object`);
      continue;
    }
    if (typeof doc.id !== 'string' || !ID_PATTERN.test(doc.id)) {
      errors.push(`${prefix}.id is invalid`);
    } else if (ids.has(doc.id)) {
      errors.push(`${prefix}.id duplicates ${doc.id}`);
    } else {
      ids.add(doc.id);
    }
    if (typeof doc.originalName !== 'string' || doc.originalName.length === 0
        || doc.originalName !== doc.originalName.trim()) {
      errors.push(`${prefix}.originalName must be a non-empty trimmed string`);
    } else if (names.has(doc.originalName)) {
      errors.push(`${prefix}.originalName duplicates ${doc.originalName}`);
    } else {
      names.add(doc.originalName);
      const normalized = normalizeFilename(doc.originalName);
      if (normalizedNames.has(normalized)) {
        errors.push(`${prefix}.originalName collides after normalization: ${normalized}`);
      } else {
        normalizedNames.add(normalized);
      }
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
