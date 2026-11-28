# Security

Zebras is an unvalidated research prototype. Use synthetic data only, not for clinical decisions.

- Never commit API keys. Put them in `.env` (git-ignored); `.env.example` is the template.
- The demo logins in the README are public demo credentials, not real authentication.
- The server binds to `127.0.0.1` and rejects external FHIR endpoints by design.

If private vulnerability reporting is enabled on the GitHub repository, use
**Security → Report a vulnerability**. Otherwise contact a maintainer privately.
Do not post secrets or patient information in a public issue.
