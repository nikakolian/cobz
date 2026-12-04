/**
 * Metadata standardization and YAML front matter generation for archived Markdown.
 * Zero-dependency ESM module; types are declared in frontmatter.d.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ERROR_CODES, ValidationError } from './errors/index.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_RULES_PATH = path.resolve(SRC_DIR, '../config/content-rules.json');
const DEFAULT_SCHEMA_PATH = path.resolve(SRC_DIR, '../schemas/content.schema.json');
const DEFAULT_VALIDATION_PATH = path.resolve(SRC_DIR, '../config/validation.json');

const BOM = /\uFEFF/g;
const PUA = /[\uE000-\uF8FF]/g;
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF\uE000-\uF8FF]/g;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const DELIMITER = '---';
const MAX_TAB_WIDTH = 8;

/** Load and validate the content rules configuration. */
export function loadRules(rulesPath = DEFAULT_RULES_PATH) {
  let rules;
  try {
    rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
  } catch (error) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `failed to load content rules: ${error.message}`, {
      relativePath: rulesPath,
      cause: error,
    });
  }
  if (!rules || typeof rules !== 'object' || !rules.frontMatter || !rules.columns) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, 'invalid content rules: missing required sections', {
      relativePath: rulesPath,
    });
  }
  return rules;
}

/** Load the front matter JSON Schema (draft 2020-12 subset validator). */
export function loadSchema(schemaPath = DEFAULT_SCHEMA_PATH) {
  let schema;
  try {
    schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
  } catch (error) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `failed to load content schema: ${error.message}`, {
      relativePath: schemaPath,
      cause: error,
    });
  }
  if (!schema || !Array.isArray(schema.required) || !schema.properties) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, 'invalid content schema: missing required/properties', {
      relativePath: schemaPath,
    });
  }
  return schema;
}

/** Load boundary limits and front matter parsing options from config/validation.json. */
export function loadValidationConfig(configPath = DEFAULT_VALIDATION_PATH) {
  let config;
  try {
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (error) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `failed to load validation config: ${error.message}`, {
      relativePath: configPath,
      cause: error,
    });
  }
  if (!config || typeof config !== 'object' || !config.limits || !config.frontMatter) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, 'invalid validation config: missing required sections', {
      relativePath: configPath,
    });
  }
  return config;
}

/** Expand leading tabs to spaces so indentation checking and cleaning are deterministic. */
export function expandTabs(text, tabWidth = 4) {
  if (typeof text !== 'string') {
    throw new TypeError('text must be a string');
  }
  if (!Number.isInteger(tabWidth) || tabWidth < 1 || tabWidth > MAX_TAB_WIDTH) {
    throw new RangeError('tabWidth must be an integer between 1 and 8');
  }
  return text.replace(/\t/g, (_, offset, source) => {
    let column = 0;
    for (let i = 0; i < offset; i += 1) {
      column = source[i] === '\t' ? column + tabWidth - (column % tabWidth) : column + 1;
    }
    return ' '.repeat(tabWidth - (column % tabWidth));
  });
}

/**
 * Remove BOM, Private Use Area, zero-width/soft-hyphen characters and control characters.
 * Does not alter visible punctuation or mathematical bold/underlined glyphs used in source ads.
 */
export function stripInvisible(text) {
  if (typeof text !== 'string') {
    throw new TypeError('text must be a string');
  }
  return text.replace(BOM, '').replace(PUA, '').replace(INVISIBLE, '').replace(CONTROL_CHARS, '');
}

/**
 * Normalize raw Markdown text:
 * - strip BOM and invisible characters
 * - unify CRLF/CR to LF
 * - trim trailing whitespace on each line
 * - collapse 3+ consecutive blank lines into one blank line
 * - trim leading/trailing blank lines and ensure a single trailing newline
 */
export function cleanMarkdown(text) {
  const stripped = stripInvisible(text);
  const lf = stripped.replace(/\r\n?/g, '\n');
  const lines = lf.split('\n').map((line) => line.trim());
  const collapsed = [];
  let blankRun = 0;
  for (const line of lines) {
    if (line === '') {
      blankRun += 1;
      if (blankRun <= 1) collapsed.push('');
    } else {
      blankRun = 0;
      collapsed.push(line);
    }
  }
  while (collapsed.length > 0 && collapsed[0] === '') collapsed.shift();
  while (collapsed.length > 0 && collapsed[collapsed.length - 1] === '') collapsed.pop();
  if (collapsed.length === 0) return '';
  return `${collapsed.join('\n')}\n`;
}

/** Remove the file extension and clean the stem of a normalized filename. */
export function filenameToTitle(normalizedName) {
  if (typeof normalizedName !== 'string' || normalizedName.length === 0) {
    throw new TypeError('normalizedName must be a non-empty string');
  }
  return stripInvisible(normalizedName.replace(/\.md$/i, '')).trim();
}

function matchFirst(text, groups, fallback) {
  for (const [label, needles] of Object.entries(groups)) {
    for (const needle of needles) {
      if (text.includes(needle)) return label;
    }
  }
  return fallback;
}

/** Split a normalized filename into editorial prefixes and the source suffix after '--' / '：' / ':'. */
export function splitFilenameParts(normalizedName) {
  const stem = filenameToTitle(normalizedName);
  const dashIndex = stem.indexOf('--');
  if (dashIndex >= 0) {
    return { head: stem.slice(0, dashIndex).trim(), sourcePart: stem.slice(dashIndex + 2).trim() };
  }
  const colonMatch = /[：:]\s*([^：:]+)$/.exec(stem);
  if (colonMatch) {
    return {
      head: stem.slice(0, colonMatch.index).trim(),
      sourcePart: colonMatch[1].trim(),
    };
  }
  return { head: stem, sourcePart: '' };
}

/** Infer column, topic, source and risk metadata from a normalized filename and rules. */
export function extractMetadata(normalizedName, options = {}) {
  const rules = options.rules ?? loadRules();
  const fm = rules.frontMatter;
  const id = options.id;
  if (typeof id !== 'string' || !/^doc-[0-9a-f]{12}$/.test(id)) {
    throw new Error(`metadata requires a valid stable id, got: ${String(id)}`);
  }
  if (typeof options.originalName !== 'string' || options.originalName.length === 0) {
    throw new TypeError('metadata requires a non-empty originalName');
  }
  if (typeof options.sourceSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(options.sourceSha256)) {
    throw new Error('metadata requires a valid sourceSha256 hex digest');
  }

  const year = options.year;
  if (typeof year !== 'string' || !/^((19|20)\d{2}|undated)$/.test(year)) {
    throw new Error(`metadata requires a valid year bucket, got: ${String(year)}`);
  }

  const titleFull = filenameToTitle(normalizedName);
  const title = titleFull.slice(0, fm.maxTitleLength ?? 120).trim();
  const { head, sourcePart } = splitFilenameParts(normalizedName);
  const text = stripInvisible(`${head} ${sourcePart}`);

  const column = matchFirst(head, rules.columns, fm.defaultColumn ?? '未分类');
  const topic = matchFirst(text, rules.topics, fm.defaultTopic ?? '未分类');
  const source = matchFirst(sourcePart || text, rules.sources, fm.defaultSource ?? '未知来源');

  const riskKeywords = [];
  const seen = new Set();
  for (const keyword of rules.riskKeywords ?? []) {
    const k = keyword.toLowerCase();
    if (text.toLowerCase().includes(k) && !seen.has(keyword)) {
      seen.add(keyword);
      riskKeywords.push(keyword);
      if (riskKeywords.length >= (fm.maxKeywords ?? 8)) break;
    }
  }

  const thresholds = rules.riskThresholds ?? { high: 4, medium: 2 };
  const riskLevel = riskKeywords.length >= thresholds.high
    ? 'high'
    : riskKeywords.length >= thresholds.medium ? 'medium' : 'low';

  const tags = [];
  if (topic !== (fm.defaultTopic ?? '未分类')) tags.push(topic);
  if (column !== (fm.defaultColumn ?? '未分类')) tags.push(column);
  for (const kw of riskKeywords) {
    if (tags.length >= (fm.maxTags ?? 8)) break;
    if (!tags.includes(kw)) tags.push(kw);
  }

  return {
    id,
    title,
    year,
    column,
    topic,
    source,
    ...(tags.length > 0 ? { tags } : {}),
    original_name: options.originalName,
    source_sha256: options.sourceSha256,
    risk_keywords: riskKeywords,
    risk_level: riskLevel,
    normalized: true,
    ...(options.normalizedAt ? { normalized_at: options.normalizedAt } : {}),
  };
}

/** Escape a YAML double-quoted scalar without changing its value. */
export function yamlScalar(value) {
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (typeof value !== 'string') {
    throw new TypeError(`unsupported YAML scalar type: ${typeof value}`);
  }
  return `"${value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')}"`;
}

/** Serialize front matter metadata to a YAML block including opening/closing delimiters. */
export function formatFrontMatter(metadata) {
  const lines = [DELIMITER];
  for (const [key, value] of Object.entries(metadata)) {
    if (value === undefined) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      throw new Error(`invalid front matter key: ${key}`);
    }
    if (Array.isArray(value)) {
      if (value.length === 0) {
        lines.push(`${key}: []`);
      } else {
        lines.push(`${key}:`);
        for (const item of value) lines.push(`  - ${yamlScalar(item)}`);
      }
    } else {
      lines.push(`${key}: ${yamlScalar(value)}`);
    }
  }
  lines.push(DELIMITER);
  return `${lines.join('\n')}\n`;
}

/**
 * Decode a YAML double-quoted scalar, rejecting unknown escape sequences,
 * unescaped control characters and unterminated quotes.
 */
function decodeQuotedScalar(raw, lineNumber) {
  let value = '';
  for (let i = 1; i < raw.length - 1; i += 1) {
    const ch = raw[i];
    if (ch === '\\') {
      const next = raw[i + 1];
      const escapes = { n: '\n', r: '\r', t: '\t', '\\': '\\', '"': '"', '/': '/' };
      if (!(next in escapes)) {
        throw new ValidationError(ERROR_CODES.FRONTMATTER_SYNTAX, `line ${lineNumber}: invalid YAML escape "\\${next ?? ''}"`);
      }
      value += escapes[next];
      i += 1;
    } else if (ch === '"') {
      throw new ValidationError(ERROR_CODES.FRONTMATTER_SYNTAX, `line ${lineNumber}: unescaped quote in scalar`);
    } else if (ch < ' ' && ch !== '\t') {
      throw new ValidationError(ERROR_CODES.FRONTMATTER_SYNTAX, `line ${lineNumber}: control character in scalar`);
    } else {
      value += ch;
    }
  }
  return value;
}

function parseYamlScalar(raw, lineNumber) {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === '[]') return [];
  if (raw.startsWith('"')) {
    if (!raw.endsWith('"') || raw.length < 2) {
      throw new ValidationError(ERROR_CODES.FRONTMATTER_SYNTAX, `line ${lineNumber}: unterminated double-quoted scalar`);
    }
    return decodeQuotedScalar(raw, lineNumber);
  }
  if (raw.startsWith("'")) {
    if (!raw.endsWith("'") || raw.length < 2) {
      throw new ValidationError(ERROR_CODES.FRONTMATTER_SYNTAX, `line ${lineNumber}: unterminated single-quoted scalar`);
    }
    return raw.slice(1, -1).replace(/''/g, "'");
  }
  if (/^[+-]?\d+$/.test(raw)) {
    const num = Number(raw);
    if (Number.isSafeInteger(num)) return num;
  }
  if (raw === 'null' || raw === '~') return null;
  return raw;
}

/**
 * Split an existing document into parsed front matter object and remaining body.
 * Throws ValidationError (E_FRONTMATTER_UNCLOSED / E_FRONTMATTER_SYNTAX) when a
 * front matter block is present but malformed, so bad YAML is never silently ignored.
 */
export function parseFrontMatter(text, options = {}) {
  const source = typeof text === 'string' ? text : '';
  const config = options.config ?? loadValidationConfig();
  const delimiter = config.frontMatter.delimiter ?? DELIMITER;
  const allowComments = config.frontMatter.allowComments !== false;
  const maxBytes = config.limits.maxFrontMatterBytes ?? 65536;
  const maxLines = config.limits.maxFrontMatterLines ?? 500;
  const cleaned = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const open = `${delimiter}\n`;
  if (!cleaned.startsWith(open)) {
    return { metadata: null, body: source };
  }
  const end = cleaned.indexOf(`\n${delimiter}\n`, delimiter.length + 1);
  if (end === -1) {
    if (cleaned === `${delimiter}\n${delimiter}` || cleaned === `${delimiter}\n${delimiter}\n`) {
      return { metadata: {}, body: '' };
    }
    throw new ValidationError(ERROR_CODES.FRONTMATTER_UNCLOSED, 'front matter opening delimiter has no matching closing delimiter', {
      ...(options.relativePath ? { relativePath: options.relativePath } : {}),
    });
  }
  const block = cleaned.slice(delimiter.length + 1, end);
  if (Buffer.byteLength(block, 'utf8') > maxBytes) {
    throw new ValidationError(ERROR_CODES.FRONTMATTER_SYNTAX, 'front matter block exceeds maximum byte size', {
      ...(options.relativePath ? { relativePath: options.relativePath } : {}),
    });
  }
  const blockLines = block.split('\n');
  if (blockLines.length > maxLines) {
    throw new ValidationError(ERROR_CODES.FRONTMATTER_SYNTAX, 'front matter block exceeds maximum line count', {
      ...(options.relativePath ? { relativePath: options.relativePath } : {}),
    });
  }
  const body = cleaned.slice(end + delimiter.length + 2);
  const metadata = {};
  let currentArrayKey = null;
  let sawArrayItems = false;

  for (const [index, rawLine] of blockLines.entries()) {
    const lineNumber = index + 2;
    const line = rawLine.trimEnd();
    if (line === '' || (allowComments && line.startsWith('#'))) continue;
    if (/^\s+-\s+/.test(line)) {
      if (!currentArrayKey) {
        throw new ValidationError(ERROR_CODES.FRONTMATTER_SYNTAX, `line ${lineNumber}: list item outside array field`, {
          ...(options.relativePath ? { relativePath: options.relativePath } : {}),
        });
      }
      const itemMatch = /^  - (.+)$/.exec(line);
      if (!itemMatch) {
        throw new ValidationError(ERROR_CODES.FRONTMATTER_SYNTAX, `line ${lineNumber}: invalid list item indentation`, {
          ...(options.relativePath ? { relativePath: options.relativePath } : {}),
        });
      }
      const item = parseYamlScalar(itemMatch[1], lineNumber);
      if (Array.isArray(item) || item === null || typeof item === 'object') {
        throw new ValidationError(ERROR_CODES.FRONTMATTER_SYNTAX, `line ${lineNumber}: invalid list item value`, {
          ...(options.relativePath ? { relativePath: options.relativePath } : {}),
        });
      }
      metadata[currentArrayKey].push(item);
      sawArrayItems = true;
      continue;
    }
    currentArrayKey = null;
    const pairMatch = /^([A-Za-z_][A-Za-z0-9_]*):(?:\s+(.*)|\s*)$/.exec(line);
    if (!pairMatch) {
      throw new ValidationError(ERROR_CODES.FRONTMATTER_SYNTAX, `line ${lineNumber}: malformed front matter line: ${line.slice(0, 80)}`, {
        ...(options.relativePath ? { relativePath: options.relativePath } : {}),
      });
    }
    const [, key, rawValue = ''] = pairMatch;
    if (Object.hasOwn(metadata, key)) {
      throw new ValidationError(ERROR_CODES.FRONTMATTER_SYNTAX, `line ${lineNumber}: duplicate key "${key}"`, {
        ...(options.relativePath ? { relativePath: options.relativePath } : {}),
      });
    }
    if (rawValue === '' || rawValue === '[]') {
      metadata[key] = [];
      currentArrayKey = key;
      sawArrayItems = false;
    } else {
      metadata[key] = parseYamlScalar(rawValue, lineNumber);
      if (Array.isArray(metadata[key])) {
        throw new ValidationError(ERROR_CODES.FRONTMATTER_SYNTAX, `line ${lineNumber}: empty array must use []`, {
          ...(options.relativePath ? { relativePath: options.relativePath } : {}),
        });
      }
    }
  }
  if (currentArrayKey && !sawArrayItems && metadata[currentArrayKey].length === 0) {
    // A key with no items is a valid empty list (equivalent to []).
  }
  return { metadata, body };
}

/**
 * Minimal, strict validator for the draft 2020-12 subset used by content.schema.json.
 * Returns an array of human-readable error strings (empty means valid).
 */
export function validateFrontMatter(metadata, schema = loadSchema()) {
  const errors = [];
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return ['front matter must be an object'];
  }
  if (schema.additionalProperties === false && schema.properties) {
    for (const key of Object.keys(metadata)) {
      if (!(key in schema.properties)) errors.push(`unexpected property: ${key}`);
    }
  }
  for (const key of schema.required ?? []) {
    if (!(key in metadata) || metadata[key] === undefined || metadata[key] === null) {
      errors.push(`missing required field: ${key}`);
    }
  }
  for (const [key, rule] of Object.entries(schema.properties ?? {})) {
    if (!(key in metadata) || metadata[key] === undefined) continue;
    const value = metadata[key];
    const prefix = `field "${key}"`;
    if (rule.const !== undefined && value !== rule.const) {
      errors.push(`${prefix} must equal ${String(rule.const)}`);
    }
    if (rule.enum && !rule.enum.includes(value)) {
      errors.push(`${prefix} must be one of ${rule.enum.join(', ')}`);
    }
    if (rule.type === 'string') {
      if (typeof value !== 'string') errors.push(`${prefix} must be a string`);
      else {
        if (typeof rule.minLength === 'number' && value.length < rule.minLength) {
          errors.push(`${prefix} must be at least ${rule.minLength} characters`);
        }
        if (typeof rule.maxLength === 'number' && value.length > rule.maxLength) {
          errors.push(`${prefix} must be at most ${rule.maxLength} characters`);
        }
        if (rule.pattern && !new RegExp(rule.pattern).test(value)) {
          errors.push(`${prefix} does not match ${rule.pattern}`);
        }
      }
    } else if (rule.type === 'boolean') {
      if (typeof value !== 'boolean') errors.push(`${prefix} must be a boolean`);
    } else if (rule.type === 'array') {
      if (!Array.isArray(value)) errors.push(`${prefix} must be an array`);
      else {
        if (typeof rule.maxItems === 'number' && value.length > rule.maxItems) {
          errors.push(`${prefix} must have at most ${rule.maxItems} items`);
        }
        if (rule.uniqueItems && new Set(value).size !== value.length) {
          errors.push(`${prefix} must contain unique items`);
        }
        if (rule.items) {
          value.forEach((item, index) => {
            if (typeof item !== 'string') {
              errors.push(`${prefix}[${index}] must be a string`);
            } else if (typeof rule.items.minLength === 'number' && item.length < rule.items.minLength) {
              errors.push(`${prefix}[${index}] is too short`);
            } else if (typeof rule.items.maxLength === 'number' && item.length > rule.items.maxLength) {
              errors.push(`${prefix}[${index}] is too long`);
            }
          });
        }
      }
    }
  }
  return errors;
}

/**
 * Produce normalized Markdown with schema-valid YAML front matter.
 * Returns { content, metadata, errors, changed } for an existing document, or throws on bad inputs.
 */
export function normalizeDocument(rawText, context, options = {}) {
  const rules = options.rules ?? loadRules();
  const schema = options.schema ?? loadSchema();
  const metadata = extractMetadata(context.normalizedName, {
    id: context.id,
    year: context.year,
    originalName: context.originalName,
    sourceSha256: context.sourceSha256,
    normalizedAt: options.normalizedAt,
    rules,
  });
  const errors = validateFrontMatter(metadata, schema);
  if (errors.length > 0) {
    throw new Error(`front matter schema validation failed: ${errors.join('; ')}`);
  }

  // If the document already carries equivalent, schema-valid front matter, clean only the body
  // so normalization is idempotent and never rewrites its own generated YAML block.
  let existing = null;
  try {
    existing = parseFrontMatter(rawText, options);
  } catch {
    existing = null;
  }
  if (existing?.metadata && validateFrontMatter(existing.metadata, schema).length === 0
      && JSON.stringify(existing.metadata) === JSON.stringify(metadata)) {
    const cleanedBody = cleanMarkdown(existing.body);
    const content = `${formatFrontMatter(metadata)}${cleanedBody}`;
    return { content, metadata, errors, changed: content !== rawText };
  }

  const cleanedBody = cleanMarkdown(rawText);
  const content = `${formatFrontMatter(metadata)}${cleanedBody}`;
  return {
    content,
    metadata,
    errors,
    changed: content !== rawText,
  };
}
