import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { authRoutes } from '../auth/index.js';
import { knowledgeRoutes } from './routes.js';
import { getKnowledgeBase } from './store.js';

describe('knowledge API', () => {
  it('uses Orphanet disease annotations, not OMIM disease annotations', async () => {
    const kb = await getKnowledgeBase();
    expect(kb.diseases.every(d => d.id.startsWith('ORPHA:'))).toBe(true);
    expect(kb.diseases.flatMap(d => d.annotations).every(a => (a.src & 2) === 0)).toBe(true);
  }, 120000);

  it('allows both roles to inspect Orphanet diseases and rejects unauthenticated access', async () => {
    const app = Fastify();
    await app.register(authRoutes);
    await app.register(knowledgeRoutes);
    expect((await app.inject('/api/knowledge/version')).statusCode).toBe(401);
    for (const [username, password] of [['dr.weber', 'zebra-doctor'], ['student.lee', 'zebra-trainee']]) {
      const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
      const headers = { authorization: `Bearer ${login.json().token}` };
      const disease = await app.inject({ url: '/api/knowledge/disease/ORPHA:900', headers });
      expect(disease.statusCode).toBe(200);
      expect(disease.json()).toMatchObject({ diseaseId: 'ORPHA:900', name: expect.stringMatching(/granulomatosis/i) });
      expect(disease.json().typicalFindings.length).toBeGreaterThan(0);
      const other = await app.inject({ url: '/api/knowledge/disease/ORPHA:586', headers });
      expect(other.statusCode).toBe(200);
      expect(other.json()).toMatchObject({ diseaseId: 'ORPHA:586', name: 'Cystic fibrosis' });
      expect(other.json().typicalFindings.length).toBeGreaterThan(0);
      const search = await app.inject({ url: '/api/knowledge/hpo/search?q=epistaxis', headers });
      expect(search.statusCode).toBe(200);
       expect(JSON.stringify(search.json())).toContain('HP:0000421');
       const lay = await app.inject({ url: '/api/knowledge/hpo/search?q=coughing%20up%20blood', headers });
       expect(lay.json()).toEqual(expect.arrayContaining([expect.objectContaining({ hpoId: 'HP:0002105' })]));
       const names = await app.inject({ url: '/api/knowledge/diseases?q=granulomatosis%20with%20polyangiitis', headers });
       expect(names.json()[0]).toMatchObject({ diseaseId: 'ORPHA:900' });
       const common = await app.inject({ url: '/api/knowledge/diseases?q=asthma', headers });
       expect(common.json()[0]).toEqual({ diseaseId: 'MONDO:0004979', name: 'Asthma' });
       const commonReference = await app.inject({ url: '/api/knowledge/disease/MONDO:0004979', headers });
       expect(commonReference.json().sources).toEqual(expect.arrayContaining([expect.objectContaining({ source: 'GINA' })]));
      const fit = await app.inject({ method: 'POST', url: '/api/knowledge/disease/ORPHA:900/fit', headers, payload: { findings: [] } });
      expect(fit.statusCode).toBe(200);
      expect(fit.json().missingFindings.length).toBeGreaterThan(0);
    }
    await app.close();
  }, 120000);
});
