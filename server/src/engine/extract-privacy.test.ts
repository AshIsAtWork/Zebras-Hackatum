// Contract for doctor free-text extraction (synthetic demo data only):
//  - the caller opts in and a key is configured → the text IS sent to the provider, and every candidate label it
//    returns is grounded to a real local HPO id (model ids are never trusted);
//  - no opt-in or no key → local only; provider failure falls back to the local matcher.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { authRoutes } from '../auth/index.js';
import { engineRoutes } from './routes.js';

const provider = vi.hoisted(() => ({ call: vi.fn(), keyed: true }));
vi.mock('openai', () => ({
  default: class {
    responses = { create: provider.call };
  },
}));
vi.mock('../config.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../config.js')>();
  return { ...actual, config: { ...actual.config, openaiKey: 'demo-test-not-a-key' }, hasOpenAI: () => provider.keyed };
});

const phrase = (text: string, assertion: string, candidateLabels: string[], source: string | null = null) =>
  ({ text, assertion, severity: null, source, candidateLabels });

async function post(text: string, useOpenAI?: boolean) {
  const app = Fastify();
  try {
    await app.register(authRoutes);
    await app.register(engineRoutes);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'dr.weber', password: 'zebra-doctor' } });
    const res = await app.inject({
      method: 'POST', url: '/api/engine/extract', headers: { authorization: `Bearer ${login.json().token}` },
      payload: { text, useOpenAI },
    });
    expect(res.statusCode).toBe(200);
    return res.json() as { findings: { hpoId: string; assertion: string; source: string; originalText: string }[]; unmapped: string[] };
  } finally {
    await app.close();
  }
}

const by = (r: Awaited<ReturnType<typeof post>>, hpoId: string) => r.findings.find(f => f.hpoId === hpoId);

describe('doctor extraction with an OpenAI key', () => {
  beforeEach(() => { provider.keyed = true; provider.call.mockReset(); });

  it('does not send text without explicit opt-in even with a key', async () => {
    expect(by(await post('Epistaxis.'), 'HP:0000421')).toBeDefined();
    expect(provider.call).not.toHaveBeenCalled();
  });

  it('sends the text to the provider and grounds each phrase to a local HPO term', async () => {
    const text = 'Seit Wochen Nasenbluten. Denies fever, maybe a bit tired. PR3-ANCA positive. CT shows cavitating nodules. Feels like a ghost in the attic.';
    provider.call.mockResolvedValue({ output_text: JSON.stringify({ phrases: [
      phrase('Seit Wochen Nasenbluten', 'present', ['Epistaxis']),
      phrase('Denies fever', 'absent', ['Fever']),
      phrase('maybe a bit tired', 'uncertain', ['Fatigue']),
      // first candidate is not an HPO label; the second is
      phrase('PR3-ANCA positive', 'present', ['PR3-ANCA positivity', 'Cytoplasmic antineutrophil antibody positivity'], 'lab'),
      // no exact label: grounded by the second-pass label search
      phrase('CT shows cavitating nodules', 'present', ['Cavitating lung nodules'], 'imaging'),
      phrase('Feels like a ghost in the attic', 'present', ['Haunting sensation']),
      phrase('Invented rash not found in the note', 'present', ['Rash']),
    ] }) });

    const r = await post(text, true);

    expect(provider.call).toHaveBeenCalledTimes(1);
    expect(provider.call.mock.calls[0][0]).toMatchObject({ input: text, store: false });
    expect(r.findings.some(f => f.originalText.startsWith('Invented'))).toBe(false);
    expect(by(r, 'HP:0000421')).toMatchObject({ assertion: 'present', source: 'patient_reported' });
    expect(by(r, 'HP:0001945')).toMatchObject({ assertion: 'absent' });
    expect(by(r, 'HP:0012378')).toMatchObject({ assertion: 'uncertain' });
    expect(by(r, 'HP:0032230')).toMatchObject({ assertion: 'present', source: 'lab', originalText: 'PR3-ANCA positive' });
    expect(by(r, 'HP:0034015')).toMatchObject({ assertion: 'present', source: 'imaging' });
    expect(r.unmapped).toEqual(['Feels like a ghost in the attic']);
  });

  it('rejects hallucinated labels instead of inventing ids', async () => {
    provider.call.mockResolvedValue({ output_text: JSON.stringify({ phrases: [phrase('glows faintly', 'present', ['Bioluminescent skin', 'HP:9999999'])] }) });
    const r = await post('glows faintly', true);
    expect(r.findings).toEqual([]);
    expect(r.unmapped).toEqual(['glows faintly']);
  });

  it('falls back to the local matcher when the provider fails', async () => {
    provider.call.mockRejectedValue(new Error('provider down'));
    const r = await post('Epistaxis. No fever.', true);
    expect(provider.call).toHaveBeenCalledTimes(1);
    expect(by(r, 'HP:0000421')).toMatchObject({ assertion: 'present' });
    expect(by(r, 'HP:0001945')).toMatchObject({ assertion: 'absent' });
  });
});

describe('doctor extraction without a key', () => {
  beforeEach(() => { provider.keyed = false; provider.call.mockReset(); });
  afterEach(() => { provider.keyed = true; });

  it('stays local and never calls the provider', async () => {
    const r = await post('Epistaxis. Mock note: DEMO_NO_EXTERNAL_TRANSMISSION.', true);
    expect(by(r, 'HP:0000421')).toBeDefined();
    expect(provider.call).not.toHaveBeenCalled();
  });

  it('reads trailing negation cues locally', async () => {
    const r = await post('Saddle nose not seen. Epistaxis.');
    expect(by(r, 'HP:0011120')).toMatchObject({ assertion: 'absent' });
    expect(by(r, 'HP:0000421')).toMatchObject({ assertion: 'present' });
  });
});
