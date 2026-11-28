// DDx evaluation on published phenopackets (phenopacket-store). Run: npm -w server run eval:ddx
// Samples cases whose diagnosis maps (OMIM → Orphanet via KB cross-references) to a scored Orphanet
// disease, ranks with the production scorer and reports top-k accuracy, then a noise experiment
// comparing reliability weighting ON vs OFF. Writes docs/eval/ddx-results.md.
import { createHash } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Finding, PatientContext } from '@zebra/shared';
import { ROOT } from '../../config.js';
import { cases, disease as diagnosisOf } from '../../fhir/phenopackets.js';
import { getKnowledgeBase, type KnowledgeBase } from '../../knowledge/store.js';
import { rankOf } from '../../engine/ranking.js';

const SAMPLE = Number(process.env.DDX_SAMPLE ?? 300);
const SEED = 'zebra-ddx-v1';

function rng(seed: string) {
  let a = parseInt(createHash('sha256').update(seed).digest('hex').slice(0, 8), 16);
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function shuffle<T>(xs: T[], r: () => number) { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function years(iso?: string) {
  const m = iso ? /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?/.exec(iso) : null;
  return m ? Number(m[1] ?? 0) + Number(m[2] ?? 0) / 12 + Number(m[3] ?? 0) / 52 + Number(m[4] ?? 0) / 365 : undefined;
}

interface EvalCase { id: string; target: string; name: string; present: string[]; absent: string[]; context: PatientContext }

export function load(kb: KnowledgeBase, seed = SEED): { sample: EvalCase[]; total: number; mappable: number } {
  const all = cases();
  const eligible: EvalCase[] = [];
  let mappable = 0;
  for (const c of all) {
    const dx = diagnosisOf(c);
    const d = dx?.id ? kb.disease(dx.id) : undefined;
    if (!d || !d.annotations.length) continue;
    mappable++;
    const feats = (c.packet.phenotypicFeatures ?? []).filter((f: any) => /^HP:\d{7}$/.test(f.type?.id ?? '') && kb.termIdx(f.type.id) !== undefined);
    const present = [...new Set<string>(feats.filter((f: any) => !f.excluded).map((f: any) => f.type.id))];
    const absent = [...new Set<string>(feats.filter((f: any) => f.excluded).map((f: any) => f.type.id))].filter(x => !present.includes(x));
    if (present.length < 3) continue;
    const onset = years(c.packet.diseases?.[0]?.onset?.age?.iso8601duration);
    const age = years(c.packet.subject?.timeAtLastEncounter?.age?.iso8601duration);
    eligible.push({ id: c.id, target: d.id, name: d.name, present, absent, context: { ...(age !== undefined ? { ageYears: age } : {}), ...(onset !== undefined ? { onsetAgeYears: onset } : {}) } });
  }
  // Deterministic sample: one case per Orphanet disease first, then a second case per disease until
  // the sample size is reached (avoids large gene cohorts dominating).
  const ordered = eligible.map(e => ({ e, k: createHash('sha256').update(seed + e.id).digest('hex') })).sort((a, b) => a.k.localeCompare(b.k)).map(x => x.e);
  const count = new Map<string, number>(), sample: EvalCase[] = [];
  for (const cap of [1, 2]) for (const e of ordered) {
    if (sample.length >= SAMPLE) break;
    if ((count.get(e.target) ?? 0) >= cap || sample.includes(e)) continue;
    count.set(e.target, (count.get(e.target) ?? 0) + 1); sample.push(e);
  }
  return { sample, total: all.length, mappable };
}

const mk = (hpoId: string, assertion: Finding['assertion'], source: Finding['source'], reliability: number, i: number): Finding =>
  ({ id: `${i}`, hpoId, label: hpoId, assertion, source, reliability });
const W = { clinician_observed: 0.85, patient_reported: 0.6 };

type Arm = (e: EvalCase, r: () => number, phenotypePool: string[]) => { findings: Finding[]; context: PatientContext };
export function clean(withAbsent: boolean): Arm {
  return e => ({ findings: [...e.present.map((h, i) => mk(h, 'present', 'clinician_observed', W.clinician_observed, i)), ...(withAbsent ? e.absent.map((h, i) => mk(h, 'absent', 'clinician_observed', W.clinician_observed, 1000 + i)) : [])], context: e.context });
}
/** Drop 30% of present findings, turn 2 present into patient-reported denials, add 2 random patient-reported complaints. */
export function noisy(weighting: 'off' | 'on' | 'on+downplays'): Arm {
  return (e, r, pool) => {
    const shuffled = shuffle(e.present, r);
    const denied = shuffled.slice(0, Math.min(2, shuffled.length - 1));
    const rest = shuffled.slice(denied.length);
    const kept = rest.filter(() => r() >= 0.3);
    if (!kept.length) kept.push(rest[0]);
    const extra: string[] = [];
    while (extra.length < 2) { const h = pool[Math.floor(r() * pool.length)]; if (!e.present.includes(h) && !extra.includes(h)) extra.push(h); }
    const w = (src: keyof typeof W) => (weighting === 'off' ? 1 : W[src]);
    const findings = [
      ...kept.map((h, i) => mk(h, 'present', 'clinician_observed', w('clinician_observed'), i)),
      ...denied.map((h, i) => mk(h, 'absent', 'patient_reported', w('patient_reported'), 100 + i)),
      ...extra.map((h, i) => mk(h, 'present', 'patient_reported', w('patient_reported'), 200 + i)),
    ];
    return { findings, context: { ...e.context, ...(weighting === 'on+downplays' ? { reportingStyle: 'downplays' as const } : {}) } };
  };
}

interface Result { name: string; n: number; top1: number; top3: number; top10: number; covered: number; mrr: number; ms: number }
export function run(kb: KnowledgeBase, name: string, sample: EvalCase[], arm: Arm, pool: string[]): Result {
  let top1 = 0, top3 = 0, top10 = 0, covered = 0, mrr = 0;
  const t0 = performance.now();
  for (const e of sample) {
    const { findings, context } = arm(e, rng(SEED + e.id), pool); // same noise draw for every weighting arm
    const { rank } = rankOf(kb, findings, e.target, context);
    if (rank === undefined) continue;
    covered++; mrr += 1 / rank;
    if (rank <= 1) top1++;
    if (rank <= 3) top3++;
    if (rank <= 10) top10++;
  }
  const n = sample.length;
  return { name, n, top1: top1 / n, top3: top3 / n, top10: top10 / n, covered: covered / n, mrr: mrr / n, ms: (performance.now() - t0) / n };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
function table(rows: Result[]) {
  return ['| Arm | n | Top-1 | Top-3 | Top-10 | Candidate coverage | MRR | ms/case |', '|---|---|---|---|---|---|---|---|',
    ...rows.map(r => `| ${r.name} | ${r.n} | ${pct(r.top1)} | ${pct(r.top3)} | ${pct(r.top10)} | ${pct(r.covered)} | ${r.mrr.toFixed(3)} | ${r.ms.toFixed(1)} |`)].join('\n');
}

async function main() {
  const kb = await getKnowledgeBase();
  const { sample, total, mappable } = load(kb);
  if (!sample.length) { console.error('No phenopackets found under data/derived/phenopackets (or data/raw/phenopackets/all_phenopackets.zip).'); process.exit(1); }
  // Random complaints are drawn from phenotype terms used anywhere in the sampled cases.
  const pool = [...new Set(sample.flatMap(e => e.present))].sort();
  const cleanRows = [run(kb, 'Clean, present only', sample, clean(false), pool), run(kb, 'Clean, present + excluded', sample, clean(true), pool)];
  const noiseRows = [run(kb, 'Noisy, weighting OFF (all reliability 1)', sample, noisy('off'), pool), run(kb, 'Noisy, weighting ON (source defaults)', sample, noisy('on'), pool), run(kb, 'Noisy, weighting ON + reportingStyle downplays', sample, noisy('on+downplays'), pool)];
  console.log(table(cleanRows)); console.log(); console.log(table(noiseRows));

  const withAbsent = sample.filter(e => e.absent.length).length;
  const md = `# DDx evaluation — phenopacket-store

Generated by \`npm -w server run eval:ddx\` (server/src/eval/ddx/run.ts) on ${new Date().toISOString().slice(0, 10)}.
Deterministic: seeded sample and noise (\`${SEED}\`); rerun reproduces these numbers for the same data.

## Versions
- Knowledge base: HPO ${kb.version.hpo}, Orphadata ${kb.version.orphadata}, HPOA ${kb.version.hpoa} (Orphanet annotations only; built ${kb.version.builtAt}).
- Cases: phenopacket-store ${process.env.PHENOPACKET_VERSION ?? '0.1.27'} (${total} phenopackets read; ${mappable} have a diagnosis that maps to an annotated Orphanet disease).
- Scorer: server/src/engine/ranking.ts (likelihood ratios from Orphanet frequencies, damped prevalence prior, onset compatibility, reliability weights).

## Method
- Sample: ${sample.length} cases covering ${new Set(sample.map(e => e.target)).size} Orphanet diseases (one case per disease first, then at most a second), each with ≥3 present HPO features (${withAbsent} also have excluded features). The phenopacket's OMIM diagnosis is mapped to Orphanet through the KB's OMIM cross-references.
- Findings: present features as clinician-observed; "excluded" features as absent where stated. Age at last encounter and disease onset age as context.
- Metric: rank of the true Orphanet disease among all scored candidates. Candidate coverage = true disease scored at all (needs ≥1 present feature annotated at that term or below).
- Noise experiment (simulated unreliable history): drop 30% of present features, convert 2 present features into **patient-reported denials** (absent), add 2 random **patient-reported complaints** drawn from phenotype terms seen in the sample. Same noise draw for every arm. OFF = every finding reliability 1; ON = source defaults (clinician-observed 0.85, patient-reported 0.6); ON + downplays additionally halves the weight of patient-reported denials.

## Results — clean cases
${table(cleanRows)}

## Results — noise experiment
${table(noiseRows)}

## Reading the numbers
- Reliability weighting ON vs OFF under noise: top-1 ${pct(noiseRows[0].top1)} → ${pct(noiseRows[1].top1)} (→ ${pct(noiseRows[2].top1)} with the downplays style), top-10 ${pct(noiseRows[0].top10)} → ${pct(noiseRows[1].top10)} (→ ${pct(noiseRows[2].top10)}).
- Adding the phenopackets' excluded features changes top-1 from ${pct(cleanRows[0].top1)} to ${pct(cleanRows[1].top1)}. Case reports often list as excluded features that the broader Orphanet group annotates as frequent, so absent-finding penalties are a known weak point.
- One parameter was tuned (partial credit for broader annotated terms, ANCESTOR_DISCOUNT 0.25 vs 0.5 vs 1) on a sample drawn with a different seed (\`tuning-seed-2\`). The case pool overlaps, so this is not a held-out estimate. The other constants follow the design brief.

## Limitations
- Mostly Mendelian, gene-centred case reports (phenopacket-store); few acquired or immune diseases such as GPA, so this says little about the vasculitis showcase.
- Orphanet annotations are per disease group and often coarser than the case's HPO terms; many OMIM entities map to broader Orphanet groups, and several OMIM ids map to the same Orphanet disease.
- Phenopacket features partly overlap the literature that curated Orphanet/HPO annotations; there is no held-out guarantee.
- Probabilities are relative within candidates and uncalibrated; ties are broken alphabetically.
- The noise model is synthetic; it shows the direction of the reliability effect, not its size in real interviews.
- Research prototype — not for clinical decisions.
`;
  const out = path.join(ROOT, 'docs/eval/ddx-results.md');
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, md);
  console.log(`\nwrote ${path.relative(ROOT, out)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(err => { console.error(err); process.exit(1); });
