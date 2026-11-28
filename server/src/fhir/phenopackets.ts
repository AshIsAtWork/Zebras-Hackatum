import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, RAW_DIR } from '../config.js';

// Phenopackets are untrusted data. Only selected fields are ever copied into FHIR.
type ObjectData = Record<string, any>;
export interface Case { id: string; packet: ObjectData; folder: string }
const derived = path.join(DATA_DIR, 'derived/phenopackets');
let cache: Case[] | undefined;
let sampleCache: Case[] | undefined;

export function cases(): Case[] {
  if (cache) return cache;
  if (!existsSync(path.join(derived, '0.1.27'))) {
    const zip = path.join(RAW_DIR, 'phenopackets/all_phenopackets.zip');
    if (!existsSync(zip)) return [];
    mkdirSync(derived, { recursive: true });
    const names = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8', maxBuffer: 10_000_000 }).split('\n');
    if (names.some(n => n.startsWith('/') || n.split('/').includes('..') || n.includes('\\'))) throw new Error('Unsafe phenopacket archive');
    execFileSync('unzip', ['-oq', zip, '-d', derived]);
  }
  const files: string[] = [];
  function walk(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && file.endsWith('.json')) files.push(file);
    }
  }
  walk(derived);
  cache = files.sort().flatMap(file => {
    try {
      const packet = JSON.parse(readFileSync(file, 'utf8'));
      if (!packet.id || !Array.isArray(packet.phenotypicFeatures)) return [];
      // Hash relative path, not packet ID: packet identifiers are neither unique nor private.
      return [{ id: `pp-${createHash('sha256').update(path.relative(derived, file)).digest('hex').slice(0, 12)}`, packet, folder: path.basename(path.dirname(file)) }];
    } catch { return []; }
  });
  return cache;
}

export function disease(c: Case) {
  const terms = [...(c.packet.diseases ?? []).map((d: any) => d.term), ...(c.packet.interpretations ?? []).map((i: any) => i.diagnosis?.disease)].filter((d: any) => d?.id && d?.label);
  return terms[0];
}
export function citation(c: Case) {
  const refs = c.packet.metaData?.externalReferences ?? [];
  const pmid = refs.find((r: any) => /PMID[:_]/i.test(r.id ?? '')) ?? refs[0];
  const match = String(pmid?.id ?? c.packet.id).match(/PMID[:_](\d+)/i);
  return { title: 'Published case report' , source: 'PubMed', url: match ? `https://pubmed.ncbi.nlm.nih.gov/${match[1]}/` : '' };
}
export function sample(): Case[] {
  if (sampleCache) return sampleCache;
  const eligible = cases().filter(c => disease(c) && c.packet.phenotypicFeatures.filter((f: any) => !f.excluded && /^HP:\d{7}$/.test(f.type?.id ?? '')).length >= 5);
  const ordered = eligible.map(c => ({ c, key: createHash('sha256').update('zebra-demo-v1'+c.id).digest('hex') }))
    .sort((a,b) => a.key.localeCompare(b.key)).map(({c}) => c);
  const seen = new Set<string>(); const selected: Case[] = [];
  for (const c of ordered) { const id = disease(c).id; if (!seen.has(id)) { selected.push(c); seen.add(id); if (selected.length === 60) return (sampleCache = selected); } }
  for (const c of ordered) { if (!selected.includes(c)) selected.push(c); if (selected.length === 60) break; }
  if (selected.length) sampleCache = selected;
  return selected;
}
function ageYears(value: any): number | undefined {
  const iso = value?.age?.iso8601duration ?? value?.iso8601duration;
  if (!iso) return undefined;
  const match = /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)D)?$/.exec(iso);
  if (!match) return undefined;
  return Math.floor(Number(match[1] ?? 0) + Number(match[2] ?? 0) / 12 + Number(match[3] ?? 0) / 365);
}
export function resources(c: Case): any[] {
  const sex = c.packet.subject?.sex === 'MALE' ? 'male' : c.packet.subject?.sex === 'FEMALE' ? 'female' : 'unknown';
  const age = ageYears(c.packet.subject?.timeAtLastEncounter);
  const diagnoses = [...(c.packet.diseases ?? []).map((d: any) => d.term), ...(c.packet.interpretations ?? []).map((i: any) => i.diagnosis?.disease)].filter(Boolean);
  const diagnosisTerms = diagnoses.flatMap((d: any) => [d.id, d.label])
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .map(v => v.toLowerCase());
  const safeText = (s: unknown) => {
    const value = String(s ?? '').toLowerCase();
    return !diagnosisTerms.some(term => value.includes(term));
  };
  const patient = { resourceType: 'Patient', id: c.id, name: [{ text: `Patient ${c.id.toUpperCase()}` }], gender: sex, ...(age === undefined ? {} : { extension: [{ url: 'https://zebra.example/fhir/StructureDefinition/age-years', valueInteger: age }] }) };
  const obs = c.packet.phenotypicFeatures.filter((f: any) => /^HP:\d{7}$/.test(f.type?.id ?? '') && safeText(f.type?.label)).map((f: any, i: number) => ({
    resourceType: 'Observation', id: `${c.id}-hp-${i}`, status: 'final', subject: { reference: `Patient/${c.id}` },
    code: { coding: [{ system: 'http://purl.obolibrary.org/obo/hp.owl', code: f.type.id, display: f.type.label ?? f.type.id }] },
    valueBoolean: !f.excluded, ...(ageYears(f.onset) === undefined ? {} : { extension: [{ url: 'https://zebra.example/fhir/StructureDefinition/onset-age-years', valueInteger: ageYears(f.onset) }] }), ...(f.excluded ? { interpretation: [{ text: 'excluded' }], note: [{ text: 'excluded' }] } : {}),
  }));
  const labs = (c.packet.measurements ?? []).filter((m: any) => safeText(m.assay?.label)).map((m: any, i: number) => ({
    resourceType: 'Observation', id: `${c.id}-lab-${i}`, status: 'final', subject: { reference: `Patient/${c.id}` },
    category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }],
    code: { text: m.assay?.label ?? 'Measurement' }, ...(m.value?.quantity ? { valueQuantity: { value: m.value.quantity.value, unit: m.value.quantity.unit?.label } } : {}),
  }));
  const ref = citation(c);
  const doc = { resourceType: 'DocumentReference', id: `${c.id}-publication`, status: 'current', subject: { reference: `Patient/${c.id}` }, description: `${age === undefined ? 'Age not reported' : `${age} years`}, ${sex}. Findings reported in published case.`, content: [{ attachment: { title: ref.title, url: ref.url || undefined, contentType: 'text/plain' } }] };
  return [patient, ...obs, ...labs, doc];
}
