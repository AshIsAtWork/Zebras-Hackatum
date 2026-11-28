// Compact on-disk format of the derived knowledge base (data/derived/knowledge/kb.json).
// Written by sync.ts, read by store.ts. Index-based to keep the file small and loading fast.

export interface KnowledgeVersion {
  hpoa: string;
  hpo: string;
  orphadata: string;
  builtAt: string;
  diseaseCount: number;
  annotatedDiseaseCount: number;
  notes: string[];
}

export interface TermData {
  ids: string[]; // "HP:0000421"
  labels: string[];
  /** exact + layperson synonyms (used for search and extraction) */
  synonyms: string[][];
  /** other synonyms (broad/narrow/related), search only, lower rank */
  weakSynonyms: string[][];
  parents: number[][]; // is_a parents (indices)
  /** alternative / obsolete id -> current index */
  alt: Record<string, number>;
}

/** One annotation tuple: [termIdx, frequency (0..1, -1 = unspecified), freqLabelIdx (-1 none), not (0|1), onsetTermIdx (-1), srcBits (1 Orphanet product 4, 4 ORPHA hpoa)] */
export type AnnotationTuple = [number, number, number, number, number, number];

export interface DiseaseData {
  id: string; // canonical Orphanet id, e.g. ORPHA:900
  name: string;
  synonyms: string[];
  definition?: string;
  prevalence?: string; // Orphanet prevalence class, e.g. "1-9 / 100 000"
  prevalenceSource?: string; // e.g. "Point prevalence, Europe"
  onset: string[]; // Orphanet onset classes or derived from hpoa clinical-course terms
  orpha?: string; // "ORPHA:900"
  omim: string[]; // merged OMIM ids, "OMIM:608710"
  mondo?: string;
  annotations: AnnotationTuple[];
}

export interface KnowledgeData {
  version: KnowledgeVersion;
  terms: TermData;
  freqLabels: string[];
  diseases: DiseaseData[];
}
