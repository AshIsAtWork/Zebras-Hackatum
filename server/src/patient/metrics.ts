// In-memory latency samples per pipeline stage (bounded). Exposed via GET /api/trainee/metrics.
const MAX = 500;
const samples = new Map<string, number[]>();
const counters = new Map<string, number>();

export function record(stage: string, ms: number) {
  const xs = samples.get(stage) ?? [];
  xs.push(ms); if (xs.length > MAX) xs.shift();
  samples.set(stage, xs);
}
export function count(name: string, by = 1) { counters.set(name, (counters.get(name) ?? 0) + by); }

export function percentile(xs: number[], p: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}
export function snapshot() {
  const stages = Object.fromEntries([...samples.entries()].map(([k, xs]) => [k, { n: xs.length, p50: percentile(xs, 50), p95: percentile(xs, 95), max: Math.max(...xs) }]));
  return { stages, counters: Object.fromEntries(counters) };
}
export function resetMetrics() { samples.clear(); counters.clear(); }
