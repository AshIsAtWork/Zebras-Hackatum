# Focused live checkpoint

2026-11-28; HEAD `1fac25119519dee409fbe126b3ba476e35efb241`, shared checkout contained uncommitted in-progress changes (not a stable final deliverable). Independent server `PORT=8897`, started with OPENAI_API_KEY, ELEVENLABS_API_KEY, NCBI_API_KEY, FHIR_BASE_URL unset; `.env` absent. No real records or keys used. Node v26.13.1. All evidence expires when integrated files change.

| Request | Expected | Observed |
|---|---|---|
| GET /api/health | 200, openai false | 200, false: PASS |
| POST /api/auth/login for each demo role | 200 + token | doctor 200; trainee 200: PASS |
| GET /api/doctor/patients, no token / forged / trainee | 401 / 401 / 403 | 401 / 401 / 403: PASS |
| GET /fhir/Patient/gpa-showcase-001, no token / trainee | 401 / 403 | 401 / 403: PASS |
| GET same synthetic patient, doctor | 200 FHIR Patient | 200 Patient: PASS |
| GET /api/trainee/cases, trainee | 200 synthetic cases | 404: FAIL (unimplemented stub, no patient text/offline check possible) |
| GET /api/knowledge/hpo/search?q=epistaxis, doctor | 200 search results | 404: FAIL (blocks GPA lookup) |
| POST /api/engine/extract, synthetic nosebleed | 200 findings/unmapped | 404: FAIL |
| POST /api/engine/criteria, empty GPA findings | well-formed classification or null | 200 null: allowed for empty findings; GPA ≥5 remains unverified |
| POST /api/engine/differential, empty findings | 200 empty candidates and no fabricated result | 200 empty candidates: PASS; no ranking/latency-budget conclusion |
| Start with FHIR_BASE_URL=http://127.0.0.1:9, PORT=8898 | abort nonzero before listen | exit 1; `External FHIR is disabled in this local research demo.`: PASS |

Replay the API inputs in the table using the demo credentials in run-state and only the synthetic ID. External-FHIR guard replay: `env -u OPENAI_API_KEY -u ELEVENLABS_API_KEY -u NCBI_API_KEY FHIR_BASE_URL=http://127.0.0.1:9 PORT=8898 npm -w server run start` (exit 1). Syntax validation `node --check tests/acceptance/smoke.mjs` exit 0. No browser walkthrough: `web/src/main.tsx` renders only the frontend-slice placeholder at this checkpoint and port 5173 was not listening. Source inspection, not rendered verification. PDF, treatment, full GPA, voice, source network, body limit, generality and UI remain unverified.

## Integrated API increment

2026-11-28, HEAD `1fac25119519dee409fbe126b3ba476e35efb241`, in-progress uncommitted working tree, existing `127.0.0.1:8787` server. Server health reported `openai:false`; external data sources may be cached/live, not controlled. `node --check tests/acceptance/smoke.mjs` exit 0. `BASE_URL=http://127.0.0.1:8787 node tests/acceptance/smoke.mjs` final exit 1: **41 PASS / 1 FAIL / 2 SKIP**. Differential ranks ORPHA:900 first on 11 HPO-coded synthetic record observations and raw score matches contributions; server `timingMs=326` violates <300 ms. Latency measured once in the final run, not a percentile. Criteria returned null (SKIP, ≥5 not established); random published record intentionally skipped (real records prohibited). Offline TTS/audio PASS means 503 with guidance, not working speech. Both synthetic cases selected, but only Alex had full selective-disclosure sequence.

Prior smoke before script adjustments: 37 PASS / 10 FAIL / 1 SKIP; most were stale search labels, evidence query and offline voice assumptions; GPA path was blocked by those lookups. Intermediate adjusted run: 38 PASS / 2 FAIL / 2 SKIP: differential `timingMs=385`; 21 MiB body fetch failed at transport. Independent immediate retry of 21 MiB returned HTTP 413 `FST_ERR_CTP_BODY_TOO_LARGE`, health 200; final smoke also returned a passing 4xx. No explanation of the transient transport error established. Independent three differential replays using the same 11 synthetic HPO observations returned top ORPHA:900 each, with timingMs 295, 260, 254. Together with 385 and 326 this shows budget instability, not a consistently slow failure. The retained live server may not exactly match the currently changing source files; no rebuild/hash was verified.

No PDF visual/content inspection, valid audio, 28-turn dialogue evaluation, script injection browser test, or UI review performed. Source compilation is in progress and browser is deferred per lead. See acceptance matrix for other boundaries.
