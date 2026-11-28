# Zebras — original design brief v2 (historical; superseded — see README.md and docs/architecture/)

> "When you hear hoofbeats, think horses, not zebras." Rare-disease patients are the zebras.

## Goal
Rare-disease decision support for **any** disease, fetching knowledge from proven sources.
- **Doctor mode**: open a real patient (hospital API in production; real published, de-identified
  case-report patients for the demo) → explainable differential → suggested tests/scans → final
  diagnosis → approved + experimental treatments → pre-filled insurer paperwork. Start to end.
- **Trainee mode**: interview a human-sounding voice patient (hesitation, shyness, fluctuation,
  downplaying) → diagnosis → scored feedback. Never touches real patient data.

Targets: IMC Tech-for-Good (technical, impact, presentation) + virtual-patient challenge
(naturalness, medical consistency, personality, working demo); doctor-mode criteria: ease of use,
correctness, speed-up. Dual submission to be confirmed with organisers.

**Clinical validation so far:** reviewed with a rheumatologist, who judged it could help save lives.

## Where "real patients" come from in the demo
No hospital data at a hackathon, so doctor mode loads **real published patients**:
- **GA4GH/Monarch phenopacket-store** (BSD-3; curated real case-report patients, HPO-coded, mostly
  Mendelian) and **RareBench** splits (MME, HMS, LIRICAL, RAMEDIS, PUMCH; check per-dataset terms).
- "Random patient" button draws an unseen case → it is converted to FHIR R4 and served by a mock
  hospital endpoint, so the app uses the exact production path (swap base URL + SMART on FHIR later).
- The same cases give the **held-out accuracy number** (top-1/top-10) for the pitch.
- GPA stays the **showcase case** (rich, autoimmune, rheumatologist-relevant), hand-authored as a
  full FHIR bundle with labs/imaging reports.

## Knowledge sources (fetched live or synced from source, always cited with version/date)
| Need | Source | Mode |
|---|---|---|
| Disease ↔ phenotype frequencies | HPO `phenotype.hpoa` (~all rare diseases), Orphadata products 4/9 (CC BY 4.0) | synced at start, version pinned; OMIM-derived rows: research use only, licence needed for product |
| Names / mappings | MONDO (CC BY 4.0) | synced |
| Prevalence, onset | Orphadata | synced |
| Explanations | MedlinePlus Genetics API, GARD, Orphanet | live |
| EU drug status | EMA JSON (medicines, orphan designations, EPARs; updated twice daily) | live |
| US status | openFDA labels, FDA orphan designations | live |
| Guidelines | AWMF/DGRh, EULAR (cite/link, no bulk ingest) | linked |
| Trials | ClinicalTrials.gov API v2 (condition, RECRUITING, location/geo, **site** status), CTIS (portal links / ctrdata) | live |
| Evidence | PubMed E-utilities (10 req/s with key), Europe PMC | live |
| Images | Wikimedia Commons (licence metadata), PMC Open Access case-report figures (per-image licence + citation) | live |

Guard rails: designation ≠ authorisation; EGPA ≠ GPA (exact-ID matching); stale guideline vs
current regulator status is flagged (e.g. **avacopan EU authorisation revoked 4 Aug 2026**).

## Doctor-mode pipeline
1. **Intake** — FHIR fetch (Patient, Condition, Observation, DiagnosticReport, ImagingStudy,
   MedicationStatement, DocumentReference) + free text/dictation in lay or clinical language.
2. **Evidence extraction** (OpenAI structured outputs) → HPO terms with present/absent/uncertain,
   source (patient-reported / clinician-observed / lab / imaging), severity. Doctor can edit every item.
3. **Scoring** (own deterministic code) → log-prior (prevalence) + per-finding log-likelihood
   from annotation frequencies, age/sex/onset compatibility, reliability weight per source
   (patient-reported < observed < lab). Every % shows its +/- contributions.
   Label: "relative likelihood within candidates considered, not calibrated". LLM never outputs a %.
4. **What to ask / test next** — ranks findings by how much they would separate the top candidates
   (expected information gain); maps each to a concrete test or scan (e.g. PR3-ANCA, urinalysis,
   creatinine, chest CT, ENT biopsy, audiometry) with cost/invasiveness tags.
5. **Disease-specific criteria cross-check** where published (e.g. 2022 ACR/EULAR GPA: ≥5 points;
   EGPA ≥6). Shown as research classification, not diagnosis.
6. **Disease page** — mechanism, missing findings, likely next symptoms/progression, licensed images.
7. **Treatments** — authorised (EMA/FDA, with label indication), guideline-recommended, off-label
   flags, revoked/withdrawn flags; **experimental**: recruiting trials near the patient with
   eligibility summary and site status.
8. **Finalise → paperwork** (below). Audit log of evidence, versions and doctor decisions.

## Paperwork engine (generic, not one form)
- Takes any PDF form (AcroForm fields or a field map) + finalised case → fills what the data supports,
  **leaves unknown fields blank and highlighted**, drafts free-text justifications with citations.
- Demo templates: (a) German off-label **Kostenübernahmeantrag** (fields: insurer/insured/physician;
  diagnosis + severity + codes; requested product, dose, duration, cost; label vs proposed use;
  prior/alternative treatments and why unsuitable; rationale + evidence (S3/EULAR, trials);
  monitoring; attachments; signature). Legal basis noted: §2(1a) SGB V, BSG off-label criteria,
  G-BA Anlage VI check; Muster 16 is the prescription, not the application.
  Showcase: **mycophenolate (CellCept) off-label in non-organ-threatening GPA** (EMA indication:
  transplant only; DGRh S3 rec. 5.2; MYCYC NCT00414128).
  (b) insurer **physician query on incapacity / Krankengeld** questionnaires — the multi-page kind
  patients and doctors complain about (user-supplied Reddit example re TK; content to be reproduced
  from a real blank form).
- Every PDF watermarked "draft — physician must review"; later: insurer-specific and non-German templates.

## Trainee mode
- **Case file first**: fixed facts, each with disclosure triggers and fuzzy→specific levels
  ("Any medication?" → "Nothing special." → asked about blood pressure → "Oh, the little white ones").
  Model never sees unrevealed facts (server-side disclosure gate, Patients-With-Personality pattern, MIT).
- **Human-like voice**: personality + emotional state drive text style (hedges, "um", trailing off,
  self-corrections, short answers when shy) and voice delivery (OpenAI TTS instructions /
  ElevenLabs expressive tags such as [sighs], [hesitates]); state shifts during the interview
  (opens up when the student is empathetic, clams up when rushed). Barge-in supported.
- **Two patients, same disease** (GPA): the stoic who downplays; the anxious over-reporter.
  Generated cases for other diseases later via a teacher case-creator.
- **Scoring**: facts elicited vs checklist, red flags missed, tests ordered vs ideal, diagnosis
  rank, communication cues (Calgary–Cambridge), each linked to transcript turns.

## Roles and data safety
Doctor → FHIR connector; trainee → curated/synthetic case store only. Enforced in the backend
(trainee service holds no hospital credentials), not by hiding UI. Production: SMART on FHIR,
GDPR Art. 9 basis, DPIA, OpenAI DPA/EU residency or on-prem model.
Disclaimer: "Research prototype; not validated for diagnosis, treatment, prescribing or submission."
(EU MDR Rule 11 would class a product version as ≥ IIa.)

## Evaluation (beyond one lucky demo)
- DDx: top-1/top-10 on held-out phenopackets/RareBench cases, with and without absent findings,
  and with simulated over/under-reporting noise (shows the reliability weighting matters).
- Voice patient: scripted interviewer with paraphrases → disclosure precision/recall, contradictions,
  invented facts, latency p50/p95, interruption handling.
- Speed-up: timed paperwork, manual baseline vs Zebras.

## Risks
Scope (biggest) → GPA path end-to-end first, then generalise. Annotation gaps for non-Mendelian
diseases → Orphadata fallback + show coverage. Voice latency/leakage → day-one bake-off.
OMIM licensing for production. Image licences checked per image. Uncalibrated % → clear labels.
