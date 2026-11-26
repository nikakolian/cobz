import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyNormalization,
  buildNormalizationPlan,
  main,
  parseArgs,
  readDocumentManifest,
  verifyNormalization,
} from '../scripts/normalize_frontmatter/normalize.mjs';
import { cleanMarkdown, parseFrontMatter, validateFrontMatter } from '../src/frontmatter.mjs';
import { createManifest } from '../src/manifest.mjs';

function withWorkspace(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cobz-frontmatter-'));
  try {
    return fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function seedWorkspace(root, docs) {
  const records = docs.map(({ name, text }) => ({ name, bytes: Buffer.from(text, 'utf8') }));
  const manifest = createManifest(records, { generatedAt: '2026-10-29T00:00:00.000Z' });
  fs.mkdirSync(path.join(root, 'content'), { recursive: true });
  fs.writeFileSync(path.join(root, 'content', 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  for (const doc of manifest.documents) {
    const target = path.join(root, doc.relativePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, docs.find((d) => d.name === doc.originalName).text, 'utf8');
  }
  return manifest;
}

test('parseArgs validates flags, limit, file and root', () => {
  const defaults = parseArgs([]);
  assert.equal(path.isAbsolute(defaults.root), true);
  assert.equal(path.basename(defaults.root), 'cobz');
  assert.equal(defaults.limit, null);
  assert.equal(parseArgs(['--dry-run', '--limit', '3', '--file', 'content/2026/x.md']).limit, 3);
  assert.throws(() => parseArgs(['--unknown']), /unknown option/);
  assert.throws(() => parseArgs(['--limit', '-1']), /non-negative integer/);
  assert.throws(() => parseArgs(['--root']), /requires a directory/);
  assert.throws(() => parseArgs(['--file']), /requires a relative path/);
});

test('normalization adds front matter, cleans body, and is idempotent', () => withWorkspace((root) => {
  const docs = [
    {
      name: '\uFEFF2026 抖音整改通知快\uE0003大小双单6期必中的方法--连州财经.md',
      text: '\uFEFF导师计划正文\u200B\r\n\r\n\r\n第二行  \r\n',
    },
    { name: '2027 百科：快3大小和值预测技巧--搜狐财报.md', text: '# 标题\r\n内容\r\n' },
  ];
  const manifest = seedWorkspace(root, docs);
  assert.equal(manifest.documentCount, 2);

  const dry = applyNormalization(root, { dryRun: true });
  assert.equal(dry.updated, 2);
  assert.equal(dry.problems.length, 0);
  assert.equal(parseFrontMatter(fs.readFileSync(path.join(root, manifest.documents[0].relativePath), 'utf8')).metadata, null);

  const result = applyNormalization(root, { normalizedAt: '2026-10-29T00:00:00.000Z' });
  assert.equal(result.updated, 2);
  assert.deepEqual(result.problems, []);
  const verify = verifyNormalization(root);
  assert.equal(verify.checked, 2);
  assert.deepEqual(verify.problems, []);
  assert.equal(main(['--verify', '--root', root]), 0);

  for (const doc of manifest.documents) {
    const raw = fs.readFileSync(path.join(root, doc.relativePath), 'utf8');
    const { metadata, body } = parseFrontMatter(raw);
    assert.deepEqual(validateFrontMatter(metadata), []);
    assert.equal(metadata.id, doc.id);
    assert.equal(metadata.source_sha256, doc.sha256);
    assert.equal(metadata.normalized_at, '2026-10-29T00:00:00.000Z');
    assert.equal(cleanMarkdown(body), body);
  }

  const rerun = applyNormalization(root);
  assert.equal(rerun.updated, 0);
  assert.equal(rerun.unchanged, 2);
}));

test('limit and file options select a subset of documents', () => withWorkspace((root) => {
  seedWorkspace(root, [
    { name: '2026 甲--财经.md', text: 'A' },
    { name: '2027 乙--财经.md', text: 'B' },
  ]);
  const manifest = readDocumentManifest(root);
  const firstPath = manifest.documents[0].relativePath;
  const only = applyNormalization(root, { file: firstPath });
  assert.equal(only.updated, 1);
  assert.deepEqual(only.documents, [firstPath]);
  assert.equal(verifyNormalization(root).problems.length, 1);
  const limited = applyNormalization(root, { limit: 1 });
  assert.equal(limited.updated, 1);
  assert.deepEqual(verifyNormalization(root).problems, []);
  assert.throws(() => applyNormalization(root, { file: 'content/2026/missing.md' }), /not found in manifest/);
  assert.throws(() => buildNormalizationPlan(root, { file: '../escape.md' }), /not found in manifest/);
}));

test('verifyNormalization detects missing, dirty and schema-invalid documents', () => withWorkspace((root) => {
  const manifest = seedWorkspace(root, [
    { name: '2026 甲--财经.md', text: 'A' },
    { name: '2027 乙--财经.md', text: 'B' },
  ]);
  applyNormalization(root);
  const first = manifest.documents[0].relativePath;
  const target = path.join(root, first);
  const raw = fs.readFileSync(target, 'utf8');
  fs.writeFileSync(target, raw.replace('normalized: true', 'normalized: false'));
  assert.ok(verifyNormalization(root).problems.some((p) => p.includes('field "normalized"')));
  assert.equal(main(['--verify', '--root', root]), 1);

  fs.writeFileSync(target, `${raw}\r\n\r\n\r\n尾行  `);
  assert.ok(verifyNormalization(root).problems.some((p) => p.includes('body is not clean')));
  fs.unlinkSync(target);
  assert.ok(verifyNormalization(root).problems.some((p) => p.startsWith('missing:')));
}));

test('readDocumentManifest rejects missing manifests', () => withWorkspace((root) => {
  assert.throws(() => readDocumentManifest(root), /manifest not found/);
}));
