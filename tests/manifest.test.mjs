import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ID_ALGORITHM,
  NORMALIZATION_RULES,
  SCHEMA_VERSION,
  UNDATED_BUCKET,
  createEntry,
  createManifest,
  extractYear,
  findById,
  findByOriginalName,
  hashBytes,
  makeStableId,
  normalizeFilename,
  rollbackPlan,
  validateManifest,
} from '../src/manifest.mjs';

const sample = (name, text = '# hello\n') => ({ name, bytes: Buffer.from(text, 'utf8') });

test('constants describe the manifest contract', () => {
  assert.equal(SCHEMA_VERSION, 1);
  assert.match(ID_ALGORITHM, /sha256/);
  assert.equal(NORMALIZATION_RULES.length, 2);
  assert.equal(UNDATED_BUCKET, 'undated');
});

test('normalizeFilename strips BOM and Private Use Area characters', () => {
  assert.equal(normalizeFilename('\uFEFF快\uE0003大小.md'), '快3大小.md');
  assert.equal(normalizeFilename('  \uFEFF2026 测试.md  '), '2026 测试.md');
  assert.throws(() => normalizeFilename(''), TypeError);
  assert.throws(() => normalizeFilename(null), TypeError);
});

test('makeStableId is deterministic and ignores invisible characters', () => {
  const a = makeStableId('2026 测试--财经.md');
  const b = makeStableId('\uFEFF2026 测\uF000试--财经.md');
  assert.equal(a, b);
  assert.match(a, /^doc-[0-9a-f]{12}$/);
  assert.notEqual(a, makeStableId('2026 测试--其他.md'));
});

test('extractYear handles dated and undated filenames', () => {
  assert.equal(extractYear('2026 年度榜单--财经.md'), '2026');
  assert.equal(extractYear('\uFEFF2027科普测评：快3--环太财经.md'), '2027');
  assert.equal(extractYear('一分钟看懂快3--财经.md'), 'undated');
  assert.equal(extractYear('20266 数字开头.md'), 'undated');
});

test('hashBytes validates input and hashes bytes', () => {
  assert.equal(hashBytes(Buffer.from('')), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.throws(() => hashBytes('not bytes'), TypeError);
});

test('createEntry builds a stable, safe relative path and metadata', () => {
  const name = '\uFEFF2026 抖音通报快\uE0003--天下财经.md';
  const bytes = Buffer.from('# 文档\n', 'utf8');
  const entry = createEntry(name, bytes);
  assert.equal(entry.id, makeStableId(name));
  assert.equal(entry.year, '2026');
  assert.equal(entry.originalName, name);
  assert.equal(entry.normalizedName, '2026 抖音通报快3--天下财经.md');
  assert.equal(entry.relativePath, `content/2026/${entry.id}.md`);
  assert.equal(entry.sha256, hashBytes(bytes));
  assert.equal(entry.sizeBytes, bytes.byteLength);
  assert.throws(() => createEntry('notes.txt', bytes), /unsupported file type/);
});

test('createManifest sorts documents and builds bidirectional maps', () => {
  const a = sample('\uFEFF2026 甲--财经.md', 'A');
  const b = sample('2027 乙--财经.md', 'B');
  const manifest = createManifest([b, a], { generatedAt: '2026-10-23T00:00:00.000Z' });
  assert.equal(manifest.generatedAt, '2026-10-23T00:00:00.000Z');
  assert.equal(manifest.documentCount, 2);
  assert.equal(manifest.documents[0].originalName, a.name);
  assert.equal(manifest.maps.originalToPath[a.name], manifest.documents[0].relativePath);
  assert.equal(manifest.maps.idToOriginal[manifest.documents[1].id], b.name);
  assert.deepEqual(validateManifest(manifest), []);
});

test('createManifest rejects duplicate IDs and duplicate originals', () => {
  assert.throws(() => createManifest([sample('a.md'), sample('a.md')]), /duplicate/);
  assert.throws(() => createManifest([sample('\uFEFFa.md'), sample('a.md')]), /duplicate/);
  assert.throws(() => createManifest('not an array'), TypeError);
  assert.throws(() => createManifest([{}]), TypeError);
});

test('createManifest supports custom contentRoot', () => {
  const manifest = createManifest([sample('2026 甲.md')], { contentRoot: 'archive' });
  assert.equal(manifest.documents[0].relativePath, `archive/2026/${manifest.documents[0].id}.md`);
});

test('validateManifest catches structural, safety and digest errors', () => {
  const base = createManifest([sample('2026 甲.md'), sample('2027 乙.md')]);
  assert.deepEqual(validateManifest(base), []);
  assert.ok(validateManifest(null).length > 0);
  assert.ok(validateManifest({ ...base, schemaVersion: 99 }).some((e) => e.includes('schemaVersion')));
  assert.ok(validateManifest({ ...base, documentCount: 99 }).some((e) => e.includes('documentCount')));

  const bad = structuredClone(base);
  bad.documents[0].id = 'doc-000000000000';
  bad.documents[0].relativePath = '../escape.md';
  bad.documents[0].sha256 = 'deadbeef';
  bad.documents[0].sizeBytes = -1;
  bad.documents[1].id = bad.documents[0].id;
  const errors = validateManifest(bad);
  assert.ok(errors.some((e) => e.includes('relativePath is unsafe')));
  assert.ok(errors.some((e) => e.includes('sha256 is invalid')));
  assert.ok(errors.some((e) => e.includes('sizeBytes is invalid')));
  assert.ok(errors.some((e) => e.includes('id does not match')));
  assert.ok(errors.some((e) => e.includes('duplicates')));

  const badMaps = structuredClone(base);
  badMaps.maps.originalToPath = {};
  assert.ok(validateManifest(badMaps).some((e) => e.includes('maps.originalToPath')));
});

test('lookup helpers and rollbackPlan produce exact original name mappings', () => {
  const manifest = createManifest([sample('\uFEFF2026 甲--财经.md'), sample('undated 乙.md')]);
  const doc = manifest.documents[0];
  assert.equal(findById(manifest, doc.id), doc);
  assert.equal(findById(manifest, 'doc-000000000000'), null);
  assert.equal(findByOriginalName(manifest, doc.originalName), doc);
  assert.equal(findByOriginalName(manifest, 'missing.md'), null);

  const plan = rollbackPlan(manifest);
  assert.equal(plan.length, 2);
  assert.equal(plan[0].from, doc.relativePath);
  assert.equal(plan[0].to, doc.originalName);
  assert.equal(plan[0].sha256, doc.sha256);
  assert.throws(() => rollbackPlan({ schemaVersion: 99 }), /invalid manifest/);
});
