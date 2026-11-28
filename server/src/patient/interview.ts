// Turn engine: one provider call per patient turn; state changes only after a valid reply.
import { randomUUID } from 'node:crypto';
import type { ExtractedHistory, PatientTurn } from '@zebra/shared';
import { respondRequest } from './actor.js';
import { count, record } from './metrics.js';
import { patientModel, type PatientModel, type PatientReply } from './model.js';
import { FrozenError, type Interview } from './session.js';

export { createInterview, FrozenError, type Interview } from './session.js';
export { score } from './scoring.js';

export class PatientUnavailableError extends Error {
  constructor() { super('AI patient service is unavailable. Please try again.'); }
}

export interface AnswerOptions { model?: PatientModel | null; sttMs?: number }
const MAX_REPLY = 4000;

/** The patient speaks first; the opener is not part of the trainee's turn numbering. */
export async function openInterview(session: Interview, options: AnswerOptions = {}): Promise<PatientTurn> {
  if (session.opening) return session.opening;
  session.opening = await runTurn(session, undefined, options);
  return session.opening;
}

/** Serialize trainee turns, including failed ones. Failures do not change patient state. */
export function answer(session: Interview, text: string, options: AnswerOptions = {}): Promise<PatientTurn> {
  const run = session.queue.then(() => runTurn(session, text, options));
  session.queue = run.catch(() => undefined);
  return run;
}

async function runTurn(session: Interview, text: string | undefined, options: AnswerOptions): Promise<PatientTurn> {
  if (session.frozen) throw new FrozenError();
  const model = options.model === undefined ? patientModel() : options.model;
  if (!model) throw new PatientUnavailableError();
  const started = performance.now();
  const req = respondRequest(session, text);
  let out: PatientReply;
  try {
    out = await model.respond(req);
  } catch {
    count('provider_error');
    throw new PatientUnavailableError();
  }
  if (session.frozen) throw new FrozenError();
  // Hygiene only: drop stray tokens in other scripts (an occasional sampling glitch), never content.
  const reply = typeof out?.reply === 'string' ? out.reply.replace(/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]+\s?/gu, '').replace(/\s{2,}/g, ' ').trim() : '';
  if (!reply || reply.length > MAX_REPLY) { count('invalid_reply'); throw new PatientUnavailableError(); }
  const emotion = req.emotions.includes(out.emotion) ? out.emotion : req.emotions[0];
  const valid = session.patient.itemById;
  const mentioned = [...new Set(Array.isArray(out.mentioned) ? out.mentioned : [])].filter(id => typeof id === 'string' && valid.has(id));

  const turnNo = text === undefined ? 0 : session.entries.length + 1;
  for (const id of mentioned) if (!session.mentions.has(id)) session.mentions.set(id, { turn: turnNo, words: reply });
  const totalMs = performance.now() - started;
  record('turn_total', Math.round(totalMs)); count('reply_llm');
  const turn: PatientTurn = { turnId: randomUUID(), reply, emotion, revealedFactIds: mentioned, latencyMs: Math.round(totalMs + (options.sttMs ?? 0)) };
  if (text !== undefined) session.entries.push({ text, turn });
  return turn;
}

export function history(session: Interview): ExtractedHistory {
  const c = session.patient;
  const facts = c.checklist.flatMap(item => {
    const m = session.mentions.get(item.id);
    return m ? [{ factId: item.id, category: item.category, label: item.label, patientWords: m.words, ...(item.hpoId ? { hpoId: item.hpoId } : {}), turn: m.turn }] : [];
  }).sort((a, b) => a.turn - b.turn);
  return {
    sessionId: session.id, facts,
    findings: facts.flatMap(f => f.hpoId ? [{
      id: f.factId, hpoId: f.hpoId, label: f.label, assertion: c.itemById.get(f.factId)!.negative ? 'absent' as const : 'present' as const,
      source: 'patient_reported' as const, reliability: 0.6, originalText: f.patientWords,
    }] : []),
    context: { ageYears: session.persona.patient.age, sex: session.persona.patient.sex, reportingStyle: session.persona.reportingStyle },
  };
}
