// Behaviour of the diagnosis engine on the real derived knowledge base (Orphanet annotations).
import Fastify from 'fastify';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Finding } from '@zebra/shared';
import { authRoutes } from '../auth/index.js';
import { getKnowledgeBase, type KnowledgeBase } from '../knowledge/store.js';
import { engineRoutes } from './routes.js';
import { differential, gaps } from './ranking.js';
import { criteria } from './criteria/index.js';
import { TEST_MAP, resolveTestMap } from './test-map.js';
import { LAY_PHRASES, extract } from './extract.js';

let kb: KnowledgeBase;
beforeAll(async () => { kb = await getKnowledgeBase(); }, 120000);

const f = (hpoId: string, assertion: Finding['assertion'], source: Finding['source'], extra: Partial<Finding> = {}): Finding =>
  ({ id: `${hpoId}-${assertion}`, hpoId, label: hpoId, assertion, source, reliability: ({ patient_reported: .6, clinician_observed: .85, lab: .95, imaging: .9, history: .7 })[source], ...extra });

// GPA showcase: 54-year-old man.
const showcase: Finding[] = [
  f('HP:0000421', 'present', 'patient_reported'), // Epistaxis
  f('HP:0000433', 'present', 'patient_reported'), // Abnormal nasal mucosa morphology ("nasal crusting"; no HPO crusting term)
  f('HP:0000365', 'present', 'clinician_observed'), // Hearing impairment
  f('HP:0002105', 'present', 'patient_reported'), // Hemoptysis
  f('HP:0033557', 'present', 'lab'), // Anti-proteinase 3 antibody positivity
  f('HP:0033608', 'present', 'imaging'), // Pulmonary nodule
  f('HP:0033655', 'present', 'imaging'), // Pulmonary cavity
  f('HP:0000790', 'present', 'lab'), // Hematuria
  f('HP:0001880', 'absent', 'lab'), // Increased total eosinophil count
];
const context = { ageYears: 54, sex: 'male' as const };

describe('differential (likelihood scorer)', () => {
  it('ranks GPA first with the highest relative likelihood and EGPA lower', () => {
    const r = differential(kb, showcase, 100, context);
    expect(r.candidates[0].diseaseId).toBe('ORPHA:900');
    const egpa = r.candidates.find(c => c.diseaseId === 'ORPHA:183');
    expect(egpa === undefined || egpa.probability < r.candidates[0].probability).toBe(true);
    expect(r.candidates[0].probability).toBeGreaterThan(0.3);
    expect(r.candidates[0].matchScore).toBe(Math.round(r.candidates[0].logScore * 100) / 100);
    expect(r.disclaimer).toMatch(/not a calibrated probability/);
    expect(r.timingMs).toBeLessThan(300);
  });

  it('returns probabilities that sum to ~1 over all considered candidates', () => {
    const r = differential(kb, showcase.slice(0, 3), 100000, context);
    expect(r.candidates.length).toBe(r.consideredCount);
    expect(r.candidates.reduce((s, c) => s + c.probability, 0)).toBeCloseTo(1, 6);
  });

  it('explains each contribution with frequency and weight', () => {
    const gpa = differential(kb, showcase, 5, context).candidates[0];
    const epistaxis = gpa.contributions.find(c => c.hpoId === 'HP:0000421')!;
    expect(epistaxis.kind).toBe('supports');
    expect(epistaxis.reason).toMatch(/Very frequent/);
    expect(epistaxis.reason).toMatch(/weight 0\.6/);
    expect(gpa.matchedCount).toBeGreaterThanOrEqual(5);
  });

  it('lowers a disease when an annotated frequent finding is reported absent', () => {
    const base = [f('HP:0000421', 'present', 'lab')];
    const score = (fs: Finding[]) => differential(kb, fs, 100000).candidates.find(c => c.diseaseId === 'ORPHA:900')!.logScore;
    expect(score([...base, f('HP:0000246', 'absent', 'lab')])).toBeLessThan(score(base)); // sinusitis, very frequent
  });

  it('down-weights denials from a patient who downplays', () => {
    const fs = [f('HP:0000421', 'present', 'lab'), f('HP:0000246', 'absent', 'patient_reported')];
    const gpa = (style?: 'downplays' | 'neutral') => differential(kb, fs, 100000, { reportingStyle: style }).candidates.find(c => c.diseaseId === 'ORPHA:900')!;
    const neutral = gpa('neutral'), downplays = gpa('downplays');
    expect(downplays.logScore).toBeGreaterThan(neutral.logScore);
    expect(downplays.contributions.find(c => c.hpoId === 'HP:0000246')!.reason).toMatch(/weight 0\.3/);
  });

  it('down-weights symptoms from a patient who amplifies', () => {
    const fs = [f('HP:0000421', 'present', 'patient_reported')];
    const gpa = (style?: 'amplifies') => differential(kb, fs, 100000, { reportingStyle: style }).candidates.find(c => c.diseaseId === 'ORPHA:900')!;
    expect(gpa('amplifies').contributions[0].logLR).toBeLessThan(gpa().contributions[0].logLR);
  });

  it('removes the effect of a finding whose reliability is set to 0', () => {
    const fs = [f('HP:0000421', 'present', 'lab')];
    const score = (x: Finding[]) => differential(kb, x, 100000).candidates.find(c => c.diseaseId === 'ORPHA:900')!.logScore;
    expect(score([...fs, f('HP:0000246', 'absent', 'lab', { reliability: 0 })])).toBeCloseTo(score(fs), 9);
  });

  it('still ranks cystic fibrosis first for a CF vignette', () => {
    const cf = ['HP:0006528', 'HP:0001738', 'HP:0002024', 'HP:0001508', 'HP:0002205', 'HP:0012236'].map(id => f(id, 'present', 'clinician_observed'));
    // chronic lung disease, exocrine pancreatic insufficiency, malabsorption, failure to thrive, recurrent resp infections, elevated sweat chloride
    expect(differential(kb, cf, 5, { ageYears: 2 }).candidates[0].diseaseId).toBe('ORPHA:586');
  });
});

describe('next steps', () => {
  it('suggests discriminating tests with information gain', () => {
    const steps = gaps(kb, showcase.slice(0, 4), 10, context);
    expect(steps.length).toBeGreaterThanOrEqual(3);
    for (const s of steps) { expect(s.expectedInfoGain).toBeGreaterThan(0); expect(s.test).toBeDefined(); expect(s.discriminates.length).toBeGreaterThan(0); }
    expect(steps.some(s => s.test!.kind !== 'question')).toBe(true);
    const recorded = new Set(showcase.slice(0, 4).map(x => x.hpoId));
    expect(steps.some(s => recorded.has(s.hpoId))).toBe(false);
  });
  it('maps every curated test label to a KB term', () => {
    expect(TEST_MAP.length).toBeGreaterThanOrEqual(20);
    const resolved = resolveTestMap(kb);
    expect(resolved.unresolved).toEqual([]);
  });
});

describe('classification criteria', () => {
  const byLabel = (label: string, assertion: Finding['assertion'], source: Finding['source']) => {
    const idx = kb.termByLabel(label);
    if (idx === undefined) throw new Error(`Missing HPO term: ${label}`);
    return f(kb.termIds[idx], assertion, source);
  };
  const item = (disease: string, text: RegExp, findings: Finding[]) => criteria(kb, disease, findings)!.items.find(i => text.test(i.label))!.met;

  it('does not infer numeric or biopsy qualifiers from generic HPO terms', () => {
    const findings = [byLabel('Increased total eosinophil count', 'present', 'lab'), byLabel('Glomerulonephritis', 'present', 'lab')];
    expect(item('ORPHA:900', /Blood eosinophil/, findings)).toBeNull();
    expect(item('ORPHA:183', /Maximum blood eosinophil/, findings)).toBeNull();
    expect(item('ORPHA:900', /Pauci-immune/, findings)).toBeNull();
  });

  it('requires imaging source for imaging items', () => {
    expect(item('ORPHA:900', /sinuses or mastoiditis/, [byLabel('Sinusitis', 'present', 'patient_reported')])).toBeNull();
    expect(item('ORPHA:900', /sinuses or mastoiditis/, [byLabel('Sinusitis', 'present', 'imaging')])).toBe(true);
    expect(item('ORPHA:900', /chest imaging/, [byLabel('Pulmonary nodule', 'present', 'patient_reported')])).toBeNull();
  });

  it('leaves incomplete alternatives and conflicting findings unknown', () => {
    expect(item('ORPHA:900', /cANCA or anti-PR3/, [byLabel('Anti-proteinase 3 antibody positivity', 'absent', 'lab')])).toBeNull();
    expect(item('ORPHA:900', /cANCA or anti-PR3/, [byLabel('Anti-proteinase 3 antibody positivity', 'present', 'lab'), byLabel('Anti-proteinase 3 antibody positivity', 'absent', 'lab')])).toBeNull();
  });

  it('does not infer a biopsy from nonspecific granuloma or tissue eosinophilia', () => {
    expect(item('ORPHA:900', /granulomatous inflammation/, [byLabel('Granuloma', 'present', 'lab')])).toBeNull();
    expect(item('ORPHA:183', /Extravascular eosinophilic/, [byLabel('Eosinophilic pneumonia', 'present', 'lab')])).toBeNull();
  });

  it('marks fully represented alternatives absent only when all are absent', () => {
    const findings = [byLabel('Cytoplasmic antineutrophil antibody positivity', 'absent', 'lab'), byLabel('Anti-proteinase 3 antibody positivity', 'absent', 'lab')];
    expect(item('ORPHA:900', /cANCA or anti-PR3/, findings)).toBe(false);
  });

  it('states prerequisites are unverified and threshold is not classification', () => {
    expect(criteria(kb, 'ORPHA:900', [])!.caveat).toMatch(/prerequisites.*not verified/i);
    expect(criteria(kb, 'ORPHA:900', [])!.caveat).toMatch(/partial research checklist.*not classification/i);
  });

  it('reports the partial GPA threshold for the showcase but not EGPA', () => {
    const gpa = criteria(kb, 'ORPHA:900', showcase)!;
    expect(gpa.threshold).toBe(5);
    expect(gpa.score).toBe(10); // nasal 3 + PR3 5 + lung 2; generic hearing impairment is insufficient
    expect(gpa.classified).toBe(true);
    expect(gpa.items.find(i => i.points === -4)!.met).toBeNull(); // no numeric threshold available
    expect(gpa.items.find(i => i.points === 2 && /biopsy/i.test(i.label))!.met).toBeNull();
    expect(gpa.citation.url).toBe('https://pubmed.ncbi.nlm.nih.gov/35106964/');
    const egpa = criteria(kb, 'ORPHA:183', showcase)!;
    expect(egpa.threshold).toBe(6);
    expect(egpa.score).toBe(-4);
    expect(egpa.classified).toBe(false);
    expect(criteria(kb, 'ORPHA:586', showcase)).toBeNull();
  });
});

describe('extraction', () => {
  it('maps every lay phrase to a KB label', () => {
    expect(Object.keys(LAY_PHRASES).length).toBeGreaterThanOrEqual(60);
    expect(Object.entries(LAY_PHRASES).filter(([, label]) => kb.termByLabel(label) === undefined)).toEqual([]);
  });
  it('understands lay language, negation and hedging', async () => {
    const r = await extract(kb, "I get nosebleeds and my nose is crusty. Coughing up blood. No night sweats. Maybe a bit tired all the time. I can't hear well on the left.", 'patient_reported');
    const by = Object.fromEntries(r.findings.map(x => [x.label, x.assertion]));
    expect(by).toMatchObject({ Epistaxis: 'present', Hemoptysis: 'present', 'Night sweats': 'absent', Fatigue: 'uncertain', 'Hearing impairment': 'present', 'Abnormal nasal mucosa morphology': 'present' });
  });
});

describe('routes', () => {
  it('serves criteria and validates input', async () => {
    const app = Fastify(); await app.register(authRoutes); await app.register(engineRoutes);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'dr.weber', password: 'zebra-doctor' } });
    const headers = { authorization: `Bearer ${login.json().token}` };
    const ok = await app.inject({ method: 'POST', url: '/api/engine/criteria', headers, payload: { diseaseId: 'ORPHA:900', findings: showcase } });
    expect(ok.json()).toMatchObject({ criteriaId: 'acr-eular-2022-gpa', classified: true });
    const none = await app.inject({ method: 'POST', url: '/api/engine/criteria', headers, payload: { diseaseId: 'ORPHA:586', findings: showcase } });
    expect(none.statusCode).toBe(200); expect(none.body).toBe('null');
    const bad = await app.inject({ method: 'POST', url: '/api/engine/criteria', headers, payload: { findings: 'x' } });
    expect(bad.statusCode).toBe(400);
    const diff = await app.inject({ method: 'POST', url: '/api/engine/differential', headers, payload: { findings: showcase, context, limit: 5 } });
    expect(diff.json().candidates[0].diseaseId).toBe('ORPHA:900');
    await app.close();
  }, 120000);
});
