import type { Citation } from '@zebra/shared';
import type { Disease, KnowledgeBase } from './store.js';

// These common-condition references are for manual chart review. They are not
// injected into Orphanet's annotation data or given invented model probabilities.
const asthma: Disease = {
  id: 'MONDO:0004979', idx: -1, name: 'Asthma', synonyms: ['Bronchial asthma'],
  definition: 'Asthma is a chronic airway disease with variable respiratory symptoms and variable expiratory airflow limitation.',
  onset: [], omim: [], annotations: [],
};
export const commonDiseases = [asthma];

export function catalogueDisease(kb: KnowledgeBase, id: string) {
  return commonDiseases.find(disease => disease.id === id.toUpperCase()) ?? kb.disease(id);
}

export function catalogueReferences(disease: Disease, version: string): Citation[] {
  return disease.id === asthma.id
    ? [{ title: 'Global Initiative for Asthma: reports and resources', source: 'GINA', url: 'https://ginasthma.org/reports/' }]
    : [{ title: 'Orphanet rare disease data', source: 'Orphanet', url: `https://www.orpha.net/en/disease/detail/${disease.id.replace('ORPHA:', '')}`, version }];
}
