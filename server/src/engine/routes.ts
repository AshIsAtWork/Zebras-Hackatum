import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Finding } from '@zebra/shared';
import { requireRole } from '../auth/index.js';
import { getKnowledgeBase } from '../knowledge/store.js';
import { differential, gaps } from './ranking.js';
import { extract } from './extract.js';
import { criteria } from './criteria/index.js';
import { DEFAULT_RELIABILITY } from './reliability.js';

const source = z.enum(['patient_reported', 'clinician_observed', 'lab', 'imaging', 'history']);
// reliability is optional: when omitted the source default (and reporting style) applies.
const finding = z.object({ id: z.string().max(200), hpoId: z.string().max(40), label: z.string().max(500), assertion: z.enum(['present', 'absent', 'uncertain']), source, reliability: z.number().min(0).max(1).optional(), severity: z.enum(['mild', 'moderate', 'severe']).optional(), originalText: z.string().max(5000).optional() });
const context = z.object({ ageYears: z.number().min(0).max(130).optional(), sex: z.enum(['male', 'female', 'unknown']).optional(), onsetAgeYears: z.number().min(0).max(130).optional(), reportingStyle: z.enum(['neutral', 'downplays', 'amplifies']).optional() });
const findings = z.array(finding).max(200).transform(list => list.map((f): Finding => ({ ...f, reliability: f.reliability ?? DEFAULT_RELIABILITY[f.source] })));
const input = z.object({ findings, context: context.optional(), limit: z.number().int().min(1).max(100).optional(), topK: z.number().int().min(1).max(100).optional() });
const guard = { preHandler: requireRole('doctor', 'trainee') };

export async function engineRoutes(app: FastifyInstance) {
  app.post('/api/engine/differential', guard, async (req, reply) => {
    const parsed = input.safeParse(req.body); if (!parsed.success) return reply.code(400).send({ error: 'Invalid findings, context or limit' });
    return differential(await getKnowledgeBase(), parsed.data.findings, parsed.data.limit, parsed.data.context);
  });
  app.post('/api/engine/next-steps', guard, async (req, reply) => {
    const parsed = input.safeParse(req.body); if (!parsed.success) return reply.code(400).send({ error: 'Invalid findings, context or topK' });
    return gaps(await getKnowledgeBase(), parsed.data.findings, parsed.data.topK, parsed.data.context);
  });
  app.post('/api/engine/extract', guard, async (req, reply) => {
    const parsed = z.object({ text: z.string().max(20000), defaultSource: source.optional(), useOpenAI: z.boolean().optional() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid extraction request' });
    return extract(await getKnowledgeBase(), parsed.data.text, parsed.data.defaultSource ?? 'patient_reported', { useOpenAI: parsed.data.useOpenAI });
  });
  app.post('/api/engine/criteria', guard, async (req, reply) => {
    const parsed = z.object({ diseaseId: z.string().min(1).max(64), findings }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid diseaseId or findings' });
    // Fastify serialises a bare null as an empty body; send the JSON literal explicitly.
    const result = criteria(await getKnowledgeBase(), parsed.data.diseaseId, parsed.data.findings);
    return result ?? reply.type('application/json').send('null');
  });
}
