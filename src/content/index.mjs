/**
 * Reusable indexing and retrieval over parsed content documents.
 * Builds grouped indexes by column, source, tag and year, plus the machine-readable catalog.
 * Zero-dependency ESM module; types are declared in content/index.d.ts.
 */
import { CATALOG_VERSION } from './loader.mjs';

export const UNCLASSIFIED = '未分类';
export const UNKNOWN_SOURCE = '未知来源';
export const UNDATED = 'undated';

function asArray(value) {
  if (Array.isArray(value)) return value.filter((v) => typeof v === 'string' && v.length > 0);
  return [];
}

function normalizeGroupKey(value, fallback) {
  const key = typeof value === 'string' ? value.trim() : '';
  return key.length > 0 ? key : fallback;
}

/** Normalize a metadata record into catalog fields with explicit defaults and validation. */
export function normalizeCatalogEntry(doc) {
  if (!doc || typeof doc !== 'object') throw new TypeError('document must be an object');
  const meta = doc.metadata ?? doc;
  const relativePath = typeof doc.relativePath === 'string' ? doc.relativePath : null;
  if (!relativePath) throw new Error('document requires a relativePath');
  if (relativePath.includes('..') || relativePath.startsWith('/')) {
    throw new Error(`unsafe relativePath: ${relativePath}`);
  }
  const id = typeof meta.id === 'string' ? meta.id : (typeof doc.id === 'string' ? doc.id : null);
  if (!id) throw new Error(`document ${relativePath} requires an id`);

  const tags = [...new Set(asArray(meta.tags))];
  return {
    id,
    title: typeof meta.title === 'string' && meta.title.length > 0 ? meta.title : relativePath,
    year: normalizeGroupKey(meta.year, UNDATED),
    column: normalizeGroupKey(meta.column, UNCLASSIFIED),
    topic: normalizeGroupKey(meta.topic, UNCLASSIFIED),
    source: normalizeGroupKey(meta.source, UNKNOWN_SOURCE),
    tags,
    risk_level: ['low', 'medium', 'high'].includes(meta.risk_level) ? meta.risk_level : 'low',
    risk_keywords: asArray(meta.risk_keywords),
    original_name: typeof meta.original_name === 'string' ? meta.original_name : '',
    source_sha256: typeof meta.source_sha256 === 'string' ? meta.source_sha256 : '',
    relative_path: relativePath,
    size_bytes: Number.isInteger(doc.sizeBytes) ? doc.sizeBytes : 0,
  };
}

/** Sort document IDs in a group using localized Chinese collation for stable output. */
function sortIds(ids) {
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b, 'en'));
}

/**
 * Build grouped indexes from catalog entries.
 * Each index maps a key to a sorted, deduplicated array of document IDs.
 */
export function buildIndexes(entries, options = {}) {
  if (!Array.isArray(entries)) throw new TypeError('entries must be an array');
  const groups = { byColumn: new Map(), bySource: new Map(), byTag: new Map(), byYear: new Map() };
  const add = (map, key, id) => {
    const list = map.get(key) ?? [];
    list.push(id);
    map.set(key, list);
  };
  for (const entry of entries) {
    add(groups.byColumn, entry.column, entry.id);
    add(groups.bySource, entry.source, entry.id);
    add(groups.byYear, entry.year, entry.id);
    if (options.includeTopics) add(groups.byColumn, entry.topic, entry.id);
    for (const tag of entry.tags) add(groups.byTag, tag, entry.id);
  }
  return {
    byColumn: Object.fromEntries([...groups.byColumn].sort((a, b) => a[0].localeCompare(b[0], 'zh-Hans-CN'))
      .map(([key, ids]) => [key, sortIds(ids)])),
    bySource: Object.fromEntries([...groups.bySource].sort((a, b) => a[0].localeCompare(b[0], 'zh-Hans-CN'))
      .map(([key, ids]) => [key, sortIds(ids)])),
    byTag: Object.fromEntries([...groups.byTag].sort((a, b) => a[0].localeCompare(b[0], 'zh-Hans-CN'))
      .map(([key, ids]) => [key, sortIds(ids)])),
    byYear: Object.fromEntries([...groups.byYear].sort((a, b) => a[0].localeCompare(b[0], 'en'))
      .map(([key, ids]) => [key, sortIds(ids)])),
  };
}

/** Build a machine-readable catalog from loaded/parsed documents. */
export function buildCatalog(documents, options = {}) {
  if (!Array.isArray(documents)) throw new TypeError('documents must be an array');
  const seen = new Set();
  const entries = [];
  const problems = [];
  for (const doc of documents) {
    try {
      const entry = normalizeCatalogEntry(doc);
      if (seen.has(entry.id)) throw new Error(`duplicate document id: ${entry.id}`);
      seen.add(entry.id);
      entries.push(entry);
    } catch (error) {
      problems.push(error.message);
    }
  }
  entries.sort((a, b) => a.id.localeCompare(b.id, 'en') || a.relative_path.localeCompare(b.relative_path, 'en'));
  const indexes = buildIndexes(entries, options);
  const byRiskLevel = { high: [], medium: [], low: [] };
  for (const entry of entries) byRiskLevel[entry.risk_level].push(entry.id);

  return {
    schemaVersion: CATALOG_VERSION,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    documentCount: entries.length,
    documents: entries,
    indexes: { ...indexes, byRiskLevel },
  };
}

/** Validate catalog structure, uniqueness and internal consistency. Returns an array of error strings. */
export function validateCatalog(catalog) {
  const errors = [];
  if (!catalog || typeof catalog !== 'object') return ['catalog must be an object'];
  if (catalog.schemaVersion !== CATALOG_VERSION) {
    errors.push(`unsupported catalog schemaVersion: ${String(catalog.schemaVersion)}`);
  }
  if (!Array.isArray(catalog.documents)) return [...errors, 'documents must be an array'];
  if (catalog.documentCount !== catalog.documents.length) {
    errors.push(`documentCount ${catalog.documentCount} != documents.length ${catalog.documents.length}`);
  }
  const docIds = new Set();
  const paths = new Set();
  for (const [index, entry] of catalog.documents.entries()) {
    const prefix = `documents[${index}]`;
    try {
      normalizeCatalogEntry({ ...entry, relativePath: entry?.relative_path });
    } catch (error) {
      errors.push(`${prefix}: ${error.message}`);
      continue;
    }
    if (docIds.has(entry.id)) errors.push(`${prefix}.id duplicates ${entry.id}`);
    else docIds.add(entry.id);
    if (paths.has(entry.relative_path)) errors.push(`${prefix}.relative_path duplicates ${entry.relative_path}`);
    else paths.add(entry.relative_path);
    if (!['high', 'medium', 'low'].includes(entry.risk_level)) {
      errors.push(`${prefix}.risk_level is invalid`);
    }
  }
  if (catalog.indexes && typeof catalog.indexes === 'object') {
    for (const key of ['byColumn', 'bySource', 'byTag', 'byYear']) {
      const group = catalog.indexes[key];
      if (!group || typeof group !== 'object' || Array.isArray(group)) {
        errors.push(`indexes.${key} must be an object`);
        continue;
      }
      const referenced = new Set();
      for (const [label, idList] of Object.entries(group)) {
        if (typeof label !== 'string' || label.length === 0) errors.push(`indexes.${key} has empty key`);
        if (!Array.isArray(idList)) {
          errors.push(`indexes.${key}["${label}"] must be an array`);
          continue;
        }
        for (const id of idList) {
          if (typeof id !== 'string') {
            errors.push(`indexes.${key}["${label}"] contains a non-string id`);
          } else if (!docIds.has(id)) {
            errors.push(`indexes.${key}["${label}"] references unknown id ${id}`);
          } else {
            referenced.add(id);
          }
        }
      }
      if (referenced.size !== docIds.size) {
        errors.push(`indexes.${key} does not cover all documents`);
      }
    }
    const risk = catalog.indexes.byRiskLevel;
    if (!risk || typeof risk !== 'object') {
      errors.push('indexes.byRiskLevel must be an object');
    } else {
      const riskIds = [...asArray(risk.high), ...asArray(risk.medium), ...asArray(risk.low)];
      if (new Set(riskIds).size !== docIds.size || riskIds.some((id) => !docIds.has(id))) {
        errors.push('indexes.byRiskLevel does not partition all documents');
      }
    }
  }
  return errors;
}

/** Retrieve catalog entries matching any supplied facet filters (AND across facets, OR within a facet). */
export function queryCatalog(catalog, filters = {}) {
  if (!catalog || !Array.isArray(catalog.documents)) {
    throw new TypeError('catalog must have a documents array');
  }
  const facets = [
    ['column', filters.column],
    ['source', filters.source],
    ['year', filters.year],
    ['tag', filters.tag],
    ['risk_level', filters.riskLevel ?? filters.risk_level],
  ].map(([key, raw]) => [key, asArray(raw)]);
  const text = typeof filters.q === 'string' ? filters.q.trim().toLowerCase() : '';
  const limit = filters.limit === undefined ? null : Number(filters.limit);
  if (limit !== null && (!Number.isInteger(limit) || limit < 0)) {
    throw new RangeError('limit must be a non-negative integer');
  }
  const matched = catalog.documents.filter((entry) => {
    for (const [key, values] of facets) {
      if (values.length === 0) continue;
      if (key === 'tag') {
        if (!values.some((v) => entry.tags.includes(v))) return false;
      } else if (!values.includes(entry[key])) {
        return false;
      }
    }
    if (text.length > 0) {
      const haystack = [entry.title, entry.topic, entry.column, entry.source, entry.original_name, ...entry.tags]
        .join(' ').toLowerCase();
      if (!haystack.includes(text)) return false;
    }
    return true;
  });
  return limit === null ? matched : matched.slice(0, limit);
}

/** Retrieve a single catalog entry by exact document ID, or null when absent. */
export function findCatalogEntry(catalog, id) {
  if (!catalog || !Array.isArray(catalog.documents) || typeof id !== 'string') return null;
  return catalog.documents.find((entry) => entry.id === id) ?? null;
}

/** Retrieve the IDs indexed under a given facet key, or an empty array. */
export function getIndexIds(catalog, facet, key) {
  const group = catalog?.indexes?.[facet];
  if (!group || typeof key !== 'string') return [];
  return Array.isArray(group[key]) ? [...group[key]] : [];
}
