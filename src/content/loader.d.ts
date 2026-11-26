import type { ContentRules, ContentSchema, FrontMatterMetadata } from '../frontmatter.d.ts';
import type { Manifest, ManifestDocument } from '../manifest.d.ts';

export interface ParsedDocument {
  id: string | null;
  relativePath: string;
  metadata: FrontMatterMetadata | null;
  errors: string[];
  body: string;
  cleanedBody: string;
  title: string;
  raw: string;
  sha256: string;
  sizeBytes: number;
  dirty: boolean;
}

export interface LoadedDocument extends ParsedDocument {
  absolutePath: string;
  sourceSha256: string;
}

export interface ManifestDocumentRecord extends LoadedDocument {
  entry: ManifestDocument;
}

export interface LoadOptions {
  schema?: ContentSchema;
  recursive?: boolean;
}

export interface LoadResult<T> {
  documents: T[];
  problems: string[];
  scanned?: number;
  total?: number;
}

export declare const CATALOG_VERSION: number;
export declare const CONTENT_EXTENSION: string;

export declare function loadManifest(root: string, relativePath?: string): Manifest;
export declare function parseDocument(raw: string, relativePath: string, options?: LoadOptions): ParsedDocument;
export declare function loadDocument(root: string, relativePath: string, options?: LoadOptions): LoadedDocument;
export declare function loadDocuments(dir: string, options?: LoadOptions): LoadResult<LoadedDocument>;
export declare function loadManifestDocuments(
  root: string,
  manifest?: Manifest,
  options?: LoadOptions,
): LoadResult<ManifestDocumentRecord>;
export declare function loadConfig(options?: {
  rules?: ContentRules;
  schema?: ContentSchema;
  rulesPath?: string;
  schemaPath?: string;
}): { rules: ContentRules; schema: ContentSchema };
export declare function readDocumentText(root: string, relativePath: string): string;
