// Trainee score: checklist items the patient conveyed (with turn refs), tests vs ideal/unnecessary,
// diagnosis match incl. synonyms, and communication feedback.
import type { TraineeScore, TraineeSubmission } from '@zebra/shared';
import { communicationRules } from './communication.js';
import type { Interview } from './session.js';

const matchesAny = (text: string, patterns: string[]) => patterns.some(p => new RegExp(p, 'i').test(text));

export function score(session: Interview, submission: TraineeSubmission, communication = communicationRules(session)): TraineeScore {
  const c = session.patient;
  const answer = `${submission.diagnosis.name} ${submission.diagnosis.diseaseId ?? ''}`;
  const correct = !matchesAny(answer, c.diagnosis.exclude) && matchesAny(answer, c.diagnosis.synonyms);
  const ranked = submission.differential?.map(item => item.trim()).filter(Boolean) ?? [];
  const correctRank = ranked.findIndex(item => !matchesAny(item, c.diagnosis.exclude) && matchesAny(item, c.diagnosis.synonyms)) + 1;
  const factsElicited = c.checklist.map(item => {
    const m = session.mentions.get(item.id);
    return { factId: item.id, label: item.label, elicited: !!m, critical: item.critical || item.redFlag, ...(m ? { turn: m.turn } : {}) };
  });
  const ordered = (t: { patterns: string[] }) => submission.testsOrdered.some(s => matchesAny(s, t.patterns));
  const testsFeedback: TraineeScore['testsFeedback'] = submission.testsOrdered.map(test => ({ test, verdict: c.idealTests.some(t => matchesAny(test, t.patterns)) ? 'good' : 'unnecessary' }));
  const essential = c.idealTests.filter(t => t.essential);
  for (const t of essential.filter(t => !ordered(t))) testsFeedback.push({ test: t.name, verdict: 'missed' });

  const critical = factsElicited.filter(f => f.critical);
  const factsScore = critical.length ? critical.filter(f => f.elicited).length / critical.length : 0;
  const testScore = essential.length ? essential.filter(ordered).length / essential.length : 0;
  const total = Math.round((correct ? 40 : 0) + 35 * factsScore + 25 * testScore);

  // Red flags first: the misses that matter most clinically.
  const missed = c.checklist.filter(i => (i.critical || i.redFlag) && !session.mentions.has(i.id)).sort((a, b) => Number(b.redFlag) - Number(a.redFlag));
  const askHints = missed.slice(0, 3).map(i => `${i.redFlag ? 'Red flag missed: ' : 'Ask about '}${i.label.toLowerCase()}${i.askHint ? ` — e.g. "${i.askHint}"` : '.'}`);
  const weakest = communication.filter(x => !x.criterion.includes('AI examiner')).sort((a, b) => a.score - b.score)[0];
  return {
    total, diagnosisCorrect: correct, correctDiagnosis: c.diagnosis.name, factsElicited, testsFeedback, communication,
    summary: 'Feedback reflects the synthetic case and is intended for practice, not clinical assessment.',
    improvements: [
      ...(ranked.length ? [correctRank
        ? `You ranked the case diagnosis #${correctRank} before seeing the suggestions.`
        : 'The case diagnosis was not in your committed differential.'] : []),
      ...askHints,
      ...essential.filter(t => !ordered(t)).slice(0, 2).map(t => `Consider ${t.name}${t.why ? `: ${t.why}` : '.'}`),
      ...(weakest && weakest.score < 3 ? [`Communication: ${weakest.note}`] : []),
    ],
  };
}
