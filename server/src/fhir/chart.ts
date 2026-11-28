import type { EvidenceSource, PatientRecord } from '@zebra/shared';

export const AGE_URL = 'https://zebra.example/fhir/StructureDefinition/age-years';
export const SOURCE_URL = 'https://zebra.example/fhir/StructureDefinition/evidence-source';
const HPO = 'http://purl.obolibrary.org/obo/hp.owl';

interface Coding { system?: string; code?: string; display?: string }
interface Concept { coding?: Coding[]; text?: string }
interface ResourceBase<T> { resourceType: T; id: string }
export interface Patient extends ResourceBase<'Patient'> {
  name: { text: string }[];
  gender: NonNullable<PatientRecord['sex']>;
  birthDate: string;
  extension?: { url: string; valueInteger: number }[];
}
interface SubjectResource<T> extends ResourceBase<T> { subject: { reference: string } }
interface Condition extends SubjectResource<'Condition'> { code: Concept; onsetDateTime?: string }
interface Observation extends SubjectResource<'Observation'> {
  code: Concept;
  category?: Concept[];
  extension?: { url: string; valueCode: EvidenceSource }[];
  valueQuantity?: { value: number; unit?: string };
  valueString?: string;
  valueBoolean?: boolean;
  interpretation?: { text: string }[];
  effectiveDateTime?: string;
}
interface DiagnosticReport extends SubjectResource<'DiagnosticReport'> {
  category?: Concept[];
  code: Concept;
  conclusion: string;
  effectiveDateTime?: string;
}
interface MedicationStatement extends SubjectResource<'MedicationStatement'> { medicationCodeableConcept: Concept; status: string }
interface DocumentReference extends SubjectResource<'DocumentReference'> { description: string }
export type ChartResource = Patient | Condition | Observation | DiagnosticReport | MedicationStatement | DocumentReference;
export type ChartResourceType = ChartResource['resourceType'];

export const ageYears = (patient: Patient) => patient.extension?.find(e => e.url === AGE_URL)?.valueInteger;
const display = (code: Concept, fallback: string) => code.text ?? code.coding?.[0]?.display ?? fallback;
const category = (resource: { category?: Concept[] }) => resource.category?.[0]?.coding?.[0]?.code;
const reportKinds = new Map<string, PatientRecord['reports'][number]['kind']>([
  ['RAD', 'imaging'], ['LAB', 'lab'], ['PAT', 'pathology'],
]);

export function chartRecord(patient: Patient, resources: ChartResource[], dataset: string): PatientRecord {
  const record: PatientRecord = {
    id: patient.id,
    displayName: patient.name[0]!.text,
    ageYears: ageYears(patient),
    sex: patient.gender,
    conditions: [], observations: [], reports: [], medications: [],
    provenance: { dataset },
  };
  for (const resource of resources) {
    switch (resource.resourceType) {
      case 'Condition':
        record.conditions.push({ code: resource.code.coding?.[0]?.code, display: display(resource.code, 'Condition'), onset: resource.onsetDateTime });
        break;
      case 'Observation': {
        const coding = resource.code.coding?.[0];
        const hpoId = coding?.system === HPO ? coding.code : undefined;
        const reported = resource.extension?.find(e => e.url === SOURCE_URL)?.valueCode;
        const code = category(resource);
        const source = reported ?? (code === 'laboratory' ? 'lab' : code === 'imaging' ? 'imaging' : undefined);
        const value = resource.valueQuantity ? String(resource.valueQuantity.value)
          : resource.valueString ?? (typeof resource.valueBoolean === 'boolean' ? String(resource.valueBoolean) : undefined);
        record.observations.push({
          code: coding?.code, display: display(resource.code, 'Observation'), hpoId, source, value,
          unit: resource.valueQuantity?.unit, interpretation: resource.interpretation?.[0]?.text, date: resource.effectiveDateTime,
          assertion: hpoId && typeof resource.valueBoolean === 'boolean' ? (resource.valueBoolean ? 'present' : 'absent') : undefined,
        });
        break;
      }
      case 'DiagnosticReport': {
        const kind = reportKinds.get(category(resource) ?? '') ?? 'note';
        record.reports.push({ kind, title: display(resource.code, 'Report'), text: resource.conclusion, date: resource.effectiveDateTime });
        break;
      }
      case 'MedicationStatement':
        record.medications.push({ display: display(resource.medicationCodeableConcept, 'Medication'), status: resource.status });
        break;
      case 'DocumentReference':
        record.narrative = resource.description;
        break;
    }
  }
  return record;
}
