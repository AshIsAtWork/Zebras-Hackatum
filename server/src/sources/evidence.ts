import type { Citation } from '../../../shared/src/index.js';
import { config } from '../config.js';
import { cachedFetch } from './http.js';

const base = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
const options = { ttlMs: 86400000, host: 'eutils.ncbi.nlm.nih.gov' };

export async function searchEvidence(q: string, limit = 8): Promise<Citation[]> {
  if (!q.trim() || limit <= 0) return [];
  const params = new URLSearchParams({ db: 'pubmed', term: q, sort: 'relevance', retmode: 'json', retmax: String(Math.min(100, Math.floor(limit))) });
  if (config.ncbiKey) params.set('api_key', config.ncbiKey);
  const search = await cachedFetch<any>(`${base}esearch.fcgi?${params}`, options);
  const ids = search.data?.esearchresult?.idlist;
  if (!Array.isArray(ids)) return [];
  const safeIds = ids.filter((id: unknown): id is string => typeof id === 'string' && /^\d+$/.test(id));
  if (!safeIds.length) return [];
  const summaryParams = new URLSearchParams({ db: 'pubmed', id: safeIds.join(','), retmode: 'json' });
  if (config.ncbiKey) summaryParams.set('api_key', config.ncbiKey);
  const result = await cachedFetch<any>(`${base}esummary.fcgi?${summaryParams}`, options);
  return safeIds.flatMap(id => {
    const item = result.data?.result?.[id];
    if (!item || typeof item.title !== 'string' || typeof item.pubdate !== 'string') return [];
    const journal = typeof item.fulljournalname === 'string' ? item.fulljournalname : typeof item.source === 'string' ? item.source : '';
    const year = item.pubdate.match(/\b\d{4}\b/)?.[0] ?? '';
    return [{ title: `${item.title} (${[journal, year].filter(Boolean).join(' ')})`, url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`, source: 'PubMed', retrievedAt: result.fetchedAt, version: item.pubdate }];
  });
}
