import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Treatment, TreatmentStatus } from '../../../shared/src/index.js';
import { DATA_DIR } from '../config.js';
import { cachedFetch } from './http.js';
import { matchCondition } from './trials.js';

type Row = Record<string, any>;
const base = 'https://www.ema.europa.eu/en/documents/report/';
const urls = [base + 'medicines-output-medicines_json-report_en.json', base + 'medicines-output-orphan_designations-json-report_en.json'];
const ttl = 12 * 3600000;
const indexes = new Map<string, { expires: number; promise: Promise<{data: Row[]; stale?: boolean}> }>();
function emaData(url: string) {
  const found = indexes.get(url);
  if (found && found.expires > Date.now()) return found.promise;
  const promise = cachedFetch<{data: Row[]}>(url, { ttlMs: ttl }).then(r => ({ data: r.data.data ?? [], stale: r.stale })).catch(e => { indexes.delete(url); throw e; });
  indexes.set(url, { expires: Date.now() + ttl, promise });
  return promise;
}
export function mapEmaStatus(status: string): TreatmentStatus | undefined {
  const s = status.trim().toLowerCase();
  if (s === 'authorised') return 'authorised';
  if (s === 'withdrawn') return 'withdrawn';
  if (s === 'revoked') return 'revoked';
  if (s === 'suspended') return 'unknown'; // shared contract has no suspended status
  return undefined; // application withdrawals and refusals are not withdrawn authorisations
}
const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export function mergeTreatments(curated: Treatment[], live: Treatment[]): Treatment[] {
  // Keep source records separate. A shared ingredient does not establish product,
  // jurisdiction, indication, formulation, or regulatory status equivalence.
  const all = [...curated, ...live].map(t => ({ ...t, evidence: [...t.evidence] }));
  for (const entry of all) {
    const differing = all.some(other => other !== entry &&
      key(other.name) === key(entry.name) &&
      key(other.activeSubstance) === key(entry.activeSubstance) &&
      other.region === entry.region && other.status !== entry.status);
    if (differing) {
      entry.notes = [entry.notes, 'Potential status conflict or differing designation for this product and region; compare the separate sources and indications before use.'].filter(Boolean).join(' ');
    }
  }
  return all;
}
export function mapFdaLabel(r: Row, names: string[]): Treatment | undefined {
  const indications = Array.isArray(r.indications_and_usage) ? r.indications_and_usage.join(' ') : '';
  const substance = r.openfda?.substance_name?.[0]; const setId = r.set_id;
  const matchingSentence = indications.split(/(?<=[.!?])\s+|\n+/).find((sentence: string) => matchCondition([sentence], names, false) && /\b(indicated|treatment|treating|treat|therapy)\b/i.test(sentence) && !/\b(not indicated|not approved|contraindicated|excluded|exclusion|not established)\b/i.test(sentence));
  if (!substance || !setId || !matchingSentence) return undefined;
  if (!Array.isArray(r.openfda?.application_number) || !r.openfda.application_number.some((v: string) => /^(NDA|BLA|ANDA)\d+$/i.test(v))) return undefined;
  return { name: substance, activeSubstance: substance, status: 'unknown', region: 'US', indicationText: indications.slice(0, 1600), notes: 'Label text match only; current US approval and disease-specific indication require independent verification.', evidence: [{ title: 'FDA drug label', source: 'openFDA', url: `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(setId)}` }] };
}
export async function findTreatments(diseaseId: string, name: string, synonyms: string[]): Promise<{ treatments: Treatment[]; warnings: string[] }> {
  const warnings: string[] = [];
  let curated: Treatment[] = [];
  if (/^ORPHA:\d+$/i.test(diseaseId)) {
    try { curated = JSON.parse(await readFile(path.join(DATA_DIR, 'curated', 'treatments', `${diseaseId.replace(':', '_').toUpperCase()}.json`), 'utf8')) as Treatment[]; } catch { /* no curated data */ }
  }
  // Refuse to associate a curated record with a conflicting supplied disease name.
  if (diseaseId.toUpperCase() === 'ORPHA:900' && !matchCondition([name, ...synonyms], ['granulomatosis with polyangiitis', 'Wegener granulomatosis', 'Wegener’s granulomatosis', "Wegener's granulomatosis", 'GPA'])) {
    curated = []; warnings.push('Disease name does not match the curated ORPHA:900 record; curated treatments withheld.');
  }
  const names = [name, ...synonyms].filter(Boolean);
  const live: Treatment[] = [];
  const jobs = await Promise.allSettled([emaData(urls[0]), emaData(urls[1]), cachedFetch<Row>(`https://api.fda.gov/drug/label.json?${new URLSearchParams({search: `indications_and_usage:"${name.replace(/["\\]/g, '')}"`, limit: '20'})}`, { ttlMs: ttl })]);
  if (jobs[0].status === 'fulfilled') {
    if (jobs[0].value.stale) warnings.push('EMA medicines data is stale.');
    for (const r of jobs[0].value.data) {
      const status = mapEmaStatus(r.medicine_status ?? '');
      if (r.category !== 'Human' || !status || !matchCondition([r.therapeutic_indication ?? ''], names, false) || !r.active_substance || !r.medicine_url) continue;
      live.push({ name: r.name_of_medicine || r.active_substance, activeSubstance: r.active_substance, status, region: 'EU', indicationText: r.therapeutic_indication, notes: status === 'revoked' || String(r.medicine_status).toLowerCase() === 'suspended' ? `EMA status: ${r.medicine_status}; verify current product information.` : undefined, evidence: [{title: `EMA medicine record (${String(r.active_substance).toLowerCase()})`, url: r.medicine_url, source: 'EMA', version: r.last_updated_date}] });
    }
  } else warnings.push(`EMA medicines unavailable: ${String(jobs[0].reason)}`);
  if (jobs[1].status === 'fulfilled') {
    if (jobs[1].value.stale) warnings.push('EMA orphan designation data is stale.');
    for (const r of jobs[1].value.data) {
      if (!/^(positive|designated)$/i.test(r.status ?? '') || !matchCondition([r.intended_use ?? ''], names, false) || !r.active_substance || !r.orphan_designation_url) continue;
      live.push({ name: r.medicine_name || r.active_substance, activeSubstance: r.active_substance, status: 'designation_only', region: 'EU', indicationText: r.intended_use, notes: 'Orphan designation is not marketing authorisation.', evidence: [{ title: `EMA orphan designation ${r.eu_designation_number}`, url: r.orphan_designation_url, source: 'EMA', version: r.last_updated_date }] });
    }
  } else warnings.push(`EMA orphan designations unavailable: ${String(jobs[1].reason)}`);
  if (jobs[2].status === 'fulfilled') {
    if (jobs[2].value.stale) warnings.push('openFDA label data is stale.');
    for (const r of jobs[2].value.data.results ?? []) {
      const label = mapFdaLabel(r, names);
      if (label) live.push(label);
    }
  } else warnings.push(`openFDA labels unavailable or no results: ${String(jobs[2].reason)}`);
  warnings.push('Matching source text is not a substitute for verifying the disease-specific indication, current regulatory status, and patient eligibility.');
  // Show generic (INN) names only; brand/company names are not displayed.
  const generic = (t: Treatment): Treatment => ({ ...t, name: t.activeSubstance.toLowerCase() });
  const treatments = mergeTreatments(curated, live).map(generic);
  return { treatments, warnings };
}
