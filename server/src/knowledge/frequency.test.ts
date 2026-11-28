import { describe, expect, it } from 'vitest';
import { parseFrequency, DEFAULT_UNSPECIFIED_FREQUENCY } from './frequency.js';

describe('parseFrequency', () => {
  it('maps HPO frequency terms to the documented point values', () => {
    expect(parseFrequency('HP:0040280')).toMatchObject({ value: 1, label: 'Obligate (100%)' });
    expect(parseFrequency('HP:0040281')?.value).toBeCloseTo(0.9);
    expect(parseFrequency('HP:0040282')?.value).toBeCloseTo(0.55);
    expect(parseFrequency('HP:0040283')?.value).toBeCloseTo(0.17);
    expect(parseFrequency('HP:0040284')?.value).toBeCloseTo(0.025);
    expect(parseFrequency('HP:0040285')).toMatchObject({ value: 0, excluded: true });
  });

  it('parses n/m fractions and percentages', () => {
    expect(parseFrequency('283/331')?.value).toBeCloseTo(0.855, 3);
    expect(parseFrequency('283/331')?.label).toBe('283/331 (85%)');
    expect(parseFrequency('0/12')).toMatchObject({ value: 0, excluded: true });
    expect(parseFrequency('35%')?.value).toBeCloseTo(0.35);
    expect(parseFrequency('12.5%')?.value).toBeCloseTo(0.125);
  });

  it('maps Orphanet frequency categories', () => {
    expect(parseFrequency('Very frequent (99-80%)')?.value).toBeCloseTo(0.9);
    expect(parseFrequency('Frequent (79-30%)')).toMatchObject({ value: 0.55, label: 'Frequent (30-79%)' });
    expect(parseFrequency('Occasional (29-5%)')?.value).toBeCloseTo(0.17);
    expect(parseFrequency('Very rare (<4-1%)')?.value).toBeCloseTo(0.025);
    expect(parseFrequency('Obligate (100%)')?.value).toBe(1);
    expect(parseFrequency('Excluded (0%)')).toMatchObject({ value: 0, excluded: true });
  });

  it('returns null for missing or unparseable values (caller applies the default)', () => {
    expect(parseFrequency('')).toBeNull();
    expect(parseFrequency('often')).toBeNull();
    expect(parseFrequency('3/0')).toBeNull();
    expect(DEFAULT_UNSPECIFIED_FREQUENCY).toBe(0.5);
  });
});
