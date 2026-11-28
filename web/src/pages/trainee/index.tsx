import { useState } from 'react';
import { Link, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { TraineeCaseSummary } from '@zebra/shared';
import { InterviewRoom, unlockAudio } from '../../features/interview';
import { request, Status, token, TrainingHeader, useLoad } from './common';
import { Workup } from './workup';
import { Score } from './score';
import './trainee.css';

type Persona = { id: string; name: string; blurb?: string };
/** Contract: personas is optional; older servers expose a single persona per case. */
type CaseSummary = TraineeCaseSummary & { personas?: Persona[] };
type InterviewState = { caseTitle?: string; personaName?: string };

function CaseCard({ item }: { item: CaseSummary }) {
  const navigate = useNavigate();
  const personas: Persona[] = item.personas?.length ? item.personas : [{ id: item.personaId, name: item.personaName, blurb: item.blurb }];
  const [personaId, setPersonaId] = useState(personas.find(p => p.id === item.personaId)?.id ?? personas[0].id);
  const persona = personas.find(p => p.id === personaId) ?? personas[0];
  function start() {
    unlockAudio(); // inside the click: allows the opening line to auto-play
    const state: InterviewState = { caseTitle: item.title, personaName: persona.name };
    navigate(`/trainee/case/${encodeURIComponent(item.id)}/interview?persona=${encodeURIComponent(persona.id)}`, { state });
  }
  return <li className="tr-case">
    <div className="tr-case-head">
      <h2>{item.title}</h2>
      <span className="tr-badge">{item.difficulty}</span>
    </div>
    {personas.length > 1 ? <fieldset className="tr-personas">
      <legend>Patient</legend>
      {personas.map(p => <label key={p.id} className="tr-persona">
        <input type="radio" name={`persona-${item.id}`} value={p.id} checked={p.id === personaId} onChange={() => setPersonaId(p.id)} />
        <span><strong>{p.name}</strong>{p.blurb && <small>{p.blurb}</small>}</span>
      </label>)}
    </fieldset> : <p className="tr-persona-single"><strong>{persona.name}</strong>{(persona.blurb ?? item.blurb) && <small>{persona.blurb ?? item.blurb}</small>}</p>}
    <button type="button" className="tr-button" onClick={start}>Start interview</button>
  </li>;
}

function Cases() {
  const { data, error } = useLoad(() => request<CaseSummary[]>('/api/trainee/cases'), 'cases');
  return <main className="tr-page"><TrainingHeader title="Cases" />
    <Status error={error} loading={!data && !error} />
    {data?.length === 0 && <p>No cases available.</p>}
    {!!data?.length && <ul className="tr-cases">{data.map(item => <CaseCard key={item.id} item={item} />)}</ul>}
  </main>;
}

function InterviewPage() {
  const { caseId = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const state = (useLocation().state ?? {}) as InterviewState;
  return <main className="tr-page tr-page-interview">
    <Link className="tr-back" to="/trainee">All cases</Link>
    <InterviewRoom key={`${caseId}:${params.get('persona') ?? ''}`} token={token()} caseId={caseId} personaId={params.get('persona') || undefined}
      caseTitle={state.caseTitle} personaName={state.personaName}
      onFinished={id => navigate(`/trainee/session/${encodeURIComponent(id)}/workup`)} />
  </main>;
}

export function TraineeRoutes() {
  return <Routes>
    <Route index element={<Cases />} />
    <Route path="case/:caseId/interview" element={<InterviewPage />} />
    <Route path="session/:sessionId/workup" element={<Workup />} />
    <Route path="session/:sessionId/score" element={<Score />} />
    <Route path="*" element={<main className="tr-page"><TrainingHeader title="Page not found" /><Link to="/trainee">All cases</Link></main>} />
  </Routes>;
}
