import { expect, it, vi } from 'vitest';
vi.mock('../http.js', () => ({ cachedFetch: vi.fn(async () => ({data: {studies: []}, fromCache: true, stale: true, fetchedAt: '2026-01-02T10:00:00.000Z'})) }));
import { findTrials } from '../trials.js';
it('dates a no-local warning from stale data, not today', async () => {
  const { warnings } = await findTrials('Fabry disease', [], 'DE');
  expect(warnings.some(w => w.includes('stale'))).toBe(true);
  expect(warnings.find(w => w.startsWith('No recruiting trial'))).toContain('2026-01-02T10:00:00.000Z');
});
