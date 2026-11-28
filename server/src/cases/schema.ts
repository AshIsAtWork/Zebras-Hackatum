// Trainee case file: one self-contained JSON per case (data/cases/*.json).
// A case is ONE clinical picture (brief + checklist + diagnosis) played by two or more personas:
// different people with the same disease, each with their own identity, personality, way of
// speaking, sharing style and voice. Everything is prose, like a standardized-patient (SP) brief.
// The checklist exists only for scoring and history extraction; it never gates what is said.
import { z } from 'zod';

export const ChecklistCategory = z.enum(['presenting', 'hpi', 'ros', 'pmh', 'meds', 'allergies', 'family', 'social', 'ice']);

export const ChecklistItem = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  /** clinical label shown in feedback and history; persona-neutral */
  label: z.string(),
  category: ChecklistCategory,
  /** counts toward the facts score */
  critical: z.boolean().default(false),
  redFlag: z.boolean().default(false),
  hpoId: z.string().regex(/^HP:\d{7}$/).optional(),
  /** pertinent negative: recorded as an 'absent' finding */
  negative: z.boolean().default(false),
  /** example question used in improvement hints */
  askHint: z.string().optional(),
  teaching: z.string().optional(),
});
export type ChecklistItem = z.infer<typeof ChecklistItem>;

/** The clinical truth every persona of this case shares, written in lay terms. */
export const ClinicalBrief = z.object({
  /** why the patient came today */
  reasonForVisit: z.string(),
  /** one paragraph per symptom: onset, character, course, what the patient makes of it */
  symptoms: z.array(z.string()).min(1),
  /** symptoms the patient does NOT have (answer "no" if asked) */
  doesNotHave: z.string(),
  pastHistory: z.string(),
  medications: z.string(),
  allergies: z.string(),
  familyHistory: z.string(),
  /** what the patient cannot know: results, imaging, the diagnosis */
  doesNotKnow: z.string(),
});
export type ClinicalBrief = z.infer<typeof ClinicalBrief>;

export const Persona = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  /** short functional label for the persona picker, e.g. "Reserved, downplays symptoms" */
  style: z.string(),
  patient: z.object({ name: z.string(), age: z.number().int(), sex: z.enum(['male', 'female']), occupation: z.string() }),
  lifeStory: z.string(),
  personality: z.string(),
  speechStyle: z.string(),
  /** how this person shares information, in SP-brief prose (what they volunteer, forget, hold back) */
  howTheyShare: z.string(),
  /** this person's own colour on the shared symptoms (who noticed what, how it affects their life) */
  personalDetails: z.string().default(''),
  socialHistory: z.string(),
  ideas: z.string(),
  concerns: z.string(),
  expectations: z.string(),
  /** history context for the diagnostic workspace */
  reportingStyle: z.enum(['downplays', 'amplifies', 'neutral']),
  /** emotion labels this persona can show; the first is the baseline */
  emotions: z.array(z.string()).min(1),
  voice: z.object({
    /** OpenAI TTS voice */
    openaiVoice: z.string(),
    /** base TTS speaking instructions */
    instructions: z.string(),
    /** per-emotion TTS delivery, appended to the base instructions */
    emotionDelivery: z.record(z.string(), z.string()),
  }),
});
export type Persona = z.infer<typeof Persona>;

export const TestSpec = z.object({
  name: z.string(),
  /** case-insensitive regexes matched against what the trainee ordered */
  patterns: z.array(z.string()).min(1),
  why: z.string().optional(),
  essential: z.boolean().default(false),
});

export const CaseFile = z.object({
  id: z.string(),
  /** plain presenting problem, e.g. "Nasal congestion, 4 months"; no diagnosis */
  title: z.string(),
  difficulty: z.enum(['easy', 'medium', 'hard']),
  brief: ClinicalBrief,
  /** first persona is the default */
  personas: z.array(Persona).min(1),
  checklist: z.array(ChecklistItem).min(1),
  diagnosis: z.object({
    name: z.string(),
    orphaId: z.string().optional(),
    /** case-insensitive regexes that count as the correct diagnosis */
    synonyms: z.array(z.string()).min(1),
    /** regexes that make an otherwise matching answer wrong (e.g. EGPA vs GPA) */
    exclude: z.array(z.string()).default([]),
  }),
  idealTests: z.array(TestSpec),
  unnecessaryTests: z.array(TestSpec.omit({ essential: true })).default([]),
  teachingPoints: z.array(z.string()),
});
export type CaseFile = z.infer<typeof CaseFile>;

export interface LoadedCase extends CaseFile {
  itemById: Map<string, ChecklistItem>;
}

/** Parse and cross-check one case; throws with every problem listed. */
export function parseCase(raw: unknown, source = 'case'): LoadedCase {
  const file = CaseFile.parse(raw);
  const problems: string[] = [];
  const dupes = (xs: string[], what: string) => xs.forEach((x, i) => { if (xs.indexOf(x) !== i) problems.push(`duplicate ${what} ${x}`); });
  dupes(file.checklist.map(i => i.id), 'checklist id');
  dupes(file.personas.map(p => p.id), 'persona id');
  for (const p of file.personas) {
    dupes(p.emotions, `emotion in ${p.id}`);
    for (const e of Object.keys(p.voice.emotionDelivery)) if (!p.emotions.includes(e)) problems.push(`persona ${p.id}: delivery for unknown emotion ${e}`);
  }
  const patterns = [...file.diagnosis.synonyms, ...file.diagnosis.exclude, ...file.idealTests.flatMap(t => t.patterns), ...file.unnecessaryTests.flatMap(t => t.patterns)];
  for (const p of patterns) { try { new RegExp(p, 'i'); } catch { problems.push(`bad regex ${p}`); } }
  if (problems.length) throw new Error(`Invalid ${source} (${file.id}):\n${problems.join('\n')}`);
  return { ...file, itemById: new Map(file.checklist.map(i => [i.id, i])) };
}
