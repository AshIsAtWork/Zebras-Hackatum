import { useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { call, getSession, setSession, type AuthSession } from './api/client';
import { CaseRoute, PatientList } from './pages/doctor/Patients';
import { TraineeRoutes } from './pages/trainee';
import { RequestStatus, useRequest } from './ui';

const roleHome = (role: AuthSession['role']) => role === 'doctor' ? '/doctor' : '/trainee';
const demos = [
  { username: 'dr.weber', password: 'zebra-doctor', label: 'Doctor' },
  { username: 'student.lee', password: 'zebra-trainee', label: 'Trainee' },
];

function SignIn({ onSignIn, expired }: { onSignIn: (session: AuthSession) => void; expired: boolean }) {
  const [credentials, setCredentials] = useState({ username: '', password: '' });
  const login = useRequest<Omit<AuthSession, 'username'>>();
  const navigate = useNavigate();
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const username = credentials.username.trim();
    const session = await login.run(signal => call({ path: '/api/auth/login', body: { username, password: credentials.password }, signal }));
    if (session) {
      onSignIn({ ...session, username });
      navigate(roleHome(session.role), { replace: true });
    }
  }
  return <main className="z-login" id="main-content">
    <form className="z-panel z-login-form" onSubmit={submit}>
      <h1>Sign in</h1>
      {expired && <p className="z-notice" role="status">Session expired.</p>}
      <label>Username<input autoComplete="username" required value={credentials.username} disabled={login.pending}
        onChange={e => setCredentials(current => ({ ...current, username: e.target.value }))} /></label>
      <label>Password<input autoComplete="current-password" type="password" required value={credentials.password} disabled={login.pending}
        onChange={e => setCredentials(current => ({ ...current, password: e.target.value }))} /></label>
      <button className="z-button z-primary" disabled={login.pending}>{login.pending ? 'Signing in…' : 'Sign in'}</button>
      <RequestStatus error={login.error} />
      <div className="z-demo">
        <p>Demo</p>
        <div className="z-actions">{demos.map(demo => <button key={demo.username} type="button" className="z-button" disabled={login.pending}
          onClick={() => setCredentials({ username: demo.username, password: demo.password })}>{demo.label}</button>)}</div>
      </div>
    </form>
  </main>;
}

export function App() {
  const [session, setActive] = useState(getSession);
  const [checking, setChecking] = useState(() => Boolean(getSession()));
  const [expired, setExpired] = useState(false);
  const validation = useRequest<Omit<AuthSession, 'token'>>();

  function activate(next: AuthSession | null) {
    setSession(next);
    setActive(next);
    setExpired(false);
    setChecking(false);
  }

  async function verify() {
    const stored = getSession();
    if (!stored) return;
    const user = await validation.run(signal => call({ path: '/api/auth/me', signal }));
    if (user && getSession()?.token === stored.token) activate({ ...user, token: stored.token });
  }

  useEffect(() => {
    const expire = () => {
      activate(null);
      setExpired(true);
    };
    window.addEventListener('zebra:unauthorized', expire);
    if (getSession()) void verify();
    return () => window.removeEventListener('zebra:unauthorized', expire);
  }, []);

  return <>
    <a className="z-skip" href="#main-content">Skip to content</a>
    <header className="z-top"><div className="z-top-inner">
      <Link className="z-brand" to={session && !checking ? roleHome(session.role) : '/'} aria-label="Zebras home">
        <img src="/zebras-mark.svg" alt="" width="28" height="28" />Zebras
      </Link>
      <span className="z-proto">Research prototype · not for clinical use</span>
      {session && !checking && <div className="z-user"><span>{session.name} <small>{session.role}</small></span>
        <button className="z-button z-small" onClick={() => activate(null)}>Sign out</button></div>}
    </div></header>
    {checking ? <main className="z-main" id="main-content"><h1>Checking session</h1>
      <RequestStatus pending={!validation.error} error={validation.error} />
      <div className="z-actions">{validation.error && <button className="z-button" onClick={() => void verify()}>Retry</button>}
        <button className="z-button" onClick={() => activate(null)}>Sign in</button></div>
    </main> : !session ? <SignIn onSignIn={activate} expired={expired} /> : <>
      <Routes>
        {session.role === 'doctor' ? <>
          <Route path="/doctor" element={<PatientList />} />
          <Route path="/doctor/patient/:id" element={<CaseRoute />} />
        </> : <Route path="/trainee/*" element={<div id="main-content" tabIndex={-1}><TraineeRoutes /></div>} />}
        <Route path="/" element={<Navigate to={roleHome(session.role)} replace />} />
        <Route path="*" element={<main className="z-main" id="main-content"><h1>Page not found</h1>
          <Link to={roleHome(session.role)}>{session.role === 'doctor' ? 'Patients' : 'Cases'}</Link>
        </main>} />
      </Routes>
    </>}
  </>;
}
