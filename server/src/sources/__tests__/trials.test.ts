import { describe, expect, it } from 'vitest';
import { matchCondition, trialMatch } from '../trials.js';
import fixture from '../__fixtures__/matching.json';
describe('trial disease matching', () => {
  it('excludes sibling EGPA and Churg-Strauss', () => expect(matchCondition(fixture.sibling, fixture.gpa)).toBeUndefined());
  it('accepts explicit GPA alongside a sibling', () => expect(matchCondition(fixture.direct, fixture.gpa)).toContain('granulomatosis with polyangiitis'));
  it('marks umbrella studies', () => expect(matchCondition(fixture.umbrella, fixture.gpa)).toContain('umbrella'));
  it('uses word boundaries', () => expect(matchCondition(['Fabry-like syndrome'], ['Fab'])).toBeUndefined());
  it('distinguishes keyword-only matches from conditions', () => {
    expect(trialMatch(['Vasculitis'], ['GPA'], fixture.gpa)).toMatch(/^Keywords include 'GPA'/);
    expect(trialMatch(['GPA'], ['GPA'], fixture.gpa)).toMatch(/^Conditions include 'GPA'/);
    expect(trialMatch(['ANCA-associated vasculitis'], [], fixture.gpa)).toMatch(/verify GPA eligibility/);
  });
});
