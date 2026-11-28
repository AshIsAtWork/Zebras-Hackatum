import type { FastifyInstance } from 'fastify';
import { requireRole } from '../auth/index.js';
import type { ChartResource, ChartResourceType } from './chart.js';
import { findCase, listCases } from './library.js';

const related = ['Observation', 'Condition', 'DiagnosticReport', 'MedicationStatement', 'DocumentReference'] as const satisfies readonly ChartResourceType[];
const bundle = (items: ChartResource[], total = items.length) => ({
  resourceType: 'Bundle', type: 'searchset', total, entry: items.map(resource => ({ resource })),
});
const notFound = { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'not-found' }] };
type PatientParams = { id: string };

export async function fhirRoutes(app: FastifyInstance) {
  const doctor = { preHandler: requireRole('doctor') };
  app.get('/fhir/metadata', doctor, async () => ({
    resourceType: 'CapabilityStatement', status: 'active', date: '2026-01-01', kind: 'instance', fhirVersion: '4.0.1',
    format: ['json'], rest: [{ mode: 'server', resource: ['Patient', ...related].map(type => ({
      type, interaction: [{ code: type === 'Patient' ? 'read' : 'search-type' }, ...(type === 'Patient' ? [{ code: 'search-type' }] : [])],
    })) }],
  }));
  app.get<{ Querystring: { _count?: string; _offset?: string } }>('/fhir/Patient', doctor, async ({ query }) => {
    const count = Math.min(1000, Math.max(0, Number(query._count ?? 100) || 0));
    const offset = Math.max(0, Number(query._offset) || 0);
    const patients = listCases().map(c => c.patient);
    return bundle(patients.slice(offset, offset + count), patients.length);
  });
  app.get<{ Params: PatientParams }>('/fhir/Patient/:id', doctor, async ({ params }, reply) =>
    findCase(params.id)?.patient ?? reply.code(404).send(notFound));
  for (const type of related) {
    app.get<{ Querystring: { patient?: string } }>(`/fhir/${type}`, doctor, async ({ query }) => {
      const id = typeof query.patient === 'string' ? query.patient.replace(/^Patient\//, '') : '';
      return bundle(findCase(id)?.resources.filter(r => r.resourceType === type) ?? []);
    });
  }
  app.get('/api/doctor/patients', doctor, async () => listCases().map(c => c.listItem));
  app.post<{ Body?: { currentId?: string } }>('/api/doctor/patients/random', doctor, async ({ body }, reply) => {
    const next = listCases().filter(c => c.patient.id !== body?.currentId);
    if (!next.length) return reply.code(404).send({ error: 'No other synthetic case available' });
    return next[Math.floor(Math.random() * next.length)]!.listItem;
  });
  app.get<{ Params: PatientParams }>('/api/doctor/patients/:id', doctor, async ({ params }, reply) =>
    findCase(params.id)?.snapshot.patient ?? reply.code(404).send({ error: 'Patient not found' }));
  app.post<{ Params: PatientParams }>('/api/doctor/patients/:id/reveal', doctor, async ({ params }, reply) =>
    findCase(params.id)?.answer ?? reply.code(404).send({ error: 'Ground truth not available' }));
}
