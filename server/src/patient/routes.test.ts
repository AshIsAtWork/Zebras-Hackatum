// Audio and TTS plumbing for the trainee interview (mocked speech + patient provider).
import Fastify from 'fastify';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { authRoutes } from '../auth/index.js';
import { getCase } from '../cases/store.js';
import { setPatientModel } from './model.js';
import { fixturePatientModel } from './provider-fixture.test-helper.js';
import { patientRoutes } from './routes.js';
import * as voice from './voice.js';

beforeEach(() => setPatientModel(fixturePatientModel({ 'What brings you in today?': { reply: 'Nose. Blocked for months.', mentioned: ['pc_nose'] } })));
afterEach(() => { setPatientModel(undefined); vi.restoreAllMocks(); });

async function setup() {
  const app = Fastify(); await app.register(authRoutes); await app.register(patientRoutes);
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'student.lee', password: 'zebra-trainee' } });
  const auth = { authorization: `Bearer ${login.json().token}` };
  const created = await app.inject({ method: 'POST', url: '/api/trainee/sessions', headers: auth, payload: { caseId: 'alex' } });
  return { app, auth, base: `/api/trainee/sessions/${created.json().sessionId}` };
}

it('protects audio, reports unavailability as text-only, and never retains audio bytes', async () => {
  const available = vi.spyOn(voice, 'voiceAvailable').mockReturnValue(false);
  const transcription = vi.spyOn(voice, 'transcribe');
  const { app, auth, base } = await setup();
  try {
    const headers = { ...auth, 'content-type': 'audio/webm' };
    const url = `${base}/audio`; const audio = Buffer.from('SYNTHETIC-RAW-AUDIO');
    expect((await app.inject({ method: 'POST', url, headers: { 'content-type': 'audio/webm' }, payload: audio })).statusCode).toBe(401);
    const unavailable = await app.inject({ method: 'POST', url, headers, payload: audio });
    expect(unavailable.statusCode).toBe(503); expect(unavailable.json().error).toMatch(/text/i); expect(transcription).not.toHaveBeenCalled();
    available.mockReturnValue(true); transcription.mockRejectedValueOnce(new Error('SECRET_PROVIDER_DETAIL'));
    const failed = await app.inject({ method: 'POST', url, headers, payload: audio });
    expect(failed.statusCode).toBe(502); expect(failed.body).not.toContain('SECRET_PROVIDER_DETAIL');
    transcription.mockResolvedValueOnce('What brings you in today?');
    const success = await app.inject({ method: 'POST', url, headers, payload: audio });
    expect(success.statusCode).toBe(200);
    expect(success.json()).toMatchObject({ transcript: 'What brings you in today?', turn: { reply: 'Nose. Blocked for months.', revealedFactIds: ['pc_nose'] } });
    expect(success.json().audioUrl).toBe(`${base}/tts/${success.json().turn.turnId}`);
    const transcript = await app.inject({ url: `${base}/transcript`, headers: auth });
    expect(transcript.body).not.toContain('SYNTHETIC-RAW-AUDIO');
  } finally { await app.close(); }
});

it('does not append a transcription that finishes after submission', async () => {
  vi.spyOn(voice, 'voiceAvailable').mockReturnValue(true);
  let finish!: (text: string) => void; let notify!: () => void;
  const started = new Promise<void>(resolve => { notify = resolve; });
  vi.spyOn(voice, 'transcribe').mockImplementation(() => { notify(); return new Promise<string>(resolve => { finish = resolve; }); });
  const { app, auth, base } = await setup();
  try {
    const pending = app.inject({ method: 'POST', url: `${base}/audio`, headers: { ...auth, 'content-type': 'audio/webm' }, payload: Buffer.from('synthetic') });
    await started;
    expect((await app.inject({ method: 'POST', url: `${base}/submit`, headers: auth, payload: { diagnosis: { name: 'GPA' }, testsOrdered: [] } })).statusCode).toBe(200);
    finish('What brings you in today?');
    expect((await pending).statusCode).toBe(409);
    expect((await app.inject({ url: `${base}/transcript`, headers: auth })).json().turns).toEqual([]);
  } finally { await app.close(); }
});

it('voices each turn with the persona voice and per-emotion delivery instructions', () => {
  const mia = getCase('alex')!.personas[1];
  const text = voice.deliveryInstructions(mia, 'frightened');
  expect(text).toContain(mia.voice.instructions);
  expect(text).toContain(mia.voice.emotionDelivery.frightened);
  expect(voice.deliveryInstructions(mia, 'unknown-emotion')).not.toContain('Right now');
});

it('serves the whole mp3 with Content-Length for a known turn only', async () => {
  vi.spyOn(voice, 'voiceAvailable').mockReturnValue(true);
  const speak = vi.spyOn(voice, 'speak').mockResolvedValue({ audio: Buffer.from('ID3-fake-mp3'), voice: 'ash', instructions: 'x' });
  const { app, auth, base } = await setup();
  try {
    const turnId = (await app.inject({ url: `${base}/transcript`, headers: auth })).json().opening.turnId;
    const audio = await app.inject({ url: `${base}/tts/${turnId}`, headers: auth });
    expect(audio.statusCode).toBe(200);
    expect(audio.headers['content-type']).toBe('audio/mpeg');
    expect(audio.headers['content-length']).toBe('12');
    expect(audio.body).toBe('ID3-fake-mp3');
    expect((await app.inject({ url: `${base}/tts/not-a-turn`, headers: auth })).statusCode).toBe(404);
    speak.mockRejectedValueOnce(new Error('SECRET'));
    const failed = await app.inject({ url: `${base}/tts/${turnId}`, headers: auth });
    expect(failed.statusCode).toBe(502); expect(failed.body).not.toContain('SECRET');
  } finally { await app.close(); }
});
