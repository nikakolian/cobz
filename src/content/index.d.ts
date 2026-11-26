export interface CatalogEntry {
  id: string;
  title: string;
  year: string;
  column: string;
  topic: string;
  source: string;
  tags: string[];
  risk_level: 'low' | 'medium' | 'high';
  risk_keywords: string[];
  original_name: string;
  source_sha256: string;
  relative_path: string;
  size_bytes: number;
}

export interface CatalogIndexes {
  byColumn: Record<string, string[]>;
  bySource: Record<string, string[]>;
  byTag: Record<string, string[]>;
  byYear: Record<string, string[]>;
  byRiskLevel: { high: string[]; medium: string[]; low: string[] };
}

export interface Catalog {
  schemaVersion: number;
  generatedAt: string;
  documentCount: number;
  documents: CatalogEntry[];
  indexes: CatalogIndexes;
}

export interface CatalogQuery {
  column?: string | string[];
  source?: string | string[];
  year?: string | string[];
  tag?: string | string[];
  riskLevel?: string | string[];
  risk_level?: string | string[];
  q?: string;
  limit?: number;
}

export declare const UNCLASSIFIED: string;
export declare const UNKNOWN_SOURCE: string;
export declare const UNDATED: string;

export declare function normalizeCatalogEntry(doc: unknown): CatalogEntry;
export declare function buildIndexes(
  entries: CatalogEntry[],
  options?: { includeTopics?: boolean },
): Omit<CatalogIndexes, 'byRiskLevel'>;
export declare function buildCatalog(
  documents: unknown[],
  options?: { generatedAt?: string; includeTopics?: boolean },
): Catalog;
export declare function validateCatalog(catalog: unknown): string[];
export declare function queryCatalog(catalog: Catalog, filters?: CatalogQuery): CatalogEntry[];
export declare function findCatalogEntry(catalog: Catalog, id: string): CatalogEntry | null;
export declare function getIndexIds(catalog: Catalog, facet: keyof CatalogIndexes, key: string): string[];
