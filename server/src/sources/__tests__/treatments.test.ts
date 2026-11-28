import { describe, expect, it, vi } from 'vitest';
import type { Treatment } from '../../../../shared/src/index.js';
const fixture = vi.hoisted(() => [
  { category: 'Human', medicine_status: 'Authorised', name_of_medicine: 'Brand A', active_substance: 'Example substance', therapeutic_indication: 'Treatment of Fabry disease.', medicine_url: 'https://example.org/a' },
  { category: 'Human', medicine_status: 'Withdrawn', name_of_medicine: 'Brand B', active_substance: 'Example substance', therapeutic_indication: 'Treatment of Fabry disease.', medicine_url: 'https://example.org/b' },
]);
vi.mock('../http.js', () => ({
  cachedFetch: async (url: string) => ({ data: url.includes('medicines-output-medicines_json') ? { data: fixture } : url.includes('orphan_designations') ? { data: [] } : { results: [] } }),
}));
import { findTreatments, mapEmaStatus, mapFdaLabel, mergeTreatments } from '../treatments.js';
describe('regulatory status', () => {
  it('returns authorised and withdrawn source records separately with generic names', async () => {
    const { treatments } = await findTreatments('ORPHA:999999', 'Fabry disease', []);
    expect(treatments.map(t => [t.name, t.status, t.evidence[0].url])).toEqual([
      ['example substance', 'authorised', 'https://example.org/a'],
      ['example substance', 'withdrawn', 'https://example.org/b'],
    ]);
  });
  it('distinguishes authorisation from application withdrawal', () => {
    expect(mapEmaStatus('Authorised')).toBe('authorised');
    expect(mapEmaStatus('Withdrawn')).toBe('withdrawn');
    expect(mapEmaStatus('Suspended')).toBe('unknown');
    expect(mapEmaStatus('Revoked')).toBe('revoked');
    expect(mapEmaStatus('Application withdrawn')).toBeUndefined();
    expect(mapEmaStatus('Refused')).toBeUndefined();
  });
  it('retains conflicting statuses and their own evidence without borrowing', () => {
    const base: Treatment = {name:'avacopan', activeSubstance:'avacopan', status:'revoked',region:'EU',evidence:[{title:'curated',source:'EMA',url:'https://example.org/curated'}]};
    const result = mergeTreatments([base], [{...base,status:'authorised', evidence:[{title:'live',source:'FDA',url:'https://example.org/live'}]}]);
    expect(result).toHaveLength(2);
    expect(result.map(t => t.status)).toEqual(['revoked', 'authorised']);
    expect(result[0].evidence.map(e => e.url)).toEqual(['https://example.org/curated']);
    expect(result[1].evidence.map(e => e.url)).toEqual(['https://example.org/live']);
    expect(result.every(t => t.notes?.includes('conflict'))).toBe(true);
  });
  it('does not transfer indications or authorisation between products or regions', () => {
    const base: Treatment = { name: 'A', activeSubstance: 'same', status: 'authorised', region: 'EU', indicationText: 'Disease A', evidence: [{title:'A', source:'EMA', url:'https://example.org/a'}] };
    const product: Treatment = { ...base, name: 'B', status: 'off_label', indicationText: 'Disease B', evidence: [{title:'B', source:'other', url:'https://example.org/b'}] };
    const region: Treatment = { ...base, region: 'US', status: 'unknown', evidence: [{title:'US', source:'FDA', url:'https://example.org/us'}] };
    const result = mergeTreatments([base], [product, region]);
    expect(result).toHaveLength(3);
    expect(result.map(t => [t.name, t.region, t.status, t.indicationText, t.evidence[0].url])).toEqual([
      ['A', 'EU', 'authorised', 'Disease A', 'https://example.org/a'],
      ['B', 'EU', 'off_label', 'Disease B', 'https://example.org/b'],
      ['A', 'US', 'unknown', 'Disease A', 'https://example.org/us'],
    ]);
  });
  it('does not infer US authorisation from an FDA label text match', () => {
    const result = mapFdaLabel({ set_id: 'example', indications_and_usage: ['Indicated for treatment of Fabry disease.'], openfda: { substance_name: ['example'], application_number: ['NDA123456'] } }, ['Fabry disease']);
    expect(result?.status).toBe('unknown');
    expect(result?.notes).toMatch(/verification/i);
    expect(result?.region).toBe('US');
  });
});
