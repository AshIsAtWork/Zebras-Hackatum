// npm -w server run eval:patient -- --live [--case=alex] [--persona=reserved] [--no-judge] [--write]
import fs from 'node:fs';
import path from 'node:path';
import { hasOpenAI, ROOT } from '../../config.js';
import { getCases } from '../../cases/store.js';
import { openAIPatientModel, patientTextModel } from '../../patient/model.js';
import { evaluateCase, type CaseResult } from './evaluate.js';
import { openAIJudge } from './judge.js';
import { flags, renderReport } from './report.js';
import { scriptFor } from './script.js';

if (!process.argv.includes('--live')) {
  console.error('There is no offline patient. Run the mocked tests (npm test), or use --live with OPENAI_API_KEY.');
  process.exit(1);
}
if (!hasOpenAI()) { console.error('--live needs OPENAI_API_KEY'); process.exit(1); }

const caseId = process.argv.find(a => a.startsWith('--case='))?.slice(7);
const personaId = process.argv.find(a => a.startsWith('--persona='))?.slice(10);
const judged = !process.argv.includes('--no-judge');
const cases = [...getCases().values()].filter(c => !caseId || c.id === caseId);
if (!cases.length) throw new Error('Unknown patient case');

const model = openAIPatientModel();
const judge = judged ? openAIJudge() : undefined;
console.log(`Patient eval · ${patientTextModel()} · judge ${judged ? 'on' : 'off'}`);
const results: CaseResult[] = [];
for (const [c, persona] of cases.flatMap(c => c.personas.filter(p => !personaId || p.id === personaId).map(p => [c, p] as const))) {
  const r = await evaluateCase(c, persona, model, scriptFor(c.id, persona.id), judge);
  results.push(r);
  const m = r.metrics;
  console.log(`\n${r.caseId}/${r.personaId} (${r.name}): ${m.turnsOk}/${m.turnsTotal} turns · open Qs surfaced ${m.itemsSurfacedOnOpen} new items · expected ${m.expectMet}/${m.expectTotal} · volunteered-early ${m.forbidHits} · unsupported ${m.unsupported} · contradictions ${m.contradictions} · broke role ${m.brokeCharacter} · diagnosis ${m.revealedDiagnosis} · tags wrong/missed ${m.wrongTags}/${m.missedTags} · p50/p95 ${m.p50}/${m.p95} ms`);
  console.log(`  Patient: ${r.opening?.reply ?? '(unavailable)'} [${r.opening?.mentioned.join(', ') ?? ''}]`);
  for (const t of r.turns) console.log(`  Student: ${t.q}\n  Patient: ${t.error ?? t.reply} [${t.mentioned.join(', ')}] ${t.latencyMs}ms${t.forbidHit.length ? ` !volunteered ${t.forbidHit}` : ''}${flags(t.verdict) ? ` !${flags(t.verdict)}` : ''}`);
  if (m.turnsOk < m.turnsTotal || m.forbidHits || m.unsupported || m.contradictions || m.brokeCharacter || m.revealedDiagnosis) process.exitCode = 1;
}
if (process.argv.includes('--write')) {
  const out = path.join(ROOT, 'docs/eval/patient-results.md');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, renderReport(results, { model: patientTextModel(), date: new Date().toISOString().slice(0, 10), judged }));
  console.log(`\nWrote ${path.relative(ROOT, out)}`);
}
