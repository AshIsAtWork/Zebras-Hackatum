import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
vi.mock('../http.js', () => ({ cachedFetch: vi.fn() }));
import { cachedFetch } from '../http.js';
import { getSummary } from '../summary.js';
it('uses the condition data file and strips html', async () => {
  vi.mocked(cachedFetch).mockResolvedValueOnce({ data: readFileSync(new URL('../__fixtures__/summary/search.xml', import.meta.url), 'utf8'), fetchedAt: '', fromCache: false }).mockResolvedValueOnce({ data: { name: 'Fabry disease', 'text-list': [{ text: { html: '<p>Fabry <b>disease</b> &amp; symptoms.</p>' } }] }, fetchedAt: '', fromCache: false });
  expect(await getSummary('Fabry disease')).toEqual({ summary: 'Fabry disease & symptoms.', url: 'https://medlineplus.gov/genetics/condition/fabry-disease', source: 'MedlinePlus Genetics' });
});
it('skips an unrelated first result and keeps an exact Fabry result', async () => {
  vi.mocked(cachedFetch).mockReset().mockResolvedValueOnce({
    data: '<search_results><result><url>https://medlineplus.gov/genetics/condition/other-disease</url><summary>Wrong disease</summary></result><result><url>https://medlineplus.gov/genetics/condition/fabry-disease</url><summary>Fabry description</summary></result></search_results>',
    fetchedAt: '', fromCache: false,
  });
  expect(await getSummary('Fabry disease')).toEqual({ summary: 'Fabry description', url: 'https://medlineplus.gov/genetics/condition/fabry-disease', source: 'MedlinePlus Genetics' });
});
it('returns null when search and fallback identify a different disease', async () => {
  vi.mocked(cachedFetch).mockReset().mockResolvedValueOnce({
    data: '<search_results><result><url>https://medlineplus.gov/genetics/condition/other-disease</url><summary>Wrong disease</summary></result></search_results>',
    fetchedAt: '', fromCache: false,
  }).mockResolvedValueOnce({
    data: { name: 'Other disease', ghr_page: 'https://medlineplus.gov/genetics/condition/other-disease', 'text-list': [{ text: { html: '<p>Wrong disease</p>' } }] },
    fetchedAt: '', fromCache: false,
  });
  expect(await getSummary('Fabry disease')).toBeNull();
});
