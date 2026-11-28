// Knowledge sync: parses pinned upstream files in data/raw into data/derived/knowledge/kb.json.
// Run: npm -w server run sync:knowledge   (also invoked lazily by store.ts if kb.json is missing)
// Inputs are untrusted data files: parsed only, never executed.
import fs from 'node:fs';
import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { DATA_DIR, RAW_DIR } from '../config.js';
import { parseFrequency } from './frequency.js';
import type { AnnotationTuple, DiseaseData, KnowledgeData, TermData } from './types.js';

export const KB_DIR = path.join(DATA_DIR, 'derived', 'knowledge');
export const KB_FILE = path.join(KB_DIR, 'kb.json');

const SRC_ORPHA_P4 = 1;
const SRC_HPOA_ORPHA = 4;

const HPO_PURL = 'http://purl.obolibrary.org/obo/';
const ALT_ID = 'http://www.geneontology.org/formats/oboInOwl#hasAlternativeId';
const REPLACED_BY = 'http://purl.obolibrary.org/obo/IAO_0100001';

const asArray = <T>(x: T | T[] | undefined): T[] => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);
const text = (x: unknown): string => (typeof x === 'string' ? x : x == null ? '' : typeof x === 'object' && '#text' in (x as object) ? String((x as any)['#text']) : String(x));
const purlToId = (u: string) => u.replace(HPO_PURL, '').replace('_', ':');

// ---------------- HPO ----------------
interface HpoParsed {
  terms: TermData;
  index: Map<string, number>;
  version: string;
}

function parseHpo(file: string): HpoParsed {
  const graph = JSON.parse(fs.readFileSync(file, 'utf8')).graphs[0];
  const version = /releases\/(\d{4}-\d{2}-\d{2})/.exec(graph.meta?.version ?? '')?.[1] ?? 'unknown';
  const terms: TermData = { ids: [], labels: [], synonyms: [], weakSynonyms: [], parents: [], alt: {} };
  const index = new Map<string, number>();
  const replaced: [string, string][] = [];
  const alts: [string, string][] = [];
  for (const n of graph.nodes as any[]) {
    if (n.type !== 'CLASS' || !String(n.id).startsWith(HPO_PURL + 'HP_')) continue;
    const id = purlToId(n.id);
    const meta = n.meta ?? {};
    const bpv = asArray<any>(meta.basicPropertyValues);
    if (meta.deprecated) {
      const r = bpv.find((p) => p.pred === REPLACED_BY);
      if (r) replaced.push([id, purlToId(String(r.val)).replace(/^HP_/, 'HP:')]);
      continue;
    }
    const strong: string[] = [];
    const weak: string[] = [];
    for (const s of asArray<any>(meta.synonyms)) {
      const lay = String(s.synonymType ?? '').endsWith('layperson');
      (s.pred === 'hasExactSynonym' || lay ? strong : weak).push(String(s.val));
    }
    for (const p of bpv) if (p.pred === ALT_ID) alts.push([String(p.val), id]);
    index.set(id, terms.ids.length);
    terms.ids.push(id);
    terms.labels.push(String(n.lbl ?? id));
    terms.synonyms.push(strong);
    terms.weakSynonyms.push(weak);
    terms.parents.push([]);
  }
  for (const e of graph.edges as any[]) {
    if (e.pred !== 'is_a') continue;
    const s = index.get(purlToId(e.sub));
    const o = index.get(purlToId(e.obj));
    if (s !== undefined && o !== undefined) terms.parents[s].push(o);
  }
  for (const [alt, id] of [...alts, ...replaced]) {
    const i = index.get(id);
    if (i !== undefined && !index.has(alt)) terms.alt[alt] = i;
  }
  return { terms, index, version };
}

function resolveTerm(h: HpoParsed, id: string): number | undefined {
  return h.index.get(id) ?? h.terms.alt[id];
}

// Map hpoa clinical-course onset terms to Orphanet-style onset classes via the is_a closure.
const ONSET_ANCHORS: [string, string][] = [
  ['HP:0030674', 'Antenatal'],
  ['HP:0003577', 'Neonatal'], // congenital
  ['HP:0003623', 'Neonatal'],
  ['HP:0003593', 'Infancy'],
  ['HP:0011463', 'Childhood'],
  ['HP:0003621', 'Adolescent'], // juvenile
  ['HP:0003581', 'Adult'],
  ['HP:0003584', 'Elderly'], // late onset
];
function onsetClassOf(h: HpoParsed, termIdx: number): string | undefined {
  const anchors = new Map(ONSET_ANCHORS.map(([id, c]) => [h.index.get(id), c] as const));
  const seen = new Set<number>();
  const stack = [termIdx];
  while (stack.length) {
    const t = stack.pop()!;
    if (seen.has(t)) continue;
    seen.add(t);
    const c = anchors.get(t);
    if (c) {
      // Late onset is a child of adult onset; prefer the most specific anchor hit first.
      return c;
    }
    stack.push(...h.terms.parents[t]);
  }
  return undefined;
}

// ---------------- Orphadata ----------------
const xml = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  isArray: (name) =>
    ['Disorder', 'Synonym', 'ExternalReference', 'HPODisorderAssociation', 'Prevalence', 'AverageAgeOfOnset', 'TextSection', 'HPODisorderSetStatus', 'DisorderFlag', 'SummaryInformation'].includes(name),
});

function readXml(file: string): any {
  return xml.parse(fs.readFileSync(file, 'utf8'));
}
function jdborDate(file: string): string {
  const head = fs.readFileSync(file, { encoding: 'utf8', flag: 'r' }).slice(0, 600);
  return /<JDBOR date="(\d{4}-\d{2}-\d{2})/.exec(head)?.[1] ?? 'unknown';
}

interface OrphaDisorder {
  code: string;
  name: string;
  synonyms: string[];
  definition?: string;
  omimExact: string[];
  mondo?: string;
}

function parseProduct1(file: string): OrphaDisorder[] {
  const doc = readXml(file);
  const out: OrphaDisorder[] = [];
  for (const d of asArray<any>(doc.JDBOR?.DisorderList?.Disorder)) {
    const flags = asArray<any>(d.DisorderFlagList?.DisorderFlag);
    if (flags.some((f) => text(f.Label) === 'Inactive')) continue;
    const omimExact: string[] = [];
    let mondo: string | undefined;
    for (const r of asArray<any>(d.ExternalReferenceList?.ExternalReference)) {
      const rel = text(r.DisorderMappingRelation?.Name);
      if (!rel.startsWith('E ')) continue;
      if (r.Source === 'OMIM') omimExact.push('OMIM:' + text(r.Reference));
      if (r.Source === 'MONDO') mondo = 'MONDO:' + text(r.Reference);
    }
    let definition: string | undefined;
    for (const si of asArray<any>(d.SummaryInformationList?.SummaryInformation)) {
      for (const ts of asArray<any>(si.TextSectionList?.TextSection)) {
        if (text(ts.TextSectionType?.Name) === 'Definition') definition = text(ts.Contents);
      }
    }
    out.push({
      code: text(d.OrphaCode),
      name: text(d.Name),
      synonyms: asArray<any>(d.SynonymList?.Synonym).map(text),
      definition,
      omimExact,
      mondo,
    });
  }
  return out;
}

function parseProduct4(file: string): Map<string, { hpo: string; freq: string }[]> {
  const doc = readXml(file);
  const out = new Map<string, { hpo: string; freq: string }[]>();
  for (const st of asArray<any>(doc.JDBOR?.HPODisorderSetStatusList?.HPODisorderSetStatus)) {
    const d = asArray<any>(st.Disorder)[0];
    if (!d) continue;
    const list = asArray<any>(d.HPODisorderAssociationList?.HPODisorderAssociation).map((a) => ({
      hpo: text(a.HPO?.HPOId),
      freq: text(a.HPOFrequency?.Name),
    }));
    out.set(text(d.OrphaCode), list);
  }
  return out;
}

const PREV_TYPE_RANK: Record<string, number> = {
  'Point prevalence': 0,
  'Lifetime Prevalence': 1,
  'Prevalence at birth': 2,
  'Annual incidence': 3,
  'Cases/families': 4,
};
const GEO_RANK = (g: string) => (g === 'Worldwide' ? 0 : g === 'Europe' ? 1 : 2);
const VALID_CLASSES = new Set(['>1 / 1000', '6-9 / 10 000', '1-5 / 10 000', '1-9 / 100 000', '1-9 / 1 000 000', '<1 / 1 000 000']);

function parseProduct9Prev(file: string): Map<string, { cls: string; source: string }> {
  const doc = readXml(file);
  const out = new Map<string, { cls: string; source: string }>();
  for (const d of asArray<any>(doc.JDBOR?.DisorderList?.Disorder)) {
    let best: { rank: number; cls: string; source: string } | undefined;
    for (const p of asArray<any>(d.PrevalenceList?.Prevalence)) {
      if (text(p.PrevalenceValidationStatus?.Name) !== 'Validated') continue;
      const type = text(p.PrevalenceType?.Name);
      const geo = text(p.PrevalenceGeographic?.Name);
      let cls = text(p.PrevalenceClass?.Name);
      if (type === 'Cases/families' && !VALID_CLASSES.has(cls)) cls = '<1 / 1 000 000';
      if (!VALID_CLASSES.has(cls)) continue;
      const rank = (PREV_TYPE_RANK[type] ?? 5) * 10 + GEO_RANK(geo);
      if (!best || rank < best.rank) best = { rank, cls, source: `${type}, ${geo || 'unspecified region'}` };
    }
    if (best) out.set(text(d.OrphaCode), { cls: best.cls, source: best.source });
  }
  return out;
}

function parseProduct9Ages(file: string): Map<string, string[]> {
  const doc = readXml(file);
  const out = new Map<string, string[]>();
  for (const d of asArray<any>(doc.JDBOR?.DisorderList?.Disorder)) {
    const ages = asArray<any>(d.AverageAgeOfOnsetList?.AverageAgeOfOnset)
      .map((a) => text(a.Name))
      .filter((a) => a && a !== 'No data available');
    if (ages.length) out.set(text(d.OrphaCode), ages);
  }
  return out;
}

// ---------------- hpoa ----------------
interface HpoaRow {
  db: string;
  name: string;
  not: boolean;
  hpo: string;
  onset: string;
  freq: string;
  aspect: string;
}
function parseHpoa(file: string): { rows: HpoaRow[]; version: string } {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  let version = 'unknown';
  const rows: HpoaRow[] = [];
  for (const line of lines) {
    if (line.startsWith('#')) {
      const m = /^#version:\s*(\S+)/.exec(line);
      if (m) version = m[1];
      continue;
    }
    const c = line.split('\t');
    if (c.length < 11 || c[0] === 'database_id') continue;
    rows.push({ db: c[0], name: c[1], not: c[2] === 'NOT', hpo: c[3], onset: c[6], freq: c[7], aspect: c[10] });
  }
  return { rows, version };
}

// ---------------- build ----------------
interface Draft extends Omit<DiseaseData, 'annotations'> {
  ann: Map<number, { freq: number; label: string; not: boolean; onset: number; src: number }>;
}

export function buildKnowledge(rawDir = RAW_DIR): KnowledgeData {
  const t0 = Date.now();
  const log = (m: string) => console.log(`[sync ${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
  const hpo = parseHpo(path.join(rawDir, 'hpo', 'hp.json'));
  log(`HPO ${hpo.version}: ${hpo.terms.ids.length} terms`);
  const hpoa = parseHpoa(path.join(rawDir, 'hpo', 'phenotype.hpoa'));
  log(`hpoa ${hpoa.version}: ${hpoa.rows.length} rows`);
  const p1File = path.join(rawDir, 'orphadata', 'en_product1.xml');
  const orphaDate = jdborDate(p1File);
  const p1 = parseProduct1(p1File);
  log(`product1: ${p1.length} active disorders`);
  const p4 = parseProduct4(path.join(rawDir, 'orphadata', 'en_product4.xml'));
  log(`product4: ${p4.size} disorders with HPO`);
  const prev = parseProduct9Prev(path.join(rawDir, 'orphadata', 'en_product9_prev.xml'));
  const ages = parseProduct9Ages(path.join(rawDir, 'orphadata', 'en_product9_ages.xml'));
  log(`product9: ${prev.size} prevalence, ${ages.size} onset`);

  const freqLabels: string[] = [];
  const freqLabelIdx = new Map<string, number>();
  const labelIndex = (l: string) => {
    if (!l) return -1;
    let i = freqLabelIdx.get(l);
    if (i === undefined) {
      i = freqLabels.length;
      freqLabels.push(l);
      freqLabelIdx.set(l, i);
    }
    return i;
  };

  const drafts = new Map<string, Draft>();
  for (const d of p1) {
    const id = 'ORPHA:' + d.code;
    const p = prev.get(d.code);
    drafts.set(id, {
      id,
      name: d.name,
      synonyms: d.synonyms,
      definition: d.definition,
      prevalence: p?.cls,
      prevalenceSource: p?.source,
      onset: ages.get(d.code) ?? [],
      orpha: id,
      omim: d.omimExact,
      mondo: d.mondo,
      ann: new Map(),
    });
  }

  let unknownTerms = 0;
  const addAnn = (draft: Draft, hpoId: string, rawFreq: string, not: boolean, onsetId: string, src: number) => {
    const t = resolveTerm(hpo, hpoId);
    if (t === undefined) {
      unknownTerms++;
      return;
    }
    const pf = parseFrequency(rawFreq);
    const cand = {
      freq: not ? 0 : pf ? pf.value : -1,
      label: not ? 'Excluded (NOT)' : pf?.label ?? '',
      not: not || (pf?.excluded ?? false),
      onset: onsetId ? resolveTerm(hpo, onsetId) ?? -1 : -1,
      src,
    };
    const prior = draft.ann.get(t);
    if (!prior) {
      draft.ann.set(t, cand);
      return;
    }
    // Count each HPO term once per disease: prefer the frequency-bearing annotation; on ties keep
    // the earlier (Orphadata product 4 is inserted first). Provenance bits are unioned.
    const keepNew = prior.freq < 0 && cand.freq >= 0;
    const merged = keepNew ? cand : prior;
    merged.src = prior.src | cand.src;
    if (merged.onset < 0) merged.onset = keepNew ? prior.onset : cand.onset;
    draft.ann.set(t, merged);
  };

  for (const [code, list] of p4) {
    const draft = drafts.get('ORPHA:' + code);
    if (!draft) continue;
    for (const a of list) addAnn(draft, a.hpo, a.freq, false, '', SRC_ORPHA_P4);
  }

  const omimOnset = new Map<string, Set<string>>();
  for (const r of hpoa.rows) {
    if (!r.db.startsWith('ORPHA:')) continue;
    const draft = drafts.get(r.db);
    if (!draft) continue;
    const src = SRC_HPOA_ORPHA;
    if (r.aspect === 'P') addAnn(draft, r.hpo, r.freq, r.not, r.onset, src);
    else if (r.aspect === 'C' && !r.not) {
      const t = resolveTerm(hpo, r.hpo);
      const cls = t === undefined ? undefined : onsetClassOf(hpo, t);
      if (cls) {
        if (!omimOnset.has(draft.id)) omimOnset.set(draft.id, new Set());
        omimOnset.get(draft.id)!.add(cls);
      }
    }
  }
  for (const [id, set] of omimOnset) {
    const d = drafts.get(id)!;
    if (!d.onset.length) d.onset = [...set];
  }

  const diseases: DiseaseData[] = [];
  for (const d of drafts.values()) {
    const annotations: AnnotationTuple[] = [...d.ann.entries()].map(([t, a]) => [
      t,
      Math.round(a.freq * 10000) / 10000,
      labelIndex(a.label),
      a.not ? 1 : 0,
      a.onset,
      a.src,
    ]);
    const { ann: _ann, ...rest } = d;
    diseases.push({ ...rest, annotations });
  }
  const annotated = diseases.filter((d) => d.annotations.length > 0).length;
  log(`diseases: ${diseases.length} (${annotated} annotated), unknown HPO ids skipped: ${unknownTerms}`);

  return {
    version: {
      hpoa: hpoa.version,
      hpo: hpo.version,
      orphadata: orphaDate,
      builtAt: new Date().toISOString(),
      diseaseCount: diseases.length,
      annotatedDiseaseCount: annotated,
      notes: [
        'Orphadata (products 1, 4, 9) CC BY 4.0, Orphanet; HPO annotations per HPO licence (hpo.jax.org/license).',
        'Only Orphanet disease annotations are included; OMIM identifiers are cross-reference aliases only.',
        `Annotations without frequency use a default of 0.5.`,
      ],
    },
    terms: hpo.terms,
    freqLabels,
    diseases,
  };
}

export function writeKnowledge(kb: KnowledgeData, file = KB_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(kb));
  fs.renameSync(tmp, file); // atomic replace: a running server never reads a half-written file
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const kb = buildKnowledge();
  writeKnowledge(kb);
  const size = fs.statSync(KB_FILE).size;
  console.log(`wrote ${KB_FILE} (${(size / 1e6).toFixed(1)} MB)`);
}
