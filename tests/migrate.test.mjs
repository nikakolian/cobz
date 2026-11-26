import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyMigration,
  applyRollback,
  buildMigrationPlan,
  main,
  parseArgs,
  readManifest,
  verifyArchive,
} from '../scripts/migrate_markdown/migrate.mjs';
import { createManifest } from '../src/manifest.mjs';

function withWorkspace(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cobz-migrate-'));
  try {
    return fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const write = (root, name, content) => fs.writeFileSync(path.join(root, name), content, 'utf8');

test('parseArgs validates flags and root option', () => {
  const defaults = parseArgs([]);
  assert.equal(path.isAbsolute(defaults.root), true);
  assert.equal(path.basename(defaults.root), 'cobz');
  assert.deepEqual(
    { dryRun: defaults.dryRun, rollback: defaults.rollback, applyRollback: defaults.applyRollback, verify: defaults.verify },
    { dryRun: false, rollback: false, applyRollback: false, verify: false },
  );
  assert.equal(parseArgs(['--dry-run', '--verify', '--root', '.']).dryRun, true);
  assert.equal(parseArgs(['--apply-rollback']).applyRollback, true);
  assert.throws(() => parseArgs(['--unknown']), /unknown option/);
  assert.throws(() => parseArgs(['--root']), /requires a directory/);
});

test('migration archives by stable ID, preserves bytes, and is idempotent', () => withWorkspace((root) => {
  const names = [
    '\uFEFF2026 抖音通报快\uE0003--天下财经.md',
    '2026 年度榜单--共享财经.md',
    '2027 科普测评--环太财经.md',
    '一分钟看懂--未分年.md',
  ];
  const contents = names.map((_, i) => `# 文档 ${i}\n正文\n`);
  names.forEach((n, i) => write(root, n, contents[i]));

  const dry = applyMigration(root, { dryRun: true });
  assert.equal(dry.moved, 4);
  assert.equal(fs.readdirSync(root).filter((f) => f.endsWith('.md')).length, 4);
  assert.equal(fs.existsSync(path.join(root, 'content', 'manifest.json')), false);

  const result = applyMigration(root);
  assert.equal(result.moved, 4);
  assert.equal(result.documentCount, 4);
  assert.equal(fs.readdirSync(root).filter((f) => f.endsWith('.md')).length, 0);

  const manifest = readManifest(root);
  assert.deepEqual(verifyArchive(root), []);
  manifest.documents.forEach((doc, i) => {
    const originalIndex = names.indexOf(doc.originalName);
    assert.ok(originalIndex >= 0);
    assert.equal(fs.readFileSync(path.join(root, doc.relativePath), 'utf8'), contents[originalIndex]);
    assert.equal(manifest.maps.originalToPath[doc.originalName], doc.relativePath);
  });

  const rerun = applyMigration(root);
  assert.equal(rerun.moved, 0);
  assert.equal(rerun.documentCount, 4);
  assert.equal(main(['--verify', '--root', root]), 0);
}));

test('incremental migration keeps prior mappings and adds new files', () => withWorkspace((root) => {
  write(root, '2026 甲--财经.md', 'A');
  applyMigration(root);
  write(root, '2027 乙--财经.md', 'B');
  const result = applyMigration(root);
  assert.equal(result.moved, 1);
  assert.equal(result.documentCount, 2);
  const manifest = readManifest(root);
  assert.equal(manifest.documents.length, 2);
  assert.deepEqual(verifyArchive(root), []);
}));

test('rollback restores exact original filenames and removes content/', () => withWorkspace((root) => {
  const names = ['\uFEFF2026 甲\uE000--财经.md', '2027 乙--财经.md'];
  names.forEach((n, i) => write(root, n, `content-${i}`));
  applyMigration(root);

  const dry = applyRollback(root, { dryRun: true });
  assert.equal(dry.restored, 2);
  assert.equal(fs.existsSync(path.join(root, 'content', 'manifest.json')), true);

  const rolled = applyRollback(root);
  assert.equal(rolled.restored, 2);
  assert.deepEqual(fs.readdirSync(root).sort(), [...names].sort());
  assert.equal(fs.readFileSync(path.join(root, names[0]), 'utf8'), 'content-0');
  assert.equal(fs.existsSync(path.join(root, 'content')), false);
}));

test('verifyArchive detects missing and tampered files', () => withWorkspace((root) => {
  write(root, '2026 甲--财经.md', 'A');
  write(root, '2027 乙--财经.md', 'B');
  applyMigration(root);
  const manifest = readManifest(root);
  const first = manifest.documents[0].relativePath;
  fs.unlinkSync(path.join(root, first));
  assert.ok(verifyArchive(root).some((p) => p.startsWith('missing:')));
  assert.equal(main(['--verify', '--root', root]), 1);

  // Restore the path with wrong bytes to trigger checksum mismatch.
  fs.writeFileSync(path.join(root, first), 'tampered');
  assert.ok(verifyArchive(root).some((p) => p.startsWith('content mismatch:')));
  assert.throws(() => applyRollback(root, { dryRun: true }), /archive verification failed/);
}));

test('migration refuses to overwrite a differing archived file', () => withWorkspace((root) => {
  write(root, '2026 甲--财经.md', 'A');
  applyMigration(root);
  const manifest = readManifest(root);
  const doc = manifest.documents[0];
  fs.writeFileSync(path.join(root, doc.relativePath), 'DIFFERENT');
  write(root, doc.originalName, 'A-UPDATED');
  assert.throws(() => applyMigration(root), /refusing to overwrite differing archive/);
}));

test('readManifest rejects corrupted manifest', () => withWorkspace((root) => {
  const manifest = createManifest([{ name: '2026 甲.md', bytes: Buffer.from('A') }]);
  fs.mkdirSync(path.join(root, 'content'), { recursive: true });
  fs.writeFileSync(path.join(root, 'content', 'manifest.json'), JSON.stringify({ ...manifest, schemaVersion: 99 }));
  assert.throws(() => readManifest(root), /invalid manifest/);
}));

test('main reports errors for invalid options', () => {
  assert.throws(() => main(['--bad-option']), /unknown option/);
});
