import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireRole } from '../auth/index.js';
import { getCase, getCases, getPersona, summarise } from '../cases/store.js';
import { answer, createInterview, FrozenError, history, openInterview, PatientUnavailableError, score, type Interview } from './interview.js';
import { record, snapshot } from './metrics.js';
import { patientModel } from './model.js';
import { communicationWithModel } from './communication.js';
import { z } from 'zod';
import { speak, transcribe, voiceAvailable } from './voice.js';

const sessions = new Map<string, Interview>();
// Called only after requireRole accepts the credential; match its bearer normalization.
const ownerHash = (req: FastifyRequest) => createHash('sha256').update((req.headers.authorization ?? '').replace(/^Bearer\s+/i, '')).digest('hex');
const idParams = z.object({ id: z.string() });
const ttsParams = z.object({ id: z.string(), turnId: z.string() });
const sessionBody = z.object({ caseId: z.string(), personaId: z.string().optional() });
const turnBody = z.object({ text: z.string().trim().min(1).max(10000) });
const submissionBody = z.object({ diagnosis: z.object({ name: z.string().trim().min(1).max(500), diseaseId: z.string().optional() }), differential: z.array(z.string().max(500)).max(5).optional(), testsOrdered: z.array(z.string().max(500)).max(100) });
const frozen = (reply: FastifyReply) => reply.code(409).send({ error: 'Interview already submitted' });
function handleTurnError(reply: FastifyReply, error: unknown) {
  if (error instanceof FrozenError) return frozen(reply);
  if (error instanceof PatientUnavailableError) return reply.code(503).send({ error: error.message });
  throw error;
}

export async function patientRoutes(app: FastifyInstance) {
  app.addContentTypeParser(['audio/webm', 'audio/wav', 'audio/mp4'], { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  app.addHook('preHandler', async (req, reply) => { if (req.url.startsWith('/api/trainee/')) await requireRole('trainee')(req, reply); });
  app.get('/api/trainee/cases', async () => [...getCases().values()].map(summarise));
  app.get('/api/trainee/metrics', async () => snapshot());
  app.post('/api/trainee/sessions', async (req, reply) => {
    const parsed = sessionBody.safeParse(req.body); if (!parsed.success) return reply.code(400).send({ error: 'caseId is required' });
    const patient = getCase(parsed.data.caseId); if (!patient) return reply.code(404).send({ error: 'case not found' });
    const persona = getPersona(patient, parsed.data.personaId); if (!persona) return reply.code(404).send({ error: 'persona not found' });
    const session = createInterview(ownerHash(req), patient, persona);
    try {
      const opening = await openInterview(session);
      sessions.set(session.id, session);
      return { sessionId: session.id, persona: { id: persona.id, name: persona.patient.name, voice: persona.voice.openaiVoice }, opening };
    } catch (e) { return handleTurnError(reply, e); }
  });
  function find(req: FastifyRequest) { const parsed = idParams.safeParse(req.params); const session = parsed.success ? sessions.get(parsed.data.id) : undefined; return session?.owner === ownerHash(req) ? session : undefined; }
  app.post('/api/trainee/sessions/:id/turn', async (req, reply) => {
    const session = find(req); if (!session) return reply.code(404).send({ error: 'session not found' });
    if (session.frozen) return frozen(reply);
    const body = turnBody.safeParse(req.body); if (!body.success) return reply.code(400).send({ error: 'text is required' });
    try { return await answer(session, body.data.text); } catch (e) { return handleTurnError(reply, e); }
  });
  app.get('/api/trainee/sessions/:id/history', async (req, reply) => { const session = find(req); return session ? history(session) : reply.code(404).send({ error: 'session not found' }); });
  app.get('/api/trainee/sessions/:id/transcript', async (req, reply) => { const session = find(req); return session ? { sessionId: session.id, opening: session.opening, turns: session.entries.map(e => ({ text: e.text, turn: e.turn })) } : reply.code(404).send({ error: 'session not found' }); });
  app.get('/api/trainee/sessions/:id/result', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    return find(req)?.result ?? reply.code(404).send({ error: 'result not found' });
  });
  app.post('/api/trainee/sessions/:id/submit', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const session = find(req); if (!session) return reply.code(404).send({ error: 'session not found' });
    if (session.result) return session.result;
    if (session.submitting) return session.submitting;
    const body = submissionBody.safeParse(req.body); if (!body.success) return reply.code(400).send({ error: 'invalid submission' });
    session.frozen = true; // synchronously: no later turn or transcription may be appended
    session.submitting = communicationWithModel(session, patientModel()).then(comm => (session.result = score(session, body.data, comm)));
    return session.submitting;
  });
  app.post('/api/trainee/sessions/:id/audio', async (req, reply) => {
    const session = find(req); if (!session) return reply.code(404).send({ error: 'session not found' });
    if (session.frozen) return frozen(reply);
    if (!voiceAvailable()) return reply.code(503).send({ error: 'Audio transcription is unavailable; please use text.' });
    if (!Buffer.isBuffer(req.body) || !req.body.length) return reply.code(400).send({ error: 'Audio is required' });
    const model = patientModel();
    if (!model) return handleTurnError(reply, new PatientUnavailableError());
    let transcript: string; const t0 = performance.now();
    try { transcript = (await transcribe(req.body, (req.headers['content-type'] ?? '').split(';')[0])).trim(); }
    catch { return reply.code(502).send({ error: 'Audio transcription failed; please try again or use text.' }); }
    const sttMs = performance.now() - t0; record('stt', Math.round(sttMs));
    if (!transcript) return reply.code(422).send({ error: 'No speech detected; please try again or use text.' });
    if (transcript.length > 10000) return reply.code(422).send({ error: 'Recording is too long; please ask a shorter question.' });
    if (session.frozen) return frozen(reply);
    try { const turn = await answer(session, transcript, { model, sttMs }); return { transcript, turn, audioUrl: `/api/trainee/sessions/${session.id}/tts/${turn.turnId}` }; }
    catch (e) { return handleTurnError(reply, e); }
  });
  app.get('/api/trainee/sessions/:id/tts/:turnId', async (req, reply) => {
    const session = find(req); if (!session) return reply.code(404).send({ error: 'session not found' });
    const params = ttsParams.safeParse(req.params); if (!params.success || (session.opening?.turnId !== params.data.turnId && !session.entries.some(e => e.turn.turnId === params.data.turnId))) return reply.code(404).send({ error: 'turn not found' });
    if (!voiceAvailable()) return reply.code(503).send({ error: 'Audio playback is unavailable; please use text.' });
    const t0 = performance.now();
    try {
      const speech = await speak(session, params.data.turnId);
      if (!speech) return reply.code(404).send({ error: 'turn not found' });
      record('tts', Math.round(performance.now() - t0));
      return reply.type('audio/mpeg').header('cache-control', 'no-store').header('content-length', speech.audio.length).send(speech.audio);
    } catch { return reply.code(502).send({ error: 'Audio playback failed; please use text.' }); }
  });
}
