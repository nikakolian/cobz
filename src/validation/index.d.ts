import type { ContentSchema, FrontMatterMetadata } from '../frontmatter.d.ts';
import type { ValidationConfig, ValidationIssue, ValidationError } from '../errors/index.d.ts';

export interface ValidationOptions {
  config?: ValidationConfig;
  limits?: Partial<ValidationConfig['limits']>;
  encoding?: Partial<ValidationConfig['encoding']>;
  frontMatter?: Partial<ValidationConfig['frontMatter']>;
  paths?: Partial<ValidationConfig['paths']>;
  ids?: Partial<ValidationConfig['ids']>;
  root?: string;
  schema?: ContentSchema;
  relativePath?: string;
}

export declare function resolveValidationConfig(options?: ValidationOptions): ValidationConfig;
export declare function validateRelativePath(
  relativePath: string,
  root?: string,
  options?: ValidationOptions,
): string;
export declare function resolveSafePath(root: string, relativePath: string, options?: ValidationOptions): string;
export declare function decodeUtf8(bytes: Buffer | Uint8Array, options?: ValidationOptions): string;
export declare function readValidatedText(root: string, relativePath: string, options?: ValidationOptions): string;
export declare function validateDocumentFrontMatter(
  raw: string,
  options?: ValidationOptions,
): { metadata: FrontMatterMetadata; body: string };
export declare function validateUniqueness(
  documents: Array<{ id?: string; relativePath?: string; relative_path?: string; metadata?: { id?: string } }>,
  options?: ValidationOptions,
): ValidationIssue[];
export declare function validateDigest(
  bytes: Buffer | Uint8Array,
  expectedSha256: string,
  relativePath: string,
): string;
export type { ValidationError };
