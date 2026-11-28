// In-memory knowledge base built from the derived KnowledgeData. Holds the HPO graph, disease
// annotations, and the inverted indexes the scorer needs. Construct with KnowledgeBase.fromData
// (tests use small fixtures) or load the shared instance with getKnowledgeBase().
import fs from 'node:fs';
import { DEFAULT_UNSPECIFIED_FREQUENCY } from './frequency.js';
import type { DiseaseData, KnowledgeData } from './types.js';

export const PHENOTYPIC_ABNORMALITY = 'HP:0000118';

export interface Annotation {
  term: number;
  /** effective frequency 0..1 (unspecified -> default) */
  freq: number;
  /** frequency as published (category / fraction), undefined when unspecified */
  freqLabel?: string;
  not: boolean;
  onset: number; // term index or -1
  src: number;
}

export interface Disease {
  idx: number;
  id: string;
  name: string;
  synonyms: string[];
  definition?: string;
  prevalence?: string;
  prevalenceSource?: string;
  onset: string[];
  orpha?: string;
  omim: string[];
  mondo?: string;
  annotations: Annotation[];
}

/** Posting list: diseases annotated at or below a term, with the max effective frequency. */
interface Posting {
  d: Int32Array;
  f: Float32Array;
}

export class KnowledgeBase {
  readonly version: KnowledgeData['version'];
  readonly termIds: string[];
  readonly labels: string[];
  readonly synonyms: string[][];
  readonly weakSynonyms: string[][];
  readonly parents: number[][];
  readonly children: number[][];
  readonly diseases: Disease[];
  /** number of diseases with ≥1 annotation (denominator for background frequencies) */
  readonly annotatedCount: number;
  private readonly termIndex = new Map<string, number>();
  private readonly labelIndex = new Map<string, number>();
  private readonly diseaseIndex = new Map<string, number>();
  private readonly ancestorCache: (Int32Array | undefined)[];
  private readonly implied: (Posting | undefined)[];
  private readonly notPostings: (number[] | undefined)[];
  private readonly bg: Float64Array;
  private readonly icArr: Float64Array;
  private readonly phenoRoot: number;
  private readonly impliedCache = new Map<number, Map<number, number>>();

  private constructor(data: KnowledgeData) {
    this.version = data.version;
    const t = data.terms;
    this.termIds = t.ids;
    this.labels = t.labels;
    this.synonyms = t.synonyms;
    this.weakSynonyms = t.weakSynonyms;
    this.parents = t.parents;
    const n = t.ids.length;
    this.children = Array.from({ length: n }, () => []);
    for (let i = 0; i < n; i++) {
      this.termIndex.set(t.ids[i], i);
      this.labelIndex.set(t.labels[i].toLowerCase(), i);
      for (const p of t.parents[i]) this.children[p].push(i);
    }
    for (const [alt, i] of Object.entries(t.alt)) if (!this.termIndex.has(alt)) this.termIndex.set(alt, i);
    this.ancestorCache = new Array(n);
    this.phenoRoot = this.termIndex.get(PHENOTYPIC_ABNORMALITY) ?? -1;

    this.diseases = data.diseases.map((d: DiseaseData, idx) => ({
      idx,
      id: d.id,
      name: d.name,
      synonyms: d.synonyms,
      definition: d.definition,
      prevalence: d.prevalence,
      prevalenceSource: d.prevalenceSource,
      onset: d.onset,
      orpha: d.orpha,
      omim: d.omim,
      mondo: d.mondo,
      annotations: d.annotations.map(([term, freq, li, not, onset, src]) => ({
        term,
        freq: freq < 0 ? DEFAULT_UNSPECIFIED_FREQUENCY : freq,
        freqLabel: li >= 0 ? data.freqLabels[li] : undefined,
        not: not === 1,
        onset,
        src,
      })),
    }));
    for (const d of this.diseases) {
      this.diseaseIndex.set(d.id, d.idx);
      for (const o of d.omim) if (!this.diseaseIndex.has(o)) this.diseaseIndex.set(o, d.idx);
      if (d.mondo && !this.diseaseIndex.has(d.mondo)) this.diseaseIndex.set(d.mondo, d.idx);
    }

    // Implied postings: a disease annotated with term a also (implicitly) has every ancestor of a.
    const lists: { d: number[]; f: number[] }[] = new Array(n);
    const nots: (number[] | undefined)[] = new Array(n);
    let annotated = 0;
    for (const d of this.diseases) {
      if (!d.annotations.length) continue;
      annotated++;
      const local = this.diseaseImplied(d.idx, false);
      for (const [term, f] of local) {
        let l = lists[term];
        if (!l) l = lists[term] = { d: [], f: [] };
        l.d.push(d.idx);
        l.f.push(f);
      }
      for (const a of d.annotations) if (a.not) (nots[a.term] ??= []).push(d.idx);
    }
    this.annotatedCount = Math.max(annotated, 1);
    this.implied = lists.map((l) => (l ? { d: Int32Array.from(l.d), f: Float32Array.from(l.f) } : undefined));
    this.notPostings = nots;

    // Background frequency: mean over annotated diseases of the implied frequency, smoothed.
    // Information content: -ln(fraction of annotated diseases annotated at or below the term).
    this.bg = new Float64Array(n);
    this.icArr = new Float64Array(n);
    const N = this.annotatedCount;
    for (let i = 0; i < n; i++) {
      const p = this.implied[i];
      let sum = 0;
      if (p) for (let k = 0; k < p.f.length; k++) sum += p.f[k];
      this.bg[i] = (sum + 0.5) / (N + 1);
      this.icArr[i] = -Math.log(((p?.d.length ?? 0) + 0.5) / (N + 1));
    }
  }

  static fromData(data: KnowledgeData) {
    return new KnowledgeBase(data);
  }

  // ---------- terms ----------
  termIdx(id: string): number | undefined {
    return this.termIndex.get(id);
  }
  /** Resolve an exact (case-insensitive) HPO label to its index. */
  termByLabel(label: string): number | undefined {
    return this.labelIndex.get(label.toLowerCase());
  }
  termCount() {
    return this.termIds.length;
  }
  /** is_a closure including the term itself */
  ancestors(t: number): Int32Array {
    let a = this.ancestorCache[t];
    if (a) return a;
    const seen = new Set<number>([t]);
    const stack = [...this.parents[t]];
    while (stack.length) {
      const x = stack.pop()!;
      if (seen.has(x)) continue;
      seen.add(x);
      for (const p of this.parents[x]) stack.push(p);
    }
    a = Int32Array.from(seen);
    this.ancestorCache[t] = a;
    return a;
  }
  isAncestorOrSelf(anc: number, t: number): boolean {
    return this.ancestors(t).includes(anc);
  }
  /** descendants including self */
  descendants(t: number): number[] {
    const out: number[] = [];
    const seen = new Set<number>();
    const stack = [t];
    while (stack.length) {
      const x = stack.pop()!;
      if (seen.has(x)) continue;
      seen.add(x);
      out.push(x);
      for (const c of this.children[x]) stack.push(c);
    }
    return out;
  }
  isPhenotype(t: number): boolean {
    return this.phenoRoot >= 0 && t !== this.phenoRoot && this.ancestors(t).includes(this.phenoRoot);
  }
  ic(t: number) {
    return this.icArr[t];
  }
  background(t: number) {
    return this.bg[t];
  }
  impliedPosting(t: number): Posting | undefined {
    return this.implied[t];
  }
  notPosting(t: number): number[] | undefined {
    return this.notPostings[t];
  }

  // ---------- diseases ----------
  /** canonical disease for an id or alias (merged OMIM, MONDO) */
  disease(id: string): Disease | undefined {
    const i = this.diseaseIndex.get(id.trim().toUpperCase().replace(/^ORPHANET:/, 'ORPHA:'));
    return i === undefined ? undefined : this.diseases[i];
  }

  /** term -> max implied frequency for one disease (present annotations only; NOT excluded) */
  diseaseImplied(d: number, cache = true): Map<number, number> {
    const hit = this.impliedCache.get(d);
    if (hit) return hit;
    const m = new Map<number, number>();
    for (const a of this.diseases[d].annotations) {
      if (a.not) continue;
      for (const anc of this.ancestors(a.term)) {
        const prev = m.get(anc);
        if (prev === undefined || a.freq > prev) m.set(anc, a.freq);
      }
    }
    if (cache) {
      if (this.impliedCache.size > 2000) this.impliedCache.clear();
      this.impliedCache.set(d, m);
    }
    return m;
  }

  /** NOT/excluded annotation on t or any ancestor of t (disease lacks t) */
  diseaseExcludes(d: number, t: number): boolean {
    for (const a of this.ancestors(t)) if (this.notPostings[a]?.includes(d)) return true;
    return false;
  }
}

// ---------- shared instance ----------
let loading: Promise<KnowledgeBase> | undefined;
let loadMs = 0;

export function knowledgeLoadMs() {
  return loadMs;
}

/** Load (and build on first run, if kb.json is missing) the shared knowledge base. */
export function getKnowledgeBase(): Promise<KnowledgeBase> {
  loading ??= (async () => {
    const t0 = Date.now();
    const { KB_FILE, buildKnowledge, writeKnowledge } = await import('./sync.js');
    let data: KnowledgeData;
    if (fs.existsSync(KB_FILE)) data = JSON.parse(await fs.promises.readFile(KB_FILE, 'utf8'));
    else {
      console.warn('[knowledge] kb.json missing: building from data/raw (one-off, ~30 s)');
      data = buildKnowledge();
      writeKnowledge(data);
    }
    const kb = KnowledgeBase.fromData(data);
    loadMs = Date.now() - t0;
    console.log(`[knowledge] loaded ${kb.diseases.length} diseases, ${kb.termCount()} HPO terms in ${loadMs} ms`);
    return kb;
  })();
  loading.catch(() => (loading = undefined));
  return loading;
}
