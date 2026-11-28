// Loads and validates trainee cases from data/cases/*.json only. Never touches doctor/real data.
import fs from 'node:fs';
import path from 'node:path';
import type { TraineeCaseSummary } from '@zebra/shared';
import { DATA_DIR } from '../config.js';
import { parseCase, type LoadedCase, type Persona } from './schema.js';

export const CASES_DIR = path.join(DATA_DIR, 'cases');

export function loadAllCases(dir = CASES_DIR): Map<string, LoadedCase> {
  const out = new Map<string, LoadedCase>();
  for (const name of fs.readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
    const c = parseCase(JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')), name);
    if (out.has(c.id)) throw new Error(`duplicate case id ${c.id}`);
    out.set(c.id, c);
  }
  return out;
}

let cache: Map<string, LoadedCase> | null = null;
export function getCases(): Map<string, LoadedCase> {
  if (!cache) cache = loadAllCases();
  return cache;
}
export function getCase(id: string): LoadedCase | undefined {
  return getCases().get(id);
}
/** Persona by id, or the case's default (first) persona when no id is given. */
export function getPersona(c: LoadedCase, personaId?: string): Persona | undefined {
  return personaId === undefined ? c.personas[0] : c.personas.find(p => p.id === personaId);
}

const ageSex = (p: Persona) => `${p.patient.age} ${p.patient.sex === 'male' ? 'M' : 'F'}`;
export interface PersonaSummary { id: string; name: string; blurb: string }
export type CaseSummary = TraineeCaseSummary & { personas: PersonaSummary[] };

/** Listing fields only: never the brief, checklist or diagnosis. Plain, functional wording. */
export function summarise(c: LoadedCase): CaseSummary {
  const first = c.personas[0];
  return {
    id: c.id, title: c.title, personaId: first.id, personaName: first.patient.name, difficulty: c.difficulty,
    blurb: `${ageSex(first)} · ${c.title.charAt(0).toLowerCase()}${c.title.slice(1)}`,
    personas: c.personas.map(p => ({ id: p.id, name: p.patient.name, blurb: `${ageSex(p)} · ${p.patient.occupation} · ${p.style}` })),
  };
}
