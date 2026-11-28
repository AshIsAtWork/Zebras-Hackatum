import { useEffect } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { PatientListItem, PatientRecord } from '@zebra/shared';
import { doctorApi } from '../../api/doctor';
import { RequestStatus, useRequest } from '../../ui';
import { CaseWorkspace } from './Workspace';

const patientUrl = (id: string) => `/doctor/patient/${encodeURIComponent(id)}`;
const demographics = (patient: Pick<PatientListItem, 'ageYears' | 'sex'>) =>
  [patient.ageYears !== undefined && `${patient.ageYears} years`, patient.sex !== 'unknown' && patient.sex].filter(Boolean).join(' · ');

export function PatientList() {
  const list = useRequest<PatientListItem[]>();
  const random = useRequest<PatientListItem>();
  const navigate = useNavigate();
  useEffect(() => { void list.run(doctorApi.patients); }, []);
  async function openRandom() {
    const item = await random.run(doctorApi.random);
    if (item) navigate(patientUrl(item.id));
  }
  return <main id="main-content" className="z-main">
    <header className="z-page-heading">
      <h1>Patients</h1>
      <button className="z-button z-small" disabled={random.pending} onClick={() => void openRandom()}>
        {random.pending ? 'Opening…' : 'Random case'}
      </button>
    </header>
    <RequestStatus error={random.error} />
    <RequestStatus pending={list.pending} error={list.error} label="Loading…" />
    {list.error && <button className="z-button" onClick={() => void list.run(doctorApi.patients)}>Retry</button>}
    {list.data?.length === 0 && <p>No patients.</p>}
    {!!list.data?.length && <ul className="z-case-list">
      {list.data.map(patient => <li key={patient.id}>
        <Link to={patientUrl(patient.id)}>
          <div><strong>{patient.displayName}</strong><span>{patient.summary}</span></div>
          <div className="z-case-meta"><span>{patient.dataset}</span><small>{demographics(patient)}</small></div>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
        </Link>
      </li>)}
    </ul>}
  </main>;
}

function PatientLoader({ id }: { id: string }) {
  const patient = useRequest<PatientRecord>();
  const load = (signal: AbortSignal) => doctorApi.patient(id, signal);
  useEffect(() => { void patient.run(load); }, []);
  return <main id="main-content" className="z-main z-main-wide">
    <Link className="z-back" to="/doctor">All patients</Link>
    {patient.data ? <CaseWorkspace patient={patient.data} demographics={demographics(patient.data)} /> : <>
      <h1>Patient</h1>
      <RequestStatus pending={patient.pending} error={patient.error} label="Loading…" />
      {patient.error && <button className="z-button" onClick={() => void patient.run(load)}>Retry</button>}
    </>}
  </main>;
}

export function CaseRoute() {
  const { id = '' } = useParams();
  return <PatientLoader key={id} id={id} />;
}
