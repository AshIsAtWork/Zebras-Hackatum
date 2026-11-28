// Frequency normalisation for HPO annotations (phenotype.hpoa) and Orphadata product 4.
// Point values are midpoints of each category's published range (HPO frequency subontology /
// Orphanet frequency classes). A missing frequency gets DEFAULT_UNSPECIFIED_FREQUENCY.

export interface ParsedFrequency {
  value: number; // 0..1
  label: string; // human readable, e.g. "Frequent (30-79%)" or "283/331 (85%)"
  excluded: boolean; // value 0: the feature is annotated as absent in the disease
}

/** Curated hpoa annotations without frequency: the feature is reported but its frequency is unknown. */
export const DEFAULT_UNSPECIFIED_FREQUENCY = 0.5;

const CATEGORIES: { hpo: string; orphaPrefix: string; value: number; label: string }[] = [
  { hpo: 'HP:0040280', orphaPrefix: 'obligate', value: 1, label: 'Obligate (100%)' },
  { hpo: 'HP:0040281', orphaPrefix: 'very frequent', value: 0.9, label: 'Very frequent (80-99%)' },
  { hpo: 'HP:0040282', orphaPrefix: 'frequent', value: 0.55, label: 'Frequent (30-79%)' },
  { hpo: 'HP:0040283', orphaPrefix: 'occasional', value: 0.17, label: 'Occasional (5-29%)' },
  { hpo: 'HP:0040284', orphaPrefix: 'very rare', value: 0.025, label: 'Very rare (1-4%)' },
  { hpo: 'HP:0040285', orphaPrefix: 'excluded', value: 0, label: 'Excluded (0%)' },
];

export function parseFrequency(raw: string): ParsedFrequency | null {
  const s = raw.trim();
  if (!s) return null;
  const byHpo = CATEGORIES.find((c) => c.hpo === s);
  if (byHpo) return mk(byHpo.value, byHpo.label);

  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (frac) {
    const n = Number(frac[1]);
    const m = Number(frac[2]);
    if (m <= 0 || n > m) return null;
    const v = n / m;
    return mk(v, `${n}/${m} (${Math.round(v * 100)}%)`);
  }
  const pct = /^(\d+(?:\.\d+)?)\s*%$/.exec(s);
  if (pct) {
    const v = Number(pct[1]) / 100;
    if (v > 1) return null;
    return mk(v, `${pct[1]}%`);
  }
  const lower = s.toLowerCase();
  // "very frequent" must be tested before "frequent", "very rare" before anything shorter.
  const byOrpha = [...CATEGORIES]
    .sort((a, b) => b.orphaPrefix.length - a.orphaPrefix.length)
    .find((c) => lower.startsWith(c.orphaPrefix));
  if (byOrpha) return mk(byOrpha.value, byOrpha.label);
  return null;
}

function mk(value: number, label: string): ParsedFrequency {
  return { value, label, excluded: value === 0 };
}
