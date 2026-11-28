# Architecture overview

![Zebras architecture](architecture.png)

Source: [`architecture.html`](architecture.html) (editable SVG, also exported as [`architecture.svg`](architecture.svg)).

![Doctor and trainee flows](user-flows.png)

Source: [`user-flows.html`](user-flows.html) / [`user-flows.svg`](user-flows.svg).

## Shape of the system

- **One npm workspace with three packages:** `shared` (TypeScript contracts only), `server` (Fastify 5, Node 26, run with `tsx`) and `web` (React 19, React Router 7, Vite 8).
- **One process, loopback only.** `server/src/index.ts` is the composition root. It registers auth, then the knowledge, engine, sources, FHIR, forms and patient route plugins, and listens on `127.0.0.1`. The file has no business logic.
- **Roles are enforced on the server.** Each plugin attaches `requireRole('doctor')`, `requireRole('trainee')` or both. The trainee module never reads doctor charts, and the doctor routes never read trainee cases.
- **The knowledge base is local.** Ranking, test suggestions, criteria and autocomplete run in-process on `data/derived/knowledge/kb.json`, which is built once from downloaded HPO and Orphadata files. Only source review, the virtual patient and (when a key is set) free-text extraction leave the host.
- **State lives in memory.** Auth tokens, interview sessions and metrics are lost when the server restarts. On disk there are only the derived knowledge base, the fixtures and the HTTP cache.

## Module map

| Path | Responsibility |
|---|---|
| `shared/src/index.ts` | Contracts shared by server and web: `Finding`, `DifferentialResult`, `NextStep`, `CriteriaResult`, `TreatmentReport`, `PatientRecord`, `FormPreview`, `PatientTurn`, `TraineeScore`, … |
| `server/src/index.ts` | Composition root: plugin registration, `/api/health`, 20 MiB body limit. Refuses to start with `FHIR_BASE_URL`. |
| `server/src/config.ts` | Paths (`data/raw`, `data/cache`) and env config: port, OpenAI key and model names, NCBI key. |
| `server/src/auth/` | Demo users, in-memory bearer tokens, `requireRole()`. `profile.ts` gives the signed-in doctor's name, specialty and institution for paperwork. |
| `server/src/knowledge/` | `sync.ts` parses HPO (`hp.json`, `phenotype.hpoa`) and Orphadata products 1, 4, 9 into `kb.json`, keeping Orphanet annotations only. `store.ts` loads it with ontology helpers (ancestors, implied frequencies, background frequency). `catalogue.ts` adds non-rare reference conditions (asthma). `routes.ts` provides HPO and disease autocomplete, disease detail and disease fit. |
| `server/src/engine/` | `ranking.ts` holds the differential scorer and the information-gain next steps. `reliability.ts` sets per-source weights, `test-map.ts` maps HPO findings to a curated test, and `criteria/` has the ACR/EULAR 2022 GPA/EGPA checklists. `extract.ts` and `lay-phrases.ts` turn free text into HPO. |
| `server/src/fhir/` | `library.ts` loads `data/fixtures/case-library.json` plus one FHIR R4 bundle per case and builds the `PatientRecord` and the hidden answer. `routes.ts` provides the mock FHIR read and search API and the doctor patient routes. `phenopackets.ts` converts published phenopackets and is used by the DDx eval only. |
| `server/src/sources/` | `treatments.ts` covers curated plus EMA/openFDA (generic names, status mapping). `trials.ts` covers ClinicalTrials.gov v2 plus curated CTIS, with strict condition matching. `evidence.ts` is PubMed, `summary.ts` is MedlinePlus Genetics, and `images.ts` is Wikimedia Commons plus Europe PMC figures with licence and relevance checks. `http.ts` is the host allowlist, throttle and disk cache. |
| `server/src/forms/` | `templates.ts` defines two German templates and their field mappings. `mapping.ts` builds the preview, `draft.ts` makes a local stub for the rationale field, and `pdf.ts` renders an editable AcroForm PDF with pdf-lib, a draft header and read-only identity fields. |
| `server/src/cases/` | Trainee case schema (zod) and loader for `data/cases/*.json`. |
| `server/src/patient/` | `actor.ts` builds the standardized-patient brief and turns. `model.ts` is the OpenAI chat adapter, with one structured call per turn. `interview.ts` runs the turn engine and the history extraction, `session.ts` holds session state, and `voice.ts` does STT and TTS. `scoring.ts` and `communication.ts` produce the feedback, `metrics.ts` the latency counters, and `routes.ts` the API. |
| `server/src/eval/ddx/` | Top-k evaluation of the ranking on published phenopackets. Writes `docs/eval/ddx-results.md`. |
| `server/src/eval/patient/` | Scripted interviewer plus LLM judge for the virtual patient. Writes `docs/eval/patient-results.md`. |
| `web/src/App.tsx` | Sign-in and role-based routing (`/doctor/*` or `/trainee/*`). |
| `web/src/api/` | Fetch client with the bearer token (`client.ts`) and doctor API helpers (`doctor.ts`). |
| `web/src/pages/doctor/` | `Patients.tsx` (library), `Workspace.tsx` (case layout), `Findings.tsx` (evidence editor), `Differential.tsx` (ranking, criteria, suggested tests), `Sources.tsx` (treatments, trials, literature, figures, summary), `Paperwork.tsx` (preview and PDF). |
| `web/src/pages/trainee/` | Case picker, `workup.tsx` (commit, then compare), `score.tsx` (feedback), `SuggestInput.tsx` (autocomplete). |
| `web/src/features/interview/` | Interview room: `voice.ts` (push-to-talk and hands-free capture), `audio.ts` (buffered MP3 and selectable, pitch-preserving playback speed), `index.tsx` (chat, text reveal, history panel, latency). |
| `data/` | `raw/` (downloads, gitignored), `derived/` (`kb.json`, gitignored), `cache/` (HTTP cache, gitignored), `fixtures/` (synthetic doctor charts), `cases/` (trainee patient briefs), `curated/` (GPA treatments and CTIS trial). |
| `tests/acceptance/` | HTTP smoke script, manual UI checklist, dialogue scripts, baseline notes. |

## Data flow: doctor

1. **Chart.** `GET /api/doctor/patients/:id` reads the synthetic FHIR bundle and returns a `PatientRecord`. HPO-coded observations become the initial findings. Lab and imaging observations keep the FHIR category as their source, and other observations use the Zebras evidence-source extension (history, clinician-observed, patient-reported).
2. **Evidence.** The doctor adds findings through HPO autocomplete (lay or clinical words) or by pasting free text into `POST /api/engine/extract`. Every finding is shown and can be removed or have its assertion changed.
3. **Ranking.** On each change the web app calls `/api/engine/differential` (top 10) and `/api/engine/next-steps` (top 6). The criteria card runs `/api/engine/criteria` for the selected candidate, or the top one if none is selected. Selecting a disease (from the ranking or the disease picker) loads `/api/knowledge/disease/:id` and its `/fit`, and auto-loads source review (treatments, trials, evidence, summary, images).
4. **Paperwork.** The draft (`FinalisedCase`) goes to `/api/forms/:id/preview` and then `/pdf`. The server reloads the chart and doctor profile itself, so the browser can't change identity fields.
5. **Reveal.** `/api/doctor/patients/:id/reveal` returns the synthetic case's answer for comparison.

## Data flow: trainee

1. `POST /api/trainee/sessions` loads one case and persona from `data/cases/` and asks the model for the patient's opening line.
2. Each question goes in as text (`/turn`) or audio (`/audio`, OpenAI STT, then the same turn). The model returns `{ reply, emotion, mentioned[] }`. `mentioned` holds checklist IDs and is only used for scoring and the history panel.
3. The browser fetches `/tts/:turnId` (a complete MP3), plays it at the selected speed (1.3× by default), and reveals the text in step with the audio clock. `/history` refreshes the live history panel.
4. Workup: the trainee commits a differential, tests and final diagnosis. Only after committing does the page call `/api/engine/differential` and `/next-steps` on the facts from the history, which unlocks the Zebras ranking.
5. `/submit` freezes the session and returns `TraineeScore`.

## Algorithms

### Differential scorer (`server/src/engine/ranking.ts`)

```
logScore(d) = logPrior(d) + onsetPenalty(d) + Σ_findings weight(f) × logLR(f, d)
```

- **Likelihood ratio.** For a present finding annotated on the disease (at the term or below), the ratio is `ln(f_d / f_bg)`. `f_d` is the Orphanet annotation frequency and `f_bg` is the smoothed mean frequency across annotated diseases. A broader annotated term gets partial credit (`ANCESTOR_DISCOUNT 0.25`). Penalties: not annotated −1.0, annotated as excluded −4. An absent finding annotated on the disease scores `ln((1−f_d)/(1−f_bg))`, floored at −3.
- **Prior.** The Orphanet prevalence class midpoint, damped (`0.3 × ln prevalence`). If the patient's onset or age doesn't fit any Orphanet onset class, the score drops by −1.5.
- **Weight.** Each finding carries a reliability weight: lab 0.95, imaging 0.9, clinician 0.85, history 0.7, patient 0.6. If the context says the patient downplays, their denials count half. If they amplify, their complaints count 0.6×. Any value other than the source default counts as a clinician override.
- **Output.** `probability = softmax(logScore)` over every scored candidate, labelled "relative likelihood, not calibrated". Each candidate lists signed per-finding contributions with a readable reason.
- **Eligibility.** Only Orphanet diseases whose annotations all come from Orphanet sources are scored. OMIM-sourced annotations are rejected. Asthma is a manual catalogue entry and is never scored.

### Suggested tests and questions

`gaps()` takes the top 10 candidates and scores each unrecorded annotated finding by expected information gain (bits) over that candidate distribution. It skips findings that are very common and broad, findings related to ones already recorded, and duplicate tests. Each finding is mapped through the curated `test-map.ts` to a question, exam, lab, imaging, biopsy, genetic or functional test with invasiveness and cost tier. These are educational references, not orders.

### Criteria checklist (`server/src/engine/criteria/`)

The 2022 ACR/EULAR classification criteria for GPA (threshold ≥5) and EGPA (≥6) are scored against recorded HPO findings. Each item is met, not met or unknown. Items that HPO cannot express are unknown (biopsy qualifiers, numeric eosinophil thresholds, hearing loss). So are items with contradictory evidence. An item only counts as "not met" when every term behind it is recorded as absent. The prerequisites (a diagnosed small or medium-vessel vasculitis, mimics excluded) are never verified, so the card is a partial research checklist and never a classification.

### Free-text extraction

The local matcher always runs against lay phrases, HPO labels and synonyms, with negation and hedging. Only an explicit per-request opt-in plus a configured key sends the synthetic note to OpenAI. Returned phrases must occur in the note; candidate labels map to local terms. Model IDs are never trusted, and staff should review suggestions before adding them. If the provider fails, the local result is used.

### Virtual patient (`server/src/patient/`)

- **Standardized-patient actor.** `actor.ts` writes a system prompt in the style of a briefing for a human SP actor: identity, life story, personality, speech style, how they share information, the clinical facts in lay words, what they do *not* have, history, medications and so on. The conversation goes to the model as real chat turns. Q→A pairs are not hardcoded, and no code-side disclosure gate exists: the persona prose decides what this person volunteers and what they hold back.
- **One provider call per turn.** `model.ts` uses chat completions with a strict JSON schema `{ actorNote, reply, emotion, mentioned }`. `actorNote` is a private planning line and is discarded. The default model is `gpt-5.4-mini`, overridden by `OPENAI_PATIENT_MODEL`. A failed or invalid reply throws `PatientUnavailableError` (HTTP 503) and leaves the session unchanged. No scripted fallback exists.
- **Voice.** STT uses `OPENAI_STT_MODEL`. TTS uses `OPENAI_TTS_MODEL` with the persona's voice and per-emotion delivery instructions. The whole MP3 is buffered before it is sent. Raw audio is never stored.
- **Feedback.** `scoring.ts` scores 0–100: diagnosis match 40 (synonym and exclusion regexes), critical and red-flag checklist items elicited 35, essential tests ordered 25. Elicited facts come with turn references. `communication.ts` runs Calgary–Cambridge-style rule checks on the trainee's questions (open vs closed, empathy, jargon, summarising, "anything else"), each citing turns, plus an optional LLM examiner note.

## Contracts

All cross-package types live in [`shared/src/index.ts`](../../shared/src/index.ts). The lead owns that file. The main ones:

- `Finding` (HPO ID, assertion, source, reliability, original text) and `PatientContext`
- `DifferentialResult` → `DiseaseCandidate` → `Contribution` (signed `logLR`)
- `NextStep`, `CriteriaResult`, `DiseaseInfo`, `DiseaseFit`, `ImageRef`, `Citation`
- `TreatmentReport` → `Treatment` (`TreatmentStatus`: authorised, off_label, guideline_only, revoked, withdrawn, designation_only, unknown) and `TrialSummary`
- `PatientRecord`, `PatientListItem`, `FinalisedCase`, `FormPreview`
- `TraineeCaseSummary`, `PatientTurn`, `ExtractedHistory`, `TraineeSubmission`, `TraineeScore`

## Mermaid source

For renderers without the PNG:

```mermaid
flowchart LR
  web["Web app<br/>React · Vite :5173"] -->|REST| api["Fastify API<br/>127.0.0.1:8787<br/>requireRole"]
  subgraph host["Loopback host"]
    api -->|any role| eng["Knowledge + DDx engine"]
    api -->|doctor| fhir["Mock FHIR + paperwork"]
    api -->|trainee| pat["Virtual patient"]
    api -->|any role| src["Source review"]
    eng --> data[("Local data<br/>kb.json · fixtures · cases · curated · cache")]
    fhir --> data
  end
  subgraph net["Internet"]
    oai["OpenAI API"]
    pub["Public sources<br/>EMA · openFDA · CT.gov · PubMed · MedlinePlus · Wikimedia · Europe PMC"]
  end
  pat -->|chat, STT, TTS| oai
  eng -.->|optional extraction| oai
  src -->|allowlisted HTTPS| pub
```
