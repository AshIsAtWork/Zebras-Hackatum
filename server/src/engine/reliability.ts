// Effective trust weight for one finding. Every log-likelihood ratio is multiplied by it.
import type { EvidenceSource, Finding, PatientContext } from '@zebra/shared';

export const DEFAULT_RELIABILITY: Record<EvidenceSource, number> = {
  patient_reported: 0.6, clinician_observed: 0.85, lab: 0.95, imaging: 0.9, history: 0.7,
};
/** Denials from a patient who downplays are trusted less. */
export const DOWNPLAYS_ABSENT_FACTOR = 0.5;
/** Complaints from a patient who amplifies are trusted less. */
export const AMPLIFIES_PRESENT_FACTOR = 0.6;

export interface Weight { value: number; explanation: string }

/**
 * A reliability that is missing or equal to the source default is treated as the default and the
 * reporting style applies. Any other value is an explicit doctor override and is used as-is.
 */
export function effectiveWeight(f: Pick<Finding, 'source' | 'assertion'> & { reliability?: number }, context?: PatientContext): Weight {
  const base = DEFAULT_RELIABILITY[f.source] ?? 0.7;
  const explicit = f.reliability !== undefined && Math.abs(f.reliability - base) > 1e-6;
  if (explicit) return { value: clamp(f.reliability!), explanation: `weight ${fmt(f.reliability!)} set by clinician` };
  const style = context?.reportingStyle;
  if (f.source === 'patient_reported' && style === 'downplays' && f.assertion === 'absent')
    return { value: base * DOWNPLAYS_ABSENT_FACTOR, explanation: `weight ${fmt(base * DOWNPLAYS_ABSENT_FACTOR)}: patient-reported denial, patient tends to downplay` };
  if (f.source === 'patient_reported' && style === 'amplifies' && f.assertion === 'present')
    return { value: base * AMPLIFIES_PRESENT_FACTOR, explanation: `weight ${fmt(base * AMPLIFIES_PRESENT_FACTOR)}: patient-reported, patient tends to amplify` };
  return { value: base, explanation: `weight ${fmt(base)} (${f.source.replace('_', '-')})` };
}

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const fmt = (x: number) => String(Math.round(x * 100) / 100);
