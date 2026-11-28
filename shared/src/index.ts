// Shared contracts between server and web. Owned by the lead: propose changes, don't edit unilaterally.

export type Role = 'doctor' | 'trainee';

export interface Citation {
  title: string;
  url: string;
  source: string; // e.g. "HPO", "Orphanet", "EMA", "ClinicalTrials.gov", "PubMed"
  retrievedAt?: string; // ISO timestamp
  version?: string; // dataset version / last-update date
}

// ---------- Evidence ----------
export type Assertion = 'present' | 'absent' | 'uncertain';
export type EvidenceSource = 'patient_reported' | 'clinician_observed' | 'lab' | 'imaging' | 'history';

export interface Finding {
  id: string; // stable within a session
  hpoId: string; // "HP:0000246"
  label: string; // HPO label
  assertion: Assertion;
  source: EvidenceSource;
  severity?: 'mild' | 'moderate' | 'severe';
  /** 0..1 trust weight; defaults from source + reporting style, doctor-editable */
  reliability: number;
  originalText?: string; // the lay/clinical phrase it came from
}

export interface PatientContext {
  ageYears?: number;
  sex?: 'male' | 'female' | 'unknown';
  onsetAgeYears?: number;
  /** reporting style estimate used for default reliability; never inferred from identity/voice */
  reportingStyle?: 'neutral' | 'downplays' | 'amplifies';
}

// ---------- Differential ----------
export interface Contribution {
  findingId: string;
  hpoId: string;
  label: string;
  /** signed log-likelihood-ratio contribution after reliability weighting */
  logLR: number;
  kind: 'supports' | 'contradicts' | 'neutral';
  reason: string; // human readable: "Epistaxis present; annotated frequent (30-79%) in GPA"
  frequency?: string;
}

export interface DiseaseCandidate {
  diseaseId: string; // "ORPHA:900" | "OMIM:608710"
  name: string;
  mondoId?: string;
  /** logScore rounded to 2 dp (uncalibrated); probability holds the relative likelihood. */
  matchScore?: number;
  /** relative likelihood within candidates considered (0..1, sums to 1 over returned+rest) */
  probability: number;
  logScore: number;
  prior: { logPrior: number; prevalence?: string };
  contributions: Contribution[];
  matchedCount: number;
  contradictedCount: number;
}

export interface DifferentialResult {
  candidates: DiseaseCandidate[];
  consideredCount: number;
  knowledgeVersion: Record<string, string>; // { hpoa: "2026-09-02", orphadata: "..." }
  disclaimer: string;
  /** server-side compute time for the latency budget */
  timingMs?: number;
}

export interface NextStep {
  hpoId: string;
  label: string;
  expectedInfoGain: number; // bits
  test?: {
    name: string; // "PR3-ANCA (ELISA)", "Chest CT", "Ask about hearing"
    kind: 'question' | 'exam' | 'lab' | 'imaging' | 'biopsy' | 'genetic' | 'functional';
    invasiveness: 'none' | 'low' | 'medium' | 'high';
    costTier: 'low' | 'medium' | 'high';
  };
  discriminates: string[]; // disease names it separates
}

export interface CriteriaResult {
  criteriaId: string; // "acr-eular-2022-gpa"
  name: string;
  citation: Citation;
  score: number;
  threshold: number;
  items: { label: string; points: number; met: boolean | null }[]; // null = unknown
  classified: boolean;
  caveat: string;
}

// ---------- Knowledge ----------
export interface ImageRef {
  url: string;
  thumbUrl?: string;
  caption: string;
  license: string;
  attribution: string;
  sourceUrl: string;
}

export interface DiseaseInfo {
  diseaseId: string;
  name: string;
  synonyms: string[];
  summary: string;
  mechanism?: string;
  prevalence?: string;
  onset?: string[];
  typicalFindings: { hpoId: string; label: string; frequency?: string }[];
  images: ImageRef[];
  sources: Citation[];
}

/** Disease detail relative to the current patient */
export interface DiseaseFit {
  diseaseId: string;
  missingFindings: { hpoId: string; label: string; frequency?: string }[]; // expected but not recorded
  contradictingFindings: { hpoId: string; label: string }[];
  likelyNext: { hpoId: string; label: string; frequency?: string }[]; // plausible progression
}

// ---------- Treatments & trials ----------
export type TreatmentStatus =
  | 'authorised'
  | 'off_label'
  | 'guideline_only'
  | 'revoked'
  | 'withdrawn'
  | 'designation_only'
  | 'unknown';

export interface Treatment {
  name: string; // product or class
  activeSubstance: string;
  status: TreatmentStatus;
  region: 'EU' | 'US' | 'DE';
  indicationText?: string;
  notes?: string;
  evidence: Citation[];
}

export interface TrialSummary {
  id: string; // NCT... or EU CT number
  registry: 'ctgov' | 'ctis';
  title: string;
  status: string;
  phase?: string;
  conditions: string[];
  interventions: string[];
  locations: { facility?: string; city?: string; country?: string; status?: string }[];
  eligibility?: { minAge?: string; maxAge?: string; sex?: string; summary?: string };
  url: string;
  lastUpdate?: string;
  completionDate?: string;
  completionType?: 'ACTUAL' | 'ESTIMATED';
  matchNote?: string; // why it matched / caveats (e.g. "condition list includes EGPA, not GPA" -> excluded)
}

export interface TreatmentReport {
  diseaseId: string;
  diseaseName: string;
  treatments: Treatment[];
  trials: TrialSummary[];
  retrievedAt: string;
  warnings: string[];
}

// ---------- Patient record (doctor mode, FHIR-backed) ----------
export interface PatientRecord {
  id: string;
  displayName: string; // pseudonym
  ageYears?: number;
  sex?: 'male' | 'female' | 'unknown';
  narrative?: string; // presenting complaint / case summary
  conditions: { code?: string; display: string; onset?: string }[];
  observations: { code?: string; display: string; value?: string; unit?: string; interpretation?: string; date?: string; hpoId?: string; assertion?: Assertion; source?: EvidenceSource }[];
  reports: { kind: 'lab' | 'imaging' | 'pathology' | 'note'; title: string; date?: string; text: string; imageUrl?: string }[];
  medications: { display: string; status?: string }[];
  provenance: { dataset: string; citation?: Citation }; // e.g. phenopacket-store case
}

export interface PatientListItem {
  id: string;
  displayName: string;
  ageYears?: number;
  sex?: string;
  summary: string;
  dataset: string;
}

// ---------- Paperwork ----------
export interface FormTemplateInfo {
  id: string; // "de-offlabel-kostenuebernahme"
  title: string;
  country: string;
  description: string;
}

export interface FinalisedCase {
  patient: PatientRecord;
  diagnosis: { diseaseId: string; name: string; icd10?: string };
  findings: Finding[];
  treatment?: Treatment & { dose?: string; duration?: string; estimatedCost?: string };
  priorTreatments?: { name: string; outcome: string }[];
  physician?: { name: string; specialty: string; institution: string };
  insurer?: { name: string; memberId?: string };
  evidence: Citation[];
}

export interface FormFieldPreview {
  name: string;
  label: string;
  section: string;
  value: string;
  source: 'data' | 'ai' | 'blank' | 'static';
  needsReview: boolean;
}

export interface FormPreview {
  templateId: string;
  fields: FormFieldPreview[];
  stats: { filled: number; blank: number; ai: number; ms: number };
}

// ---------- Trainee ----------

/** GET /api/trainee/sessions/:id/history — patient-history extraction from the interview transcript */
export interface ExtractedHistory {
  sessionId: string;
  facts: { factId: string; category: string; label: string; patientWords: string; hpoId?: string; turn: number }[];
  /** findings ready for the diagnostic workspace (source patient_reported) */
  findings: Finding[];
  context: PatientContext;
}
export interface TraineeCaseSummary {
  id: string;
  title: string; // no diagnosis leak
  personaId: string;
  personaName: string;
  difficulty: 'easy' | 'medium' | 'hard';
  blurb: string; // "52-year-old carpenter, 'a cold that won't quit'"
}

export interface PatientTurn {
  turnId: string; // used for GET /api/trainee/sessions/:id/tts/:turnId
  reply: string;
  emotion: string; // drives voice delivery: "guarded", "anxious", "relieved" ...
  revealedFactIds: string[];
  latencyMs: number;
}

export interface TraineeSubmission {
  diagnosis: { diseaseId?: string; name: string };
  differential?: string[];
  testsOrdered: string[];
}

export interface TraineeScore {
  total: number; // 0..100
  diagnosisCorrect: boolean;
  correctDiagnosis: string;
  factsElicited: { factId: string; label: string; elicited: boolean; critical: boolean; turn?: number }[];
  testsFeedback: { test: string; verdict: 'good' | 'unnecessary' | 'missed' }[];
  communication: { criterion: string; score: number; note: string }[];
  summary: string;
  improvements: string[];
}
