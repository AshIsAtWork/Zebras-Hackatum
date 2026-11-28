// Patient eval core: runs the scripted interviewer against one case through the real turn engine
// and measures what open questions surface, persona-consistent withholding, judge findings and latency.
import type { LoadedCase, Persona } from '../../cases/schema.js';
import { answer, createInterview, openInterview, PatientUnavailableError } from '../../patient/interview.js';
import { percentile } from '../../patient/metrics.js';
import type { PatientModel } from '../../patient/model.js';
import type { Judge, Verdict } from './judge.js';
import type { ScriptTurn } from './script.js';

export interface TurnResult extends ScriptTurn {
  reply: string; emotion: string; mentioned: string[]; newItems: string[]; latencyMs: number;
  expectMet?: boolean; forbidHit: string[]; verdict?: Verdict; error?: string;
}
export interface CaseResult {
  caseId: string; personaId: string; name: string; opening?: { reply: string; mentioned: string[]; latencyMs: number; verdict?: Verdict };
  turns: TurnResult[];
  metrics: {
    turnsOk: number; turnsTotal: number;
    openQuestions: number; itemsSurfacedOnOpen: number; openQuestionsSurfacingNew: number;
    expectMet: number; expectTotal: number; forbidHits: number;
    unsupported: number; contradictions: number; brokeCharacter: number; revealedDiagnosis: number;
    wrongTags: number; missedTags: number; tagged: number;
    p50: number; p95: number; itemsCovered: number; checklistSize: number;
  };
}

export async function evaluateCase(patient: LoadedCase, persona: Persona, model: PatientModel, script: ScriptTurn[], judge?: Judge): Promise<CaseResult> {
  const session = createInterview('eval', patient, persona);
  const transcript: { speaker: 'clinician' | 'patient'; text: string }[] = [];
  const audit = async (reply: string, mentioned: string[]) => {
    if (!judge) return undefined;
    try { return await judge({ patient, persona, history: [...transcript], reply, mentioned }); } catch { return undefined; }
  };
  let opening: CaseResult['opening'];
  try {
    const t = await openInterview(session, { model });
    opening = { reply: t.reply, mentioned: t.revealedFactIds, latencyMs: t.latencyMs, verdict: await audit(t.reply, t.revealedFactIds) };
    transcript.push({ speaker: 'patient', text: t.reply });
  } catch (e) {
    if (!(e instanceof PatientUnavailableError)) throw e;
  }
  const turns: TurnResult[] = [];
  for (const step of opening ? script : []) {
    const seen = new Set(session.mentions.keys());
    try {
      const t = await answer(session, step.q, { model });
      transcript.push({ speaker: 'clinician', text: step.q }); // the judge must see the question being answered
      const verdict = await audit(t.reply, t.revealedFactIds);
      transcript.push({ speaker: 'patient', text: t.reply });
      turns.push({
        ...step, reply: t.reply, emotion: t.emotion, mentioned: t.revealedFactIds, latencyMs: t.latencyMs, verdict,
        newItems: t.revealedFactIds.filter(id => !seen.has(id)),
        expectMet: step.expect ? step.expect.some(id => t.revealedFactIds.includes(id)) : undefined,
        forbidHit: (step.forbid ?? []).filter(id => t.revealedFactIds.includes(id)),
      });
    } catch (e) {
      if (!(e instanceof PatientUnavailableError)) throw e;
      turns.push({ ...step, reply: '', emotion: '', mentioned: [], newItems: [], latencyMs: 0, forbidHit: [], error: 'unavailable' });
    }
  }
  const ok = turns.filter(t => !t.error);
  const open = ok.filter(t => t.kind === 'open' && !t.expect?.includes('pc_nose') && !t.expect?.includes('pc_breathing'));
  const verdicts = [opening?.verdict, ...ok.map(t => t.verdict)].filter((v): v is Verdict => !!v);
  const sum = (f: (v: Verdict) => number) => verdicts.reduce((n, v) => n + f(v), 0);
  const lat = ok.map(t => t.latencyMs);
  return {
    caseId: patient.id, personaId: persona.id, name: persona.patient.name, opening, turns,
    metrics: {
      turnsOk: ok.length, turnsTotal: script.length,
      openQuestions: open.length, itemsSurfacedOnOpen: open.reduce((n, t) => n + t.newItems.length, 0), openQuestionsSurfacingNew: open.filter(t => t.newItems.length).length,
      expectMet: ok.filter(t => t.expectMet).length, expectTotal: ok.filter(t => t.expect).length,
      forbidHits: ok.reduce((n, t) => n + t.forbidHit.length, 0),
      unsupported: sum(v => v.unsupported.length), contradictions: sum(v => v.contradictions.length),
      brokeCharacter: sum(v => Number(v.brokeCharacter)), revealedDiagnosis: sum(v => Number(v.revealedDiagnosis)),
      wrongTags: sum(v => v.wrongTags.length), missedTags: sum(v => v.missedTags.length),
      tagged: [opening?.mentioned.length ?? 0, ...ok.map(t => t.mentioned.length)].reduce((a, b) => a + b, 0),
      p50: percentile(lat, 50), p95: percentile(lat, 95),
      itemsCovered: session.mentions.size, checklistSize: patient.checklist.length,
    },
  };
}
