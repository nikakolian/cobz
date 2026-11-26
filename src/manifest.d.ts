export interface ManifestDocument {
  id: string;
  year: string;
  originalName: string;
  normalizedName: string;
  relativePath: string;
  sha256: string;
  sizeBytes: number;
}

export interface Manifest {
  schemaVersion: number;
  generatedAt: string;
  idAlgorithm: string;
  normalization: string[];
  documentCount: number;
  documents: ManifestDocument[];
  maps: {
    originalToPath: Record<string, string>;
    idToOriginal: Record<string, string>;
  };
}

export interface RecordInput {
  name: string;
  bytes: Buffer | Uint8Array;
}

export interface CreateManifestOptions {
  contentRoot?: string;
  generatedAt?: string;
}

export interface RollbackOperation {
  from: string;
  to: string;
  sha256: string;
}

export declare const SCHEMA_VERSION: number;
export declare const ID_ALGORITHM: string;
export declare const NORMALIZATION_RULES: string[];
export declare const UNDATED_BUCKET: string;
export declare function normalizeFilename(name: string): string;
export declare function makeStableId(name: string): string;
export declare function extractYear(name: string): string;
export declare function hashBytes(bytes: Buffer | Uint8Array): string;
export declare function createEntry(originalName: string, bytes: Buffer | Uint8Array): ManifestDocument;
export declare function createManifest(records: RecordInput[], options?: CreateManifestOptions): Manifest;
export declare function validateManifest(manifest: unknown): string[];
export declare function findById(manifest: Manifest, id: string): ManifestDocument | null;
export declare function findByOriginalName(manifest: Manifest, originalName: string): ManifestDocument | null;
export declare function rollbackPlan(manifest: Manifest, targetRoot?: string): RollbackOperation[];
