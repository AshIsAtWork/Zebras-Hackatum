import { XMLParser } from 'fast-xml-parser';
import type { ImageRef } from '../../../shared/src/index.js';
import { cachedFetch } from './http.js';

const ttlMs = 7 * 86400000;
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text', processEntities: true });
const arr = (value: any): any[] => value == null ? [] : Array.isArray(value) ? value : [value];
const text = (value: any): string => {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (!value || typeof value !== 'object') return '';
  return Object.entries(value).filter(([key]) => !key.startsWith('@_')).map(([, v]) => Array.isArray(v) ? v.map(text).join(' ') : text(v)).join(' ');
};
const clean = (value: unknown): string => typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ').replace(/&(?:nbsp|#160);/gi, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(?:39|x27);/gi, "'").replace(/\s+/g, ' ').trim() : '';
const meta = (obj: any, key: string): string => clean(obj?.[key]?.value);
const commonsLicense = (s: string): boolean => /^(?:CC0(?:\s*1\.0)?|public domain|PD(?:[ -].*)?|CC BY(?:-SA)? \d\.\d)$/i.test(s.trim());
const articleLicense = (s: string): string | null => {
  const normalized = s.toLowerCase();
  if (/creativecommons\.org\/publicdomain\/zero\/1\.0|\bcc0\b/.test(normalized)) return 'CC0';
  const url = normalized.match(/creativecommons\.org\/licenses\/(by(?:-nc(?:-nd)?)?)\/(\d\.\d)/);
  if (url) return `CC ${url[1].toUpperCase()} ${url[2]}`;
  const named = normalized.match(/\bcc[ -]+(by(?:-nc(?:-nd)?)?)(?!-[a-z])(?:[ -]+(\d\.\d))?\b/);
  return named ? `CC ${named[1].toUpperCase()}${named[2] ? ` ${named[2]}` : ''}` : null;
};
const verified = new Map<string, { ok: boolean; until: number }>();
async function verify(url: string): Promise<boolean> {
  const cached = verified.get(url);
  if (cached && cached.until > Date.now()) return cached.ok;
  let ok = false;
  try {
    const target = new URL(url);
    if (target.protocol !== 'https:' || !['europepmc.org', 'www.ncbi.nlm.nih.gov'].includes(target.hostname)) return false;
    let response = await fetch(url, { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (response.status === 405 || response.status === 403) response = await fetch(url, { method: 'GET', headers: { Range: 'bytes=0-0' }, redirect: 'error', signal: AbortSignal.timeout(10000) });
    ok = response.ok && /^image\//i.test(response.headers.get('content-type') ?? '');
    await response.body?.cancel();
  } catch { /* unverified URLs are excluded */ }
  verified.set(url, { ok, until: Date.now() + ttlMs });
  return ok;
}
// ---------- relevance: prefer no figure over an unrelated one ----------
/** lower-case, drop possessive 's, collapse non-alphanumerics to single spaces */
const phraseNorm = (s: string) => ` ${s.toLowerCase().replace(/[’`]/g, "'").replace(/'s\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
/** Disease name + exact synonyms usable as phrases. Acronyms ("GPA", "CF") match jeeps and aircraft. */
export function diseasePhrases(name: string, synonyms: string[]): string[] {
  return [...new Set([name, ...synonyms].filter(s => {
    const t = s.trim();
    if (!t || /^[A-Z0-9-]{1,6}$/.test(t)) return false;
    const words = phraseNorm(t).trim().split(' ');
    return words.join('').length >= 5 && !(words.length === 1 && words[0].length < 6);
  }).map(phraseNorm))];
}
const mentions = (haystack: string, phrases: string[]) => { const h = phraseNorm(haystack); return phrases.some(p => h.includes(p)); };
/** Non-clinical media that often carry the disease name: maps, logos, portraits, statistics, timelines. */
const GENERIC = /\b(maps?|logos?|portraits?|flags?|coat of arms|stamps?|statistics?|statistical|survival|timeline|prevalence|incidence|registry|chart|graph|poster|signature|foundation|society|conference|building|headquarters)\b/;
const GENERIC_CATEGORY = /\b(maps|logos|portraits|people|flags|stamps|charts|statistics|organizations|buildings|events)\b/;
const CLINICAL_IMAGING = /\b(ct|mri|mr|pet|biops(?:y|ies)|histolog\w*|histopatholog\w*|patholog\w*|radiograph\w*|x ray|ultrasound|ultrasonograph\w*|echocardiograph\w*|angiograph\w*|endoscop\w*|fundus|micrograph\w*|stain\w*|lesions?|scan|imaging|photograph)\b/;

async function commons(name: string, phrases: string[]): Promise<ImageRef[]> {
  const params = new URLSearchParams({ action: 'query', generator: 'search', gsrnamespace: '6', gsrsearch: name, gsrlimit: '20', prop: 'imageinfo|categories', clshow: '!hidden', cllimit: 'max', iiprop: 'url|extmetadata|mime', iiurlwidth: '480', format: 'json', origin: '*' });
  const response = await cachedFetch<any>(`https://commons.wikimedia.org/w/api.php?${params}`, { ttlMs });
  const pages = response.data?.query?.pages;
  if (!pages || typeof pages !== 'object') return [];
  return Object.values(pages).flatMap((page: any) => {
    const info = page?.imageinfo?.[0], metadata = info?.extmetadata;
    const license = meta(metadata, 'LicenseShortName') || meta(metadata, 'License');
    const description = meta(metadata, 'ImageDescription');
    const title = typeof page?.title === 'string' ? page.title.replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ') : '';
    const categories = arr(page?.categories).map((c: any) => typeof c?.title === 'string' ? c.title.replace(/^Category:/, '') : '').filter(Boolean);
    const about = mentions(`${title} . ${description}`, phrases) || categories.some(c => mentions(c, phrases));
    const generic = GENERIC.test(phraseNorm(`${title} ${description}`)) || categories.some(c => GENERIC_CATEGORY.test(phraseNorm(c)) && !mentions(c, phrases));
    if (!commonsLicense(license) || !/^image\//i.test(info?.mime ?? '') || !about || generic || !/^https:\/\//.test(info?.url ?? '') || !/^https:\/\//.test(info?.descriptionurl ?? '')) return [];
    const attribution = [meta(metadata, 'Artist'), meta(metadata, 'Credit')].filter(Boolean).join('; ');
    if (!attribution) return [];
    return [{ url: info.url, ...(typeof info.thumburl === 'string' && /^https:\/\//.test(info.thumburl) ? { thumbUrl: info.thumburl } : {}), caption: (description || title).slice(0, 200), license, attribution, sourceUrl: info.descriptionurl }];
  });
}
async function article(item: any, phrases: string[]): Promise<ImageRef[]> {
  const pmcid = item?.pmcid;
  if (typeof pmcid !== 'string' || !/^PMC\d+$/.test(pmcid)) return [];
  // The article must be about the disease, not merely mention it in passing.
  if (typeof item.title !== 'string' || !mentions(clean(item.title), phrases)) return [];
  const response = await cachedFetch<string>(`https://www.ebi.ac.uk/europepmc/webservices/rest/${pmcid}/fullTextXML`, { ttlMs, asText: true });
  const doc = parser.parse(response.data)?.article;
  const front = doc?.front?.['article-meta'];
  const licenseNode = arr(front?.permissions?.license)[0];
  if (!licenseNode) return [];
  const license = articleLicense(`${licenseNode['@_license-type'] ?? ''} ${licenseNode['@_xlink:href'] ?? ''} ${text(licenseNode)}`);
  if (!license) return [];
  const figures: any[] = [];
  const walk = (node: any): void => {
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'fig') figures.push(...arr(value));
      else if (!key.startsWith('@_')) arr(value).forEach(walk);
    }
  };
  walk(doc?.body);
  const author = typeof item.authorString === 'string' ? item.authorString.split(',')[0].trim() : '';
  const journal = typeof item.journalTitle === 'string' ? item.journalTitle : '';
  const year = typeof item.pubYear === 'string' || typeof item.pubYear === 'number' ? String(item.pubYear) : '';
  const attribution = [author ? `${author} et al.` : '', journal, year, pmcid, license].filter(Boolean).join(', ');
  const results = await Promise.all(figures.map(async fig => {
    // Figure-specific permissions may override the article licence; don't infer them.
    if (fig.permissions || fig['copyright-statement'] || fig['copyright-holder'] || /(?:reproduced|adapted|reprinted) (?:with|by) permission|copyright ©/i.test(text(fig.caption))) return null;
    const caption = clean(`${text(fig.label)} ${text(fig.caption)}`);
    if (!mentions(caption, phrases) && !CLINICAL_IMAGING.test(phraseNorm(caption))) return null;
    const href = arr(fig.graphic)[0]?.['@_xlink:href'];
    if (typeof href !== 'string' || !/^[\w.-]+$/.test(href)) return null;
    const filename = /\.(?:jpe?g|png|gif)$/i.test(href) ? href : `${href}.jpg`;
    const urls = [`https://europepmc.org/articles/${pmcid}/bin/${filename}`, `https://www.ncbi.nlm.nih.gov/pmc/articles/${pmcid}/bin/${filename}`];
    for (const url of urls) if (await verify(url)) return { url, caption: caption.slice(0, 200), license, attribution, sourceUrl: `https://europepmc.org/article/PMC/${pmcid}` };
    return null;
  }));
  return results.filter((result): result is NonNullable<typeof result> => result !== null);
}
async function europe(name: string, phrases: string[]): Promise<ImageRef[]> {
  const params = new URLSearchParams({ query: `"${name.replace(/["\\]/g, '')}" AND OPEN_ACCESS:y AND PUB_TYPE:"Case Reports"`, format: 'json', resultType: 'core', pageSize: '6' });
  const response = await cachedFetch<any>(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`, { ttlMs });
  const items = response.data?.resultList?.result;
  if (!Array.isArray(items)) return [];
  return (await Promise.all(items.map((item: any) => article(item, phrases).catch(() => [])))).flat();
}
export async function findImages(name: string, synonyms: string[], limit = 8): Promise<ImageRef[]> {
  if (!name.trim() || limit <= 0) return [];
  const phrases = diseasePhrases(name, synonyms);
  if (!phrases.length) return [];
  const [clinical, media] = await Promise.all([europe(name, phrases).catch(() => []), commons(name, phrases).catch(() => [])]);
  const seen = new Set<string>();
  return [...clinical, ...media].filter(image => { if (seen.has(image.url)) return false; seen.add(image.url); return true; }).slice(0, Math.floor(limit));
}
