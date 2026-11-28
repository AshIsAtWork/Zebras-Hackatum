// Calgary–Cambridge-inspired communication feedback on the TRAINEE's questions. Never affects what
// the patient says. Rule checks always run and cite turns; an optional LLM examiner adds one note.
import type { TraineeScore } from '@zebra/shared';
import type { PatientModel } from './model.js';
import type { Interview } from './session.js';

type Comm = TraineeScore['communication'][number];

const EMPATHY = /(that|it) (sounds|must (be|have been)) (hard|difficult|tough|worrying|scary|frightening|frustrating|awful|exhausting|a lot)|i'?m (so |really )?sorry (to hear|you|that)|i (can )?(understand|imagine|see) (that|why|how)|that'?s (understandable|really hard)|take your time|no rush|(it'?s|that'?s) (okay|ok|alright|fine|normal) to (feel|be|worry)|thank(s| you) for (telling|sharing|being)|you'?re (doing|did) (well|great|the right thing)/i;
// Clinical vocabulary a lay patient would not understand.
const JARGON = /\b(ha?emoptysis|epistaxis|dyspno?ea|arthralgia|myalgia|proteinuria|ha?ematuria|rhinorrho?ea|otitis|anca|vasculitis|granulomat\w*|glomerulo\w*|nephritis|antihypertensive|sputum|productive cough|pyrexia|febrile|malaise|diaphoresis|orthopno?ea|paroxysmal|paraesthesia|paresthesia|sensorineural|polyangiitis|creatinine|egfr|urinalysis|nsaids?|analgesi\w*|erythema|purulent|bronchospasm|nocturnal)\b/gi;
const GREETING = /^\s*(hi|hello|hey|good (morning|afternoon|evening)|nice to meet you|my name is|i'?m (dr|doctor)\b)/i;
const OPEN = /^\s*(so,?\s*)?(what|how|why|tell me|describe|can you (tell|describe|walk)|could you (tell|describe)|talk me through|in your own words|walk me through)/i;
const CLOSED = /^\s*(so,?\s*)?(do|does|did|have|has|had|is|are|was|were|any|can|could|will|would|should)\b/i;
const SUMMARY = /(let me (just )?(summari[sz]e|recap|check i'?ve got)|to summari[sz]e|so,? (just )?to (recap|summari[sz]e)|if i'?ve understood|so what i'?m hearing|let me make sure i understand)/i;
const ANYTHING_ELSE = /(anything else|something else|any other|is there more|anything (we|i) (haven'?t|missed))/i;
const RUSHED = /\b(quickly|hurry|just (answer|tell me)|yes or no|briefly)\b/i;

const turnsText = (turns: number[], max = 4) => turns.length ? ` (turn${turns.length > 1 ? 's' : ''} ${turns.slice(0, max).join(', ')}${turns.length > max ? '…' : ''})` : '';
const clamp = (n: number) => Math.max(0, Math.min(5, Math.round(n)));

/** Rule-based checks. Scores 0–5; every note cites the turns it is based on. */
export function communicationRules(session: Interview): Comm[] {
  const e = session.entries.map((x, i) => ({ text: x.text, n: i + 1 }));
  if (!e.length) return [{ criterion: 'Conversation', score: 0, note: 'No questions were asked.' }];
  const where = (re: RegExp) => e.filter(x => { re.lastIndex = 0; return re.test(x.text); }).map(x => x.n);
  const open = where(OPEN);
  const closed = e.filter(x => !OPEN.test(x.text) && CLOSED.test(x.text)).map(x => x.n);
  const ratio = open.length / Math.max(1, open.length + closed.length);
  const firstOpen = open.some(n => n <= 3);
  const greeted = where(GREETING).some(n => n <= 2);
  const empathy = where(EMPATHY);
  const summaries = where(SUMMARY);
  const anythingElse = where(ANYTHING_ELSE);
  const rushed = e.filter(x => (x.text.match(/\?/g) ?? []).length >= 3 || RUSHED.test(x.text)).map(x => x.n);
  const jargonTurns = e.filter(x => x.text.match(JARGON)).map(x => x.n);
  const jargonTerms = [...new Set(e.flatMap(x => (x.text.match(JARGON) ?? []).map(t => t.toLowerCase())))];
  // ICE turns: the patient conveyed an ideas/concerns/expectations item in reply to that question.
  const ice = [...session.mentions].filter(([id, m]) => session.patient.itemById.get(id)?.category === 'ice' && m.turn > 0).map(([, m]) => m.turn).sort((a, b) => a - b);
  return [
    { criterion: 'Initiating the session', score: clamp((greeted ? 2 : 0) + (firstOpen ? 3 : 0)),
      note: `${greeted ? 'You greeted the patient' : 'Start by greeting the patient and introducing yourself'}; ${firstOpen ? 'you opened with an open question' : 'open with an open question such as "What brings you in today?"'}${turnsText(e.slice(0, 2).map(x => x.n))}.` },
    { criterion: 'Open vs closed questions', score: clamp(ratio * 8),
      note: `${open.length} open and ${closed.length} closed questions (${Math.round(ratio * 100)}% open). ${ratio < 0.3 ? 'Use more open questions before narrowing down' : 'Good funnelling from open to closed'}${turnsText(open)}.` },
    { criterion: 'Empathy and rapport', score: clamp(empathy.length * 2 - (rushed.length ? 1 : 0)),
      note: empathy.length ? `You acknowledged the patient's feelings${turnsText(empathy)}${rushed.length ? `, but rushed them${turnsText(rushed)}` : ''}.` : `No empathic statements found. Acknowledge worry, e.g. "That sounds hard."${rushed.length ? ` Several questions at once${turnsText(rushed)} can make a patient clam up.` : ''}` },
    { criterion: "Patient's ideas, concerns and expectations", score: clamp(new Set(ice).size * 2),
      note: ice.length ? `You explored the patient's perspective${turnsText([...new Set(ice)])}.` : 'Ask what the patient thinks is going on, what worries them, and what they hope for.' },
    { criterion: 'Plain language', score: clamp(5 - jargonTurns.length * 1.5),
      note: jargonTerms.length ? `Medical terms the patient may not understand: ${jargonTerms.join(', ')}${turnsText(jargonTurns)}. Rephrase in everyday words.` : 'No medical jargon detected.' },
    { criterion: 'Summarising', score: summaries.length ? 5 : 0,
      note: summaries.length ? `You summarised back to the patient${turnsText(summaries)}.` : 'Summarise what you heard ("Let me check I have understood...") so the patient can correct you.' },
    { criterion: 'Screening: "anything else?"', score: anythingElse.length ? 5 : 0,
      note: anythingElse.length ? `You checked for anything else${turnsText(anythingElse)}.` : 'Ask "Is there anything else?" so the patient can raise what you have not asked about.' },
  ];
}

const EXAMINER = 'Overall rapport and active listening';
/** Optional LLM examiner: keeps only items whose cited turns exist. Falls back to rules silently. */
export async function communicationWithModel(session: Interview, model: PatientModel | null): Promise<Comm[]> {
  const rules = communicationRules(session);
  if (!model?.rubric || !session.entries.length) return rules;
  const transcript = session.entries.map((x, i) => ({ turn: i + 1, student: x.text, patient: x.turn.reply }));
  const turns = new Set(transcript.map(t => t.turn));
  try {
    const items = await model.rubric({ criteria: [EXAMINER], transcript });
    const valid = items.filter(i => i.criterion === EXAMINER && Array.isArray(i.turns) && i.turns.every(t => turns.has(t)) && typeof i.note === 'string' && i.note.length < 400).slice(0, 1);
    return [...rules, ...valid.map(i => ({ criterion: `${i.criterion} (AI examiner)`, score: clamp(i.score), note: `${i.note}${turnsText(i.turns)}` }))];
  } catch { return rules; }
}
