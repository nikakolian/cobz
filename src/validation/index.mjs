/**
 * Boundary validation helpers for file reads, UTF-8 decoding, paths,
 * front matter, schema checks, duplicate IDs and digest consistency.
 *
 * All checks throw ValidationError with a stable E_* code from src/errors/index.mjs.
 * Zero-dependency ESM module; types are declared in validation/index.d.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ERROR_CODES, ValidationError, loadValidationConfig } from '../errors/index.mjs';
import { loadSchema, parseFrontMatter, validateFrontMatter } from '../frontmatter.mjs';
import { hashBytes } from '../manifest.mjs';

const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });
const DEFAULT_CONFIG = loadValidationConfig();

/** Resolve an options object into validation config with caller overrides applied. */
export function resolveValidationConfig(options = {}) {
  const base = options.config ?? DEFAULT_CONFIG;
  if (!base || typeof base !== 'object' || !base.limits) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, 'invalid validation config');
  }
  return {
    ...base,
    limits: { ...DEFAULT_CONFIG.limits, ...base.limits, ...(options.limits ?? {}) },
    encoding: { ...DEFAULT_CONFIG.encoding, ...base.encoding, ...(options.encoding ?? {}) },
    frontMatter: { ...DEFAULT_CONFIG.frontMatter, ...base.frontMatter, ...(options.frontMatter ?? {}) },
    paths: { ...DEFAULT_CONFIG.paths, ...base.paths, ...(options.paths ?? {}) },
    ids: { ...DEFAULT_CONFIG.ids, ...base.ids, ...(options.ids ?? {}) },
  };
}

/** Validate a POSIX-style relative path against configured safety rules. */
export function validateRelativePath(relativePath, root, options = {}) {
  const cfg = resolveValidationConfig(options);
  const rules = cfg.paths;
  const label = typeof relativePath === 'string' ? relativePath : String(relativePath);
  if (typeof relativePath !== 'string' || relativePath.length === 0) {
    throw new ValidationError(ERROR_CODES.PATH_UNSAFE, 'relativePath must be a non-empty string');
  }
  if (rules.allowNullBytes === false && relativePath.includes('\0')) {
    throw new ValidationError(ERROR_CODES.PATH_UNSAFE, `unsafe relative path (NUL byte): ${label}`, { relativePath: label });
  }
  if (relativePath.length > rules.maxRelativePathLength) {
    throw new ValidationError(ERROR_CODES.PATH_UNSAFE, `relative path too long: ${label}`, { relativePath: label });
  }
  if (rules.allowBackslashes === false && relativePath.includes('\\')) {
    throw new ValidationError(ERROR_CODES.PATH_UNSAFE, `unsafe relative path (backslash): ${label}`, { relativePath: label });
  }
  if (rules.allowAbsolute === false && (path.isAbsolute(relativePath) || path.win32.isAbsolute(relativePath)
    || /^[A-Za-z]:/.test(relativePath))) {
    throw new ValidationError(ERROR_CODES.PATH_UNSAFE, `unsafe relative path (absolute): ${label}`, { relativePath: label });
  }
  const segments = relativePath.split('/');
  if (rules.allowParentTraversal === false && segments.some((s) => s === '..')) {
    throw new ValidationError(ERROR_CODES.PATH_UNSAFE, `unsafe relative path (traversal): ${label}`, { relativePath: label });
  }
  if (segments.some((s) => s === '.' || s === '')) {
    throw new ValidationError(ERROR_CODES.PATH_UNSAFE, `unsafe relative path (empty/dot segment): ${label}`, {
      relativePath: label,
    });
  }
  if (rules.expectedExtensions.length > 0) {
    const ext = path.posix.extname(relativePath).toLowerCase();
    if (!rules.expectedExtensions.some((allowed) => allowed.toLowerCase() === ext)) {
      throw new ValidationError(ERROR_CODES.UNSUPPORTED_EXTENSION, `unsupported extension: ${ext || '(none)'}`, {
        relativePath: label,
      });
    }
  }
  if (typeof root === 'string' && root.length > 0) {
    const rootAbs = path.resolve(root);
    const target = path.resolve(rootAbs, relativePath);
    if (target !== rootAbs && !target.startsWith(`${rootAbs}${path.sep}`)) {
      throw new ValidationError(ERROR_CODES.PATH_ESCAPE, `path escapes root: ${label}`, { relativePath: label });
    }
    if (rules.allowSymlinkEscape === false && checkSymlinkEscape(rootAbs, relativePath)) {
      throw new ValidationError(ERROR_CODES.PATH_ESCAPE, `symlink escapes root: ${label}`, { relativePath: label });
    }
  }
  return relativePath;
}

function checkSymlinkEscape(rootAbs, relativePath) {
  const segments = relativePath.split('/');
  let current = rootAbs;
  for (const segment of segments) {
    current = path.join(current, segment);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch {
      return false;
    }
    if (stat.isSymbolicLink()) {
      let real;
      try {
        real = fs.realpathSync(current);
      } catch {
        return true;
      }
      return real !== rootAbs && !real.startsWith(`${rootAbs}${path.sep}`);
    }
  }
  return false;
}

/** Resolve `relativePath` inside `root` with full safety checks, returning the absolute path. */
export function resolveSafePath(root, relativePath, options = {}) {
  if (typeof root !== 'string' || root.length === 0) {
    throw new ValidationError(ERROR_CODES.INVALID_ARGUMENT, 'root must be a non-empty string');
  }
  validateRelativePath(relativePath, root, options);
  const target = path.resolve(path.resolve(root), relativePath);
  const cfg = resolveValidationConfig(options);
  if (cfg.paths.allowSymlinkEscape === false && checkSymlinkEscape(path.resolve(root), relativePath)) {
    throw new ValidationError(ERROR_CODES.PATH_ESCAPE, `symlink escapes root: ${relativePath}`, {
      relativePath,
    });
  }
  return target;
}

/** Decode validated UTF-8 bytes with strict replacement of BOM/invalid-sequence edge cases. */
export function decodeUtf8(bytes, options = {}) {
  const cfg = resolveValidationConfig(options);
  const enc = cfg.encoding;
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) {
    throw new ValidationError(ERROR_CODES.INVALID_ARGUMENT, 'bytes must be a Buffer or Uint8Array');
  }
  if (enc.rejectNullBytes === true && bytes.includes(0)) {
    throw new ValidationError(ERROR_CODES.INVALID_ENCODING, 'content contains NUL byte');
  }
  if (bytes.byteLength > cfg.limits.maxFileBytes) {
    throw new ValidationError(
      ERROR_CODES.FILE_TOO_LARGE,
      `content exceeds ${cfg.limits.maxFileBytes} bytes`,
      { details: { bytes: bytes.byteLength, limit: cfg.limits.maxFileBytes } },
    );
  }
  let text;
  try {
    text = UTF8_DECODER.decode(bytes);
  } catch (error) {
    if (enc.rejectInvalidUtf8 === true) {
      throw new ValidationError(ERROR_CODES.INVALID_ENCODING, `invalid UTF-8: ${error.message}`, { cause: error });
    }
    text = Buffer.from(bytes).toString('utf8');
  }
  const bomLength = enc.allowedBom === true && text.startsWith('﻿') ? 1 : 0;
  const content = bomLength > 0 ? text.slice(bomLength) : text;
  if (enc.rejectEmptyFile === true && bytes.byteLength === 0) {
    throw new ValidationError(ERROR_CODES.EMPTY_FILE, 'file is empty');
  }
  if (enc.rejectWhitespaceOnlyFile === true && content.trim().length === 0) {
    throw new ValidationError(ERROR_CODES.EMPTY_FILE, 'file contains only whitespace');
  }
  return content;
}

/** Read a file under `root` with size, existence, symlink and encoding boundary checks. */
export function readValidatedText(root, relativePath, options = {}) {
  const target = resolveSafePath(root, relativePath, options);
  const cfg = resolveValidationConfig(options);
  let stat;
  try {
    stat = fs.lstatSync(target);
  } catch (error) {
    throw new ValidationError(ERROR_CODES.FILE_READ, `failed to read ${relativePath}: ${error.message}`, {
      relativePath,
      cause: error,
    });
  }
  if (!stat.isFile()) {
    throw new ValidationError(ERROR_CODES.FILE_READ, `not a regular file: ${relativePath}`, { relativePath });
  }
  if (stat.size > cfg.limits.maxFileBytes) {
    throw new ValidationError(
      ERROR_CODES.FILE_TOO_LARGE,
      `file exceeds ${cfg.limits.maxFileBytes} bytes: ${relativePath}`,
      { relativePath, details: { bytes: stat.size, limit: cfg.limits.maxFileBytes } },
    );
  }
  let bytes;
  try {
    bytes = fs.readFileSync(target);
  } catch (error) {
    throw new ValidationError(ERROR_CODES.FILE_READ, `failed to read ${relativePath}: ${error.message}`, {
      relativePath,
      cause: error,
    });
  }
  try {
    return decodeUtf8(bytes, options);
  } catch (error) {
    if (error instanceof ValidationError && error.relativePath === null) error.relativePath = relativePath;
    throw error;
  }
}

/** Parse and validate front matter with explicit errors for missing/unterminated/malformed blocks. */
export function validateDocumentFrontMatter(raw, options = {}) {
  const cfg = resolveValidationConfig(options);
  const schema = options.schema ?? loadSchema();
  const delimiter = cfg.frontMatter.delimiter ?? '---';
  const opening = `${delimiter}\n`;
  const closing = `\n${delimiter}\n`;
  if (!raw.startsWith(opening) && raw !== delimiter) {
    throw new ValidationError(ERROR_CODES.FRONTMATTER_MISSING, 'front matter missing or malformed', {
      ...(options.relativePath ? { relativePath: options.relativePath } : {}),
    });
  }
  const end = raw.indexOf(closing, delimiter.length + 1);
  if (end === -1 && !(raw.endsWith(`\n${delimiter}`) && raw.length > delimiter.length + 1)) {
    throw new ValidationError(ERROR_CODES.FRONTMATTER_UNCLOSED, `front matter missing closing "${delimiter}"`, {
      ...(options.relativePath ? { relativePath: options.relativePath } : {}),
    });
  }
  const blockEnd = end === -1 ? raw.length - delimiter.length - 1 : end;
  const block = raw.slice(delimiter.length + 1, blockEnd);
  if (Buffer.byteLength(block, 'utf8') > cfg.limits.maxFrontMatterBytes) {
    throw new ValidationError(
      ERROR_CODES.FRONTMATTER_SYNTAX,
      `front matter exceeds ${cfg.limits.maxFrontMatterBytes} bytes`,
      { ...(options.relativePath ? { relativePath: options.relativePath } : {}) },
    );
  }
  const lines = block.split('\n');
  if (lines.length > cfg.limits.maxFrontMatterLines) {
    throw new ValidationError(
      ERROR_CODES.FRONTMATTER_SYNTAX,
      `front matter exceeds ${cfg.limits.maxFrontMatterLines} lines`,
      { ...(options.relativePath ? { relativePath: options.relativePath } : {}) },
    );
  }
  let inArray = false;
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (line === '' || (cfg.frontMatter.allowComments !== false && line.startsWith('#'))) continue;
    if (/^  - (.*)$/.test(line)) {
      if (!inArray) {
        throw new ValidationError(ERROR_CODES.FRONTMATTER_SYNTAX, 'list item outside array field', {
          ...(options.relativePath ? { relativePath: options.relativePath } : {}),
        });
      }
      continue;
    }
    if (!/^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.test(line)) {
      throw new ValidationError(ERROR_CODES.FRONTMATTER_SYNTAX, `malformed front matter line: ${line.slice(0, 80)}`, {
        ...(options.relativePath ? { relativePath: options.relativePath } : {}),
      });
    }
    inArray = /^([A-Za-z_][A-Za-z0-9_]*):\s*$/.test(line) || /: \[\]$/.test(line);
  }
  const { metadata, body } = parseFrontMatter(raw);
  if (!metadata) {
    throw new ValidationError(ERROR_CODES.FRONTMATTER_MISSING, 'front matter missing or malformed', {
      ...(options.relativePath ? { relativePath: options.relativePath } : {}),
    });
  }
  const schemaErrors = validateFrontMatter(metadata, schema);
  if (schemaErrors.length > 0) {
    throw new ValidationError(ERROR_CODES.SCHEMA_INVALID, schemaErrors.join('; '), {
      ...(options.relativePath ? { relativePath: options.relativePath } : {}),
      details: schemaErrors,
    });
  }
  return { metadata, body };
}

/** Validate stable ID format and detect duplicate IDs/paths across a document collection. */
export function validateUniqueness(documents, options = {}) {
  const cfg = resolveValidationConfig(options);
  const pattern = new RegExp(cfg.ids.pattern);
  const seenIds = new Map();
  const seenPaths = new Map();
  const issues = [];
  if (!Array.isArray(documents)) {
    throw new ValidationError(ERROR_CODES.INVALID_ARGUMENT, 'documents must be an array');
  }
  documents.forEach((doc, index) => {
    const relativePath = doc?.relativePath ?? doc?.relative_path ?? null;
    const id = doc?.id ?? doc?.metadata?.id ?? null;
    const context = { relativePath: typeof relativePath === 'string' ? relativePath : undefined };
    if (typeof id !== 'string' || !pattern.test(id)) {
      issues.push(new ValidationError(
        ERROR_CODES.ID_MISMATCH,
        `invalid document id at index ${index}: ${String(id)}`,
        context,
      ).toIssue());
    } else if (cfg.ids.checkDuplicates !== false && seenIds.has(id)) {
      issues.push(new ValidationError(
        ERROR_CODES.DUPLICATE_ID,
        `duplicate document id: ${id}`,
        context,
      ).toIssue());
    } else {
      seenIds.set(id, index);
    }
    if (typeof relativePath !== 'string' || relativePath.length === 0) {
      issues.push(new ValidationError(
        ERROR_CODES.PATH_UNSAFE,
        `missing relativePath at index ${index}`,
      ).toIssue());
    } else {
      try {
        validateRelativePath(relativePath, options.root, options);
      } catch (error) {
        issues.push(error instanceof ValidationError ? error.toIssue() : { code: ERROR_CODES.PATH_UNSAFE, message: error.message });
      }
      if (cfg.ids.checkDuplicates !== false && seenPaths.has(relativePath)) {
        issues.push(new ValidationError(
          ERROR_CODES.DUPLICATE_PATH,
          `duplicate relative path: ${relativePath}`,
          context,
        ).toIssue());
      } else {
        seenPaths.set(relativePath, index);
      }
    }
  });
  return issues;
}

/** Verify a document's source digest against a manifest entry. */
export function validateDigest(bytes, expectedSha256, relativePath) {
  const actual = hashBytes(bytes);
  if (actual !== expectedSha256) {
    throw new ValidationError(ERROR_CODES.HASH_MISMATCH, `digest mismatch: ${relativePath}`, {
      relativePath,
      details: { expected: expectedSha256, actual },
    });
  }
  return actual;
}
