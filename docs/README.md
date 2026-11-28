# Zebras docs

| Document | What it covers |
|---|---|
| [architecture/overview.md](architecture/overview.md) | Module map, data flow, algorithms (scorer, information gain, criteria, extraction, virtual patient), contracts, Mermaid source |
| [architecture/api.md](architecture/api.md) | Every HTTP endpoint: method, path, role, purpose |
| [architecture/data-and-licences.md](architecture/data-and-licences.md) | Upstream sources, licences, curated content, what is synthetic |
| [architecture/architecture.html](architecture/architecture.html) · [.svg](architecture/architecture.svg) · [.png](architecture/architecture.png) | Architecture diagram |
| [architecture/user-flows.html](architecture/user-flows.html) · [.svg](architecture/user-flows.svg) · [.png](architecture/user-flows.png) | Doctor and trainee flows |
| [eval/ddx-results.md](eval/ddx-results.md) | Ranking evaluation on phenopacket-store |
| [eval/patient-results.md](eval/patient-results.md) | Virtual patient evaluation with transcripts |
| [design-brief.md](design-brief.md) | Original design brief (the plan, not a record of shipped behaviour) |
| [../tests/acceptance/README.md](../tests/acceptance/README.md) | Acceptance checks and manual UI checklist |

The diagrams are self-contained HTML/SVG made with the `diagram-design` skill. To change one, edit the `.html` file, then re-export the `.svg` (skill `scripts/export_svg.py`) and the `.png` (headless Chromium screenshot of the `.svg` at 2×).
