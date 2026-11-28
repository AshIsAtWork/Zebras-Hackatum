import { useEffect, useState } from 'react';
import { call, getSession } from '../../api/client';

export function token() { return getSession()?.token || ''; }

/** Uses the shared transport; endpoint-specific mock fixtures must be supplied by the API owner. */
export function request<T>(path: string, body?: unknown): Promise<T> {
  return call<T>({ path, body });
}

export function useLoad<T>(load: () => Promise<T>, key: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setData(undefined); setError('');
    load().then(value => { if (active) setData(value); }).catch(e => { if (active) setError(e instanceof Error ? e.message : 'Could not load data.'); });
    return () => { active = false; };
  }, [key]);
  return { data, error };
}

export function TrainingHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return <header className="tr-heading"><h1>{title}</h1>{children}</header>;
}
export function Status({ error, loading }: { error: string; loading: boolean }) {
  return error ? <p role="alert" className="tr-error">{error}</p> : loading ? <p role="status">Loading…</p> : null;
}
