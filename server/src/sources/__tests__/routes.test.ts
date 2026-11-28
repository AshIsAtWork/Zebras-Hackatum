import { beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
const mocks = vi.hoisted(() => ({ treatments: vi.fn(), trials: vi.fn(), evidence: vi.fn(), summary: vi.fn(), images: vi.fn() }));
vi.mock('../../auth/index.js', () => ({ requireRole: () => async () => {} }));
vi.mock('../../knowledge/store.js', () => {
  const gpa = { id: 'ORPHA:900', name: 'Granulomatosis with polyangiitis', synonyms: ['GPA', 'Wegener granulomatosis'] };
  const fabry = { id: 'ORPHA:324', name: 'Fabry disease', synonyms: ['FD'] };
  return { getKnowledgeBase: async () => ({ diseases: [gpa, fabry], disease: (id: string) => [gpa, fabry].find(d => d.id === id) }) };
});
vi.mock('../treatments.js', () => ({ findTreatments: mocks.treatments }));
vi.mock('../trials.js', () => ({ findTrials: mocks.trials }));
vi.mock('../evidence.js', () => ({ searchEvidence: mocks.evidence }));
vi.mock('../summary.js', () => ({ getSummary: mocks.summary }));
vi.mock('../images.js', () => ({ findImages: mocks.images }));
import { sourcesRoutes } from '../routes.js';
describe('source query privacy', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.treatments.mockResolvedValue({treatments: [], warnings: []}); mocks.trials.mockResolvedValue({trials: [], warnings: []}); mocks.evidence.mockResolvedValue([]); mocks.summary.mockResolvedValue(null); mocks.images.mockResolvedValue([]); });
  it('uses canonical server-side names and synonyms, not supplied patient text', async () => {
    const app = Fastify(); await app.register(sourcesRoutes);
    const ok = await app.inject('/api/treatments/ORPHA:900?name=GPA&syn=Wegener%20granulomatosis');
    expect(ok.statusCode).toBe(200);
    expect(mocks.trials).toHaveBeenCalledWith('Granulomatosis with polyangiitis', ['GPA', 'Wegener granulomatosis'], undefined, undefined, 'ORPHA:900');
    const bad = await app.inject('/api/treatments/ORPHA:900?name=GPA&syn=John%20Smith');
    expect(bad.statusCode).toBe(400); expect(mocks.trials).toHaveBeenCalledTimes(1);
    await app.close();
  });
  it('rejects free-text evidence and all unsafe image, summary and trial searches before calling sources', async () => {
    const app = Fastify(); await app.register(sourcesRoutes);
    for (const url of ['/api/sources/evidence?q=Fabry%20disease%20John%20Smith', '/api/sources/images?name=John%20Smith', '/api/sources/summary?name=John%20Smith', '/api/sources/trials?name=Fabry%20disease&syn=John%20Smith']) expect((await app.inject(url)).statusCode).toBe(400);
    expect(mocks.evidence).not.toHaveBeenCalled(); expect(mocks.images).not.toHaveBeenCalled(); expect(mocks.summary).not.toHaveBeenCalled(); expect(mocks.trials).not.toHaveBeenCalled();
    expect((await app.inject('/api/sources/evidence?q=mycophenolate%20granulomatosis%20with%20polyangiitis')).statusCode).toBe(200);
    expect(mocks.evidence).toHaveBeenCalledWith('mycophenolate granulomatosis with polyangiitis', 10);
    await app.close();
  });
});
