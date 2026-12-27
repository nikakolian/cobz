<div align="center">

<p>
  <img src="./assets/logo.svg" alt="markdown-risk-gate logo" width="76" height="76" />
</p>

<h1>MarkdownRiskGate: Archive Cleanup & Quality Gate</h1>

<p><strong>Migrate, normalize, and audit archived Markdown with zero runtime dependencies.</strong></p>

<p>
  <img src="https://img.shields.io/badge/version-v0.2.0-0284c7?style=flat" alt="version" />
  <img src="https://img.shields.io/badge/license-MIT-16a34a?style=flat" alt="license" />
  <img src="https://img.shields.io/badge/Node.js-18%2B-22c55e?style=flat" alt="Node.js" />
  <img src="https://img.shields.io/badge/TypeScript-ESM-3178c6?style=flat" alt="TypeScript" />
</p>

<p>
  <img src="./assets/preview.svg" alt="markdown-risk-gate workspace preview" width="780" />
</p>

<p>
  <a href="#quick-start">Quick Start</a> &middot;
  <a href="#highlights">Highlights</a> &middot;
  <a href="#project-structure">Structure</a> &middot;
  <a href="#license">License</a>
</p>

</div>

> If **markdown-risk-gate** is useful in your daily workflow, consider starring the repository so more developers can discover it.

MarkdownRiskGate is a zero-dependency Node ESM toolkit with TypeScript declarations for turning messy Markdown archives into auditable, schema-ready content. It provides idempotent migration, front-matter cleanup, lexicon-driven risk classification, quality-gate reports, review queues, and incremental build summaries while keeping classified source documents read-only. Built-in node:test helpers cover environment snapshots, temporary directories, fixtures, and async assertions so maintainers can

## Highlights

- **Read-only Risk Classification.** Loads configurable lexicons and rules, normalizes text, merges risk levels, and emits classification, quality-gate, and review-queue reports without modifying archived documents.
- **Reversible Markdown Migration.** Moves root-level Markdown into content/<year>/<stable-id>.md, records exact filename mappings and hashes in manifest.json, and supports --dry-run, --verify, --rollback, and --apply
- **Front Matter Normalization.** Removes BOM, invisible characters, and abnormal whitespace; derives year/column/topic/source/risk metadata; and validates schema-compliant YAML front matter before writing.
- **CI-friendly Reporting & Test Utilities.** Generates incremental pipeline summaries, timing stats, and actionable report errors; ships environment snapshot/restore, fixture reset, temp directory, and async assertion helpers

## Quick Start

```bash
git clone https://github.com/nikakolian/markdown-risk-gate.git
cd markdown-risk-gate
node scripts/classify_risk/classify.mjs --root . --dry-run
# Run tests
node --test
```

## Project Structure

```text
markdown-risk-gate/
├── config/content-rules.json
├── config/risk-lexicon.json
├── config/validation.json
├── content/2026/doc-116710195006.md
├── content/2026/doc-12e39e6210e9.md
├── content/2026/doc-12e551bf824a.md
├── content/2026/doc-1360d7723f88.md
├── content/2026/doc-13a0b034fc7c.md
├── content/2026/doc-148bd6124e1e.md
├── content/2026/doc-157acb8bc524.md
├── content/2026/doc-16bbedc6d3b2.md
├── content/2026/doc-17b848b6849a.md
├── content/2026/doc-183df78a5b75.md
├── content/2026/doc-18ddaa3050ed.md
```

## Development & Testing

```bash
node --test
```
## License

Distributed under the MIT License. See [LICENSE](./LICENSE) for more information.
