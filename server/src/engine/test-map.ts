// Curated map from HPO findings to the investigation that would establish them. Educational
// suggestions to consider, not orders. Keyed by exact HPO label; ids are resolved from the KB at
// load, and a unit test asserts every label resolves. A finding maps to the entry whose term is its
// closest ancestor-or-self (most specific, by information content).
import type { NextStep } from '@zebra/shared';
import type { KnowledgeBase } from '../knowledge/store.js';

export type TestSpec = NonNullable<NextStep['test']>;
const t = (name: string, kind: TestSpec['kind'], invasiveness: TestSpec['invasiveness'], costTier: TestSpec['costTier']): TestSpec => ({ name, kind, invasiveness, costTier });

export const TEST_MAP: { labels: string[]; test: TestSpec }[] = [
  { labels: ['Antineutrophil antibody positivity', 'Cytoplasmic antineutrophil antibody positivity', 'Perinuclear antineutrophil antibody positivity', 'Anti-proteinase 3 antibody positivity', 'Anti-myeloperoxidase antibody positivity', 'Anti-neutrophil elastase antibody positivity'], test: t('ANCA serology (PR3-/MPO-ANCA immunoassay)', 'lab', 'low', 'low') },
  { labels: ['Autoimmunity'], test: t('Autoantibody screen (ANA, ANCA, RF)', 'lab', 'low', 'medium') },
  { labels: ['Rheumatoid factor positive'], test: t('Rheumatoid factor', 'lab', 'low', 'low') },
  { labels: ['Increased circulating IgE concentration'], test: t('Total serum IgE', 'lab', 'low', 'low') },
  { labels: ['Hematuria', 'Proteinuria', 'Glomerulopathy'], test: t('Urinalysis with urine sediment microscopy', 'lab', 'none', 'low') },
  { labels: ['Renal insufficiency', 'Elevated circulating creatinine concentration', 'Decreased glomerular filtration rate'], test: t('Serum creatinine / eGFR', 'lab', 'low', 'low') },
  { labels: ['Glomerulonephritis', 'Crescentic glomerulonephritis', 'Tubulointerstitial nephritis'], test: t('Renal biopsy', 'biopsy', 'high', 'high') },
  { labels: ['Elevated circulating C-reactive protein concentration', 'Elevated erythrocyte sedimentation rate', 'Increased inflammatory response'], test: t('CRP and ESR', 'lab', 'low', 'low') },
  { labels: ['Increased total eosinophil count', 'Abnormal total eosinophil count', 'Anemia', 'Thrombocytopenia', 'Increased total leukocyte count'], test: t('Full blood count with differential (eosinophils)', 'lab', 'low', 'low') },
  { labels: ['Pulmonary nodule', 'Pulmonary cavity', 'Pulmonary infiltrates', 'Pulmonary opacity', 'Pulmonary fibrosis', 'Bronchiectasis', 'Pleural effusion', 'Diffuse alveolar hemorrhage', 'Abnormal lung morphology', 'Eosinophilic pneumonia'], test: t('Chest CT', 'imaging', 'low', 'medium') },
  { labels: ['Sinusitis', 'Abnormal paranasal sinus morphology'], test: t('Sinus CT', 'imaging', 'low', 'medium') },
  { labels: ['Hearing impairment', 'Tinnitus'], test: t('Audiometry (pure-tone and tympanometry)', 'functional', 'none', 'low') },
  { labels: ['Abnormality of the nose', 'Abnormal nasal mucosa morphology', 'Nasal polyposis', 'Otitis media', 'Subglottic stenosis', 'Abnormal oral cavity morphology', 'Nasolacrimal duct obstruction'], test: t('ENT examination with nasal endoscopy', 'exam', 'low', 'medium') },
  { labels: ['Granulomatosis', 'Granuloma'], test: t('Tissue biopsy (ENT or lesion) for granulomatous inflammation', 'biopsy', 'medium', 'medium') },
  { labels: ['Abnormal pericardium morphology', 'Pericarditis', 'Myocarditis', 'Endocarditis', 'Hypertrophic cardiomyopathy', 'Congestive heart failure', 'Abnormal heart morphology'], test: t('Echocardiography', 'imaging', 'none', 'medium') },
  { labels: ['Arrhythmia', 'Abnormal EKG'], test: t('ECG', 'functional', 'none', 'low') },
  { labels: ['Cerebral ischemia', 'Abnormal brain morphology', 'Central nervous system degeneration', 'Seizure'], test: t('MRI brain', 'imaging', 'none', 'high') },
  { labels: ['Peripheral neuropathy', 'Multiple mononeuropathy', 'Abnormal peripheral nervous system morphology', 'Myopathy'], test: t('Nerve conduction studies / EMG', 'functional', 'low', 'medium') },
  { labels: ['Inflammatory abnormality of the eye', 'Scleritis', 'Uveitis', 'Keratitis', 'Retinopathy', 'Visual impairment', 'Proptosis'], test: t('Ophthalmology review with slit-lamp examination', 'exam', 'none', 'medium') },
  { labels: ['Vasculitis in the skin', 'Purpura', 'Skin ulcer', 'Papule', 'Subcutaneous nodule'], test: t('Skin biopsy', 'biopsy', 'low', 'medium') },
  { labels: ['Skin rash', 'Urticaria'], test: t('Skin examination', 'exam', 'none', 'low') },
  { labels: ['Telangiectasia'], test: t('Skin and mucosa examination for telangiectasia', 'exam', 'none', 'low') },
  { labels: ['Elevated circulating hepatic transaminase concentration', 'Abnormality of the liver'], test: t('Liver enzymes (ALT, AST, GGT, ALP)', 'lab', 'low', 'low') },
  { labels: ['Hepatomegaly', 'Splenomegaly', 'Hydronephrosis'], test: t('Abdominal ultrasound', 'imaging', 'none', 'low') },
  { labels: ['Hepatosplenomegaly'], test: t('Lysosomal enzyme assay (if a storage disorder is considered)', 'lab', 'low', 'high') },
  { labels: ['Elevated circulating creatine kinase activity', 'Myositis'], test: t('Creatine kinase (CK)', 'lab', 'low', 'low') },
  { labels: ['Asthma', 'Airway obstruction', 'Chronic pulmonary obstruction', 'Restrictive ventilatory defect', 'Reduced forced expiratory volume in one second'], test: t('Spirometry (pulmonary function tests)', 'functional', 'none', 'low') },
  { labels: ['Elevated sweat chloride'], test: t('Sweat chloride test', 'functional', 'none', 'low') },
  { labels: ['Intellectual disability', 'Global developmental delay', 'Abnormal facial shape'], test: t('Genetic panel / exome sequencing', 'genetic', 'low', 'high') },
  { labels: ['Hypertension'], test: t('Blood pressure measurement', 'exam', 'none', 'low') },
];

interface Resolved { entries: { terms: number[]; test: TestSpec }[]; unresolved: string[] }
const cache = new WeakMap<KnowledgeBase, Resolved>();

export function resolveTestMap(kb: KnowledgeBase): Resolved {
  let r = cache.get(kb);
  if (r) return r;
  const unresolved: string[] = [];
  const entries = TEST_MAP.map(e => ({ test: e.test, terms: e.labels.flatMap(l => { const i = kb.termByLabel(l); if (i === undefined) unresolved.push(l); return i === undefined ? [] : [i]; }) }));
  r = { entries, unresolved };
  cache.set(kb, r);
  return r;
}

/** The investigation for a finding, falling back to asking the patient. */
export function testFor(kb: KnowledgeBase, term: number): TestSpec {
  let best: TestSpec | undefined, bestIc = -Infinity;
  for (const e of resolveTestMap(kb).entries)
    for (const anc of e.terms) if (kb.isAncestorOrSelf(anc, term) && kb.ic(anc) > bestIc) { best = e.test; bestIc = kb.ic(anc); }
  return best ?? t(`Ask about ${kb.labels[term].toLowerCase()}`, 'question', 'none', 'low');
}
