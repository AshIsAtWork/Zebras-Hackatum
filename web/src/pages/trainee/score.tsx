import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { TraineeScore } from '@zebra/shared';
import { ApiError } from '../../api/client';
import { request, TrainingHeader } from './common';

export function Score() {
  const { sessionId = '' } = useParams();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; score?: TraineeScore; error?: string }>();
  const key = JSON.stringify([sessionId, attempt]);
  useEffect(() => {
    let active = true;
    request<TraineeScore>(`/api/trainee/sessions/${encodeURIComponent(sessionId)}/result`)
      .then(score => { if (active) setResult({ key, score }); })
      .catch(error => {
        if (active) setResult({ key, error: error instanceof ApiError && error.status === 404
          ? 'No result is available for this session.'
          : error instanceof Error ? error.message : 'Could not load the result.' });
      });
    return () => { active = false; };
  }, [sessionId, key]);
  const current = result?.key === key ? result : undefined;
  const score = current?.score;
  return <main className="tr-page"><TrainingHeader title="Feedback" />
    {!current ? <p role="status">Loading feedback…</p> : !score ? <section className="tr-panel"><h2>Feedback unavailable</h2><p role="alert">{current.error}</p><div className="tr-actions"><button type="button" className="tr-secondary" onClick={() => setAttempt(value => value + 1)}>Try again</button><Link to="/trainee">All cases</Link></div></section> : <>
      <section className="tr-result"><div><p className="tr-score">{score.total}<span> / 100</span></p><p>Score</p></div><div><h2>{score.diagnosisCorrect ? 'Diagnosis correct' : 'Diagnosis incorrect'}</h2><p>Answer: <strong>{score.correctDiagnosis}</strong></p><p>{score.summary}</p></div></section>
      <div className="tr-score-grid"><section className="tr-panel"><h2>History</h2><ul className="tr-checklist">{score.factsElicited.map(f => <li key={f.factId}><span className={f.elicited ? 'tr-good' : 'tr-missed'}>{f.elicited ? 'Elicited' : 'Missed'}</span><span>{f.label}{f.critical && <strong> · Critical</strong>}{f.turn != null && <small>Turn {f.turn}</small>}</span></li>)}</ul>{!score.factsElicited.length && <p className="tr-muted">None.</p>}<h3>Missed red flags</h3>{score.factsElicited.some(f => f.critical && !f.elicited) ? <ul>{score.factsElicited.filter(f => f.critical && !f.elicited).map(f => <li key={f.factId}>{f.label}</li>)}</ul> : <p className="tr-muted">None.</p>}</section>
      <div className="tr-stack"><section className="tr-panel"><h2>Tests</h2>{score.testsFeedback.length ? <ul className="tr-list">{score.testsFeedback.map((t, i) => <li key={`${t.test}-${i}`}><span>{t.test}</span><span className="tr-badge">{t.verdict}</span></li>)}</ul> : <p className="tr-muted">None.</p>}</section>
      <section className="tr-panel"><h2>Communication</h2>{score.communication.length ? <ul className="tr-list">{score.communication.map((c, i) => <li key={`${c.criterion}-${i}`}><span><strong>{c.criterion}</strong><small>{c.note}</small></span><strong>{c.score}</strong></li>)}</ul> : <p className="tr-muted">None.</p>}</section>
      <section className="tr-panel"><h2>Improve</h2>{score.improvements.length ? <ul>{score.improvements.map((v, i) => <li key={i}>{v}</li>)}</ul> : <p className="tr-muted">None.</p>}<Link className="tr-button" to="/trainee">All cases</Link></section></div></div>
    </>}
  </main>;
}
