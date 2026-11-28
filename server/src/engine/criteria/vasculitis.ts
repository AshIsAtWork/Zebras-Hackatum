// 2022 ACR/EULAR classification criteria for ANCA-associated vasculitis (GPA, EGPA).
// HPO-only inputs cannot establish quantitative thresholds or biopsy qualifiers. These items
// remain unknown; other incomplete mappings are treated conservatively.
import type { Citation, EvidenceSource } from '@zebra/shared';

export interface CriteriaItem { label: string; points: number; hpo: string[]; source?: EvidenceSource; proxy?: boolean; complete?: boolean }
export interface CriteriaSet { id: string; name: string; citation: Citation; threshold: number; items: CriteriaItem[] }

const CANCA_PR3 = ['Cytoplasmic antineutrophil antibody positivity', 'Anti-proteinase 3 antibody positivity'];
const PANCA_MPO = ['Perinuclear antineutrophil antibody positivity', 'Anti-myeloperoxidase antibody positivity'];
const EOSINOPHILIA = ['Increased total eosinophil count'];

export const CRITERIA: Record<string, CriteriaSet> = {
  'ORPHA:900': {
    id: 'acr-eular-2022-gpa',
    name: '2022 ACR/EULAR classification criteria for granulomatosis with polyangiitis',
    citation: { title: 'Robson JC et al. 2022 American College of Rheumatology/European Alliance of Associations for Rheumatology classification criteria for granulomatosis with polyangiitis. Arthritis Rheumatol 2022;74(3):393-399', url: 'https://pubmed.ncbi.nlm.nih.gov/35106964/', source: 'PubMed', version: 'PMID 35106964' },
    threshold: 5,
    items: [
      { label: 'Nasal involvement: bloody discharge, ulcers, crusting, congestion, blockage or septal defect/perforation', points: 3, hpo: ['Epistaxis', 'Nasal congestion'] },
      { label: 'Cartilaginous involvement (ear/nose cartilage inflammation, hoarse voice or stridor, endobronchial involvement, saddle nose)', points: 2, hpo: ['Concave nasal ridge', 'Hoarse voice', 'Stridor'] },
      { label: 'Conductive or sensorineural hearing loss', points: 1, hpo: ['Hearing impairment'], proxy: true },
      { label: 'Positive test for cANCA or anti-PR3 antibodies', points: 5, hpo: CANCA_PR3, source: 'lab', complete: true },
      { label: 'Pulmonary nodules, mass or cavitation on chest imaging', points: 2, hpo: ['Pulmonary nodule', 'Pulmonary cavity'], source: 'imaging' },
      { label: 'Granuloma, extravascular granulomatous inflammation or giant cells on biopsy', points: 2, hpo: ['Granuloma', 'Granulomatosis'], proxy: true },
      { label: 'Inflammation, consolidation or effusion of the nasal/paranasal sinuses or mastoiditis on imaging', points: 1, hpo: ['Sinusitis'], source: 'imaging' },
      { label: 'Pauci-immune glomerulonephritis on biopsy (HPO lacks "pauci-immune"; confirm on biopsy)', points: 1, hpo: ['Crescentic glomerulonephritis', 'Glomerulonephritis'], proxy: true },
      { label: 'Positive test for pANCA or anti-MPO antibodies', points: -1, hpo: PANCA_MPO, source: 'lab', complete: true },
      { label: 'Blood eosinophil count ≥1×10⁹/L (confirm the threshold; HPO term is "Increased total eosinophil count")', points: -4, hpo: EOSINOPHILIA, proxy: true },
    ],
  },
  'ORPHA:183': {
    id: 'acr-eular-2022-egpa',
    name: '2022 ACR/EULAR classification criteria for eosinophilic granulomatosis with polyangiitis',
    citation: { title: 'Grayson PC et al. 2022 American College of Rheumatology/European Alliance of Associations for Rheumatology classification criteria for eosinophilic granulomatosis with polyangiitis. Ann Rheum Dis 2022;81:309-314', url: 'https://pubmed.ncbi.nlm.nih.gov/35110334/', source: 'PubMed', version: 'PMID 35110334' },
    threshold: 6,
    items: [
      { label: 'Maximum blood eosinophil count ≥1×10⁹/L (confirm the threshold; HPO term is "Increased total eosinophil count")', points: 5, hpo: EOSINOPHILIA, proxy: true },
      { label: 'Obstructive airway disease', points: 3, hpo: ['Asthma', 'Airway obstruction', 'Chronic pulmonary obstruction'] },
      { label: 'Nasal polyps', points: 3, hpo: ['Nasal polyposis'], complete: true },
      { label: 'Extravascular eosinophilic-predominant inflammation', points: 2, hpo: ['Eosinophilic pneumonia', 'Gastrointestinal eosinophilia', 'Muscle eosinophilia', 'Myocardial eosinophilic infiltration', 'Eosinophilic infiltration of the esophagus'], proxy: true },
      { label: 'Mononeuritis multiplex or motor neuropathy not due to radiculopathy', points: 1, hpo: ['Multiple mononeuropathy'] },
      { label: 'Positive test for cANCA or anti-PR3 antibodies', points: -3, hpo: CANCA_PR3, source: 'lab', complete: true },
      { label: 'Haematuria', points: -1, hpo: ['Hematuria'], complete: true },
    ],
  },
};
