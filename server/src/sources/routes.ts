import type { FastifyInstance } from 'fastify';
import { requireRole } from '../auth/index.js';
import { findTreatments } from './treatments.js';
import { findTrials } from './trials.js';
import { searchEvidence } from './evidence.js';
import { getSummary } from './summary.js';
import { findImages } from './images.js';
import { getKnowledgeBase, type Disease } from '../knowledge/store.js';
import { catalogueDisease, commonDiseases } from '../knowledge/catalogue.js';

type Query = { name?: string; syn?: string | string[]; country?: string; age?: string; q?: string; limit?: string };
const synonyms = (syn: string | string[] | undefined) => (Array.isArray(syn) ? syn : syn ? [syn] : []).map(s => s.trim()).filter(Boolean);
const boundedLimit = (s: string | undefined, fallback: number) => { const n = Number(s); return s && Number.isInteger(n) && n > 0 ? Math.min(n, 50) : fallback; };
const guard = { preHandler: requireRole('doctor', 'trainee') };
const normal = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
function diseaseTerms(disease: Disease) { return [disease.name, ...disease.synonyms]; }
function containsExact(disease: Disease, term: string) { return diseaseTerms(disease).some(t => normal(t) === normal(term)); }
async function resolveDisease(name: string, syn: string[], id?: string): Promise<Disease | undefined> {
  const kb = await getKnowledgeBase();
  const candidates = id ? [catalogueDisease(kb, id)].filter((d): d is Disease => !!d)
    : [...commonDiseases, ...kb.diseases].filter(d => containsExact(d, name));
  // Ambiguous aliases must never be guessed.
  if (candidates.length !== 1) return undefined;
  const disease = candidates[0];
  return containsExact(disease, name) && syn.every(s => containsExact(disease, s)) ? disease : undefined;
}
// Explicitly reviewed multi-term evidence searches. Other evidence searches must be
// an exact indexed disease name; no arbitrary patient text leaves the server.
const reviewedEvidence = new Map([
  ['mycophenolate granulomatosis with polyangiitis', 'mycophenolate granulomatosis with polyangiitis'],
]);
export async function sourcesRoutes(app: FastifyInstance) {
  app.get<{ Params: { diseaseId: string }; Querystring: Query }>('/api/treatments/:diseaseId', guard, async (req, reply) => {
    const name = req.query.name?.trim();
    if (!name) return reply.code(400).send({ error: 'name is required' });
    const age = req.query.age === undefined ? undefined : Number(req.query.age);
    if (age !== undefined && (!Number.isFinite(age) || age < 0 || age > 150)) return reply.code(400).send({ error: 'age must be between 0 and 150' });
    const disease = await resolveDisease(name, synonyms(req.query.syn), req.params.diseaseId);
    if (!disease) return reply.code(400).send({ error: 'Disease ID, name and synonyms must resolve to one indexed disease.' });
    const [treatments, trials] = await Promise.all([findTreatments(disease.id, disease.name, disease.synonyms), findTrials(disease.name, disease.synonyms, req.query.country, age, disease.id)]);
    return { diseaseId: disease.id, diseaseName: disease.name, treatments: treatments.treatments, trials: trials.trials, retrievedAt: new Date().toISOString(), warnings: [...treatments.warnings, ...trials.warnings] };
  });
  app.get<{ Querystring: Query }>('/api/sources/trials', guard, async (req, reply) => {
    const name = req.query.name?.trim();
    if (!name) return reply.code(400).send({ error: 'name is required' });
    const age = req.query.age === undefined ? undefined : Number(req.query.age);
    if (age !== undefined && (!Number.isFinite(age) || age < 0 || age > 150)) return reply.code(400).send({ error: 'age must be between 0 and 150' });
    const disease = await resolveDisease(name, synonyms(req.query.syn));
    if (!disease) return reply.code(400).send({ error: 'Name and synonyms must resolve to one indexed disease.' });
    return findTrials(disease.name, disease.synonyms, req.query.country, age, disease.id);
  });
  app.get<{ Querystring: Query }>('/api/sources/evidence', guard, async (req, reply) => {
    if (!req.query.q?.trim()) return reply.code(400).send({ error: 'q is required' });
    const q = req.query.q.trim();
    const reviewed = reviewedEvidence.get(normal(q));
    if (reviewed) return searchEvidence(reviewed, boundedLimit(req.query.limit, 10));
    const disease = await resolveDisease(q, []);
    if (!disease) return reply.code(400).send({ error: 'Evidence query must be an indexed disease name or a reviewed search.' });
    return searchEvidence(disease.name, boundedLimit(req.query.limit, 10));
  });
  app.get<{ Querystring: Query }>('/api/sources/summary', guard, async (req, reply) => {
    if (!req.query.name?.trim()) return reply.code(400).send({ error: 'name is required' });
    const disease = await resolveDisease(req.query.name, []);
    if (!disease) return reply.code(400).send({ error: 'Name must resolve to one indexed disease.' });
    return getSummary(disease.name);
  });
  app.get<{ Querystring: Query }>('/api/sources/images', guard, async (req, reply) => {
    if (!req.query.name?.trim()) return reply.code(400).send({ error: 'name is required' });
    const disease = await resolveDisease(req.query.name, synonyms(req.query.syn));
    if (!disease) return reply.code(400).send({ error: 'Name and synonyms must resolve to one indexed disease.' });
    return findImages(disease.name, disease.synonyms, boundedLimit(req.query.limit, 10));
  });
}
