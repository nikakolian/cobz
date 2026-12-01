# normalize_frontmatter

将 `content/<year>/<id>.md` 归档文档标准化：清理正文中的 BOM、私用区与零宽不可见字符、异常空白（CRLF、行尾空格、连续空行），并依据 `content/manifest.json` 中的规范化文件名生成符合 `schemas/content.schema.json` 的 YAML front matter。

规则来源：`config/content-rules.json`（栏目、主题、来源词表、风险关键词与风险等级阈值）。

## 用法

```bash
node scripts/normalize_frontmatter/normalize.mjs --dry-run              # 预演全部文档
node scripts/normalize_frontmatter/normalize.mjs                       # 执行标准化（幂等）
node scripts/normalize_frontmatter/normalize.mjs --verify              # 校验 front matter 与正文洁净度
node scripts/normalize_frontmatter/normalize.mjs --limit 10            # 仅处理前 10 篇
node scripts/normalize_frontmatter/normalize.mjs --file content/2026/doc-xxxx.md
node scripts/normalize_frontmatter/normalize.mjs --root <dir>          # 指定工作副本
```

## 幂等与字段

已带合规 front matter 且正文洁净的文档会跳过；重复执行不会叠加 front matter。

必填字段：`id`、`title`、`year`、`column`、`topic`、`source`、`original_name`、`source_sha256`、`risk_keywords`、`risk_level`、`normalized`。可选字段：`tags`、`normalized_at`。

- `source_sha256` 记录标准化前原始字节的 SHA-256（来自 `content/manifest.json`），用于校验来源与回滚追踪。
- `risk_keywords` 从规范化文件名中提取风险关键词候选，`risk_level` 按命中数量分为 `low` / `medium` / `high`。
- `original_name` 保留精确原始文件名（含 BOM/私用区字符），配合 `scripts/migrate_markdown/migrate.mjs --verify` 与回滚流程使用。

注意：对已添加 front matter 的文档执行 `migrate_markdown --verify` 会因内容摘要变化而报告 checksum mismatch；应改用 `normalize_frontmatter --verify` 校验标准化后的内容。
