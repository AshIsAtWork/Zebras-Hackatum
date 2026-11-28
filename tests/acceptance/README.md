# Zebras acceptance checks

Run against a disposable, **keyless** demo API started from a clean checkout with the public knowledge datasets installed. Do not copy an `.env` into that checkout or export provider keys. Then run:

```sh
BASE_URL=http://127.0.0.1:8787 node tests/acceptance/smoke.mjs
```

The runner checks authentication and role separation, synthetic doctor charts, local HPO extraction, ranking, criteria, draft preview and PDF, and the expected 503 when starting a trainee session without OpenAI. A nonzero exit means at least one failure. Skips are reported separately: the keyless runner does not establish live source, dialogue, scoring, or voice behavior.

`npm test` covers mocked trainee dialogue, score access and ownership, and the local/opt-in extraction contract. For browser and device checks, use the [UI checklist](ui-checklist.md). The [scripted patient evaluation](../../docs/eval/patient-results.md) uses synthetic cases and an LLM judge; it is not a voice or clinical validation.
