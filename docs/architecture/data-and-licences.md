# Data sources and licences

Zebras ships no real patient data. Upstream knowledge files are downloaded by `scripts/fetch-demo-data.sh` into `data/raw/` and converted into `data/derived/knowledge/kb.json`. Both directories are gitignored. Live sources are queried at request time through the host allowlist in `server/src/sources/http.ts` and cached in `data/cache/` (also gitignored).

This table is a working summary for a research prototype, not legal advice. Check each provider's current terms before any reuse beyond a local demo.

| Source | Used for | How | Terms (summary) |
|---|---|---|---|
| **Human Phenotype Ontology** (`hp.json`) | Term labels, synonyms and hierarchy for every finding | Downloaded and synced | HPO licence: free use with attribution and version citation ([hpo.jax.org/license](https://hpo.jax.org/license)) |
| **HPO annotations** (`phenotype.hpoa`) | Disease ↔ phenotype frequencies | Downloaded and synced; **only Orphanet-sourced rows are kept** | HPO licence |
| **Orphadata** products 1, 4, 9 (prevalence, ages) | Disease names, synonyms, definitions, HPO frequencies, prevalence and onset classes, cross-references | Downloaded and synced | CC BY 4.0, © Orphanet / INSERM ([orphadata.com](https://www.orphadata.com)) |
| **MONDO** | Cross-reference IDs only: from Orphadata product 1, plus `MONDO:0004979` for the asthma catalogue entry | Read from Orphadata; no MONDO file is downloaded | CC BY 4.0 |
| **OMIM** | Cross-reference aliases only (`OMIM:…` IDs) | OMIM-sourced HPO annotations are **excluded** at sync and rejected again by the scorer | OMIM-derived annotations need a licence for product use, so they were left out |
| **phenopacket-store** (optional `all_phenopackets.zip`) | Offline ranking evaluation only (`eval:ddx`); never shown in the app | `fetch-demo-data.sh --published-cases` | Check the repository's licence before acquiring it |
| **EMA** medicines and orphan-designation JSON reports | EU authorisation status (authorised, withdrawn, revoked) and orphan designations | Live, cached 12 h | EMA reuse terms; acknowledge the source |
| **openFDA** drug labels | US label text matches (status left as `unknown`) | Live, cached 12 h | openFDA terms; data largely public domain |
| **ClinicalTrials.gov** API v2 | Trials, sites, eligibility, last-update and completion dates | Live | ClinicalTrials.gov terms and conditions |
| **CTIS** (EU Clinical Trials Information System) | One curated GPA trial record with a portal link (`data/curated/trials/ORPHA_900.json`) | Curated file; no CTIS API call | Public EU portal; verify the current record |
| **PubMed** (NCBI E-utilities) | Literature citations | Live; uses `NCBI_API_KEY` if set (10 req/s, otherwise ~3 req/s) | NCBI usage policies; abstracts are not stored |
| **MedlinePlus Genetics** | Plain-language disease summary | Live | MedlinePlus reuse terms (mostly US public domain) |
| **Wikimedia Commons** | Disease figures | Live; only CC0, public domain, CC BY or CC BY-SA images are kept, with attribution | Per-image licence shown in the UI |
| **Europe PMC** open-access full text | Case-report figures | Live; the article's CC licence is parsed and the figure URL verified as an image | Per-article licence shown in the UI |
| **OpenAI API** | Virtual patient (chat, STT, TTS), communication feedback, optional free-text extraction | Live, only with `OPENAI_API_KEY` | OpenAI API terms; see [what is sent](../../README.md#safety-privacy-and-limitations) |

## Curated content

- `data/curated/treatments/ORPHA_900.json`: GPA treatment facts reviewed by the team (rituximab, avacopan, cyclophosphamide, mycophenolate mofetil, …), with links to EPARs, Fachinformation, the DGRh S3 guideline, MYCYC and G-BA Anlage VI. These reflect the state as of November 2026. For example, the EU authorisation of avacopan was revoked on 4 Aug 2026 while older guidelines still mention it. Curated rows are shown separately from live regulator rows and labelled *Curated*, *Live registry* or *Curated + live*.
- `server/src/engine/test-map.ts`: a curated map from HPO findings to investigations (ANCA serology, urinalysis, chest CT, audiometry, …), with kind, invasiveness and cost tier.
- `server/src/engine/criteria/vasculitis.ts`: 2022 ACR/EULAR GPA and EGPA items mapped to HPO labels, with citations (PMID 35106964, 35110334).

## What is synthetic

Everything patient-shaped is invented for this demo:

- **Doctor charts:** `data/fixtures/*.bundle.json` plus `case-library.json`. There are three FHIR R4 bundles: GPA showcase, cystic fibrosis, asthma. Patients, insurers (*Zebras Demo Health Fund*), member IDs, labs, reports and medications are fictional. See [`data/fixtures/README.md`](../../data/fixtures/README.md).
- **Trainee patients:** `data/cases/alex.json` (GPA), `fabry.json` (Fabry disease) and `frank-asthma.json` (asthma). Each has two personas (reserved/downplays, anxious/amplifies), a lay-language brief, a scoring checklist with red flags, and ideal tests.
- **Demo users:** `dr.weber` (Dr. Anna Weber, Rheumatology, *Zebras Teaching Clinic*) and `student.lee` (Sam Lee).
- **Paperwork templates:** generic reconstructions. The Krankengeld questionnaire carries a notice that it is *not* an official insurer form.
