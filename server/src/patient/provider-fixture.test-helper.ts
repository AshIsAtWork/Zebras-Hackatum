import type { PatientModel, PatientReply, RespondRequest } from './model.js';

export type Scripted = Partial<PatientReply> | ((req: RespondRequest) => Partial<PatientReply>);

/**
 * Fixture adapter for route plumbing only; runtime never imports this module. Replies are keyed by
 * the trainee's latest utterance; the opening (no trainee utterance yet) uses `opening`.
 */
export function fixturePatientModel(script: Record<string, Scripted> = {}, opening: Partial<PatientReply> = { reply: 'My nose has been blocked for months.', mentioned: ['pc_nose'] }) {
  const calls: RespondRequest[] = [];
  const model: PatientModel & { calls: RespondRequest[] } = {
    name: 'test-fixture',
    calls,
    async respond(req) {
      calls.push(structuredClone(req));
      const trainee = req.messages.filter(m => m.role === 'user').slice(1).at(-1)?.content;
      const entry = trainee === undefined ? opening : script[trainee];
      const out = typeof entry === 'function' ? entry(req) : entry ?? {};
      return { reply: out.reply ?? `(reply to ${trainee})`, emotion: out.emotion ?? req.emotions[0], mentioned: out.mentioned ?? [] };
    },
  };
  return model;
}
