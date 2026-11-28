import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CACHE_DIR, config } from '../config.js';

type CacheEntry<T> = { data: T; fetchedAt: string };
const nextRequest = new Map<string, number>();
const inflight = new Map<string, Promise<unknown>>();
const publicHosts = new Set([
  'api.fda.gov', 'clinicaltrials.gov', 'commons.wikimedia.org',
  'eutils.ncbi.nlm.nih.gov', 'medlineplus.gov', 'wsearch.nlm.nih.gov',
  'www.ebi.ac.uk', 'www.ema.europa.eu',
]);

async function throttle(host: string) {
  const interval = host.includes('ncbi.nlm.nih.gov') ? (config.ncbiKey ? 100 : 334) : 100;
  const now = Date.now();
  const scheduled = Math.max(now, nextRequest.get(host) ?? now);
  nextRequest.set(host, scheduled + interval);
  if (scheduled > now) await new Promise(resolve => setTimeout(resolve, scheduled - now));
}

export async function cachedFetch<T = unknown>(url: string, opts: { ttlMs?: number; headers?: Record<string, string>; asText?: boolean; host?: string } = {}): Promise<{ data: T; fromCache: boolean; fetchedAt: string; stale?: boolean }> {
  const upstream = new URL(url);
  if (upstream.protocol !== 'https:' || upstream.port || upstream.username || upstream.password || !publicHosts.has(upstream.hostname)) {
    throw new Error('Unapproved public evidence source');
  }
  const key = createHash('sha256').update(JSON.stringify([url, opts.asText ?? false, opts.headers ?? {}])).digest('hex');
  const existing = inflight.get(key);
  if (existing) return existing as Promise<{ data: T; fromCache: boolean; fetchedAt: string; stale?: boolean }>;
  const work = (async () => {
    const dir = path.join(CACHE_DIR, 'sources');
    const file = path.join(dir, `${key}.json`);
    let cached: CacheEntry<T> | undefined;
    try { cached = JSON.parse(await readFile(file, 'utf8')) as CacheEntry<T>; } catch { /* cache miss */ }
    if (cached && Date.now() - Date.parse(cached.fetchedAt) < (opts.ttlMs ?? 3600000)) return { ...cached, fromCache: true };
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await throttle(upstream.hostname);
        const response = await fetch(upstream, { headers: opts.headers, redirect: 'error', signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${new URL(url).hostname}`);
        const data = (opts.asText ? await response.text() : await response.json()) as T;
        const entry = { data, fetchedAt: new Date().toISOString() };
        try { await mkdir(dir, { recursive: true }); await writeFile(file, JSON.stringify(entry)); } catch { /* cache is optional */ }
        return { ...entry, fromCache: false };
      } catch (error) { lastError = error; }
    }
    if (cached) { console.warn(`Using stale source cache for ${new URL(url).hostname}: ${String(lastError)}`); return { ...cached, fromCache: true, stale: true }; }
    throw lastError;
  })();
  inflight.set(key, work);
  try { return await work; } finally { inflight.delete(key); }
}
