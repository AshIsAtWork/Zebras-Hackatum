import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
vi.mock('../http.js', () => ({ cachedFetch: vi.fn() }));
import { cachedFetch } from '../http.js';
import { searchEvidence } from '../evidence.js';
const fixture = JSON.parse(readFileSync(new URL('../__fixtures__/evidence/pubmed.json', import.meta.url), 'utf8'));
describe('PubMed evidence', () => {
  it('builds citations from search and summary', async () => {
    vi.mocked(cachedFetch).mockResolvedValueOnce({ data: fixture.esearch, fetchedAt: '2025-01-01', fromCache: false }).mockResolvedValueOnce({ data: fixture.esummary, fetchedAt: '2025-01-02', fromCache: false });
    expect(await searchEvidence('rare disease')).toEqual([{ title: 'A case report. (Journal of Medicine 2024)', url: 'https://pubmed.ncbi.nlm.nih.gov/123/', source: 'PubMed', retrievedAt: '2025-01-02', version: '2024 Mar 3' }]);
    expect(vi.mocked(cachedFetch).mock.calls[0][1]).toMatchObject({ host: 'eutils.ncbi.nlm.nih.gov', ttlMs: 86400000 });
  });
});
