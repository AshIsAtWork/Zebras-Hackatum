import type {
  Citation, CriteriaResult, DifferentialResult, DiseaseFit, DiseaseInfo, FinalisedCase, Finding,
  FormPreview, FormTemplateInfo, ImageRef, NextStep, PatientContext, PatientListItem, PatientRecord, TreatmentReport,
} from '@zebra/shared';
import { call, qs } from './client';

export type ResearchDiagnosis = FinalisedCase['diagnosis'];
const patients = '/api/doctor/patients';
const patientPath = (id: string) => `${patients}/${encodeURIComponent(id)}`;
const diseasePath = (id: string) => `/api/knowledge/disease/${encodeURIComponent(id)}`;
const formPath = (id: string) => `/api/forms/${encodeURIComponent(id)}`;
export const doctorApi = {
  patients: (signal: AbortSignal) => call<PatientListItem[]>({ path: patients, signal }),
  random: (signal: AbortSignal, currentId?: string) => call<PatientListItem>({ path: `${patients}/random`, method: 'POST', body: currentId ? { currentId } : undefined, signal }),
  patient: (id: string, signal: AbortSignal) => call<PatientRecord>({ path: patientPath(id), signal }),
  reveal: (id: string, signal: AbortSignal) => call<ResearchDiagnosis & { citation?: Citation }>({
    path: `${patientPath(id)}/reveal`, method: 'POST', signal,
  }),
  extract: (text: string, useOpenAI: boolean, signal: AbortSignal) => call<{ findings: Finding[]; unmapped: string[] }>({
    path: '/api/engine/extract', body: { text, useOpenAI }, signal,
  }),
  searchHpo: (q: string, signal: AbortSignal) => call<Pick<Finding, 'hpoId' | 'label'>[]>({
    path: `/api/knowledge/hpo/search${qs({ q })}`, signal,
  }),
  differential: (findings: Finding[], context: PatientContext, signal: AbortSignal) => call<DifferentialResult>({
    path: '/api/engine/differential', body: { findings, context, limit: 10 }, signal,
  }),
  nextSteps: (findings: Finding[], context: PatientContext, signal: AbortSignal) => call<NextStep[]>({
    path: '/api/engine/next-steps', body: { findings, context, topK: 6 }, signal,
  }),
  /** Published classification criteria (e.g. ACR/EULAR 2022 GPA, EGPA); null when none exist for the disease. */
  criteria: (diseaseId: string, findings: Finding[], context: PatientContext, signal: AbortSignal) => call<CriteriaResult | null>({
    path: '/api/engine/criteria', body: { diseaseId, findings, context }, signal,
  }),
  searchDiseases: (q: string, signal: AbortSignal) => call<{ diseaseId: string; name: string }[]>({
    path: `/api/knowledge/diseases${qs({ q })}`, signal,
  }),
  disease: (id: string, signal: AbortSignal) => call<DiseaseInfo>({ path: diseasePath(id), signal }),
  fit: (id: string, findings: Finding[], signal: AbortSignal) => call<DiseaseFit>({
    path: `${diseasePath(id)}/fit`, body: { findings }, signal,
  }),
  treatments: (diagnosis: ResearchDiagnosis, synonyms: string[], age: number | undefined, signal: AbortSignal) => call<TreatmentReport>({
    path: `/api/treatments/${encodeURIComponent(diagnosis.diseaseId)}${qs({ name: diagnosis.name, syn: synonyms, age, country: 'Germany' })}`, signal,
  }),
  evidence: (name: string, signal: AbortSignal) => call<Citation[]>({ path: `/api/sources/evidence${qs({ q: name })}`, signal }),
  summary: (name: string, signal: AbortSignal) => call<{ summary: string; source: string; url: string } | null>({
    path: `/api/sources/summary${qs({ name })}`, signal,
  }),
  images: (diagnosis: ResearchDiagnosis, syn: string[], signal: AbortSignal) => call<ImageRef[]>({
    path: `/api/sources/images${qs({ name: diagnosis.name, diseaseId: diagnosis.diseaseId, syn })}`, signal,
  }),
  templates: (signal: AbortSignal) => call<FormTemplateInfo[]>({ path: '/api/forms/templates', signal }),
  preview: (id: string, draft: FinalisedCase, signal: AbortSignal) => call<FormPreview>({
    path: `${formPath(id)}/preview`, body: { case: draft }, signal,
  }),
  pdf: (id: string, draft: FinalisedCase, overrides: Record<string, string>, signal: AbortSignal) => call<Blob>({
    path: `${formPath(id)}/pdf`, body: { case: draft, overrides }, expect: 'blob', signal,
  }),
};
