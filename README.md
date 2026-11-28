<p align="center"><img src="docs/assets/zebras-logo.svg" alt="Zebras — think horses, find zebras" width="520"></p>

# Zebras

> "When you hear hoofbeats, think horses, not zebras." People with rare diseases are the zebras.

Zebras is a hackaTUM 2026 research prototype with two workspaces:

- **Doctor mode:** rare-disease decision support. Open a chart, record evidence, get an explainable differential with suggested tests, review treatments, trials and literature, and draft German insurer paperwork.
- **Trainee mode:** a voice-based virtual patient for medical students. Interview the patient, commit your own workup, then get scored feedback.

**The problems.** Rare diseases often take years to diagnose: each one is uncommon, and the evidence is spread across registries, labels and papers. Students practise history-taking on standardized-patient actors, who are expensive and scarce.

> **Not a medical device. Synthetic data only.** Do not enter real patient information. Zebras is not validated for diagnosis, treatment, test ordering, prescribing or insurer submission.

## Setup and run

You need **Node.js 26**, npm, Bash, and `curl`. The first run needs internet access to install dependencies and download the demo data. **Doctor mode does not need an API key.**

**Terminal 1 — install, prepare demo data, and start the API.** From the repository root, paste:

```bash
npm ci && bash scripts/fetch-demo-data.sh && npm run dev:server
```

**Terminal 2 — start the website.** Once the API is listening, open another terminal in the same folder and paste:

```bash
npm run dev:web
```

Open the **Local** URL printed in Terminal 2 (usually [http://127.0.0.1:5173](http://127.0.0.1:5173)). Click **Doctor**, then **Sign in**, and open **Martin Falk** to try the differential. Press **Ctrl+C** in each terminal to stop the app.

**Next time:** Run `npm run dev:server` in Terminal 1 and `npm run dev:web` in Terminal 2. If the first download failed, rerun the first command; it reuses completed downloads.

### Optional: enable trainee interviews

Trainee interviews and the doctor's optional AI text extraction require an [OpenAI API key](https://platform.openai.com/api-keys). Stop the app, then run:

```bash
test -e .env || cp .env.example .env
```

Open `.env`, set `OPENAI_API_KEY`, then start the API and website as above. Click **Trainee**, then **Sign in**. Keep `.env` private: never commit it or put keys in `VITE_` variables.

The sign-in buttons fill in these shared demo credentials:

| Workspace | Username | Password |
|---|---|---|
| Doctor | `dr.weber` | `zebra-doctor` |
| Trainee | `student.lee` | `zebra-trainee` |

<details>
<summary>Advanced setup and data commands</summary>

- Keep `PORT=8787` unless you also change the Vite proxy.
- `NCBI_API_KEY` is optional for PubMed requests. Get it in [NCBI account settings](https://www.ncbi.nlm.nih.gov/account/settings/) under **API Key Management**. Speech uses OpenAI; no ElevenLabs or Realtime setting is needed.
- After replacing raw files, run `npm run sync:knowledge` to rebuild `data/derived/knowledge/kb.json`.
- For the ranking evaluator only, download the published-case archive with `bash scripts/fetch-demo-data.sh --published-cases`.

</details>

## Contents

[Features](#features) · [Architecture](#architecture) · [Data](#data-sources-and-licences) · [Setup](#setup-and-run) · [Verification](#verification) · [Safety](#safety-privacy-and-limitations) · [Structure](#project-structure) · [Roadmap](#roadmap) · [Licence](#licence)

## Features

### Doctor mode

| Area | What it does |
|---|---|
| **Case library** | Three synthetic charts: GPA (showcase), cystic fibrosis and asthma. They are served as FHIR R4 bundles through a mock FHIR API (`/fhir/*`). *Random patient* picks another case. |
| **Evidence editor** | Each finding is tagged *Record / history* or *Lab / imaging*, and the tag sets its default reliability weight. HPO autocomplete understands lay and clinical words ("nosebleed" → *Epistaxis*). Each finding can be present, absent or uncertain. Pasted free text is turned into HPO findings: an offline matcher with negation and hedging, plus optional AI extraction grounded to local HPO terms. |
| **Differential** | A Bayesian-style scorer over Orphanet HPO annotation frequencies, with prevalence priors, an onset check and per-source reliability weights. Results are a softmax shown as **"relative likelihood, not calibrated"**. Each candidate lists signed per-finding contributions with a plain-language reason. |
| **Suggested tests and questions** | Unrecorded findings ranked by expected information gain over the top candidates. Each is mapped through a curated test map to a question, exam, lab, imaging or biopsy, with invasiveness and cost tags. These are educational references, not orders. |
| **Criteria checklist** | 2022 ACR/EULAR classification criteria for GPA and EGPA. Conservative: items HPO cannot express stay *unknown*, and the prerequisites are never verified, so the result is a partial research checklist, not a classification. |
| **Source review** | Loads when you select a disease. **Reference:** Orphanet definition, prevalence and onset, plus case fit (expected but missing findings, contradictions). **Treatments:** curated plus live EMA and openFDA, with status badges (authorised, off-label, revoked, withdrawn, designation only, …), including avacopan's revoked EU authorisation; generic names only. **Trials:** ClinicalTrials.gov v2 plus curated CTIS, with strict condition matching (EGPA ≠ GPA), last-update and completion dates, and a filter. **Literature:** PubMed, with a filter. **Figures:** licensed images from Wikimedia Commons and Europe PMC, filtered for relevance. **Summary:** MedlinePlus Genetics. |
| **Paperwork** | Two German templates: an off-label cost-coverage application (*Antrag auf Kostenübernahme, Off-Label-Use*) and a Krankengeld/incapacity physician questionnaire. They are produced as editable AcroForm PDFs, auto-filled from the chart and the signed-in doctor's profile. Identity fields come from the server and are read-only. Templates contain only fields the data can fill, plus place/date, signature and (off-label form) the insurer's decision box. Empty fields are highlighted, and every page carries a *DRAFT – physician must review* header. |
| **Reveal** | Shows the synthetic case's answer so you can compare it with your reasoning. |

### Trainee mode (Avelios challenge "VIP – Virtual Interview Patient")

| Area | What it does |
|---|---|
| **Cases** | Three diseases, GPA, asthma and Fabry disease, with two personalities each: a reserved patient who downplays and an anxious one who over-reports. |
| **Actor model** | The LLM gets the full patient brief and personality and plays the patient like a standardized-patient actor. No question→answer pairs are hardcoded. The checklist is used only for scoring and the history panel. |
| **Conversation** | The patient speaks first. Use push-to-talk or hands-free input, and interrupt the patient mid-reply. OpenAI TTS generates speech with per-emotion delivery. The browser buffers the full MP3, then plays it at Slow (1.1×), Normal (1.3×) or Fast (1.5×) with pitch preserved. Text follows the audio; typing is also available. |
| **Live history** | A side panel lists the patient-history facts elicited so far, grouped by category. |
| **Workup** | You commit your own differential, tests and final diagnosis (with autocomplete) *before* Zebras shows its ranking for the same facts. |
| **Feedback** | Score out of 100: facts elicited or missed with turn references, missed red flags, tests rated good/unnecessary/missed, communication (Calgary–Cambridge-style checks citing turns), and diagnosis match. |
| **Honest failure** | No scripted fallback: if the AI is unavailable the API returns 503 and the UI says so. Sessions are bound to the login that created them and frozen after submit. |

![User flows](docs/architecture/user-flows.png)

## Architecture

![Architecture](docs/architecture/architecture.png)

There is one Fastify API bound to `127.0.0.1:8787`, and a React/Vite app on `127.0.0.1:5173` that proxies `/api` and `/fhir` to it. Roles are enforced on the server for every route. The knowledge base, ranking, test suggestions, criteria and autocomplete run locally on a derived `kb.json`. Only these leave the host: the virtual patient (OpenAI), optional free-text extraction (OpenAI), and source review (an allowlist of public HTTPS hosts).

| Path | Responsibility |
|---|---|
| `shared/src/index.ts` | [Contracts](shared/src/index.ts) shared by server and web |
| `server/src/index.ts` | Composition root: registers plugins only |
| `server/src/auth/` | Demo login, bearer tokens, `requireRole()`, doctor profile |
| `server/src/knowledge/` | HPO + Orphadata sync → `kb.json`; autocomplete; disease detail and fit |
| `server/src/engine/` | Differential scorer, information-gain next steps, test map, ACR/EULAR criteria, free-text extraction |
| `server/src/fhir/` | Synthetic chart library, mock FHIR R4 API, doctor patient routes |
| `server/src/sources/` | Treatments, trials, PubMed, MedlinePlus, figures; allowlisted cached fetch |
| `server/src/forms/` | Paperwork templates, preview, AcroForm PDF |
| `server/src/cases/`, `server/src/patient/` | Trainee case loader; SP actor, turn engine, voice, scoring |
| `server/src/eval/` | DDx and virtual-patient evaluations |
| `web/src/pages/doctor/`, `web/src/pages/trainee/`, `web/src/features/interview/` | Doctor workspace, trainee workup and feedback, interview room |

More detail:

- [Architecture overview](docs/architecture/overview.md): module map, data flow, algorithms, contracts, Mermaid source
- [API reference](docs/architecture/api.md): every endpoint with method, path, role and purpose
- [Data sources and licences](docs/architecture/data-and-licences.md)

## Data sources and licences

| Source | Role in Zebras | Terms |
|---|---|---|
| HPO ontology + annotations | Findings, hierarchy, frequencies (Orphanet rows only) | HPO licence (attribution) |
| Orphadata (products 1, 4, 9) | Diseases, frequencies, prevalence, onset | CC BY 4.0 |
| MONDO | Cross-reference IDs via Orphadata | CC BY 4.0 |
| OMIM | ID aliases only; **OMIM-derived annotations excluded** (licence needed beyond research use) | — |
| EMA JSON reports, openFDA labels | Regulatory status, label text | Provider terms |
| ClinicalTrials.gov v2, CTIS (curated link) | Trials | Provider terms |
| PubMed, MedlinePlus Genetics | Literature, plain-language summary | NCBI / NLM terms |
| Wikimedia Commons, Europe PMC OA | Figures, with per-item licence and attribution | Per item (CC0/PD/CC BY…) |

**Synthetic:** all doctor charts, insurers and member IDs, all trainee patients, the demo users, and the paperwork templates. Details and caveats: [data-and-licences.md](docs/architecture/data-and-licences.md).

## Verification

| Command | What it checks | Last result (2026-11-28, working tree) |
|---|---|---|
| `npm run typecheck` | `shared`, `server`, `web` with `tsc --noEmit` | Pass |
| `npm test` | Server unit and route tests (Vitest, mocked AI provider) | 91 tests in 19 files pass |
| `npm -w web run build` | Production web build | Pass |
| `node tests/acceptance/smoke.mjs` | HTTP smoke against a keyless demo API (`BASE_URL`, default `http://127.0.0.1:8787`). Refuses to run if `/api/health` reports OpenAI enabled. | See [acceptance notes](tests/acceptance/README.md) for scope and skipped live services |
| `npm run eval:ddx` | Top-k ranking on published phenopackets (needs `--published-cases` data) | See below |
| `npm run eval:patient -- --live` | Scripted interviewer and LLM judge per persona (needs a key) | See below |

**DDx evaluation** ([docs/eval/ddx-results.md](docs/eval/ddx-results.md)): 300 phenopacket-store cases covering 190 Orphanet diseases.

| Arm | Top-1 | Top-3 | Top-10 |
|---|---|---|---|
| Clean, present findings only | 40.3% | 52.0% | 64.0% |
| Noisy, reliability weighting off | 16.7% | 27.3% | 38.3% |
| Noisy, weighting on (+ downplays) | 20.0% (22.3%) | 30.7% (32.0%) | 41.7% (43.0%) |

The cases are mostly Mendelian, so this says little about GPA. One parameter was tuned on an overlapping pool, so these are not held-out numbers.

**Virtual patient evaluation** ([run details and transcripts](docs/eval/patient-results.md), `gpt-5.4-mini`): all 72 scripted text turns returned valid responses and met expected disclosures. The judge noted one contradiction and one premature disclosure; checklist tagging was imperfect. Server turn latency was p50 1.6 s and p95 2.8 s. This run did not test speech or establish clinical realism.

**Not covered by CI:** live microphone capture, hands-free detection, interrupting the patient and listening to playback (see [UI checklist](tests/acceptance/ui-checklist.md)); live provider and source behaviour; and PDF visual quality beyond field tests.

## Safety, privacy and limitations

- **Research prototype, not for clinical use.** Nothing here has been clinically validated. A clinical product would need a separate regulatory assessment, including EU MDR Rule 11 where applicable.
- **Synthetic data only.** No real charts or patients. The external FHIR connection is disabled: the server refuses to start if `FHIR_BASE_URL` is set.
- **What goes to OpenAI** (only when `OPENAI_API_KEY` is set): the trainee conversation (case brief, transcript, recorded audio for transcription, reply text for speech, transcript for communication feedback) and, only when explicitly enabled for that request, the doctor's synthetic note for HPO extraction. Extraction requests disable response storage (`store: false`); other provider retention policies may still apply. Charts, paperwork and differential inputs stay local. The app does not persist raw audio.
- **Network boundary.** API and UI bind to `127.0.0.1`. Source review only calls HTTPS hosts on an allowlist, follows no redirects, and only sends disease names or IDs (plus one reviewed drug search), never patient text.
- **Demo auth.** Two hardcoded users, in-memory tokens, no persistence.
- **Uncalibrated numbers.** Percentages are relative likelihood among the diseases Zebras scored, not clinical probabilities. Asthma can be picked manually but is not scored by the rare-disease model.
- **Criteria are research classification criteria**, applied partially with unknowns left open. They are not diagnostic criteria.
- **Source freshness.** Curated GPA treatment facts reflect November 2026 (e.g. avacopan EU authorisation revoked 4 Aug 2026). Live rows can be stale or unavailable, and the UI shows warnings. A source being unavailable does not mean no treatment or trial exists.
- **Paperwork** is a draft for physician review, not an insurer submission. The Krankengeld form is a generic reconstruction, not an official insurer form.

## Project structure

```
zebra/
├── shared/src/index.ts          # contracts
├── server/src/
│   ├── index.ts  config.ts      # composition root, env config
│   ├── auth/  knowledge/  engine/  fhir/  sources/  forms/
│   ├── cases/  patient/         # trainee
│   └── eval/{ddx,patient}/
├── web/src/
│   ├── App.tsx  api/  ui.tsx
│   ├── pages/{doctor,trainee}/
│   └── features/interview/
├── data/{raw,derived,cache}/    # gitignored: downloads, kb.json, HTTP cache
├── data/{fixtures,cases,curated}/  # synthetic charts, trainee cases, curated GPA facts
├── scripts/fetch-demo-data.sh
├── tests/acceptance/            # smoke.mjs, ui-checklist.md, dialogue scripts
└── docs/                        # design brief, eval results, architecture
```

**Tech stack:** TypeScript · Node 26 · Fastify 5 · zod · pdf-lib · fast-xml-parser · OpenAI SDK (chat completions/responses, transcription, speech) · React 19 · React Router 7 · Vite 8 · Vitest.

## Roadmap

- Case creator so teachers can author trainee cases and personas
- Patient avatar alongside the voice
- Real SMART-on-FHIR connection to hospital systems, with a GDPR Art. 9 basis and a DPIA
- More insurer and country templates; AI-drafted, cited justifications behind physician review
- Calibration and validation of the ranking on clinical cohorts beyond Mendelian case reports

## Team and credits

- Maintained by the Zebras hackathon team.
- Built at hackaTUM 2026 for the IMC The-Change and Avelios "VIP – Virtual Interview Patient" challenges.
- Knowledge from HPO, Orphanet/Orphadata and the public sources listed above; see [data-and-licences.md](docs/architecture/data-and-licences.md) for attribution.
- The [design brief](docs/design-brief.md) records the original plan. It is not a claim about shipped or validated behaviour.

## Licence

Copyright © 2026 the Zebras contributors.

Zebras is free software: you can redistribute it and/or modify it under the terms of the
[GNU Affero General Public License v3.0](LICENSE) as published by the Free Software Foundation.
It is distributed WITHOUT ANY WARRANTY; see the licence for details. If you run a modified
version as a network service, the AGPL requires you to offer its source to its users.

Third-party data keeps its own licence (e.g. Orphadata CC BY 4.0, HPO, per-image Wikimedia/Europe PMC
licences); see [data-and-licences.md](docs/architecture/data-and-licences.md). Security notes: [SECURITY.md](SECURITY.md).
