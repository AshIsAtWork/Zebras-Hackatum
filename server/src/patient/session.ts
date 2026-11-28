// Interview session state: the conversation, first mentions of checklist items, and the frozen result.
import { randomUUID } from 'node:crypto';
import type { PatientTurn, TraineeScore } from '@zebra/shared';
import type { LoadedCase, Persona } from '../cases/schema.js';

export interface Entry { text: string; turn: PatientTurn }
/** First time a checklist item was conveyed: turn 0 is the opening. */
export interface Mention { turn: number; words: string }
export interface Interview {
  id: string;
  owner: string;
  patient: LoadedCase;
  /** who plays this case in this session */
  persona: Persona;
  opening?: PatientTurn;
  entries: Entry[];
  mentions: Map<string, Mention>;
  /** set synchronously when submission starts; no turn may be appended afterwards */
  frozen: boolean;
  result?: TraineeScore;
  submitting?: Promise<TraineeScore>;
  /** serialises turns so concurrent requests cannot interleave state updates */
  queue: Promise<unknown>;
}

export function createInterview(owner: string, patient: LoadedCase, persona: Persona = patient.personas[0]): Interview {
  return { id: randomUUID(), owner, patient, persona, entries: [], mentions: new Map(), frozen: false, queue: Promise.resolve() };
}

export class FrozenError extends Error { constructor() { super('Interview already submitted'); this.name = 'FrozenError'; } }
