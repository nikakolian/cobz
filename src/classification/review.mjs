/**
 * Review-queue builder and report writer for flagged documents.
 * Combines risk classification results with quality gate findings into a
 * prioritized, deterministic list for human review. Never alters source content.
 * Zero-dependency ESM module; types are declared in classification/review.d.ts.
 */
import path from 'node:path';
import { loadLexicon } from './lexicon.mjs';
import { mergeRiskLevel } from './rules.mjs';
import { writeJsonFile, writeTextFile } from '../utils/fs.mjs';

const PRIORITY_ORDER = { P1: 0, P2: 1, P3: 2 };

/** Assign a P1/P2/P3 priority using configured codes and risk score thresholds. */
export function assignPriority(findingCodes, score, reviewConfig = {}) {
  const rules = reviewConfig.priorityRules ?? {};
  const codes = new Set(Array.isArray(findingCodes) ? findingCodes : []);
  const numericScore = Number.isFinite(score) ? score : 0;
  for (const priority of ['P1', 'P2']) {
    const rule = rules[priority];
    if (!rule) continue;
    const hasCodes = Array.isArray(rule.codes) && rule.codes.length > 0;
    const hasScore = Number.isFinite(rule.minScore);
    const codeMatch = hasCodes && rule.codes.some((code) => codes.has(code));
    const scoreMatch = hasScore && numericScore >= rule.minScore;
    if (hasCodes && hasScore) {
      if (codeMatch && scoreMatch) return priority;
    } else if (codeMatch || scoreMatch) {
      return priority;
    }
  }
  return reviewConfig.defaultPriority ?? 'P3';
}

/** Build a sorted, deduplicated review queue from classification and quality gate results. */
export function buildReviewQueue(classifications, gateResults, options = {}) {
  if (!Array.isArray(classifications)) throw new TypeError('classifications must be an array');
  if (!Array.isArray(gateResults)) throw new TypeError('gateResults must be an array');
  const reviewCfg = (options.lexicon ?? loadLexicon()).review;
  const gateById = new Map(gateResults.map((r) => [r.id, r]));
  const classificationById = new Map(classifications.map((c) => [c.id, c]));
  const allIds = [...new Set([...classificationById.keys(), ...gateById.keys()])]
    .sort((a, b) => String(a).localeCompare(String(b), 'en'));
  const items = [];

  for (const id of allIds) {
    const classification = classificationById.get(id);
    const gate = gateById.get(id);
    const findings = gate?.findings ?? [];
    const codes = findings.map((f) => f.code);
    const score = classification?.score ?? 0;
    const flagged = classification?.needs_review === true || findings.length > 0
      || (classification?.risk_level && classification.risk_level !== 'low');
    if (!flagged) continue;
    const priority = assignPriority(codes, score, reviewCfg);
    const riskLevel = mergeRiskLevel(
      gate?.verdict === 'reject' ? 'high' : (classification?.risk_level ?? 'low'),
      classification?.risk_level ?? 'low',
    );
    items.push({
      id,
      relative_path: gate?.relative_path ?? classification?.relative_path ?? '',
      title: classification?.title ?? '',
      priority,
      score,
      risk_level: riskLevel,
      labels: classification?.labels ?? [],
      categories: (classification?.categories ?? []).map((c) => c.id),
      keywords: classification?.keywords ?? [],
      gate_codes: [...new Set(codes)],
      gate_findings: findings,
      reason: findings.length > 0 ? findings.map((f) => f.message).join('；')
        : (classification?.needs_review ? '命中高风险规则，需人工复核' : '风险等级需复核'),
    });
  }

  items.sort((a, b) => (PRIORITY_ORDER[a.priority] ?? 9) - (PRIORITY_ORDER[b.priority] ?? 9)
    || b.score - a.score
    || String(a.id).localeCompare(String(b.id), 'en'));
  const maxItems = Number.isInteger(reviewCfg.maxItems) && reviewCfg.maxItems > 0 ? reviewCfg.maxItems : 500;
  return {
    schemaVersion: 1,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    totalFlagged: items.length,
    truncated: items.length > maxItems,
    items: items.slice(0, maxItems),
  };
}

/** Summarize a review queue by priority, risk level and gate code. */
export function summarizeReviewQueue(queue) {
  const byPriority = { P1: 0, P2: 0, P3: 0 };
  const byRiskLevel = { high: 0, medium: 0, low: 0 };
  const byGateCode = {};
  for (const item of queue?.items ?? []) {
    byPriority[item.priority] = (byPriority[item.priority] ?? 0) + 1;
    byRiskLevel[item.risk_level] = (byRiskLevel[item.risk_level] ?? 0) + 1;
    for (const code of item.gate_codes) byGateCode[code] = (byGateCode[code] ?? 0) + 1;
  }
  return {
    totalFlagged: queue?.totalFlagged ?? 0,
    listed: queue?.items?.length ?? 0,
    truncated: queue?.truncated ?? false,
    byPriority,
    byRiskLevel,
    byGateCode,
  };
}

/** Render a review queue as human-readable Markdown for reports/quality-gate/. */
export function formatReviewMarkdown(queue, summary = summarizeReviewQueue(queue)) {
  const lines = [
    '# 风险分类与质量门禁待复核清单',
    '',
    `- 生成时间：${queue.generatedAt}`,
    `- 待复核文档：${summary.totalFlagged}（P1 ${summary.byPriority.P1} / P2 ${summary.byPriority.P2} / P3 ${summary.byPriority.P3}）`,
    `- 门禁命中：${Object.entries(summary.byGateCode).map(([k, v]) => `${k} ${v}`).join('、') || '无'}`,
    '',
    '> 本报告仅标注风险与质量问题，不改写原文事实内容。',
    '',
    '| 优先级 | 文档 ID | 风险等级 | 得分 | 风险标签 | 门禁代码 | 原因 |',
    '| --- | --- | --- | ---: | --- | --- | --- |',
  ];
  for (const item of queue.items) {
    const labels = (item.labels ?? []).join('/') || '-';
    const codes = (item.gate_codes ?? []).join(', ') || '-';
    const reason = String(item.reason ?? '').replace(/\|/g, '\\|').slice(0, 120) || '-';
    lines.push(`| ${item.priority} | ${item.id} | ${item.risk_level} | ${item.score} | ${labels} | ${codes} | ${reason} |`);
  }
  return `${lines.join('\n')}\n`;
}

/** Write the review queue as JSON and Markdown into `outputDir` (default reports/quality-gate). */
export function writeReviewQueue(queue, outputDir = 'reports/quality-gate') {
  const jsonPath = path.join(outputDir, 'review-queue.json');
  const mdPath = path.join(outputDir, 'review-queue.md');
  const summary = summarizeReviewQueue(queue);
  writeJsonFile(jsonPath, { ...queue, summary, items: queue.items });
  writeTextFile(mdPath, formatReviewMarkdown(queue, summary));
  return { jsonPath, mdPath, summary };
}
