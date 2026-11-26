export interface FrontMatterMetadata {
  id: string;
  title: string;
  year: string;
  column: string;
  topic: string;
  source: string;
  tags?: string[];
  original_name: string;
  source_sha256: string;
  risk_keywords: string[];
  risk_level: 'low' | 'medium' | 'high';
  normalized: true;
  normalized_at?: string;
}

export interface ContentRules {
  version: number;
  schemaVersion: number;
  description: string;
  cleaning: Record<string, boolean | string[]>;
  frontMatter: {
    delimiter: string;
    titleSource: string;
    maxTitleLength: number;
    defaultColumn: string;
    defaultTopic: string;
    defaultSource: string;
    maxKeywords: number;
    maxTags: number;
  };
  columns: Record<string, string[]>;
  sources: Record<string, string[]>;
  topics: Record<string, string[]>;
  riskKeywords: string[];
  riskThresholds: { high: number; medium: number };
}

export interface ContentSchema {
  $schema: string;
  $id: string;
  title: string;
  description: string;
  type: string;
  additionalProperties: boolean;
  required: string[];
  properties: Record<string, Record<string, unknown>>;
}

export interface ExtractionContext {
  id: string;
  year: string;
  originalName: string;
  sourceSha256: string;
  normalizedName: string;
}

export interface NormalizeOptions {
  rules?: ContentRules;
  schema?: ContentSchema;
  normalizedAt?: string;
}

export interface NormalizationResult {
  content: string;
  metadata: FrontMatterMetadata;
  errors: string[];
  changed: boolean;
}

export declare function loadRules(rulesPath?: string): ContentRules;
export declare function loadSchema(schemaPath?: string): ContentSchema;
export declare function stripInvisible(text: string): string;
export declare function cleanMarkdown(text: string): string;
export declare function filenameToTitle(normalizedName: string): string;
export declare function splitFilenameParts(normalizedName: string): { head: string; sourcePart: string };
export declare function extractMetadata(
  normalizedName: string,
  context: Omit<ExtractionContext, 'normalizedName'>,
  options?: { rules?: ContentRules },
): FrontMatterMetadata;
export declare function yamlScalar(value: string | number | boolean): string;
export declare function formatFrontMatter(metadata: FrontMatterMetadata): string;
export declare function parseFrontMatter(text: string): { metadata: FrontMatterMetadata | null; body: string };
export declare function validateFrontMatter(metadata: unknown, schema?: ContentSchema): string[];
export declare function normalizeDocument(
  rawText: string,
  context: ExtractionContext,
  options?: NormalizeOptions,
): NormalizationResult;
