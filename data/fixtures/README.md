# Synthetic doctor charts

All patients, insurers, member IDs, and clinical events in these fixtures are invented for the local Zebras demo. The records are not excerpts from real patient charts or published case reports rather inspired by them. The labs and medications describe the fictional charts; they are not treatment instructions.

`case-library.json` lists the eligible charts, short case summaries, draft insurer details, and the answers returned by the separate Reveal route. Each FHIR bundle contains one Patient and its linked chart entries. Put the date of birth and display name on the Patient; keep insurer and answer metadata in the manifest. For findings tied to a lab or image, use the FHIR observation category. For history, clinician-observed signs, or patient-reported symptoms, use the Zebras evidence-source extension. A missing result should remain unrecorded, not encoded as a negative finding.
