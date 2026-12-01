# migrate_markdown

一次性 Markdown 归档脚本：将根目录的 Markdown 原文按稳定 ID 归档到 `content/<year>/<id>.md`，并生成 `content/manifest.json`（保留完整原始文件名映射以便回滚）。

## 用法

```bash
node scripts/migrate_markdown/migrate.mjs --dry-run   # 预演，不修改文件
node scripts/migrate_markdown/migrate.mjs             # 执行迁移
node scripts/migrate_markdown/migrate.mjs --verify    # 校验归档内容与清单摘要
node scripts/migrate_markdown/migrate.mjs --rollback  # 预演回滚
node scripts/migrate_markdown/migrate.mjs --apply-rollback  # 执行回滚
```

支持 `--root <dir>` 指向任意工作副本；幂等，重复执行不会重复写入。

## 命名与映射

- 稳定 ID：`doc-` + SHA-256(规范化文件名) 前 12 位；规范化规则见 `src/manifest.mjs`（去除 BOM `U+FEFF` 与私用区 `U+E000-U+F8FF`）。
- 年份分桶：取文件名开头的 4 位年份（如 `2026`、`2027`），无年份时归入 `undated`。
- `content/manifest.json` 记录 `originalName`、`normalizedName`、`relativePath`、`sha256`、`sizeBytes`，以及 `maps.originalToPath` / `maps.idToOriginal`。

## 回滚

`--apply-rollback` 会先校验每份归档文件的 SHA-256，再按 `originalName` 精确还原到根目录（含 BOM/私用区字符），最后删除 `content/`。注意：回滚会移除 `content/manifest.json` 及其中所有归档文件，请在确认后执行。
