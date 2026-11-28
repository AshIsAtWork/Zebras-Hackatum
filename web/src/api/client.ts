// Same-origin, authenticated transport. Failures never produce clinical results.
import type { Role } from '@zebra/shared';

export class ApiError extends Error {
  constructor(message: string, public status: number, public body?: unknown) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface AuthSession {
  token: string;
  role: Role;
  name: string;
  username: string;
}
const AUTH_KEY = 'zebra.auth';
let volatileSession: AuthSession | null | undefined;

export function getSession(): AuthSession | null {
  if (volatileSession !== undefined) return volatileSession;
  try {
    const value = JSON.parse(sessionStorage.getItem(AUTH_KEY) ?? 'null') as Partial<AuthSession> | null;
    return value && typeof value.token === 'string' && value.token &&
      (value.role === 'doctor' || value.role === 'trainee') &&
      typeof value.name === 'string' && typeof value.username === 'string' ? value as AuthSession : null;
  } catch {
    return null;
  }
}

export function setSession(session: AuthSession | null) {
  volatileSession = session;
  try {
    if (session) sessionStorage.setItem(AUTH_KEY, JSON.stringify(session));
    else sessionStorage.removeItem(AUTH_KEY);
  } catch { /* Sign-in still works for this page when storage is blocked. */ }
}

export interface CallSpec {
  method?: 'GET' | 'POST';
  path: string;
  body?: unknown;
  rawBody?: BodyInit;
  expect?: 'json' | 'blob';
  signal?: AbortSignal;
}

export async function call<T>(spec: CallSpec): Promise<T> {
  const session = getSession();
  const headers: Record<string, string> = {};
  if (session && spec.path !== '/api/auth/login') headers.Authorization = `Bearer ${session.token}`;
  if (spec.body !== undefined) headers['Content-Type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(spec.path, {
      method: spec.method ?? (spec.body !== undefined || spec.rawBody ? 'POST' : 'GET'),
      headers,
      body: spec.rawBody ?? (spec.body !== undefined ? JSON.stringify(spec.body) : undefined),
      signal: spec.signal,
    });
  } catch (error) {
    if (spec.signal?.aborted) throw error;
    throw new ApiError('Server unreachable. Check that the Zebras API is running and try again.', 0);
  }
  const mime = response.headers.get('content-type')?.split(';')[0]?.trim();
  if (!response.ok) {
    const body: unknown = mime === 'application/json' ? await response.json().catch(() => undefined) : undefined;
    if (response.status === 401 && spec.path !== '/api/auth/login' && session && getSession()?.token === session.token) {
      window.dispatchEvent(new Event('zebra:unauthorized'));
    }
    // Do not surface raw upstream/internal errors. A route still under integration is not clinical data.
    const message = response.status === 401 ? (spec.path === '/api/auth/login' ? 'Incorrect username or password.' : 'Your session expired. Sign in again.')
      : response.status === 403 ? 'This account does not have access.'
      : response.status === 404 ? 'The requested record or API feature is unavailable (404).'
      : response.status >= 500 ? `The service could not complete the request (${response.status}). Try again.`
      : `The server rejected the request (${response.status}). Check the input and try again.`;
    throw new ApiError(message, response.status, body);
  }
  if (spec.expect === 'blob' && mime === 'application/pdf') return await response.blob() as T;
  if (spec.expect !== 'blob' && mime === 'application/json') return await response.json() as T;
  throw new ApiError(`Unexpected ${spec.expect === 'blob' ? 'PDF' : 'data'} response from the server.`, response.status);
}

export function qs(params: Record<string, string | number | undefined | null | string[]>) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) value.forEach(item => query.append(name, item));
    else query.set(name, String(value));
  }
  return query.size ? `?${query}` : '';
}
