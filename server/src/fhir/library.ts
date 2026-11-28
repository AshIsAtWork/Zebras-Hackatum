import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { PatientListItem } from '@zebra/shared';
import { DATA_DIR } from '../config.js';
import { ageYears, chartRecord, type ChartResource } from './chart.js';

const dataset = 'Zebras synthetic case library';
const fixtures = path.join(DATA_DIR, 'fixtures');
interface Entry {
  bundle: string;
  summary: string;
  insurer: { name: string; memberId: string };
  answer: { diseaseId: string; name: string };
}

function loadCase(entry: Entry) {
  const bundle = JSON.parse(readFileSync(path.join(fixtures, entry.bundle), 'utf8')) as { entry: { resource: ChartResource }[] };
  const resources = bundle.entry.map(({ resource }) => resource);
  const patients = resources.filter(resource => resource.resourceType === 'Patient');
  const patient = patients[0];
  if (patients.length !== 1 || !patient?.name[0]?.text || !patient.birthDate ||
      resources.some(r => r.resourceType !== 'Patient' && r.subject.reference !== `Patient/${patient.id}`)) {
    throw new Error(`Invalid or mixed patient records in curated fixture ${entry.bundle}`);
  }
  const listItem: PatientListItem = {
    id: patient.id, displayName: patient.name[0]!.text, ageYears: ageYears(patient),
    sex: patient.gender, summary: entry.summary, dataset,
  };
  return {
    listItem, patient, resources, answer: entry.answer,
    snapshot: { patient: chartRecord(patient, resources, dataset), birthDate: patient.birthDate, insurer: entry.insurer },
  };
}

type CuratedCase = ReturnType<typeof loadCase>;
let library: Map<string, CuratedCase> | undefined;
function cases() {
  if (library) return library;
  const manifest = JSON.parse(readFileSync(path.join(fixtures, 'case-library.json'), 'utf8')) as Entry[];
  const pairs = manifest.map(entry => {
    const chart = loadCase(entry);
    return [chart.patient.id, chart] as const;
  });
  const loaded = new Map(pairs);
  if (loaded.size !== pairs.length) throw new Error('Duplicate patient ID in synthetic case library');
  return (library = loaded);
}

export const listCases = () => [...cases().values()];
export const findCase = (id: string) => cases().get(id);
