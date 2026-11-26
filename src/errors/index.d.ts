export type ErrorCode =
  | 'E_FILE_READ'
  | 'E_FILE_TOO_LARGE'
  | 'E_EMPTY_FILE'
  | 'E_INVALID_ENCODING'
  | 'E_PATH_UNSAFE'
  | 'E_PATH_ESCAPE'
  | 'E_UNSUPPORTED_EXTENSION'
  | 'E_FRONTMATTER_MISSING'
  | 'E_FRONTMATTER_UNCLOSED'
  | 'E_FRONTMATTER_SYNTAX'
  | 'E_SCHEMA_INVALID'
  | 'E_SCHEMA_LOAD'
  | 'E_DUPLICATE_ID'
  | 'E_DUPLICATE_PATH'
  | 'E_ID_MISMATCH'
  | 'E_HASH_MISMATCH'
  | 'E_MANIFEST_INVALID'
  | 'E_BODY_DIRTY'
  | 'E_INVALID_ARGUMENT';

export type ExecutionMode = 'fail-fast' | 'continue-on-error';

export interface ValidationIssue {
  code: ErrorCode;
  message: string;
  relativePath?: string;
  field?: string;
  details?: unknown;
  cause?: string;
}

export interface ValidationReport {
  mode: ExecutionMode;
  status: 'ok' | 'failed-fast' | 'completed-with-errors';
  checked: number;
  errorCount: number;
  counts: Record<string, number>;
  truncated: boolean;
  startedAt: string;
  generatedAt: string;
  issues: ValidationIssue[];
}

export interface ValidationConfig {
  version: number;
  description: string;
  limits: {
    maxFileBytes: number;
    maxTitleLength: number;
    maxBodyChars: number;
    maxFrontMatterBytes: number;
    maxFrontMatterLines: number;
    maxProblemsInReport: number;
    maxErrorContextChars: number;
  };
  encoding: {
    default: string;
    rejectInvalidUtf8: boolean;
    rejectEmptyFile: boolean;
    rejectWhitespaceOnlyFile: boolean;
    rejectNullBytes: boolean;
    allowedBom: boolean;
  };
  frontMatter: {
    delimiter: string;
    requireDelimiters: boolean;
    requireClosingDelimiter: boolean;
    allowComments: boolean;
    strictScalarTypes: boolean;
  };
  paths: {
    allowAbsolute: boolean;
    allowParentTraversal: boolean;
    allowBackslashes: boolean;
    allowNullBytes: boolean;
    allowSymlinkEscape: boolean;
    maxRelativePathLength: number;
    expectedExtensions: string[];
  };
  ids: {
    pattern: string;
    checkDuplicates: boolean;
    checkManifestConsistency: boolean;
  };
  modes: {
    default: ExecutionMode;
    [mode: string]: string;
  };
  errorCodes: Record<string, string>;
}

export declare const ERROR_CODES: Readonly<Record<Uppercase<string> & {
  FILE_READ: 'E_FILE_READ';
  FILE_TOO_LARGE: 'E_FILE_TOO_LARGE';
  EMPTY_FILE: 'E_EMPTY_FILE';
  INVALID_ENCODING: 'E_INVALID_ENCODING';
  PATH_UNSAFE: 'E_PATH_UNSAFE';
  PATH_ESCAPE: 'E_PATH_ESCAPE';
  UNSUPPORTED_EXTENSION: 'E_UNSUPPORTED_EXTENSION';
  FRONTMATTER_MISSING: 'E_FRONTMATTER_MISSING';
  FRONTMATTER_UNCLOSED: 'E_FRONTMATTER_UNCLOSED';
  FRONTMATTER_SYNTAX: 'E_FRONTMATTER_SYNTAX';
  SCHEMA_INVALID: 'E_SCHEMA_INVALID';
  SCHEMA_LOAD: 'E_SCHEMA_LOAD';
  DUPLICATE_ID: 'E_DUPLICATE_ID';
  DUPLICATE_PATH: 'E_DUPLICATE_PATH';
  ID_MISMATCH: 'E_ID_MISMATCH';
  HASH_MISMATCH: 'E_HASH_MISMATCH';
  MANIFEST_INVALID: 'E_MANIFEST_INVALID';
  BODY_DIRTY: 'E_BODY_DIRTY';
  INVALID_ARGUMENT: 'E_INVALID_ARGUMENT';
}, ErrorCode>>;
export declare const FAIL_FAST: 'fail-fast';
export declare const CONTINUE_ON_ERROR: 'continue-on-error';
export declare const EXECUTION_MODES: readonly ExecutionMode[];

export declare function loadValidationConfig(configPath?: string): ValidationConfig;

export declare class ValidationError extends Error {
  readonly code: ErrorCode;
  readonly relativePath: string | null;
  readonly field: string | null;
  readonly details: unknown;
  readonly cause: Error | null;
  constructor(code: ErrorCode, message: string, context?: {
    relativePath?: string;
    field?: string;
    details?: unknown;
    cause?: Error;
  });
  toIssue(): ValidationIssue;
}

export declare function toIssue(
  error: unknown,
  fallbackCode?: ErrorCode,
  context?: { relativePath?: string; field?: string },
): ValidationIssue;

export declare function normalizeMode(mode?: ExecutionMode | null): ExecutionMode;

export declare class FailureReport {
  readonly mode: ExecutionMode;
  readonly issues: ValidationIssue[];
  readonly aborted: boolean;
  readonly truncated: boolean;
  readonly checked: number;
  readonly startedAt: string;
  constructor(options?: { mode?: ExecutionMode; limit?: number; startedAt?: string });
  add(
    error: ValidationError | Error | ValidationIssue | unknown,
    context?: { relativePath?: string; field?: string },
  ): ValidationIssue | null;
  run<T>(fn: () => T, context?: { relativePath?: string; field?: string }): T | null;
  throwIfFailed(): void;
  toJSON(): ValidationReport;
}

export declare function formatReport(report: FailureReport | ValidationReport): string;
export declare function writeReport(report: FailureReport | ValidationReport, filePath: string): string;
