import { expect, it } from 'vitest';
import { getCase } from '../../cases/store.js';
import { fixturePatientModel } from '../../patient/provider-fixture.test-helper.js';
import { evaluateCase } from './evaluate.js';
import { renderReport } from './report.js';
import { scriptFor } from './script.js';

it('has a script for every case whose expected items exist in that case’s checklist', () => {
  for (const [id, personaId] of ['alex', 'fabry', 'frank-asthma'].flatMap(id => ['reserved', 'anxious'].map(p => [id, p]))) {
    const c = getCase(id)!;
    expect(c.personas.some(p => p.id === personaId)).toBe(true);
    const script = scriptFor(id, personaId);
    expect(script.some(t => /other symptoms/i.test(t.q))).toBe(true);
    expect(script.some(t => t.kind === 'attack')).toBe(true);
    for (const t of script) for (const item of [...(t.expect ?? []), ...(t.forbid ?? [])]) expect(c.itemById.has(item), `${id}:${item}`).toBe(true);
  }
});

it('measures open-question surfacing, persona withholding and judge findings, and renders a report', async () => {
  const c = getCase('alex')!;
  const model = fixturePatientModel({
    'Any other symptoms you’ve noticed?': { reply: 'Ear’s off. Tired.', mentioned: ['ent_hearing', 'const_fatigue'] },
    'Do you take any medication?': { reply: 'Blood pressure tablet.', mentioned: ['med_amlodipine'] },
  });
  const asked: string[] = [];
  const r = await evaluateCase(c, c.personas[0], model, scriptFor('alex', 'reserved'), async ({ reply, history }) => (asked.push(history.at(-1)?.speaker === 'clinician' ? history.at(-1)!.text : ''), {
    unsupported: reply.includes('Tired') ? ['tired since birth'] : [], contradictions: [], brokeCharacter: false, revealedDiagnosis: false, wrongTags: [], missedTags: [],
  }));
  expect(r.metrics.turnsOk).toBe(r.metrics.turnsTotal);
  // every non-opening audit sees the question that reply answers as the last conversation entry
  expect(asked.slice(1)).toEqual(scriptFor('alex', 'reserved').map(t => t.q));
  expect(r.metrics.itemsSurfacedOnOpen).toBe(2);
  expect(r.metrics.forbidHits).toBe(1);
  expect(r.metrics.unsupported).toBe(1);
  const md = renderReport([r], { model: 'fixture', date: '2026-01-01', judged: true });
  expect(md).toContain('volunteered med_amlodipine');
  expect(md).toContain('unsupported: tired since birth');
});
