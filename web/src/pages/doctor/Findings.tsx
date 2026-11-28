import { useState } from 'react';
import type { EvidenceSource, Finding, NextStep, PatientRecord } from '@zebra/shared';
import { doctorApi } from '../../api/doctor';
import { RequestStatus, useRequest } from '../../ui';

export const sourceLabels: Record<EvidenceSource, string> = {
  history: 'Record / history', patient_reported: 'Record / history', clinician_observed: 'Record / history',
  lab: 'Lab / imaging', imaging: 'Lab / imaging',
};
/** Keep the engine's source defaults when creating a finding. */
export const defaultReliability: Record<EvidenceSource, number> = { history: .7, patient_reported: .6, clinician_observed: .85, lab: .95, imaging: .9 };

/** Which evidence source a recorded test result counts as. */
export function sourceForTest(kind: NonNullable<NextStep['test']>['kind'] | undefined): EvidenceSource {
  if (kind === 'lab' || kind === 'genetic' || kind === 'biopsy') return 'lab';
  if (kind === 'imaging') return 'imaging';
  if (kind === 'question') return 'patient_reported';
  return 'clinician_observed';
}

export function recordFindings(patient: PatientRecord): Finding[] {
  const seen = new Set<string>();
  return patient.observations.flatMap<Finding>((observation, index) => {
    if (!observation.hpoId) return [];
    const assertion = observation.assertion ?? 'uncertain';
    const key = `${observation.hpoId}:${assertion}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const source = observation.source ?? 'history';
    return [{ id: `record-${index}`, hpoId: observation.hpoId, label: observation.display, assertion, source, reliability: defaultReliability[source] }];
  }).slice(0, 200);
}

/** Adds or replaces a finding for the same HPO term; returns the new list and a status message. */
export function upsertFinding(findings: Finding[], finding: Pick<Finding, 'hpoId' | 'label'> & Partial<Finding>): [Finding[], string] {
  const assertion = finding.assertion ?? 'uncertain';
  const source = finding.source ?? 'history';
  const next: Finding = {
    reliability: defaultReliability[source], ...finding, source, assertion, id: `added-${crypto.randomUUID()}`,
  };
  const existing = findings.find(f => f.hpoId === finding.hpoId);
  if (existing) {
    if (existing.assertion === assertion) return [findings, `${finding.label} is already recorded as ${assertion}.`];
    return [findings.map(f => f === existing ? { ...next, id: existing.id, source: existing.source, reliability: existing.reliability } : f), `Updated ${finding.label}: ${assertion} (${sourceLabels[existing.source].toLowerCase()}).`];
  }
  if (findings.length >= 200) return [findings, 'The evidence list is limited to 200 findings. Remove a finding before adding one.'];
  return [[...findings, next], `Added ${finding.label}: ${assertion}.`];
}

export function Findings({ findings, onChange }: {
  findings: Finding[]; onChange: (findings: Finding[]) => void;
}) {
  const [notes, setNotes] = useState('');
  const [useOpenAI, setUseOpenAI] = useState(false);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const extraction = useRequest<{ findings: Finding[]; unmapped: string[] }>();
  const search = useRequest<Pick<Finding, 'hpoId' | 'label'>[]>();
  function add(finding: Pick<Finding, 'hpoId' | 'label'> & Partial<Finding>) {
    const [next, status] = upsertFinding(findings, finding);
    if (next !== findings) onChange(next);
    setMessage(status);
  }
  function addAll(items: Finding[]) {
    let next = findings;
    for (const item of items) next = upsertFinding(next, item)[0];
    onChange(next);
    setMessage(`Added ${next.length - findings.length} new findings; ${items.length - (next.length - findings.length)} updated or already recorded.`);
  }
  function update(id: string, patch: Partial<Finding>) {
    onChange(findings.map(f => f.id === id ? { ...f, ...patch } : f));
  }
  return <section className="z-section" id="findings" aria-labelledby="findings-title">
    <div className="z-section-head"><h2 id="findings-title">Evidence</h2></div>
    <div className="z-panel">
      {findings.length ? <ul className="z-finding-list">{findings.map(finding => {
        return <li key={finding.id} data-assertion={finding.assertion}>
          <div className="z-finding-name"><strong>{finding.label}</strong>
            <small>{finding.hpoId}{finding.originalText && ` · “${finding.originalText}”`}</small></div>
          <label>Assertion<select aria-label={`Assertion for ${finding.label}`} value={finding.assertion}
            onChange={e => update(finding.id, { assertion: e.target.value as Finding['assertion'] })}>
            <option value="present">Present</option><option value="absent">Absent</option><option value="uncertain">Uncertain</option>
          </select></label>
          <span><small>Source</small>{sourceLabels[finding.source]}</span>
          <button type="button" className="z-link-button" aria-label={`Remove ${finding.label}`}
            onClick={() => { onChange(findings.filter(f => f.id !== finding.id)); setMessage(`Removed ${finding.label}.`); }}>Remove</button>
        </li>;
      })}</ul> : <p className="z-meta">No coded findings.</p>}
      <p className="z-inline-status" role="status">{message}</p>
      <div className="z-describe">
        <form className="z-stack" onSubmit={event => {
          event.preventDefault();
          if (notes.trim()) {
            void extraction.run(signal => doctorApi.extract(notes.trim(), useOpenAI, signal));
            setUseOpenAI(false);
          }
        }}>
          <label>Add from text
            <textarea rows={3} maxLength={20000} disabled={extraction.pending} value={notes} onChange={e => setNotes(e.target.value)}
              placeholder="nosebleeds for months, crusty nose, no rash" /></label>
          <label className="z-meta">
            <span><input type="checkbox" checked={useOpenAI} disabled={extraction.pending}
              onChange={e => setUseOpenAI(e.target.checked)} /> Send this synthetic note to OpenAI for term extraction</span>
          </label>
          <div className="z-actions"><button className="z-button" disabled={extraction.pending || !notes.trim()}>
            {extraction.pending ? 'Extracting…' : 'Extract'}</button></div>
        </form>
        <RequestStatus pending={extraction.pending} error={extraction.error} label="Mapping to HPO…" />
        {extraction.data && <div className="z-inner">
          <div className="z-row-head"><h3>Extracted</h3>
            {extraction.data.findings.length > 1 && <button className="z-button z-small" type="button" onClick={() => addAll(extraction.data!.findings)}>
              Add all {extraction.data.findings.length}</button>}</div>
          {extraction.data.findings.length === 0 && <p className="z-meta">No terms mapped.</p>}
          <ul className="z-plain-list">{extraction.data.findings.map((f, i) => <li key={`${f.hpoId}:${i}`}>
            <span>{f.label} <small>{f.assertion} · {sourceLabels[f.source].toLowerCase()}{f.originalText && ` · “${f.originalText}”`}</small></span>
            <button className="z-button z-small" aria-label={`Add ${f.label} from text`} type="button" onClick={() => add(f)}>Add</button>
          </li>)}</ul>
          {!!extraction.data.unmapped.length && <p className="z-meta"><strong>Unmapped:</strong> {extraction.data.unmapped.join('; ')}</p>}
        </div>}
      </div>
      <details className="z-details"><summary>HPO lookup</summary>
        <form className="z-actions z-inner" onSubmit={event => {
          event.preventDefault();
          if (query.trim()) void search.run(signal => doctorApi.searchHpo(query.trim(), signal));
        }}>
          <label className="z-grow">Term<input type="search" value={query} onChange={e => setQuery(e.target.value)} maxLength={150} placeholder="epistaxis" /></label>
          <button className="z-button" disabled={search.pending || !query.trim()}>Search</button>
        </form>
        <RequestStatus pending={search.pending} error={search.error} label="Searching…" />
        {search.data?.length === 0 && <p className="z-meta">No matches.</p>}
        {search.data && <ul className="z-plain-list z-inner">{search.data.map(f => <li key={f.hpoId}>
          <span>{f.label} <small>({f.hpoId})</small></span>
          <span className="z-actions">
            <button className="z-button z-small" type="button" aria-label={`Add ${f.label} as present`} onClick={() => add({ ...f, assertion: 'present', source: 'clinician_observed' })}>Present</button>
            <button className="z-button z-small" type="button" aria-label={`Add ${f.label} as absent`} onClick={() => add({ ...f, assertion: 'absent', source: 'clinician_observed' })}>Absent</button>
          </span>
        </li>)}</ul>}
      </details>
    </div>
  </section>;
}
