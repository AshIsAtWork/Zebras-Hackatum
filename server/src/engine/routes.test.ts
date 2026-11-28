import { describe, it, expect, vi } from 'vitest';
import Fastify from 'fastify';
import type { KnowledgeData } from '../knowledge/types.js';
import { authRoutes } from '../auth/index.js';
import { engineRoutes } from './routes.js';

const data: KnowledgeData = {
  version: { hpoa: '', hpo: 'test', orphadata: 'test', builtAt: '', diseaseCount: 2, annotatedDiseaseCount: 2, notes: [] },
  terms: { ids: ['HP:0000118', 'HP:0000421', 'HP:0002105', 'HP:0000938'], labels: ['Phenotypic abnormality', 'Epistaxis', 'Hemoptysis', 'Osteopenia'], synonyms: [[], [], [], []], weakSynonyms: [[], [], [], []], parents: [[], [0], [0], [0]], alt: {} },
  freqLabels: ['Frequent', 'Occasional (5-29%)'], diseases: [
    { id: 'ORPHA:900', name: 'GPA', synonyms: [], onset: [], omim: [], annotations: [[1, .55, 0, 0, -1, 5], [2, .55, 0, 0, -1, 5], [3, .17, 1, 0, -1, 5]] },
    { id: 'ORPHA:183', name: 'Other disorder', synonyms: [], onset: [], omim: [], annotations: [[1, .55, 0, 0, -1, 1]] },
    { id: 'ORPHA:999', name: 'Legacy source', synonyms: [], onset: [], omim: [], annotations: [[1, .55, 0, 0, -1, 3]] },
  ],
};
vi.mock('../knowledge/store.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../knowledge/store.js')>();
  return { ...actual, getKnowledgeBase: async () => actual.KnowledgeBase.fromData(data) };
});
const finding = (hpoId: string, assertion: string) => ({ id: hpoId, hpoId, label: hpoId, assertion, source: 'lab', reliability: 1 });

describe('research differential route', () => {
  it('ranks evidence matches, keeps unknown neutral and distinguishes explicit absence', async () => {
    const app = Fastify(); await app.register(authRoutes); await app.register(engineRoutes);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'dr.weber', password: 'zebra-doctor' } });
    const headers = { authorization: `Bearer ${login.json().token}` };
    const run = async (assertion: string) => (await app.inject({ method: 'POST', url: '/api/engine/differential', headers, payload: { findings: [finding('HP:0000421', 'present'), finding('HP:0002105', assertion)] } })).json();
    const present = await run('present'); const absent = await run('absent'); const unknown = await run('uncertain');
    expect(present.candidates[0].diseaseId).toBe('ORPHA:900');
    const gpa = (x: any) => x.candidates.find((c: any) => c.diseaseId === 'ORPHA:900');
    expect(gpa(present).matchScore).toBeGreaterThan(gpa(unknown).matchScore);
    expect(gpa(absent).matchScore).toBeLessThan(gpa(unknown).matchScore);
    expect(gpa(present).probability).toBeGreaterThan(gpa(unknown).probability);
    expect(present.candidates.reduce((sum: number, c: any) => sum + c.probability, 0)).toBeCloseTo(1, 6);
    expect(gpa(unknown).contributions.find((c: any) => c.hpoId === 'HP:0002105').kind).toBe('neutral');
    await app.close();
  });
  it('extracts exact terms with explicit negation and reports unmatched text', async () => {
    const app = Fastify(); await app.register(authRoutes); await app.register(engineRoutes);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'dr.weber', password: 'zebra-doctor' } });
    const res = await app.inject({ method: 'POST', url: '/api/engine/extract', headers: { authorization: `Bearer ${login.json().token}` }, payload: { text: 'Epistaxis. No hemoptysis. Mystery symptom.' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().findings.map((f: any) => [f.hpoId, f.assertion])).toEqual([['HP:0000421', 'present'], ['HP:0002105', 'absent']]);
    expect(res.json().unmapped).toContain('Mystery symptom');
    await app.close();
  });

  it('lists unrecorded gaps with information gain; reporting style leaves lab findings unchanged', async () => {
    const app = Fastify(); await app.register(authRoutes); await app.register(engineRoutes);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'student.lee', password: 'zebra-trainee' } });
    const headers = { authorization: `Bearer ${login.json().token}` };
    const post = async (url: string, payload: object) => (await app.inject({ method: 'POST', url, headers, payload })).json();
    const findings = [finding('HP:0000421', 'present')];
    const one = await post('/api/engine/differential', { findings, context: { reportingStyle: 'downplays' } });
    const two = await post('/api/engine/differential', { findings, context: { reportingStyle: 'amplifies' } });
    expect(one.candidates).toEqual(two.candidates);
    const gaps = await post('/api/engine/next-steps', { findings });
    const hemoptysis = gaps.find((g: any) => g.hpoId === 'HP:0002105');
    expect(hemoptysis).toMatchObject({ label: 'Hemoptysis', discriminates: expect.arrayContaining(['GPA']) });
    expect(hemoptysis.expectedInfoGain).toBeGreaterThan(0);
    expect(hemoptysis.test).toMatchObject({ kind: 'question', invasiveness: 'none' });
    await app.close();
  });

  it('accepts Orphanet mixed-source annotations, counts duplicates once and barely penalizes absent occasional findings', async () => {
    const app = Fastify(); await app.register(authRoutes); await app.register(engineRoutes);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'dr.weber', password: 'zebra-doctor' } });
    const headers = { authorization: `Bearer ${login.json().token}` };
    const run = async (findings: object[]) => (await app.inject({ method: 'POST', url: '/api/engine/differential', headers, payload: { findings } })).json().candidates.find((c: any) => c.diseaseId === 'ORPHA:900');
    const base = await run([finding('HP:0000421', 'present')]);
    const result = await run([finding('HP:0000421', 'present'), { ...finding('HP:0000421', 'present'), id: 'duplicate' }, finding('HP:0000938', 'absent')]);
    expect(base.contributions[0].kind).toBe('supports');
    const all = await app.inject({ method: 'POST', url: '/api/engine/differential', headers, payload: { findings: [finding('HP:0000421', 'present')] } });
    expect(all.json().candidates.some((c: any) => c.diseaseId === 'ORPHA:999')).toBe(false);
    const osteopenia = result.contributions.find((c: any) => c.hpoId === 'HP:0000938');
    expect(result.logScore).toBeCloseTo(base.logScore + osteopenia.logLR, 2);
    expect(osteopenia.logLR).toBeLessThan(0);
    expect(osteopenia.logLR).toBeGreaterThan(-0.3);
    expect(result.contributions.find((c: any) => c.findingId === 'duplicate').kind).toBe('neutral');
    await app.close();
  });

});
