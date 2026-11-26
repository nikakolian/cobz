/**
 * Shared helpers for unit and integration tests: temporary workspaces,
 * synthetic document builders, and stable error-code assertions.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ERROR_CODES } from '../../src/errors/index.mjs';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(TESTS_DIR, '../..');
export const FIXTURES_DIR = path.join(TESTS_DIR, 'fixtures');
export const SNAPSHOTS_DIR = path.join(TESTS_DIR, 'snapshots');

/** Run `fn` inside a fresh temporary workspace and always remove it afterwards. */
export function withTempDir(fn, prefix = 'cobz-test-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/** Read a fixture file as UTF-8 text. */
export function readFixture(...segments) {
  return fs.readFileSync(path.join(FIXTURES_DIR, ...segments), 'utf8');
}

/** Read a JSON snapshot file. */
export function readSnapshot(name) {
  return JSON.parse(fs.readFileSync(path.join(SNAPSHOTS_DIR, name), 'utf8'));
}

/** Write a text file, creating parent directories as needed. */
export function writeFile(root, relativePath, content) {
  const target = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (typeof content === 'string' || Buffer.isBuffer(content)) {
    fs.writeFileSync(target, content);
  } else {
    fs.writeFileSync(target, JSON.stringify(content, null, 2));
  }
  return target;
}

/** Assert that `fn` throws a ValidationError with the expected stable code. */
export function assertErrorCode(fn, code, messagePattern) {
  assert.ok(Object.values(ERROR_CODES).includes(code), `unknown expected error code: ${code}`);
  assert.throws(fn, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (messagePattern) assert.match(error.message, messagePattern);
    return true;
  });
}

/** Deterministic stable ID for synthetic front matter documents. */
export const SAMPLE_ID = 'doc-0123456789ab';
export const SAMPLE_SHA = 'a'.repeat(64);

/** Build a minimal schema-valid front matter metadata object. */
export function makeMetadata(overrides = {}) {
  return {
    id: SAMPLE_ID,
    title: '2026 抖音通报快3必中--天下财经',
    year: '2026',
    column: '通报',
    topic: '快3',
    source: '财经',
    tags: ['快3'],
    original_name: '\uFEFF2026 抖音通报快3必中--天下财经.md',
    source_sha256: SAMPLE_SHA,
    risk_keywords: ['必中', '快3'],
    risk_level: 'high',
    normalized: true,
    ...overrides,
  };
}

/** Render metadata as a complete Markdown document with front matter and body. */
export function makeDocument(metadata = makeMetadata(), body = '正文内容。\n', options = {}) {
  const { formatFrontMatter } = requireFrontMatter();
  return `${formatFrontMatter(metadata)}${body}${options.trailing ?? ''}`;
}

function requireFrontMatter() {
  // Deferred resolution keeps this helper usable from both unit and integration suites.
  return frontMatterModule;
}

let frontMatterModule = null;
export function setFrontMatterModule(mod) {
  frontMatterModule = mod;
}
