/**
 * Content-hash based incremental cache ("manifest") for pipeline runs.
 *
 * The cache stores a SHA-256 digest of every relevant source input: the archived
 * document bytes, the pipeline-relevant front matter, and the configuration
 * files that affect derived outputs. Unchanged files are skipped on subsequent
 * runs; stale entries for removed documents are pruned automatically.
 *
 * Zero-dependency ESM module; types are declared in pipeline/cache.d.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ERROR_CODES, ValidationError } from '../errors/index.mjs';
import { hashBytes } from '../manifest.mjs';

export const PIPELINE_CACHE_VERSION = 1;
export const DEFAULT_CACHE_RELATIVE_PATH = 'reports/pipeline/manifest.json';
export const CACHE_CONFIG_FILES = Object.freeze([
  'config/content-rules.json',
  'config/risk-lexicon.json',
  'config/validation.json',
  'schemas/content.schema.json',
]);

/** Compute a stable SHA-256 hex digest of an arbitrary UTF-8 string. */
export function hashText(text) {
  if (typeof text !== 'string') throw new TypeError('hashText expects a string');
  return hashBytes(Buffer.from(text, 'utf8'));
}

/**
 * Compute the digest of configuration files that influence pipeline outputs.
 * Missing optional files are ignored so minimal test workspaces remain usable.
 */
export function hashConfigFiles(root, relativeFiles = CACHE_CONFIG_FILES) {
  const entries = {};
  for (const rel of relativeFiles) {
    const target = path.join(root, rel);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) continue;
    entries[rel] = hashBytes(fs.readFileSync(target));
  }
  return hashText(JSON.stringify(entries));
}

/** Build the cache record for one document from its current bytes and front matter. */
export function buildDocumentRecord(relativePath, bytes, metadata = null) {
  return {
    relativePath,
    sha256: hashBytes(bytes),
    sizeBytes: bytes.byteLength,
    metadataHash: hashText(JSON.stringify(metadata ?? null)),
  };
}

/** Determine whether a cached document record still matches the current state. */
export function isRecordCurrent(record, current) {
  return Boolean(record)
    && record.sha256 === current.sha256
    && record.sizeBytes === current.sizeBytes
    && record.metadataHash === current.metadataHash;
}

/** Validate a loaded cache object; returns an array of error strings. */
export function validateCache(cache) {
  const errors = [];
  if (!cache || typeof cache !== 'object' || Array.isArray(cache)) {
    return ['cache must be an object'];
  }
  if (cache.schemaVersion !== PIPELINE_CACHE_VERSION) {
    errors.push(`unsupported cache schemaVersion: ${String(cache.schemaVersion)}`);
  }
  if (!cache.documents || typeof cache.documents !== 'object' || Array.isArray(cache.documents)) {
    errors.push('cache.documents must be an object');
  } else {
    for (const [key, record] of Object.entries(cache.documents)) {
      if (!record || typeof record !== 'object') {
        errors.push(`cache.documents[${key}] must be an object`);
        continue;
      }
      if (typeof record.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(record.sha256)) {
        errors.push(`cache.documents[${key}].sha256 is invalid`);
      }
      if (!Number.isInteger(record.sizeBytes) || record.sizeBytes < 0) {
        errors.push(`cache.documents[${key}].sizeBytes is invalid`);
      }
      if (typeof record.metadataHash !== 'string' || !/^[0-9a-f]{64}$/.test(record.metadataHash)) {
        errors.push(`cache.documents[${key}].metadataHash is invalid`);
      }
    }
  }
  if (typeof cache.configHash !== 'string' || !/^[0-9a-f]{64}$/.test(cache.configHash)) {
    errors.push('cache.configHash is invalid');
  }
  return errors;
}

/**
 * Load an existing pipeline cache. An invalid cache is a hard error unless
 * `ignoreCorrupt` is set, in which case an empty cache is returned.
 */
export function loadCache(filePath, options = {}) {
  if (!fs.existsSync(filePath)) return createEmptyCache();
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    if (options.ignoreCorrupt) return createEmptyCache();
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `invalid pipeline cache JSON: ${error.message}`, {
      relativePath: filePath,
      cause: error,
    });
  }
  const errors = validateCache(parsed);
  if (errors.length > 0) {
    if (options.ignoreCorrupt) return createEmptyCache();
    throw new ValidationError(ERROR_CODES.MANIFEST_INVALID, `invalid pipeline cache: ${errors.join('; ')}`, {
      relativePath: filePath,
    });
  }
  return parsed;
}

/** Create a fresh, empty cache structure. */
export function createEmptyCache(configHash = '') {
  return {
    schemaVersion: PIPELINE_CACHE_VERSION,
    configHash,
    documents: {},
  };
}

/** Write a cache atomically so interrupted runs never leave a partial JSON file. */
export function saveCache(filePath, cache) {
  const errors = validateCache(cache);
  if (errors.length > 0) throw new ValidationError(ERROR_CODES.MANIFEST_INVALID, errors.join('; '));
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(cache, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, filePath);
  return filePath;
}

/**
 * Partition document records into changed/unchanged against the previous cache.
 * Returns { changed, unchanged, stale, configChanged, previous, cache }.
 */
export function diffCache(previous, currentRecords, currentConfigHash, options = {}) {
  const configChanged = previous.configHash !== currentConfigHash;
  const force = options.force === true;
  const changed = [];
  const unchanged = [];
  const stale = [];
  const documents = {};

  for (const record of currentRecords) {
    documents[record.relativePath] = record;
    const prior = previous.documents[record.relativePath] ?? null;
    if (!force && !configChanged && isRecordCurrent(prior, record)) {
      unchanged.push(record.relativePath);
    } else {
      changed.push({ ...record, reason: !prior ? 'added' : (configChanged ? 'config-changed' : 'content-changed') });
    }
  }

  for (const key of Object.keys(previous.documents)) {
    if (!documents[key]) stale.push(key);
  }

  return {
    changed,
    unchanged,
    stale,
    configChanged,
    previous,
    cache: createEmptyCache(currentConfigHash),
  };
}
