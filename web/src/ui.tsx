import { useEffect, useRef, useState } from 'react';
import type { Citation } from '@zebra/shared';

type RequestState<T> = { pending: boolean; error?: string; data?: T };
/** keepData: leave the previous result visible while a refresh is pending (live-updating panels). */
export function useRequest<T>(options: { keepData?: boolean } = {}) {
  const [state, setState] = useState<RequestState<T>>({ pending: false });
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function run(fn: (signal: AbortSignal) => Promise<T>) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setState(current => options.keepData ? { pending: true, data: current.data } : { pending: true });
    try {
      const data = await fn(controller.signal);
      if (controller.signal.aborted) return;
      setState({ data, pending: false });
      return data;
    } catch (error) {
      if (!controller.signal.aborted) setState({
        pending: false, error: error instanceof Error ? error.message : 'Something went wrong. Try again.',
      });
    }
  }
  function reset() {
    active.current?.abort();
    setState({ pending: false });
  }
  return { ...state, run, reset };
}

/** Re-runs a request (debounced) whenever `key` changes; keeps the last result visible while refreshing. */
export function useLiveRequest<T>(key: string, fn: ((signal: AbortSignal) => Promise<T>) | null, delayMs = 300) {
  const request = useRequest<T>({ keepData: true });
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    if (!latest.current) { request.reset(); return; }
    const timer = window.setTimeout(() => { if (latest.current) void request.run(latest.current); }, delayMs);
    return () => window.clearTimeout(timer);
  }, [key, fn === null]);
  return request;
}

export function RequestStatus({ pending, error, label = 'Loading…' }: { pending?: boolean; error?: string; label?: string }) {
  return error ? <p className="z-error" role="alert">{error}</p> : pending ? <p className="z-loading" role="status">{label}</p> : null;
}

export function externalUrl(value?: string) {
  try {
    const url = new URL(value ?? '');
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch { return undefined; }
}

export function ExternalLink({ url, children }: { url: string; children: React.ReactNode }) {
  const href = externalUrl(url);
  return href ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : <span>{children}</span>;
}

export function Citations({ items }: { items: Citation[] }) {
  if (!items.length) return null;
  return <ul className="z-citations">{items.map((item, i) => <li key={`${item.url}:${i}`}>
    <ExternalLink url={item.url}>{item.title}</ExternalLink>
    <small>{[item.source, item.version, item.retrievedAt && `Retrieved ${item.retrievedAt.slice(0, 10)}`].filter(Boolean).join(' · ')}</small>
  </li>)}</ul>;
}
