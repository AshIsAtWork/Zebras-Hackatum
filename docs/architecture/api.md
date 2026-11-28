# API reference

Every route is registered in `server/src/index.ts` and served by one Fastify process on `127.0.0.1:8787` (`PORT` overrides it). In development the Vite server on `127.0.0.1:5173` proxies `/api` and `/fhir` to it (`web/vite.config.ts`). The API does not serve the built web app.

Auth is a demo bearer token. `POST /api/auth/login` returns `{ token, role, name }`, and you send it as `Authorization: Bearer <token>`. Tokens live in memory and are lost when the server restarts. `requireRole()` (`server/src/auth/index.ts`) checks the role on the server for every protected route: a missing or unknown token gets 401, and the wrong role gets 403.

Request and response types are in [`shared/src/index.ts`](../../shared/src/index.ts). Request bodies are validated with zod, and invalid input returns 400. The body limit is 20 MiB.

Role column: **any** = doctor or trainee. **public** = no token needed.

## Platform and auth

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/api/health` | public | `{ ok, openai }`. `openai` is true when the server has an `OPENAI_API_KEY`. |
| POST | `/api/auth/login` | public | `{ username, password }` → `{ token, role, name }`. |
| GET | `/api/auth/me` | any | Current user `{ username, role, name }`. |

## Knowledge (`server/src/knowledge/routes.ts`)

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/api/knowledge/version` | any | Versions of the HPO, HPOA and Orphadata releases in `kb.json`. |
| GET | `/api/knowledge/hpo/search?q=` | any | HPO term autocomplete (max 30). Searches labels and synonyms first. If nothing matches exactly, it also tries the offline lay-phrase matcher, so "nosebleed" finds *Epistaxis*. |
| GET | `/api/knowledge/diseases?q=` | any | Disease autocomplete (min. 2 chars, max 12). Covers Orphanet plus the manual common-condition catalogue (asthma). |
| GET | `/api/knowledge/disease/:id` | any | `DiseaseInfo`: Orphanet definition, synonyms, prevalence, onset and annotated findings with frequencies. Also the citation (Orphanet, or GINA for asthma). |
| POST | `/api/knowledge/disease/:id/fit` | any | `{ findings }` → `DiseaseFit`: expected findings not yet recorded, and recorded findings that contradict the disease. |

## Engine (`server/src/engine/routes.ts`)

| Method | Path | Role | Purpose |
|---|---|---|---|
| POST | `/api/engine/extract` | any | `{ text, defaultSource?, useOpenAI? }` → `{ findings, unmapped }`. Local by default. With `useOpenAI: true` and a configured key, sends the synthetic note to OpenAI and grounds returned labels to local HPO terms. |
| POST | `/api/engine/differential` | any | `{ findings, context?, limit? }` → `DifferentialResult`: ranked candidates with relative likelihood, signed contributions, versions, disclaimer and `timingMs`. |
| POST | `/api/engine/next-steps` | any | `{ findings, context?, topK? }` → `NextStep[]`: unrecorded findings ranked by expected information gain over the top 10 candidates, each mapped to a question, exam or test. |
| POST | `/api/engine/criteria` | any | `{ diseaseId, findings }` → `CriteriaResult` or `null`. 2022 ACR/EULAR checklist; only GPA `ORPHA:900` and EGPA `ORPHA:183` have one. |

## Doctor charts and mock FHIR (`server/src/fhir/routes.ts`)

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/api/doctor/patients` | doctor | Synthetic case library (`PatientListItem[]`). |
| POST | `/api/doctor/patients/random` | doctor | `{ currentId? }` → a different random case from the library. |
| GET | `/api/doctor/patients/:id` | doctor | `PatientRecord` built from the FHIR bundle. |
| POST | `/api/doctor/patients/:id/reveal` | doctor | The case answer `{ diseaseId, name }`, kept out of the record. |
| GET | `/fhir/metadata` | doctor | FHIR R4 (4.0.1) CapabilityStatement. |
| GET | `/fhir/Patient` | doctor | Searchset bundle (`_count`, `_offset`). |
| GET | `/fhir/Patient/:id` | doctor | Patient resource, or a 404 `OperationOutcome`. |
| GET | `/fhir/{Observation,Condition,DiagnosticReport,MedicationStatement,DocumentReference}?patient=` | doctor | Searchset bundle of that resource type for one patient. |

The server refuses to start if `FHIR_BASE_URL` is set. There is no external FHIR connection.

## Sources (`server/src/sources/routes.ts`)

These routes only take disease names or IDs, never arbitrary patient text. A name (plus optional `syn` synonyms) must resolve to exactly one indexed disease. If it doesn't, you get a 400 instead of a guess.

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/api/treatments/:diseaseId?name=&syn=&country=&age=` | any | `TreatmentReport`: curated treatments (GPA only) merged with live EMA medicines, EMA orphan designations and openFDA labels. Also trials from ClinicalTrials.gov v2 plus curated CTIS, and `warnings` for every stale or unavailable source. |
| GET | `/api/sources/trials?name=&syn=&country=&age=` | any | Trials only. |
| GET | `/api/sources/evidence?q=&limit=` | any | PubMed citations for an indexed disease name, or for one reviewed search (`mycophenolate granulomatosis with polyangiitis`). |
| GET | `/api/sources/summary?name=` | any | MedlinePlus Genetics summary for the disease. |
| GET | `/api/sources/images?name=&syn=&limit=` | any | Licensed figures from Wikimedia Commons and Europe PMC open-access articles, filtered for relevance. Each comes with its licence and attribution. |

Outbound calls go through `cachedFetch` (`server/src/sources/http.ts`). It only allows HTTPS to an allowlist of hosts: `api.fda.gov`, `clinicaltrials.gov`, `commons.wikimedia.org`, `eutils.ncbi.nlm.nih.gov`, `medlineplus.gov`, `wsearch.nlm.nih.gov`, `www.ebi.ac.uk` and `www.ema.europa.eu`. Redirects are refused, and calls are throttled per host. Replies are cached on disk in `data/cache/sources`, and a stale cached reply is used, with a warning, when the upstream fails. Figure URLs are also checked with a HEAD request against `europepmc.org` / `www.ncbi.nlm.nih.gov`.

## Paperwork (`server/src/forms/routes.ts`)

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/api/forms/templates` | doctor | `FormTemplateInfo[]`: `de-offlabel-kostenuebernahme` and `de-krankengeld-arztanfrage`. |
| POST | `/api/forms/:id/preview` | doctor | `{ case }` → `FormPreview`: the value of every field, where it came from, and whether it needs review. |
| POST | `/api/forms/:id/pdf` | doctor | `{ case, overrides? }` → `application/pdf` (editable AcroForm), with an `X-Fill-Time-Ms` header. |

The server uses only `case.patient.id` from the submitted chart. All chart facts are reloaded from the local library, the physician comes from the signed-in session (`server/src/auth/profile.ts`), and the diagnosis name is resolved from the knowledge base. The identity fields are insurer, patient, birth date, member ID, physician, specialty and institution. Overrides can't change them, and they are read-only in the PDF.

## Trainee (`server/src/patient/routes.ts`)

Every `/api/trainee/*` route needs the trainee role. A session belongs to the SHA-256 of the bearer token that created it, so another login gets 404. Sessions live in memory only.

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/api/trainee/cases` | trainee | Case list with personas. Gives no diagnosis, brief or checklist. |
| GET | `/api/trainee/metrics` | trainee | Latency and counter snapshot (turn, STT, TTS, provider errors). |
| POST | `/api/trainee/sessions` | trainee | `{ caseId, personaId? }` → `{ sessionId, persona, opening }`. The patient speaks first. Returns 503 if the AI provider is unavailable, and no session is created. |
| POST | `/api/trainee/sessions/:id/turn` | trainee | `{ text }` → `PatientTurn` (reply, emotion, revealed checklist IDs, `latencyMs`). Returns 503 if the provider fails and 409 after submit. |
| POST | `/api/trainee/sessions/:id/audio` | trainee | Raw `audio/webm`, `audio/wav` or `audio/mp4` body → `{ transcript, turn, audioUrl }`. Error codes: 503 without a key, 502 if transcription fails, 422 if no speech was detected or the recording is too long. |
| GET | `/api/trainee/sessions/:id/tts/:turnId` | trainee | Complete `audio/mpeg` file for one patient turn, including the opening. |
| GET | `/api/trainee/sessions/:id/history` | trainee | `ExtractedHistory`: checklist facts the patient has conveyed so far, with turn numbers. Also the findings and context used by the workup. |
| GET | `/api/trainee/sessions/:id/transcript` | trainee | The opening plus every trainee/patient turn. |
| POST | `/api/trainee/sessions/:id/submit` | trainee | `TraineeSubmission` → `TraineeScore`. Freezes the session: later turns get 409, and a second submit returns the same result. |
| GET | `/api/trainee/sessions/:id/result` | trainee, owning login | Final `TraineeScore` (`Cache-Control: no-store`); 404 for missing, unfinished or unowned sessions. Results are in memory and do not survive a server restart. |
