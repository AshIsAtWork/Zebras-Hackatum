// Published classification criteria, scored against recorded findings. Each item lists HPO labels
// (resolved from the KB) as alternatives. Incomplete proxies and contradictory evidence remain unknown.
import type { CriteriaResult, Finding } from '@zebra/shared';
import type { KnowledgeBase } from '../../knowledge/store.js';
import { CRITERIA, type CriteriaSet } from './vasculitis.js';

export const CRITERIA_CAVEAT = 'Prerequisites are not verified: small/medium-vessel vasculitis must be diagnosed and mimics excluded. Any threshold reached is a partial research checklist, not classification or diagnosis; unknown items can change the score.';

export function unresolvedCriteriaLabels(kb: KnowledgeBase): string[] {
  return Object.values(CRITERIA).flatMap(c => c.items.flatMap(i => i.hpo)).filter(l => kb.termByLabel(l) === undefined);
}

export function criteria(kb: KnowledgeBase, diseaseId: string, findings: Finding[]): CriteriaResult | null {
  const disease = kb.disease(diseaseId);
  const set: CriteriaSet | undefined = disease ? CRITERIA[disease.id] : undefined;
  if (!set) return null;
  const recorded = findings.filter(f => f.reliability > 0).flatMap(f => { const t = kb.termIdx(f.hpoId); return t === undefined ? [] : [{ t, a: f.assertion, source: f.source }]; });
  const items = set.items.map(item => {
    const terms = item.hpo.flatMap(l => { const t = kb.termByLabel(l); return t === undefined ? [] : [t]; });
    const eligible = recorded.filter(r => !item.source || r.source === item.source);
    const present = eligible.some(r => r.a === 'present' && terms.some(t => kb.isAncestorOrSelf(t, r.t)));
    const anyAbsent = eligible.some(r => r.a === 'absent' && terms.some(t => kb.isAncestorOrSelf(r.t, t)));
    const allAbsent = item.complete && terms.length === item.hpo.length && terms.length > 0 &&
      terms.every(t => eligible.some(r => r.a === 'absent' && kb.isAncestorOrSelf(r.t, t)));
    const met = item.proxy || (present && anyAbsent) ? null : present ? true : allAbsent ? false : null;
    return { label: item.label, points: item.points, met };
  });
  const score = items.reduce((s, i) => s + (i.met ? i.points : 0), 0);
  return { criteriaId: set.id, name: set.name, citation: set.citation, score, threshold: set.threshold, items, classified: score >= set.threshold, caveat: CRITERIA_CAVEAT };
}
