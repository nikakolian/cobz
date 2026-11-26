export interface ListFilesOptions {
  extension?: string | null;
  recursive?: boolean;
}

export declare function ensureDirectory(dir: string): string;
export declare function readTextFile(filePath: string): string;
export declare function readBytesFile(filePath: string): Buffer;
export declare function readJsonFile<T = unknown>(filePath: string): T;
export declare function writeTextFile(filePath: string, text: string): string;
export declare function writeJsonFile(filePath: string, value: unknown): string;
export declare function resolveInside(root: string, relativePath: string): string;
export declare function listFiles(dir: string, options?: ListFilesOptions): string[];
export declare function listMarkdownFiles(dir: string, options?: ListFilesOptions): string[];
export declare function isFile(filePath: string): boolean;
