import { it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
vi.mock('../http.js', () => ({ cachedFetch: vi.fn() }));
import { cachedFetch } from '../http.js';
import { findImages } from '../images.js';
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });
it('filters licences, relevance and strips html, truncating captions', async () => {
  const page = (license: string | undefined, description: string) => ({ title: 'File:Fabry disease.jpg', imageinfo: [{ mime: 'image/jpeg', url: 'https://example.org/image.jpg', descriptionurl: 'https://example.org/file', extmetadata: { LicenseShortName: { value: license }, Artist: { value: '<b>Author</b>' }, Credit: { value: 'Work' }, ImageDescription: { value: description } } }] });
  vi.mocked(cachedFetch).mockImplementation(async url => ({ data: url.includes('wikimedia') ? { query: { pages: { 1: page('CC BY 4.0', '<p>Fabry disease ' + 'x'.repeat(250) + '</p>'), 2: page('All rights reserved', 'Fabry disease'), 3: page(undefined, 'Fabry disease'), 4: { ...page('CC BY 4.0', 'unrelated'), title: 'File:unrelated.jpg' } } } } : { resultList: { result: [] } }, fromCache: false, fetchedAt: '' }));
  const images = await findImages('Fabry disease', []);
  expect(images).toHaveLength(1); expect(images[0].caption).toHaveLength(200); expect(images[0].attribution).toBe('Author; Work');
});
it('returns verified open case figures first', async () => {
  const xml = readFileSync(new URL('../__fixtures__/images/article.xml', import.meta.url), 'utf8');
  vi.mocked(cachedFetch).mockImplementation(async url => ({ data: url.includes('wikimedia') ? {} : url.includes('fullTextXML') ? xml : { resultList: { result: [{ pmcid: 'PMC123', title: 'Fabry disease: a case report', authorString: 'Smith J, Jones A', journalTitle: 'Journal', pubYear: '2024' }] } }, fromCache: false, fetchedAt: '' }));
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg' } })));
  const images = await findImages('Fabry disease', []);
  expect(images).toHaveLength(1); expect(images[0]).toMatchObject({ license: 'CC BY-NC-ND 4.0', attribution: 'Smith J et al., Journal, 2024, PMC123, CC BY-NC-ND 4.0', url: 'https://europepmc.org/articles/PMC123/bin/figure1.jpg' });
});

const GPA = 'Granulomatosis with polyangiitis';
const commonsPage = (title: string, description: string, categories: string[] = []) => ({
  title: `File:${title}`, categories: categories.map(c => ({ ns: 14, title: `Category:${c}` })),
  imageinfo: [{ mime: 'image/jpeg', url: `https://upload.example.org/${encodeURIComponent(title)}`, descriptionurl: `https://commons.example.org/${encodeURIComponent(title)}`, extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, Artist: { value: 'Someone' }, ImageDescription: { value: description } } }],
});
const commonsOnly = (pages: object[]) => vi.mocked(cachedFetch).mockImplementation(async url => ({ data: url.includes('wikimedia') ? { query: { pages: Object.fromEntries(pages.map((p, i) => [i + 1, p])) } } : { resultList: { result: [] } }, fromCache: false, fetchedAt: '' }));

it('keeps only Commons files that name the disease or an exact synonym, never an acronym hit', async () => {
  commonsOnly([
    commonsPage('Ford-GPA-trials.jpg', 'Ford GPA Sea jeeps, an amphibian reconnaissance car'),
    commonsPage('PK-GPA Airbus A330.jpg', 'At Nagoya Centrair International', ['Airbus A330 of Garuda Indonesia']),
    commonsPage("Wegener's granulomatosis - intermed mag.jpg", 'Micrograph of ANCA-associated granulomatous vasculitis'),
    commonsPage('Lung CT 42.jpg', 'Axial CT, cavitating lesions', [GPA]),
    commonsPage('Granulomatosis lecture hall.jpg', 'Polyangiitis granulomatosis society building'),
  ]);
  const images = await findImages(GPA, ['GPA', 'Wegener granulomatosis']);
  expect(images.map(i => i.sourceUrl).sort()).toEqual([
    `https://commons.example.org/${encodeURIComponent('Lung CT 42.jpg')}`,
    `https://commons.example.org/${encodeURIComponent("Wegener's granulomatosis - intermed mag.jpg")}`,
  ]);
  expect(vi.mocked(cachedFetch).mock.calls.find(([u]) => u.includes('wikimedia'))?.[0]).toContain('categories');
});

it('drops generic Commons hits (maps, logos, portraits, statistics) even when they name the disease', async () => {
  commonsOnly([
    commonsPage('Cystic fibrosis age statistics.png', 'Age statistics in the US cystic fibrosis registry'),
    commonsPage('Cystic fibrosis prevalence map.svg', 'World map of cystic fibrosis prevalence'),
    commonsPage('Cystic Fibrosis Foundation logo.png', 'Logo of the Cystic Fibrosis Foundation'),
    commonsPage('ClubbingCF.JPG', 'Clubbing of the fingers is a classic feature of cystic fibrosis'),
  ]);
  const images = await findImages('Cystic fibrosis', ['CF', 'Mucoviscidosis']);
  expect(images.map(i => i.caption)).toEqual(['Clubbing of the fingers is a classic feature of cystic fibrosis']);
});

it('keeps a case-report figure only when the article title names the disease and the caption is clinical', async () => {
  const xml = (caption: string) => readFileSync(new URL('../__fixtures__/images/article.xml', import.meta.url), 'utf8').replace('Skin <italic>lesion</italic>.', caption);
  const articles: Record<string, { title: string; caption: string }> = {
    PMC1: { title: 'Fabry disease presenting with stroke: a case report', caption: 'Brain MRI showing white matter lesions.' },
    PMC2: { title: 'Fabry disease in a young woman', caption: 'Timeline of the clinical course.' },
    PMC3: { title: 'Atypical stroke in a young adult', caption: 'Cranial CT, possibly Fabry disease.' },
    PMC4: { title: "Anderson-Fabry disease: case report", caption: 'Family pedigree of the Fabry disease kindred.' },
  };
  vi.mocked(cachedFetch).mockImplementation(async url => {
    const pmc = Object.keys(articles).find(id => url.includes(`/${id}/`));
    return { data: url.includes('wikimedia') ? {} : pmc ? xml(articles[pmc].caption) : { resultList: { result: Object.entries(articles).map(([pmcid, a]) => ({ pmcid, title: a.title, authorString: 'Smith J', journalTitle: 'J', pubYear: '2024' })) } }, fromCache: false, fetchedAt: '' };
  });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg' } })));
  const images = await findImages('Fabry disease', ['Anderson-Fabry disease']);
  expect(images.map(i => i.sourceUrl).sort()).toEqual(['https://europepmc.org/article/PMC/PMC1', 'https://europepmc.org/article/PMC/PMC4']);
});
