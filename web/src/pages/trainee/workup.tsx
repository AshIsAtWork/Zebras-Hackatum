import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { DifferentialResult, ExtractedHistory, Finding, NextStep, TraineeSubmission } from '@zebra/shared';
import { request, Status, TrainingHeader, useLoad } from './common';
import { SuggestInput } from './SuggestInput';


// Case-neutral catalogue so the autocomplete never hints at a specific diagnosis.
const COMMON_TESTS = ['ANA', 'ANCA (PR3/MPO)', 'Alpha-galactosidase A activity', 'Audiometry', 'Blood glucose / HbA1c', 'Blood gases', 'Chest CT', 'Chest X-ray', 'Complete blood count', 'CRP', 'Echocardiography', 'ECG', 'eGFR / creatinine', 'Electrolytes', 'ESR', 'FeNO', 'Ferritin', 'Genetic testing', 'Liver function tests', 'Lipid profile', 'MRI brain', 'Nerve conduction studies', 'Peak flow diary', 'Skin biopsy', 'Sinus CT', 'Spirometry with bronchodilator', 'Thyroid function', 'Urinalysis', 'Urine albumin/creatinine ratio', 'Urine microscopy'];
export function Workup() {
  const { sessionId = '' } = useParams(); const navigate = useNavigate();
  const { data: history, error } = useLoad(() => request<ExtractedHistory>(`/api/trainee/sessions/${encodeURIComponent(sessionId)}/history`), sessionId);
  const [findings, setFindings] = useState<Finding[]>([]); const [ranked, setRanked] = useState<string[]>(['']);
  const [committed, setCommitted] = useState(false); const [diagnosis, setDiagnosis] = useState('');
  const [findingLabel, setFindingLabel] = useState('');
  const [diagnosisId, setDiagnosisId] = useState<string>();
  const [tests, setTests] = useState<string[]>([]); const [test, setTest] = useState('');
  const [differential, setDifferential] = useState<DifferentialResult>(); const [steps, setSteps] = useState<NextStep[]>([]);
  const [engineError, setEngineError] = useState(''); const [submitError, setSubmitError] = useState(''); const [submitting, setSubmitting] = useState(false);
  const ranks = ranked.map(rank => rank.trim());
  const rankCount = ranks.filter(Boolean).length;
  const hasRankGap = ranks.slice(0, rankCount).some(rank => !rank);
  const rankTooLong = ranks.some(rank => rank.length > 500);
  useEffect(() => { if (history) setFindings(history.findings); }, [history]);
  useEffect(() => {
    if (!committed || !history) return;
    let active = true; const timer = window.setTimeout(() => {
      setEngineError('');
      Promise.all([request<DifferentialResult>('/api/engine/differential', { findings, context: history.context }), request<NextStep[]>('/api/engine/next-steps', { findings, context: history.context })])
        .then(([d, s]) => { if (active) { setDifferential(d); setSteps(s); } }).catch(() => { if (active) setEngineError('Ranking unavailable. You can still submit.'); });
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [committed, findings, history]);
  function addTest(name: string) { const trimmed = name.trim(); if (trimmed && !tests.includes(trimmed)) setTests([...tests, trimmed]); setTest(''); }
  async function submit() {
    setSubmitting(true); setSubmitError('');
    const submission: TraineeSubmission = { diagnosis: { name: diagnosis.trim(), diseaseId: diagnosisId }, differential: ranked.map(x => x.trim()).filter(Boolean), testsOrdered: tests };
    try { await request(`/api/trainee/sessions/${encodeURIComponent(sessionId)}/submit`, submission); navigate(`/trainee/session/${encodeURIComponent(sessionId)}/score`); }
    catch (e) { setSubmitError(e instanceof Error ? e.message : 'Could not submit.'); } finally { setSubmitting(false); }
  }
  return <main className="tr-page"><TrainingHeader title="Workup" />
    <Status error={error} loading={!history && !error} />
    {history && <div className="tr-workup"><div className="tr-stack">
      <section className="tr-panel"><h2>Findings</h2>
        {findings.length === 0 && <p>No coded findings.</p>}
        <ul className="tr-list">{findings.map((f, i) => <li key={f.id}><span>{f.label} <small>{f.hpoId}</small></span><label>Assertion <select value={f.assertion} onChange={e => setFindings(findings.map((x, n) => n === i ? { ...x, assertion: e.target.value as Finding['assertion'] } : x))}><option value="present">Present</option><option value="absent">Absent</option><option value="uncertain">Uncertain</option></select></label><button type="button" className="tr-text-button" onClick={() => setFindings(findings.filter((_, n) => n !== i))}>Remove</button></li>)}</ul>
        <details><summary>Add finding</summary><SuggestInput label="Symptom or finding" value={findingLabel} onChange={setFindingLabel} kind="symptom" onSelect={option => {
          if (!findings.some(f => f.hpoId === option.code)) setFindings([...findings, { id: `trainee-${crypto.randomUUID()}`, hpoId: option.code, label: option.label, assertion: 'present', source: 'clinician_observed', reliability: 0.85 }]);
          setFindingLabel('');
        }} /></details>
        <details><summary>Transcript evidence</summary><ul>{history.facts.map(f => <li key={f.factId}>{f.label}: “{f.patientWords}” <small>Turn {f.turn}</small></li>)}</ul></details>
      </section>
      <section className="tr-panel"><h2>Differential</h2>
        {ranked.map((value, i) => <SuggestInput key={i} label={`Rank ${i + 1}`} kind="disease" value={value} disabled={committed} onChange={next => setRanked(ranked.map((x, n) => n === i ? next : x))} />)}
        {!committed && <>
          <div className="tr-actions">{ranked.length < 5 && <button type="button" className="tr-secondary" onClick={() => setRanked([...ranked, ''])}>Add rank</button>}<button type="button" className="tr-button" disabled={!rankCount || hasRankGap || rankTooLong} onClick={() => setCommitted(true)}>Commit</button></div>
          {hasRankGap && <p className="tr-muted">Fill earlier ranks before committing.</p>}
          {rankTooLong && <p className="tr-muted">Use 500 characters or fewer per diagnosis.</p>}
        </>}
        {committed && <p className="tr-confirmation">Committed</p>}
      </section>
      <section className="tr-panel"><h2>Tests</h2><div className="tr-actions"><SuggestInput label="Test" value={test} onChange={setTest} kind="test" tests={COMMON_TESTS} /><button type="button" className="tr-secondary" onClick={() => addTest(test)}>Add</button></div>
        {tests.length === 0 ? <p className="tr-muted">None ordered.</p> : <ul className="tr-list">{tests.map(t => <li key={t}>{t}<button type="button" className="tr-text-button" onClick={() => setTests(tests.filter(x => x !== t))} aria-label={`Remove ${t}`}>Remove</button></li>)}</ul>}
      </section>
      <section id="final-assessment" className="tr-panel"><h2>Final diagnosis</h2><SuggestInput label="Diagnosis" value={diagnosis} kind="disease" onChange={value => { setDiagnosis(value); setDiagnosisId(undefined); }} onSelect={option => setDiagnosisId(option.code)} />{submitError && <p role="alert" className="tr-error">{submitError}</p>}<button type="button" className="tr-button" disabled={!committed || !diagnosis.trim() || submitting} onClick={submit}>{submitting ? 'Submitting…' : 'Submit'}</button></section>
    </div><aside className="tr-stack" aria-label="Zebras suggestions"><section className="tr-panel"><h2>Zebras ranking</h2>{!committed ? <p className="tr-muted">Locked until you commit.</p> : engineError ? <p role="alert">{engineError}</p> : !differential ? <p role="status">Loading…</p> : differential.candidates.length === 0 ? <p>No candidates.</p> : <><p className="tr-caption" title="Relative likelihood among the candidates considered; not a calibrated probability.">Relative likelihood · not calibrated</p><ol className="tr-candidates">{differential.candidates.map(c => <li key={c.diseaseId}><strong>{c.name}</strong> <span>{c.probability > 0 && c.probability < .01 ? '<1' : Math.round(c.probability * 100)}%</span><small>{c.matchedCount} supporting · {c.contradictedCount} contradicting</small><button className="tr-secondary" type="button" aria-label={`Use ${c.name} as final diagnosis`} onClick={() => { setDiagnosis(c.name); setDiagnosisId(c.diseaseId); document.querySelector<HTMLInputElement>('#final-assessment input')?.focus(); }}>Use</button><details><summary>Why</summary><ul>{c.contributions.map((v, i) => <li key={`${v.findingId}-${i}`}><strong>{v.label} ({v.logLR > 0 ? '+' : ''}{v.logLR.toFixed(2)})</strong>: {v.reason}</li>)}</ul></details></li>)}</ol></>}</section>
      {committed && <section className="tr-panel"><h2>Suggested tests</h2>{!steps.length ? <p className="tr-muted">None.</p> : <ul className="tr-list">{steps.map(s => {
        const test = s.test;
        return <li key={s.hpoId}><span><strong>{test?.name ?? s.label}</strong>{test && <small>{test.kind} · {test.invasiveness} invasiveness · {test.costTier} cost</small>}{s.discriminates.length > 0 && <small>Helps distinguish {s.discriminates.join(' vs ')}</small>}</span>{test && test.kind !== 'question' && <button className="tr-secondary" type="button" onClick={() => addTest(test.name)}>Add</button>}</li>;
      })}</ul>}</section>}
    </aside></div>}
  </main>;
}
