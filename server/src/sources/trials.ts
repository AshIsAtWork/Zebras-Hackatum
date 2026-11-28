import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { TrialSummary } from '../../../shared/src/index.js';
import { DATA_DIR } from '../config.js';
import { cachedFetch } from './http.js';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function hasTerm(text: string, term: string): boolean {
  const t = term.trim();
  return !!t && new RegExp(`(?<![\\p{L}\\p{N}])${escape(t).replace(/\s+/g, '[\\s-]+')}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}
export function matchCondition(values: string[], names: string[], allowUmbrella = true): string | undefined {
  const gpa = names.some(n => /granulomatosis with polyangiitis|wegener|^gpa$/i.test(n) && !/eosinophilic|churg/i.test(n));
  for (const value of values) {
    // A GPA substring within EGPA is not an independent diagnosis.
    const safe = gpa ? value.replace(/eosinophilic[\s-]+granulomatosis[\s-]+with[\s-]+polyangiitis/gi, '').replace(/churg[\s-]*strauss(?:\s+syndrome)?/gi, '').replace(/\bEGPA\b/gi, '') : value;
    const match = names.find(n => hasTerm(safe, n));
    if (match) return `Conditions include '${match}'`;
  }
  if (allowUmbrella && gpa && values.some(v => /\bANCA[\s-]+associated\s+vasculit/i.test(v))) return 'ANCA-associated vasculitis umbrella trial — verify GPA eligibility';
}
export function trialMatch(conditions: string[], keywords: string[], names: string[]): string | undefined {
  const directCondition = matchCondition(conditions, names, false);
  if (directCondition) return directCondition;
  const directKeyword = matchCondition(keywords, names, false);
  if (directKeyword) return directKeyword.replace(/^Conditions include/, 'Keywords include') + '; verify disease eligibility in the registry.';
  const umbrellaCondition = matchCondition(conditions, names);
  if (umbrellaCondition) return `${umbrellaCondition} (condition).`;
  const umbrellaKeyword = matchCondition(keywords, names);
  if (umbrellaKeyword) return `${umbrellaKeyword} (keyword only).`;
}

type Obj = Record<string, any>;
const arr = (v: unknown): any[] => Array.isArray(v) ? v : [];
function ageYears(s: string | undefined): number | undefined {
  if (!s) return undefined;
  const m = s.match(/(\d+(?:\.\d+)?)\s*(year|month|week|day)/i);
  if (!m) return undefined;
  return Number(m[1]) / ({year: 1, month: 12, week: 52, day: 365}[m[2].toLowerCase()] ?? 1);
}
function countryMatches(site: string | undefined, country: string): boolean {
  const countries: Record<string, string> = { DE: 'Germany', US: 'United States', GB: 'United Kingdom', FR: 'France', AT: 'Austria', CH: 'Switzerland' };
  return !!site && site.toLowerCase() === (countries[country.toUpperCase()] ?? country).toLowerCase();
}
export async function findTrials(name: string, synonyms: string[], country?: string, age?: number, diseaseId?: string): Promise<{ trials: TrialSummary[]; warnings: string[] }> {
  const warnings: string[] = [];
  const names = [name, ...synonyms].filter(Boolean);
  const trials: TrialSummary[] = [];
  let token: string | undefined;
  let oldestFetchedAt: string | undefined;
  try {
    for (let page = 0; page < 3; page++) {
      const u = new URL('https://clinicaltrials.gov/api/v2/studies');
      u.searchParams.set('query.cond', name);
      u.searchParams.set('filter.overallStatus', 'RECRUITING,NOT_YET_RECRUITING');
      u.searchParams.set('pageSize', '50');
      if (token) u.searchParams.set('pageToken', token);
      const result = await cachedFetch<Obj>(u.toString(), { ttlMs: 6 * 3600000 });
      if (!oldestFetchedAt || result.fetchedAt < oldestFetchedAt) oldestFetchedAt = result.fetchedAt;
      if (result.stale) warnings.push('ClinicalTrials.gov data may be stale after a network failure.');
      for (const study of arr(result.data.studies)) {
        const p = study.protocolSection ?? {};
        const c = p.conditionsModule ?? {};
        const conditions = arr(c.conditions).filter((s): s is string => typeof s === 'string');
        const note = trialMatch(conditions, arr(c.keywords).filter((s): s is string => typeof s === 'string'), names);
        if (!note) continue;
        const ident = p.identificationModule ?? {}; const status = p.statusModule ?? {}; const el = p.eligibilityModule ?? {};
        if (!ident.nctId) continue;
        const min = ageYears(el.minimumAge); const max = ageYears(el.maximumAge);
        if (age !== undefined && ((min !== undefined && age < min) || (max !== undefined && age > max))) continue;
        const ageNote = age !== undefined && (min === undefined || max === undefined) ? 'Age eligibility is incomplete; verify in registry.' : '';
        const completion = status.completionDateStruct;
        trials.push({ id: ident.nctId, registry: 'ctgov', title: ident.briefTitle ?? ident.nctId, status: status.overallStatus ?? 'UNKNOWN', phase: arr(p.designModule?.phases).join(', ') || undefined, conditions, interventions: arr(p.armsInterventionsModule?.interventions).map(x => x.name).filter(Boolean), locations: arr(p.contactsLocationsModule?.locations).map(x => ({ facility: x.facility, city: x.city, country: x.country, status: x.status })), eligibility: { minAge: el.minimumAge, maxAge: el.maximumAge, sex: el.sex, summary: typeof el.eligibilityCriteria === 'string' ? el.eligibilityCriteria.slice(0, 700) : undefined }, url: `https://clinicaltrials.gov/study/${encodeURIComponent(ident.nctId)}`, lastUpdate: status.lastUpdatePostDateStruct?.date, completionDate: completion?.date, completionType: completion?.type === 'ACTUAL' || completion?.type === 'ESTIMATED' ? completion.type : undefined, matchNote: [note, ageNote].filter(Boolean).join(' ') });
      }
      token = result.data.nextPageToken;
      if (!token) break;
    }
    if (token) warnings.push('ClinicalTrials.gov results limited to the first 150 studies.');
  } catch (error) { warnings.push(`ClinicalTrials.gov unavailable: ${String(error)}`); }
  if (diseaseId && /^ORPHA:\d+$/i.test(diseaseId)) {
    try {
      const curated = JSON.parse(await readFile(path.join(DATA_DIR, 'curated', 'trials', `${diseaseId.replace(':', '_').toUpperCase()}.json`), 'utf8')) as TrialSummary[];
      for (const trial of curated) if (matchCondition(trial.conditions, names)) trials.push(age === undefined ? trial : { ...trial, matchNote: `${trial.matchNote ?? ''} Age eligibility unknown; verify in CTIS.`.trim() });
    } catch { /* no curated trials */ }
  }
  if (country) {
    const local = (t: TrialSummary) => t.locations.some(l => countryMatches(l.country, country) && l.status?.toUpperCase() === 'RECRUITING');
    trials.sort((a, b) => Number(local(b)) - Number(local(a)));
    if (!warnings.some(w => w.startsWith('ClinicalTrials.gov unavailable')) && !trials.some(t => t.registry === 'ctgov' && local(t))) warnings.push(`No recruiting trial with a site in ${country.toUpperCase() === 'DE' ? 'Germany' : country} found among retrieved, matching ClinicalTrials.gov studies (oldest data fetched ${oldestFetchedAt ?? 'at an unknown time'}; results may be incomplete).`);
  }
  warnings.push('CTIS portal search: https://euclinicaltrials.eu/ — verify current eligibility and site status.');
  return { trials, warnings: [...new Set(warnings)] };
}
