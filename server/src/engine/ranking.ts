// Deterministic likelihood scorer for the research differential.
//
// logScore(d) = logPrior(d) + onsetPenalty(d) + Σ_findings weight(f) × logLR(f, d)
//   present, annotated (term or more specific):  ln(f_d / f_bg)
//   present, only a broader term annotated:       ln(ANCESTOR_DISCOUNT × f_d(anc) / f_bg(anc)), floored at the unannotated penalty
//   present, not annotated:                       UNANNOTATED_PENALTY
//   present, annotated as excluded (NOT):         EXCLUDED_PENALTY
//   absent, annotated:                            ln((1 − f_d) / (1 − f_bg)), clipped at ABSENT_FLOOR
//   absent / uncertain otherwise:                 0
// f_d is the Orphanet annotation frequency; f_bg the smoothed mean frequency over annotated diseases
// (KnowledgeBase.background). probability = softmax(logScore) over every scored candidate.
import type { Contribution, DiseaseCandidate, DifferentialResult, Finding, NextStep, PatientContext } from '@zebra/shared';
import type { Disease, KnowledgeBase } from '../knowledge/store.js';
import { effectiveWeight, type Weight } from './reliability.js';
import { testFor } from './test-map.js';

export const PARAMS = {
  EPS: 1e-4,
  UNANNOTATED_PENALTY: -1.0,
  EXCLUDED_PENALTY: -4,
  ABSENT_FLOOR: -3,
  ANCESTOR_DISCOUNT: 0.25, // tuned on a separate seed (tuning-seed-2): 0.25 > 0.5 > 1
  /** ancestors more common than this carry too little information to give partial credit */
  ANCESTOR_MAX_BG: 0.2,
  PRIOR_DAMPING: 0.3,
  DEFAULT_PREVALENCE: 1e-6,
  ONSET_PENALTY: -1.5,
};

export const DISCLAIMER = 'Relative likelihood among candidate diseases considered by Zebras; not a calibrated probability. Research prototype — not for clinical decisions.';

// Source bits from knowledge/sync.ts: Orphanet product 4 = 1, Orphanet HPOA = 4. Legacy OMIM bit 2 is rejected.
const allowed = (src: number) => src > 0 && (src & ~5) === 0;

const PREVALENCE_MIDPOINT: Record<string, number> = {
  '<1 / 1 000 000': 5e-7, '1-9 / 1 000 000': 5e-6, '1-9 / 100 000': 5e-5, '1-5 / 10 000': 3e-4, '6-9 / 10 000': 7.5e-4, '>1 / 1000': 2e-3,
};

interface Static { eligible: Uint8Array; logPrior: Float64Array }
const statics = new WeakMap<KnowledgeBase, Static>();
function staticFor(kb: KnowledgeBase): Static {
  let s = statics.get(kb);
  if (s) return s;
  const eligible = new Uint8Array(kb.diseases.length), logPrior = new Float64Array(kb.diseases.length);
  kb.diseases.forEach((d, i) => {
    eligible[i] = d.id.startsWith('ORPHA:') && d.annotations.length > 0 && d.annotations.every(a => allowed(a.src)) ? 1 : 0;
    logPrior[i] = PARAMS.PRIOR_DAMPING * Math.log(PREVALENCE_MIDPOINT[d.prevalence ?? ''] ?? PARAMS.DEFAULT_PREVALENCE);
  });
  s = { eligible, logPrior };
  statics.set(kb, s);
  return s;
}

// ---------- onset ----------
const ONSET_RANGES: Record<string, [number, number]> = {
  Antenatal: [-1, 0], Neonatal: [0, 0.08], Infancy: [0.08, 2], Childhood: [2, 11], Adolescent: [11, 18], Adult: [16, 66], Elderly: [60, 130],
};
/** Penalty when the patient's onset (or current age) is clearly incompatible with every Orphanet onset class. */
function onsetPenalty(d: Disease, context?: PatientContext): number {
  if (!d.onset.length || d.onset.includes('All ages')) return 0;
  const ranges = d.onset.map(o => ONSET_RANGES[o]).filter(Boolean);
  if (!ranges.length) return 0;
  if (context?.onsetAgeYears !== undefined) {
    const a = context.onsetAgeYears;
    // allow a margin of a few years / factor of two around each class
    return ranges.some(([lo, hi]) => a >= lo / 2 - 1 && a <= hi * 2 + 2) ? 0 : PARAMS.ONSET_PENALTY;
  }
  if (context?.ageYears !== undefined) return ranges.some(([lo]) => lo <= context.ageYears! + 1) ? 0 : PARAMS.ONSET_PENALTY;
  return 0;
}

// ---------- evidence preparation ----------
type Status = 'scored' | 'uncertain' | 'unknown' | 'conflict' | 'duplicate' | 'covered' | 'zero';
interface Item { f: Finding; term?: number; weight: Weight; status: Status; coveredBy?: number }

function prepare(kb: KnowledgeBase, findings: Finding[], context?: PatientContext): Item[] {
  const items: Item[] = findings.map(f => ({ f, term: kb.termIdx(f.hpoId), weight: effectiveWeight(f, context), status: 'scored' as Status }));
  const assertions = new Map<number, Set<string>>();
  for (const it of items) {
    if (it.term === undefined) it.status = 'unknown';
    else if (it.f.assertion === 'uncertain') it.status = 'uncertain';
    else if (it.weight.value <= 0) it.status = 'zero';
    if (it.status !== 'scored') continue;
    const s = assertions.get(it.term!) ?? new Set(); s.add(it.f.assertion); assertions.set(it.term!, s);
  }
  const seen = new Set<number>();
  for (const it of items) {
    if (it.status !== 'scored') continue;
    if (assertions.get(it.term!)!.size > 1) { it.status = 'conflict'; continue; }
    if (seen.has(it.term!)) { it.status = 'duplicate'; continue; }
    seen.add(it.term!);
  }
  // A present term implied by a more specific present term is counted once, through the specific one.
  const present = items.filter(i => i.status === 'scored' && i.f.assertion === 'present');
  for (const it of present) {
    const more = present.find(o => o !== it && o.status === 'scored' && o.term !== it.term && kb.isAncestorOrSelf(it.term!, o.term!));
    if (more) { it.status = 'covered'; it.coveredBy = more.term; }
  }
  return items;
}

/** Per-term evidence arrays over all diseases. */
interface TermEvidence {
  /** best likelihood ratio (0 = no annotation at the term, below it, or at an informative ancestor) */
  lr: Float64Array;
  /** 1 when the match is at the term or below (exact), 2 when through a broader ancestor */
  how: Uint8Array;
  /** implied frequency at the term or below (absent findings) */
  freq: Float64Array;
  excluded: Set<number>;
  bg: number;
}
function termEvidence(kb: KnowledgeBase, term: number, assertion: 'present' | 'absent'): TermEvidence {
  const n = kb.diseases.length;
  const lr = new Float64Array(n), how = new Uint8Array(n), freq = new Float64Array(n);
  const bg = Math.max(kb.background(term), PARAMS.EPS);
  const own = kb.impliedPosting(term);
  if (own) for (let k = 0; k < own.d.length; k++) { const d = own.d[k]; freq[d] = own.f[k]; lr[d] = Math.max(own.f[k], PARAMS.EPS) / bg; how[d] = 1; }
  if (assertion === 'present') {
    for (const anc of kb.ancestors(term)) {
      if (anc === term || !kb.isPhenotype(anc)) continue;
      const abg = Math.max(kb.background(anc), PARAMS.EPS);
      if (abg > PARAMS.ANCESTOR_MAX_BG) continue;
      const p = kb.impliedPosting(anc);
      if (!p) continue;
      for (let k = 0; k < p.d.length; k++) {
        const d = p.d[k];
        if (how[d] === 1) continue;
        const v = PARAMS.ANCESTOR_DISCOUNT * p.f[k] / abg;
        if (v > lr[d]) { lr[d] = v; how[d] = 2; }
      }
    }
  }
  const excluded = new Set<number>();
  for (const anc of kb.ancestors(term)) for (const d of kb.notPosting(anc) ?? []) excluded.add(d);
  return { lr, how, freq, excluded, bg };
}

function logLR(ev: TermEvidence, d: number, assertion: string): number {
  if (assertion === 'present') {
    if (ev.how[d] === 1) return Math.log(ev.lr[d]);
    if (ev.excluded.has(d)) return PARAMS.EXCLUDED_PENALTY;
    if (ev.how[d] === 2) return Math.max(Math.log(ev.lr[d]), PARAMS.UNANNOTATED_PENALTY);
    return PARAMS.UNANNOTATED_PENALTY;
  }
  if (ev.how[d] === 1) return Math.max(Math.log(Math.max(1 - ev.freq[d], 1e-9) / (1 - Math.min(ev.bg, 0.99))), PARAMS.ABSENT_FLOOR);
  if (ev.excluded.has(d)) return Math.log(1 / (1 - Math.min(ev.bg, 0.99)));
  return 0;
}

// ---------- explanation ----------
const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
const freqText = (a: { freq: number; freqLabel?: string }) => a.freqLabel ?? `frequency unspecified (assumed ${pct(a.freq)})`;
function bestAnnotation(kb: KnowledgeBase, d: Disease, test: (annotated: number) => boolean) {
  return d.annotations.filter(a => !a.not && test(a.term)).sort((a, b) => b.freq - a.freq)[0];
}
function explain(kb: KnowledgeBase, d: Disease, it: Item, ev: TermEvidence | undefined, value: number): Contribution {
  const base = { findingId: it.f.id, hpoId: it.f.hpoId, label: it.f.label };
  const neutral = (reason: string): Contribution => ({ ...base, logLR: 0, kind: 'neutral', reason });
  switch (it.status) {
    case 'unknown': return neutral('Unknown HPO term: not scored.');
    case 'uncertain': return neutral('Uncertain finding: not scored.');
    case 'zero': return neutral('Reliability set to 0: not scored.');
    case 'conflict': return neutral('Recorded both present and absent: not scored until resolved.');
    case 'duplicate': return neutral('Duplicate HPO term: counted once.');
    case 'covered': return neutral(`Counted through the more specific finding ${kb.labels[it.coveredBy!]}.`);
  }
  const term = it.term!, w = it.weight.explanation, name = d.name;
  const kind: Contribution['kind'] = value > 1e-9 ? 'supports' : value < -1e-9 ? 'contradicts' : 'neutral';
  const out = (reason: string, frequency?: string): Contribution => ({ ...base, logLR: Math.round(value * 1000) / 1000, kind, reason, ...(frequency ? { frequency } : {}) });
  const bgText = `background ${pct(ev!.bg)} of annotated diseases`;
  const exact = ev!.how[d.idx] === 1 ? bestAnnotation(kb, d, a => kb.isAncestorOrSelf(term, a)) : undefined;
  const where = (a: { term: number }) => (a.term === term ? '' : ` (as more specific "${kb.labels[a.term]}")`);
  if (it.f.assertion === 'present') {
    if (exact) return out(`${it.f.label} present; annotated ${freqText(exact)} in ${name}${where(exact)} vs ${bgText}; ${w}.`, freqText(exact));
    if (ev!.excluded.has(d.idx)) return out(`${it.f.label} present but Orphanet lists it as excluded in ${name}; ${w}.`, 'Excluded (0%)');
    if (ev!.how[d.idx] === 2) {
      // The ancestor that produced the partial credit, and the annotation beneath it.
      const implied = kb.diseaseImplied(d.idx);
      let via = -1, bestV = 0;
      for (const anc of kb.ancestors(term)) {
        const abg = Math.max(kb.background(anc), PARAMS.EPS), fa = implied.get(anc);
        if (anc === term || fa === undefined || !kb.isPhenotype(anc) || abg > PARAMS.ANCESTOR_MAX_BG) continue;
        if (fa / abg > bestV) { bestV = fa / abg; via = anc; }
      }
      const broad = via < 0 ? undefined : bestAnnotation(kb, d, a => kb.isAncestorOrSelf(via, a));
      return out(`${it.f.label} present; not annotated itself, but the related "${broad ? kb.labels[broad.term] : '?'}" (${broad ? freqText(broad) : '?'}) is, under "${via < 0 ? '?' : kb.labels[via]}" — partial credit; ${w}.`, broad && freqText(broad));
    }
    return out(`${it.f.label} present but not annotated for ${name}; bounded penalty; ${w}.`);
  }
  if (exact) return out(`${it.f.label} absent; annotated ${freqText(exact)} in ${name}${where(exact)}, so its absence ${exact.freq >= 0.3 ? 'counts against' : 'barely counts against'} it; ${w}.`, freqText(exact));
  if (ev!.excluded.has(d.idx)) return out(`${it.f.label} absent, consistent with Orphanet listing it as excluded in ${name}; ${w}.`, 'Excluded (0%)');
  return out(`${it.f.label} absent; not annotated for ${name}, no effect.`);
}

// ---------- differential ----------
interface Ranking { items: Item[]; evidence: Map<Item, TermEvidence>; scores: { d: number; s: number }[]; max: number; z: number; logPrior: Float64Array }

/** Score every candidate (no explanations). Sorted by descending logScore. */
function rank(kb: KnowledgeBase, findings: Finding[], context?: PatientContext): Ranking {
  const { eligible, logPrior } = staticFor(kb);
  const items = prepare(kb, findings, context);
  const scored = items.filter(i => i.status === 'scored');
  const evidence = new Map<Item, TermEvidence>();
  for (const it of scored) evidence.set(it, termEvidence(kb, it.term!, it.f.assertion as 'present' | 'absent'));

  // Candidates: at least one present finding annotated at its term or below.
  const isCand = new Uint8Array(kb.diseases.length);
  const cands: number[] = [];
  for (const it of scored) {
    if (it.f.assertion !== 'present') continue;
    const ev = evidence.get(it)!;
    for (let d = 0; d < ev.how.length; d++) if (ev.how[d] === 1 && eligible[d] && !isCand[d]) { isCand[d] = 1; cands.push(d); }
  }
  const scores = cands.map(d => {
    let s = logPrior[d] + onsetPenalty(kb.diseases[d], context);
    for (const it of scored) s += it.weight.value * logLR(evidence.get(it)!, d, it.f.assertion);
    return { d, s };
  });
  const max = scores.reduce((m, x) => Math.max(m, x.s), -Infinity);
  const z = scores.reduce((sum, x) => sum + Math.exp(x.s - max), 0);
  scores.sort((a, b) => b.s - a.s || kb.diseases[a.d].name.localeCompare(kb.diseases[b.d].name));
  return { items, evidence, scores, max, z, logPrior };
}

/** Ranked disease ids (for evaluation): 1-based rank of a disease, or undefined when not a candidate. */
export function rankOf(kb: KnowledgeBase, findings: Finding[], diseaseId: string, context?: PatientContext): { rank?: number; considered: number } {
  const target = kb.disease(diseaseId)?.idx;
  const { scores } = rank(kb, findings, context);
  const i = scores.findIndex(x => x.d === target);
  return { rank: i < 0 ? undefined : i + 1, considered: scores.length };
}

export function differential(kb: KnowledgeBase, findings: Finding[], limit = 20, context?: PatientContext): DifferentialResult {
  const start = performance.now();
  const { items, evidence, scores, max, z, logPrior } = rank(kb, findings, context);
  const candidates: DiseaseCandidate[] = scores.slice(0, limit).map(({ d, s }) => {
    const disease = kb.diseases[d];
    const contributions = items.map(it => {
      const ev = evidence.get(it);
      const value = it.status === 'scored' ? it.weight.value * logLR(ev!, d, it.f.assertion) : 0;
      return explain(kb, disease, it, ev, value);
    });
    const onset = onsetPenalty(disease, context);
    if (onset) contributions.push({ findingId: 'context:onset', hpoId: '', label: 'Age / onset', logLR: onset, kind: 'contradicts', reason: `Patient age or onset is outside the Orphanet onset classes for ${disease.name} (${disease.onset.join(', ')}).` });
    return {
      diseaseId: disease.id, name: disease.name, ...(disease.mondo ? { mondoId: disease.mondo } : {}),
      probability: Math.exp(s - max) / z,
      logScore: s,
      matchScore: Math.round(s * 100) / 100,
      prior: { logPrior: logPrior[d], ...(disease.prevalence ? { prevalence: disease.prevalence } : {}) },
      contributions,
      matchedCount: contributions.filter(c => c.kind === 'supports').length,
      contradictedCount: contributions.filter(c => c.kind === 'contradicts').length,
    };
  });
  return {
    candidates, consideredCount: scores.length,
    knowledgeVersion: { hpo: kb.version.hpo, orphadata: kb.version.orphadata },
    disclaimer: DISCLAIMER,
    timingMs: Math.round((performance.now() - start) * 10) / 10,
  };
}

// ---------- next steps ----------
/** P(finding | disease) assumed for a finding the disease is not annotated with. */
const UNANNOTATED_FREQ = 0.02;
/** organ-system level terms ("Abnormality of the skeletal system") are not actionable questions */
const NEXT_MAX_BG = 0.15;
const H = (p: number[]) => -p.reduce((s, x) => s + (x > 0 ? x * Math.log2(x) : 0), 0);

/** Unrecorded findings ranked by expected information gain (bits) over the top-10 candidates. */
export function gaps(kb: KnowledgeBase, findings: Finding[], topK = 10, context?: PatientContext): NextStep[] {
  const top = differential(kb, findings, 10, context).candidates;
  if (top.length < 2) return [];
  const total = top.reduce((s, c) => s + c.probability, 0);
  const prior = top.map(c => c.probability / total);
  const diseases = top.map(c => kb.disease(c.diseaseId)!);
  const recorded = findings.flatMap(f => { const t = kb.termIdx(f.hpoId); return t === undefined ? [] : [t]; });
  const related = (a: number, b: number) => kb.isAncestorOrSelf(a, b) || kb.isAncestorOrSelf(b, a);
  const terms = new Set<number>();
  for (const d of diseases) for (const a of d.annotations)
    if (!a.not && kb.isPhenotype(a.term) && !(kb.background(a.term) > NEXT_MAX_BG && kb.children[a.term].length > 0) && !recorded.some(r => related(r, a.term))) terms.add(a.term);

  const h0 = H(prior);
  const ranked = [...terms].map(term => {
    const like = diseases.map(d => kb.diseaseImplied(d.idx).get(term) ?? UNANNOTATED_FREQ);
    const pYes = prior.reduce((s, p, i) => s + p * like[i], 0);
    const post = (yes: boolean) => { const v = prior.map((p, i) => p * (yes ? like[i] : 1 - like[i])); const z = v.reduce((s, x) => s + x, 0); return v.map(x => x / z); };
    const gain = h0 - (pYes * H(post(true)) + (1 - pYes) * H(post(false)));
    return { term, gain, like, pYes };
  }).filter(x => x.gain > 1e-6).sort((a, b) => b.gain - a.gain || kb.labels[a.term].localeCompare(kb.labels[b.term]));

  const out: NextStep[] = [], usedTests = new Set<string>(), picked: number[] = [];
  for (const r of ranked) {
    if (out.length >= topK) break;
    if (picked.some(p => related(p, r.term))) continue;
    const test = testFor(kb, r.term);
    if (test.kind !== 'question' && usedTests.has(test.name)) continue;
    usedTests.add(test.name); picked.push(r.term);
    // Diseases whose expected answer differs from the pooled expectation, weighted by their likelihood.
    const ordered = r.like.map((l, i) => ({ i, delta: Math.abs(l - r.pYes), w: prior[i] * Math.abs(l - r.pYes) })).sort((a, b) => b.w - a.w);
    const names = ordered.filter((x, k) => k < 2 || x.delta >= 0.25).slice(0, 4).map(x => diseases[x.i].name);
    out.push({ hpoId: kb.termIds[r.term], label: kb.labels[r.term], expectedInfoGain: Math.round(r.gain * 1000) / 1000, test, discriminates: names });
  }
  return out;
}
