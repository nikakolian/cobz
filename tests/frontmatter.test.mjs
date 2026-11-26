import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  cleanMarkdown,
  extractMetadata,
  filenameToTitle,
  formatFrontMatter,
  loadRules,
  loadSchema,
  normalizeDocument,
  parseFrontMatter,
  splitFilenameParts,
  stripInvisible,
  validateFrontMatter,
  yamlScalar,
} from '../src/frontmatter.mjs';

const schema = loadSchema();
const rules = loadRules();
const sha = 'a'.repeat(64);
const context = (normalizedName, extra = {}) => ({
  id: 'doc-0123456789ab',
  year: '2026',
  originalName: `\uFEFF${normalizedName}`,
  sourceSha256: sha,
  normalizedName,
  ...extra,
});

test('rules and schema files define required fields and thresholds', () => {
  assert.equal(schema.type, 'object');
  assert.equal(schema.additionalProperties, false);
  assert.ok(schema.required.includes('source_sha256'));
  assert.ok(schema.required.includes('risk_keywords'));
  assert.deepEqual(schema.properties.risk_level.enum, ['low', 'medium', 'high']);
  assert.equal(schema.properties.normalized.const, true);
  assert.equal(rules.schemaVersion, 1);
  assert.ok(rules.riskKeywords.length >= 10);
  assert.throws(() => loadRules(path.join(os.tmpdir(), 'missing-rules.json')));
});

test('stripInvisible removes BOM, PUA, zero-width and control characters', () => {
  assert.equal(stripInvisible('\uFEFF快\uE0003\u200B大小\u00AD单双\u2060'), '快3大小单双');
  assert.equal(stripInvisible('abc\u0000\u0007def'), 'abcdef');
  assert.equal(stripInvisible('H̲F̲3̲3̲6̲'), 'H̲F̲3̲3̲6̲');
  assert.throws(() => stripInvisible(null), TypeError);
});

test('cleanMarkdown normalizes newlines, whitespace and blank-line runs', () => {
  const raw = '\uFEFF  # 标题  \t\r\n\r\n\r\n\r\n正文\u200B内容   \r\n\n\n\n尾部  \r\n\r\n';
  assert.equal(cleanMarkdown(raw), '# 标题\n\n正文内容\n\n尾部\n');
  assert.equal(cleanMarkdown(' \n \r\n\t\n'), '');
  assert.equal(cleanMarkdown('单行'), '单行\n');
  assert.throws(() => cleanMarkdown(123), TypeError);
});

test('filenameToTitle and splitFilenameParts handle both naming conventions', () => {
  assert.equal(filenameToTitle('\uFEFF2026 抖音通报--天下财经.md'), '2026 抖音通报--天下财经');
  assert.deepEqual(splitFilenameParts('2026 抖音通报--天下财经.md'), {
    head: '2026 抖音通报',
    sourcePart: '天下财经',
  });
  assert.deepEqual(splitFilenameParts('2026安全手册：快3带赚计划平台比较--信赢财经.md'), {
    head: '2026安全手册：快3带赚计划平台比较',
    sourcePart: '信赢财经',
  });
  assert.deepEqual(splitFilenameParts('2026百科：快3大小和值预测技巧--搜狐财报.md'), {
    head: '2026百科：快3大小和值预测技巧',
    sourcePart: '搜狐财报',
  });
  assert.throws(() => filenameToTitle(''), TypeError);
});

test('extractMetadata derives column, topic, source and risk keywords', () => {
  const name = '2026 抖音整改通知快3大小双单6期必中的方法--连州财经.md';
  const fm = extractMetadata(name, context(name));
  assert.equal(fm.id, 'doc-0123456789ab');
  assert.equal(fm.year, '2026');
  assert.equal(fm.column, '通报');
  assert.equal(fm.topic, '快3');
  assert.equal(fm.source, '财经');
  assert.ok(fm.risk_keywords.includes('必中'));
  assert.ok(fm.risk_keywords.includes('快3'));
  assert.equal(fm.risk_level, 'high');
  assert.equal(fm.normalized, true);
  assert.equal(fm.source_sha256, sha);
  assert.ok(fm.tags.includes('快3'));
  assert.deepEqual(validateFrontMatter(fm, schema), []);
});

test('extractMetadata applies defaults and low risk for clean filenames', () => {
  const name = '一分钟解读--未分类出处.md';
  const fm = extractMetadata(name, context(name), { rules });
  assert.equal(fm.risk_keywords.length, 0);
  assert.equal(fm.risk_level, 'low');
  assert.equal(fm.source, '未知来源');
  assert.equal(fm.topic, '未分类');
  assert.deepEqual(validateFrontMatter(fm, schema), []);
});

test('extractMetadata validates required context fields', () => {
  const name = '2026 甲--财经.md';
  assert.throws(() => extractMetadata(name, { ...context(name), id: 'bad' }), /valid stable id/);
  assert.throws(() => extractMetadata(name, { ...context(name), year: '20xx' }), /valid year/);
  assert.throws(() => extractMetadata(name, { ...context(name), sourceSha256: 'xyz' }), /sourceSha256/);
  assert.throws(() => extractMetadata(name, { ...context(name), originalName: '' }), TypeError);
});

test('yamlScalar escapes dangerous characters and rejects non-scalars', () => {
  assert.equal(yamlScalar('a"b\\c\nd\te'), '"a\\"b\\\\c\\nd\\te"');
  assert.equal(yamlScalar(true), 'true');
  assert.throws(() => yamlScalar({}), TypeError);
});

test('formatFrontMatter and parseFrontMatter round-trip arrays and strings', () => {
  const name = '2026 抖音通报快3必中--天下财经.md';
  const fm = extractMetadata(name, context(name));
  const block = formatFrontMatter(fm);
  assert.ok(block.startsWith('---\n'));
  assert.ok(block.endsWith('---\n'));
  const parsed = parseFrontMatter(`${block}\n正文\n`);
  assert.deepEqual(parsed.metadata, fm);
  assert.equal(parsed.body, '正文\n');
  const { metadata, body } = parseFrontMatter('没有 front matter\n');
  assert.equal(metadata, null);
  assert.equal(body, '没有 front matter\n');
});

test('validateFrontMatter enforces required fields, enums, patterns and extra keys', () => {
  const name = '2026 抖音通报快3必中--天下财经.md';
  const fm = extractMetadata(name, context(name));
  assert.deepEqual(validateFrontMatter({}, schema).filter((e) => e.startsWith('missing required')).length, 11);
  const broken = { ...fm, year: '20266', risk_level: 'extreme', normalized: false, extra: 1, tags: ['a', 'a'] };
  const errors = validateFrontMatter(broken, schema);
  assert.ok(errors.some((e) => e.includes('unexpected property: extra')));
  assert.ok(errors.some((e) => e.includes('field "year"')));
  assert.ok(errors.some((e) => e.includes('field "risk_level"')));
  assert.ok(errors.some((e) => e.includes('field "normalized"')));
  assert.ok(errors.some((e) => e.includes('field "tags" must contain unique')));
  assert.ok(validateFrontMatter(null, schema).length > 0);
});

test('normalizeDocument produces clean body plus valid front matter and is idempotent', () => {
  const name = '2026 抖音直播观察快3③大小双单导师带上岸计划--宏瑞财经.md';
  const raw = '\uFEFF正文\u200B内容\r\n\r\n\r\n尾部\t \r\n';
  const first = normalizeDocument(raw, context(name));
  assert.equal(first.errors.length, 0);
  assert.equal(first.changed, true);
  assert.equal(first.metadata.source_sha256, sha);
  const { metadata, body } = parseFrontMatter(first.content);
  assert.deepEqual(metadata, first.metadata);
  assert.equal(body, '正文内容\n\n尾部\n');
  assert.deepEqual(validateFrontMatter(metadata, schema), []);

  const second = normalizeDocument(first.content, context(name));
  assert.equal(second.changed, false);
  assert.equal(second.content, first.content);
});
