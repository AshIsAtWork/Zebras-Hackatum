import { useEffect, useRef, useState } from 'react';
import type { Citation, Finding, PatientContext, PatientRecord, Treatment } from '@zebra/shared';
import { doctorApi, type ResearchDiagnosis } from '../../api/doctor';
import { Citations, RequestStatus, useRequest } from '../../ui';
import { Differential, NextSteps } from './Differential';
import { Findings, recordFindings } from './Findings';
import { Paperwork } from './Paperwork';
import { DiseaseSelection, DiseaseSources } from './Sources';

function Chart({ patient }: { patient: PatientRecord }) {
  return <section id="record" className="z-section" aria-labelledby="record-title">
    <div className="z-section-head"><h2 id="record-title">Record</h2></div>
    <div className="z-panel">
      {patient.narrative ? <p className="z-narrative">{patient.narrative}</p> : <p className="z-meta">No narrative.</p>}
      {patient.provenance.citation && <Citations items={[patient.provenance.citation]} />}
      <details className="z-details"><summary>Observations ({patient.observations.length})</summary>
        <ul className="z-read-list z-inner">{patient.observations.map((observation, i) => <li key={i}>
          <strong>{observation.display}</strong>
          <small>{[observation.hpoId, observation.assertion ?? observation.value, observation.unit, observation.interpretation, observation.date?.slice(0, 10)].filter(Boolean).join(' · ')}</small>
        </li>)}</ul>
        {patient.observations.length === 0 && <p className="z-meta">None.</p>}
      </details>
      <details className="z-details"><summary>Reports ({patient.reports.length})</summary>
        <ul className="z-read-list z-inner">{patient.reports.map((report, i) => <li key={i}>
          <strong>{report.title}</strong><small>{[report.kind, report.date?.slice(0, 10)].filter(Boolean).join(' · ')}</small>
          <p>{report.text}</p>
        </li>)}</ul>
        {patient.reports.length === 0 && <p className="z-meta">None.</p>}
      </details>
      <details className="z-details"><summary>Conditions and medication ({patient.conditions.length + patient.medications.length})</summary>
        {patient.conditions.length + patient.medications.length > 0 ? <ul className="z-read-list z-inner">
          {patient.conditions.map((condition, i) => <li key={`condition-${i}`}><strong>{condition.display}</strong><small>{[condition.code, condition.onset].filter(Boolean).join(' · ')}</small></li>)}
          {patient.medications.map((medication, i) => <li key={`medication-${i}`}><strong>{medication.display}</strong><small>{medication.status}</small></li>)}
        </ul> : <p className="z-meta">None.</p>}
      </details>
    </div>
  </section>;
}

const sections = [
  ['record', 'Record'], ['findings', 'Evidence'], ['differential', 'Differential'], ['next-steps', 'Tests'], ['sources', 'Sources'], ['paperwork', 'Draft PDF'],
];

const clock = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

/** Speed-up evidence: wall time from opening the patient to the first generated draft PDF. */
function Stopwatch({ startedAt, finishedAt }: { startedAt: number; finishedAt?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (finishedAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [finishedAt]);
  return <div className={`z-stopwatch${finishedAt ? ' z-stopwatch-done' : ''}`} role="timer" aria-live="off">
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <circle cx="8" cy="9" r="5.5" /><path d="M8 9V6M6.5 1.5h3" strokeLinecap="round" /></svg>
    <span>{finishedAt ? 'Draft PDF in' : 'Time to draft PDF'}</span>
    <strong>{clock((finishedAt ?? now) - startedAt)}</strong>
  </div>;
}

export function CaseWorkspace({ patient, demographics }: { patient: PatientRecord; demographics: string }) {
  const [findings, setFindings] = useState(() => recordFindings(patient));
  const [disease, setDisease] = useState<ResearchDiagnosis>();
  const [lastDisease, setLastDisease] = useState<ResearchDiagnosis>();
  const [treatment, setTreatment] = useState<Treatment>();
  const [citations, setCitations] = useState<Citation[]>([]);
  const reveal = useRequest<ResearchDiagnosis & { citation?: Citation }>();
  const [context] = useState<PatientContext>(() => ({ ageYears: patient.ageYears, sex: patient.sex }));
  const startedAt = useRef(Date.now()).current;
  const [finishedAt, setFinishedAt] = useState<number>();

  function updateFindings(next: Finding[]) {
    setFindings(next);
  }
  function selectDisease(next?: ResearchDiagnosis) {
    if (disease?.diseaseId === next?.diseaseId && disease?.name === next?.name) return;
    setDisease(next);
    if (next) setLastDisease(next);
    setTreatment(undefined);
    setCitations([]);
    reveal.reset();
  }
  function referenceCitations(items: Citation[]) {
    const next = [...new Map([...citations, ...items].map(item => [item.url, item])).values()];
    if (next.length !== citations.length) {
      setCitations(next);
    }
  }
  return <>
    <header className="z-page-heading"><div><h1>{patient.displayName}</h1>
      <p className="z-meta">{[demographics, `FHIR · ${patient.provenance.dataset}`].filter(Boolean).join(' · ')}</p></div></header>
    <div className="z-case-bar"><nav className="z-case-nav" aria-label="Case sections">
      {sections.map(([id, name]) => <a key={id} href={`#${id}`} onClick={event => {
        // Native hash behavior for modified clicks; otherwise move keyboard focus with the jump.
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const target = document.getElementById(id);
        if (target) { event.preventDefault(); target.tabIndex = -1; target.focus(); target.scrollIntoView(); }
      }}>{name}</a>)}
    </nav><Stopwatch startedAt={startedAt} finishedAt={finishedAt} /></div>
    <div className="z-workspace">
      <div className="z-split">
      <Chart patient={patient} />
      <Findings findings={findings} onChange={updateFindings} />
      <Differential findings={findings} context={context} selected={disease} onSelect={selectDisease} />
      <NextSteps findings={findings} context={context} />
      </div>
      <section id="sources" className="z-section" aria-labelledby="sources-title">
        <div className="z-section-head"><h2 id="sources-title">Sources</h2></div>
        <div className="z-panel">
          <DiseaseSelection selected={disease} onSelect={selectDisease} />
          {disease && <DiseaseSources key={`${disease.diseaseId}:${disease.name}`} disease={disease} findings={findings} age={patient.ageYears}
            selectedTreatment={treatment} onTreatment={setTreatment} onCitations={referenceCitations} />}
        </div>
      </section>
      <section id="paperwork" className="z-section" aria-labelledby="paperwork-title">
        <div className="z-section-head"><h2 id="paperwork-title">Draft PDF</h2></div>
        {lastDisease && <div hidden={!disease}><Paperwork draft={{ patient, diagnosis: disease ?? lastDisease, findings, treatment, evidence: citations }}
          onClearCitations={() => setCitations([])} onGenerated={() => setFinishedAt(at => at ?? Date.now())} /></div>}
        {!disease && <div className="z-panel"><p className="z-meta">Select a disease first. Your draft edits are kept while this case is open.</p></div>}
      </section>
      <section className="z-section" aria-labelledby="comparison-title">
        <div className="z-section-head"><h2 id="comparison-title">Case answer</h2></div>
        <div className="z-panel">
          <button className="z-button" disabled={!disease || reveal.pending} onClick={() => void reveal.run(signal => doctorApi.reveal(patient.id, signal))}>
            Reveal
          </button>
          <RequestStatus pending={reveal.pending} error={reveal.error} label="Loading…" />
          {reveal.data && <div className="z-result"><strong>{reveal.data.name}</strong> <small>{reveal.data.diseaseId}</small>
            {reveal.data.citation && <Citations items={[reveal.data.citation]} />}</div>}
        </div>
      </section>
    </div>
  </>;
}
