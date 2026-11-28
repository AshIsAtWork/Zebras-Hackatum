import { XMLParser } from 'fast-xml-parser';
import { cachedFetch } from './http.js';

const ttlMs = 7 * 86400000;
const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', processEntities: true });
const plain = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/&(?:nbsp|#160);/gi, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(?:39|x27);/gi, "'").replace(/\s+/g, ' ').trim();
const toSlug = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export async function getSummary(name: string): Promise<{ summary: string; url: string; source: string } | null> {
  if (!name.trim()) return null;
  const slug = toSlug(name);
  try {
    const query = new URLSearchParams({ db: 'ghr', term: name });
    const response = await cachedFetch<string>(`https://wsearch.nlm.nih.gov/ws/query?${query}`, { ttlMs, asText: true });
    const results = xml.parse(response.data)?.search_results?.result;
    for (const result of Array.isArray(results) ? results : results ? [results] : []) {
      const url = typeof result?.url === 'string' ? result.url : '';
      const match = url.match(/^https:\/\/medlineplus\.gov\/genetics\/condition\/([a-z0-9-]+)\/?$/i);
      if (!match || match[1].toLowerCase() !== slug) continue;
      const text = typeof result.summary === 'string' ? plain(result.summary) : '';
      if (text) return { summary: text, url, source: 'MedlinePlus Genetics' };
      break;
    }
  } catch { /* use condition data file fallback */ }
  if (!slug) return null;
  try {
    const response = await cachedFetch<any>(`https://medlineplus.gov/download/genetics/condition/${slug}.json`, { ttlMs });
    const data = response.data;
    const pageMatch = typeof data?.ghr_page === 'string' ? data.ghr_page.match(/^https:\/\/medlineplus\.gov\/genetics\/condition\/([a-z0-9-]+)\/?$/i) : null;
    if (!(typeof data?.name === 'string' && toSlug(data.name) === slug) && pageMatch?.[1].toLowerCase() !== slug) return null;
    const texts = Array.isArray(data?.['text-list']) ? data['text-list'] : [];
    const first = texts.find((entry: any) => typeof entry?.text?.html === 'string');
    const summary = first ? plain(first.text.html) : '';
    const url = pageMatch ? data.ghr_page : `https://medlineplus.gov/genetics/condition/${slug}`;
    return summary ? { summary, url, source: 'MedlinePlus Genetics' } : null;
  } catch { return null; }
}
