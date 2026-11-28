import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireRole } from '../auth/index.js';
import { doctorProfile } from '../auth/profile.js';
import { findCase } from '../fhir/library.js';
import { getKnowledgeBase } from '../knowledge/store.js';
import { catalogueDisease } from '../knowledge/catalogue.js';
import { preview } from './mapping.js';
import { renderPdf } from './pdf.js';
import { templates, type PaperworkCase } from './templates.js';

const citation = z.object({ title: z.string(), url: z.string(), source: z.string() });
const bodySchema = z.object({
  case: z.object({
    // Old clients may still send the chart. Validate observation shape for compatibility but
    // only the ID is authoritative input; all chart facts are fetched from the local library.
    patient: z.object({
      id: z.string().min(1),
      observations: z.array(z.object({ display: z.string(), value: z.string().optional(), unit: z.string().optional() })).optional(),
    }),
    diagnosis: z.object({ diseaseId: z.string(), icd10: z.string().optional() }),
    findings: z.array(z.object({
      id: z.string(), hpoId: z.string(), label: z.string(), assertion: z.enum(['present', 'absent', 'uncertain']),
      source: z.enum(['patient_reported', 'clinician_observed', 'lab', 'imaging', 'history']),
      reliability: z.number(),
    })),
    treatment: z.object({
      name: z.string(), activeSubstance: z.string(),
      status: z.enum(['authorised', 'off_label', 'guideline_only', 'revoked', 'withdrawn', 'designation_only', 'unknown']),
      region: z.enum(['EU', 'US', 'DE']), indicationText: z.string().optional(), dose: z.string().optional(),
      duration: z.string().optional(), estimatedCost: z.string().optional(), evidence: z.array(citation),
    }).optional(),
    priorTreatments: z.array(z.object({ name: z.string(), outcome: z.string() })).optional(),
    evidence: z.array(citation),
  }),
  overrides: z.record(z.string(), z.string()).optional(),
});

export async function formsRoutes(app: FastifyInstance) {
  const doctor = { preHandler: requireRole('doctor') };
  app.get('/api/forms/templates', doctor, async () =>
    templates.map(({ id, title, country, description }) => ({ id, title, country, description })));

  for (const kind of ['preview', 'pdf'] as const) {
    app.post<{ Params: { id: string } }>(`/api/forms/:id/${kind}`, doctor, async (req, reply) => {
      const template = templates.find(t => t.id === req.params.id);
      if (!template) return reply.code(404).send({ error: 'unknown form template' });
      const parsed = bodySchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid finalised case', details: parsed.error.issues });
      const { case: submitted, overrides } = parsed.data;
      if (kind === 'pdf' && overrides && Object.keys(overrides).some(k => !template.fields.some(f => f.name === k))) {
        return reply.code(400).send({ error: 'unknown override field' });
      }
      const chart = findCase(submitted.patient.id);
      if (!chart) return reply.code(404).send({ error: 'unknown synthetic patient' });
      const physician = doctorProfile(req);
      if (!physician) return reply.code(403).send({ error: 'doctor profile unavailable' });
      const disease = catalogueDisease(await getKnowledgeBase(), submitted.diagnosis.diseaseId);
      if (!disease) return reply.code(400).send({ error: 'unknown diagnosis: diseaseId is not in the knowledge base' });

      const finalised: PaperworkCase = {
        ...submitted,
        ...chart.snapshot,
        physician,
        diagnosis: { ...submitted.diagnosis, diseaseId: disease.id, name: disease.name },
      };
      const start = performance.now();
      const mapped = await preview(template, finalised);
      if (kind === 'preview') {
        req.log.info({ templateId: template.id, fillMs: mapped.stats.ms }, 'paperwork preview');
        return mapped;
      }
      const bytes = await renderPdf(template, mapped.fields, overrides);
      const ms = Math.round(performance.now() - start);
      req.log.info({ templateId: template.id, fillMs: ms }, 'paperwork PDF');
      return reply.header('Content-Type', 'application/pdf').header('X-Fill-Time-Ms', String(ms)).send(Buffer.from(bytes));
    });
  }
}
