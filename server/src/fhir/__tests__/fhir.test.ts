import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import type { PatientListItem, PatientRecord } from '@zebra/shared';
import { authRoutes } from '../../auth/index.js';
import { getKnowledgeBase } from '../../knowledge/store.js';
import { fhirRoutes } from '../routes.js';

const app = Fastify();
const login = async (username: string, password: string) => {
  const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
  expect(response.statusCode).toBe(200);
  return { authorization: `Bearer ${response.json().token}` };
};
let doctor: Awaited<ReturnType<typeof login>>;
let trainee: Awaited<ReturnType<typeof login>>;
beforeAll(async () => {
  await app.register(authRoutes); await app.register(fhirRoutes);
  doctor = await login('dr.weber', 'zebra-doctor');
  trainee = await login('student.lee', 'zebra-trainee');
});
afterAll(() => app.close());

describe('synthetic doctor case library', () => {
  it('lists complete charts, without exposing the answers or claiming publication', async () => {
    const response = await app.inject({ url: '/api/doctor/patients', headers: doctor });
    expect(response.statusCode).toBe(200);
    const list = response.json<PatientListItem[]>();
    const answers = new Map([
      ['gpa-showcase-001', { diseaseId: 'ORPHA:900', name: 'Granulomatosis with polyangiitis' }],
      ['asthma-demo-001', { diseaseId: 'MONDO:0004979', name: 'Asthma' }],
      ['cf-demo-001', { diseaseId: 'ORPHA:586', name: 'Cystic fibrosis' }],
    ]);
    expect(list.map(p => p.id)).toEqual([...answers.keys()]);
    for (const item of list) {
      expect(item.dataset).toBe('Zebras synthetic case library');
      const url = `/api/doctor/patients/${item.id}`;
      const response = await app.inject({ url, headers: doctor });
      const record = response.json<PatientRecord>();
      expect(response.statusCode).toBe(200);
      expect(record).toMatchObject({ displayName: item.displayName, provenance: { dataset: item.dataset } });
      expect(record.narrative).toBeTruthy();
      expect(record.conditions.some(c => c.onset)).toBe(true);
      expect(record.observations.some(o => o.source === 'lab')).toBe(true);
      expect(record.reports.some(r => r.kind === 'lab')).toBe(true);
      expect(record.medications.some(m => m.status === 'active')).toBe(true);
      expect(record.provenance.citation).toBeUndefined();
      const answer = answers.get(item.id)!;
      expect(response.body).not.toContain(answer.diseaseId);
      expect(`${JSON.stringify(item)} ${response.body}`.toLowerCase()).not.toMatch(/published|pubmed|phenopacket/);
      expect((await app.inject({ method: 'POST', url: `${url}/reveal`, headers: doctor })).json()).toEqual(answer);
    }
    expect((await app.inject({ url: '/api/doctor/patients/pp-unknown', headers: doctor })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/doctor/patients/pp-unknown/reveal', headers: doctor })).statusCode).toBe(404);
  });

  it('picks a different curated chart for Random Next and supports bodyless selection', async () => {
    const list = (await app.inject({ url: '/api/doctor/patients', headers: doctor })).json<PatientListItem[]>();
    for (const current of list) {
      const response = await app.inject({
        method: 'POST', url: '/api/doctor/patients/random', headers: doctor, payload: { currentId: current.id },
      });
      expect(response.statusCode).toBe(200);
      expect(list.filter(p => p.id !== current.id)).toContainEqual(response.json());
    }
    expect(list).toContainEqual((await app.inject({ method: 'POST', url: '/api/doctor/patients/random', headers: doctor })).json());
  });

  it('exposes the same curated charts through FHIR with subject-scoped searches', async () => {
    const patients = (await app.inject({ url: '/fhir/Patient?_count=1&_offset=1', headers: doctor })).json();
    expect(patients.total).toBe(3);
    expect(patients.entry).toHaveLength(1);
    expect(patients.entry[0].resource.id).toBe('asthma-demo-001');
    const labs = (await app.inject({ url: '/fhir/Observation?patient=Patient/cf-demo-001', headers: doctor })).json();
    expect(labs.total).toBeGreaterThan(0);
    expect(labs.entry.every((e: {resource:{subject:{reference:string}}}) => e.resource.subject.reference === 'Patient/cf-demo-001')).toBe(true);
    expect((await app.inject({ url: '/fhir/Observation?patient=pp-unknown', headers: doctor })).json().total).toBe(0);
  });

  it('maps true and false HPO assertions and identifies lab and imaging evidence', async () => {
    const chart = (await app.inject({ url: '/api/doctor/patients/gpa-showcase-001', headers: doctor })).json<PatientRecord>();
    expect(chart.observations).toEqual(expect.arrayContaining([
      expect.objectContaining({ hpoId: 'HP:0033557', assertion: 'present', source: 'lab' }),
      expect.objectContaining({ hpoId: 'HP:0033608', assertion: 'present', source: 'imaging' }),
      expect.objectContaining({ hpoId: 'HP:0033559', assertion: 'absent', source: 'lab' }),
      expect.objectContaining({ hpoId: 'HP:0000421', assertion: 'present', source: 'patient_reported' }),
    ]));
    expect(chart.reports).toContainEqual(expect.objectContaining({ kind: 'imaging', title: 'Chest CT' }));
  });

  it('uses canonical ontology labels for coded observations', async () => {
    const kb = await getKnowledgeBase();
    const patients = (await app.inject({ url: '/api/doctor/patients', headers: doctor })).json<PatientListItem[]>();
    for (const p of patients) {
      const chart = (await app.inject({ url: `/api/doctor/patients/${p.id}`, headers: doctor })).json<PatientRecord>();
      const coded = chart.observations.filter(o => o.hpoId);
      expect(coded.length).toBeGreaterThan(3);
      for (const o of coded) expect(kb.labels[kb.termIdx(o.hpoId!)!], o.hpoId).toBe(o.display);
    }
  }, 120_000);

  it('blocks unauthenticated callers and trainees from mock FHIR and doctor routes', async () => {
    for (const [method, url] of [
      ['GET', '/fhir/metadata'], ['GET', '/fhir/Patient'], ['GET', '/fhir/Patient/gpa-showcase-001'],
      ['GET', '/fhir/Observation?patient=gpa-showcase-001'], ['GET', '/api/doctor/patients'],
      ['POST', '/api/doctor/patients/random'], ['GET', '/api/doctor/patients/gpa-showcase-001'],
      ['POST', '/api/doctor/patients/gpa-showcase-001/reveal'],
    ] as const) {
      expect((await app.inject({ method, url })).statusCode).toBe(401);
      expect((await app.inject({ method, url, headers: trainee })).statusCode).toBe(403);
    }
  });
});
