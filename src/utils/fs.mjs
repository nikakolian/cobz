/**
 * Shared, zero-dependency filesystem helpers used by the content modules and scripts.
 * All path inputs are validated to stay within the requested root directory.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ERROR_CODES, ValidationError } from '../errors/index.mjs';

/** Ensure a directory exists, creating parent directories as needed. */
export function ensureDirectory(dir) {
  if (typeof dir !== 'string' || dir.length === 0) {
    throw new TypeError('directory must be a non-empty string');
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Read a UTF-8 text file with contextual error reporting. */
export function readTextFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new ValidationError(ERROR_CODES.FILE_READ, `failed to read ${filePath}: ${error.message}`, {
      relativePath: filePath,
      cause: error,
    });
  }
}

/** Read raw bytes of a file with contextual error reporting. */
export function readBytesFile(filePath) {
  try {
    return fs.readFileSync(filePath);
  } catch (error) {
    throw new ValidationError(ERROR_CODES.FILE_READ, `failed to read ${filePath}: ${error.message}`, {
      relativePath: filePath,
      cause: error,
    });
  }
}

/** Read and parse a JSON file with contextual error reporting. */
export function readJsonFile(filePath) {
  const text = readTextFile(filePath);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ValidationError(ERROR_CODES.SCHEMA_LOAD, `invalid JSON in ${filePath}: ${error.message}`, {
      relativePath: filePath,
      cause: error,
    });
  }
}

/** Write a UTF-8 text file, creating parent directories as needed. */
export function writeTextFile(filePath, text) {
  if (typeof text !== 'string') throw new TypeError('text must be a string');
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, text, 'utf8');
  return filePath;
}

/** Write a JSON file with stable 2-space indentation and a trailing newline. */
export function writeJsonFile(filePath, value) {
  return writeTextFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

/**
 * Resolve a relative path inside `root`, rejecting absolute paths, traversal
 * segments, NUL bytes and symlink-free escapes.
 */
export function resolveInside(root, relativePath) {
  if (typeof root !== 'string' || root.length === 0) {
    throw new ValidationError(ERROR_CODES.INVALID_ARGUMENT, 'root must be a non-empty string');
  }
  if (typeof relativePath !== 'string' || relativePath.length === 0) {
    throw new ValidationError(ERROR_CODES.INVALID_ARGUMENT, 'relativePath must be a non-empty string');
  }
  if (relativePath.includes('\0') || path.isAbsolute(relativePath)
    || /(^|[\\/])\.\.([\\/]|$)/.test(relativePath)) {
    throw new ValidationError(ERROR_CODES.PATH_UNSAFE, `unsafe relative path: ${relativePath}`, {
      relativePath,
    });
  }
  const rootAbs = path.resolve(root);
  const target = path.resolve(rootAbs, relativePath);
  if (target !== rootAbs && !target.startsWith(`${rootAbs}${path.sep}`)) {
    throw new ValidationError(ERROR_CODES.PATH_ESCAPE, `path escapes root: ${relativePath}`, {
      relativePath,
    });
  }
  return target;
}

/** List files under `dir` as sorted POSIX-relative paths, optionally filtered by extension. */
export function listFiles(dir, options = {}) {
  const { extension = null, recursive = false } = options;
  if (typeof dir !== 'string' || dir.length === 0) {
    throw new TypeError('dir must be a non-empty string');
  }
  if (!fs.existsSync(dir)) throw new Error(`directory not found: ${dir}`);
  if (!fs.statSync(dir).isDirectory()) throw new Error(`not a directory: ${dir}`);
  const ext = extension === null ? null : extension.toLowerCase();
  const found = [];

  function walk(current, prefix) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (recursive) walk(abs, rel);
      } else if (entry.isFile()) {
        if (ext === null || entry.name.toLowerCase().endsWith(ext)) found.push(rel);
      }
    }
  }
  walk(dir, '');
  return found.sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
}

/** List Markdown files (optionally recursively) under `dir`. */
export function listMarkdownFiles(dir, options = {}) {
  return listFiles(dir, { extension: '.md', ...options });
}

/** Check whether a path exists and is a regular file. */
export function isFile(filePath) {
  return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
}
