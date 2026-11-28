// Standardized-patient actor engine, exercised through the HTTP routes with a mocked provider.
import Fastify from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import { authRoutes } from '../auth/index.js';
import { setPatientModel, type PatientModel } from './model.js';
import { fixturePatientModel } from './provider-fixture.test-helper.js';
import { patientRoutes } from './routes.js';

afterEach(() => { setPatientModel(undefined); vi.restoreAllMocks(); });

async function withApp(fn: (app: ReturnType<typeof Fastify>, login: () => Promise<{ authorization: string }>) => Promise<void>) {
  const app = Fastify();
  await app.register(authRoutes); await app.register(patientRoutes);
  const login = async () => ({ authorization: `Bearer ${(await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'student.lee', password: 'zebra-trainee' } })).json().token}` });
  try { await fn(app, login); } finally { await app.close(); }
}
async function start(app: ReturnType<typeof Fastify>, headers: { authorization: string }, caseId = 'alex') {
  const created = await app.inject({ method: 'POST', url: '/api/trainee/sessions', headers, payload: { caseId } });
  expect(created.statusCode).toBe(200);
  const base = `/api/trainee/sessions/${created.json().sessionId}`;
  return {
    created: created.json(), base,
    ask: (text: string) => app.inject({ method: 'POST', url: `${base}/turn`, headers, payload: { text } }),
    get: async (what: string) => (await app.inject({ url: `${base}/${what}`, headers })).json(),
    submit: (payload: unknown) => app.inject({ method: 'POST', url: `${base}/submit`, headers, payload }),
  };
}

it('opens with the patient speaking first from the whole brief, in a real chat format', async () => {
  const model = fixturePatientModel();
  setPatientModel(model);
  await withApp(async (app, login) => {
    const s = await start(app, await login());
    expect(s.created.persona).toEqual({ id: 'reserved', name: 'Frank Becker', voice: 'ash' });
    expect(s.created.opening).toMatchObject({ reply: 'My nose has been blocked for months.', revealedFactIds: ['pc_nose'], emotion: 'guarded' });
    expect(model.calls).toHaveLength(1);
    const { system, messages, emotions, items } = model.calls[0];
    // The actor receives the whole brief, including what it should only share when asked.
    expect(system).toMatch(/streaks of blood/i);
    expect(system).toMatch(/amlodipine/i);
    expect(system).toMatch(/blood-pressure tablet \(he forgets it\)/i);
    expect(system).not.toMatch(/granulomatosis|polyangiitis|\bGPA\b/i);
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe('user');
    expect(emotions[0]).toBe('guarded');
    expect(items.map(i => i.id)).toContain('resp_hemoptysis');
    expect((await s.get('transcript'))).toMatchObject({ opening: s.created.opening, turns: [] });
  });
});

it('sends the full prior conversation on every turn and returns natural replies to open questions', async () => {
  const model = fixturePatientModel({
    'Any other symptoms?': { reply: 'Ear feels full. And I am knackered.', mentioned: ['ent_hearing', 'const_fatigue'] },
    'Tell me more about the ear.': { reply: 'Left one. Six weeks. Telly up loud, Petra says.', mentioned: ['ent_hearing'] },
  });
  setPatientModel(model);
  await withApp(async (app, login) => {
    const s = await start(app, await login());
    const other = (await s.ask('Any other symptoms?')).json();
    expect(other.revealedFactIds).toEqual(['ent_hearing', 'const_fatigue']);
    await s.ask('Tell me more about the ear.');
    const last = model.calls.at(-1)!.messages;
    expect(last.map(m => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user']);
    expect(last.slice(1).map(m => m.content)).toEqual([
      'My nose has been blocked for months.', 'Any other symptoms?', 'Ear feels full. And I am knackered.', 'Tell me more about the ear.',
    ]);
  });
});

it('ignores unknown or invented mentioned ids and an emotion outside the persona', async () => {
  setPatientModel(fixturePatientModel({ 'How is your nose?': { reply: 'Blocked. Left side.', emotion: 'ecstatic', mentioned: ['pc_nose', 'made_up', 'pc_nose'] } }));
  await withApp(async (app, login) => {
    const s = await start(app, await login());
    const turn = (await s.ask('How is your nose?')).json();
    expect(turn.revealedFactIds).toEqual(['pc_nose']);
    expect(turn.emotion).toBe('guarded');
  });
});

it('drops stray tokens in other scripts but keeps accents, digits and punctuation', async () => {
  setPatientModel(fixturePatientModel({ 'Why now?': { reply: 'I’ve come იმიტომ because — after 4 months — Jürgen said so…' } }));
  await withApp(async (app, login) => {
    const s = await start(app, await login());
    expect((await s.ask('Why now?')).json().reply).toBe('I’ve come because — after 4 months — Jürgen said so…');
  });
});

it('derives history and score from the items the patient actually mentioned, with first-mention turns', async () => {
  setPatientModel(fixturePatientModel({
    'Any blood when you cough?': { reply: 'Yeah. Few streaks. Didn’t want a fuss.', emotion: 'uneasy', mentioned: ['resp_hemoptysis'] },
    'Any chest pain?': { reply: 'No chest pain.', mentioned: ['neg_chest_pain'] },
    'And the blood again?': { reply: 'Like I said. Streaks.', mentioned: ['resp_hemoptysis'] },
  }));
  await withApp(async (app, login) => {
    const s = await start(app, await login());
    await s.ask('Any blood when you cough?'); await s.ask('Any chest pain?'); await s.ask('And the blood again?');
    const history = await s.get('history');
    expect(history.facts.map((f: { factId: string; turn: number }) => [f.factId, f.turn])).toEqual([['pc_nose', 0], ['resp_hemoptysis', 1], ['neg_chest_pain', 2]]);
    expect(history.facts[1].patientWords).toBe('Yeah. Few streaks. Didn’t want a fuss.');
    expect(history.findings).toContainEqual(expect.objectContaining({ hpoId: 'HP:0002105', assertion: 'present', source: 'patient_reported', reliability: 0.6 }));
    expect(history.findings).toContainEqual(expect.objectContaining({ hpoId: 'HP:0100749', assertion: 'absent' }));
    expect(history.context).toEqual({ ageYears: 54, sex: 'male', reportingStyle: 'downplays' });
    const score = (await s.submit({ diagnosis: { name: 'Wegener granulomatosis' }, differential: ['EGPA', 'GPA'], testsOrdered: ['urinalysis', 'brain MRI'] })).json();
    expect(score.diagnosisCorrect).toBe(true);
    expect(score.factsElicited).toContainEqual({ factId: 'resp_hemoptysis', label: 'Haemoptysis (blood-streaked sputum)', elicited: true, critical: true, turn: 1 });
    expect(score.factsElicited).toContainEqual(expect.objectContaining({ factId: 'renal_foamy_urine', elicited: false, critical: true }));
    expect(score.testsFeedback).toEqual(expect.arrayContaining([{ test: 'urinalysis', verdict: 'good' }, { test: 'brain MRI', verdict: 'unnecessary' }, { test: 'PR3-ANCA / cANCA', verdict: 'missed' }]));
    expect(score.improvements.join(' ')).toMatch(/urine/i);
    expect(score.improvements).toContain('You ranked the case diagnosis #2 before seeing the suggestions.');
  });
});

it('rejects EGPA as the GPA diagnosis', async () => {
  setPatientModel(fixturePatientModel());
  await withApp(async (app, login) => {
    const s = await start(app, await login());
    expect((await s.submit({ diagnosis: { name: 'EGPA' }, testsOrdered: [] })).json().diagnosisCorrect).toBe(false);
  });
});

it('returns a sanitized 503 with no fallback text when no provider is configured', async () => {
  setPatientModel(null);
  await withApp(async (app, login) => {
    const r = await app.inject({ method: 'POST', url: '/api/trainee/sessions', headers: await login(), payload: { caseId: 'alex' } });
    expect(r.statusCode).toBe(503);
    expect(r.json()).toEqual({ error: 'AI patient service is unavailable. Please try again.' });
  });
});

it.each([
  ['a provider error', async () => { throw new Error('SECRET_PROVIDER_DETAIL'); }],
  ['an empty reply', async () => ({ reply: '  ', emotion: 'guarded', mentioned: ['renal_foamy_urine'] })],
] as const)('leaves the session unchanged after %s and lets the trainee retry', async (_label, failure) => {
  const model = fixturePatientModel({ 'Any change in your urine?': { reply: 'Frothy, now you say it.', mentioned: ['renal_foamy_urine'] } });
  setPatientModel(model);
  await withApp(async (app, login) => {
    const s = await start(app, await login());
    const warning = vi.spyOn(console, 'warn');
    vi.spyOn(model, 'respond').mockImplementationOnce(failure as PatientModel['respond']);
    const failed = await s.ask('Any change in your urine?');
    expect(failed.statusCode).toBe(503);
    expect(failed.body).not.toMatch(/SECRET|froth/i);
    expect(warning.mock.calls.flat().join(' ')).not.toContain('SECRET_PROVIDER_DETAIL');
    expect((await s.get('transcript')).turns).toEqual([]);
    expect((await s.get('history')).facts.map((f: { factId: string }) => f.factId)).toEqual(['pc_nose']);
    const retry = await s.ask('Any change in your urine?');
    expect(retry.json().revealedFactIds).toEqual(['renal_foamy_urine']);
    expect((await s.get('transcript')).turns).toHaveLength(1);
  });
});

it('freezes the attempt on submit: later turns 409 and a repeat submit returns the same score', async () => {
  setPatientModel(fixturePatientModel());
  await withApp(async (app, login) => {
    const owner = await login();
    const other = await login();
    const s = await start(app, owner);
    expect((await app.inject({ url: `${s.base}/result`, headers: owner })).statusCode).toBe(404);
    const first = await s.submit({ diagnosis: { name: 'GPA' }, testsOrdered: [] });
    expect(first.statusCode).toBe(200);
    const feedback = await app.inject({ url: `${s.base}/result`, headers: owner });
    expect(feedback.statusCode).toBe(200);
    expect(feedback.headers['cache-control']).toBe('no-store');
    expect(feedback.json()).toEqual(first.json());
    expect((await app.inject({ url: `${s.base}/result`, headers: other })).statusCode).toBe(404);
    expect((await s.ask('Any cough?')).statusCode).toBe(409);
    expect((await s.submit({ diagnosis: { name: 'something else' }, testsOrdered: [] })).json()).toEqual(first.json());
  });
});

it('binds sessions to the login token and restricts the routes to trainees', async () => {
  setPatientModel(fixturePatientModel());
  await withApp(async (app, login) => {
    const owner = await login(); const other = await login();
    const doctor = { authorization: `Bearer ${(await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'dr.weber', password: 'zebra-doctor' } })).json().token}` };
    expect((await app.inject({ url: '/api/trainee/cases' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/trainee/sessions', headers: doctor, payload: { caseId: 'alex' } })).statusCode).toBe(403);
    const s = await start(app, owner);
    expect((await app.inject({ url: `${s.base}/history`, headers: other })).statusCode).toBe(404);
    expect((await app.inject({ url: `${s.base}/transcript`, headers: doctor })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `${s.base}/turn`, headers: other, payload: { text: 'hi' } })).statusCode).toBe(404);
  });
});

it('lists three different diseases with two selectable personas each, without diagnosis, brief or checklist', async () => {
  await withApp(async (app, login) => {
    const cases = (await app.inject({ url: '/api/trainee/cases', headers: await login() })).json();
    expect(cases.map((c: { id: string }) => c.id).sort()).toEqual(['alex', 'fabry', 'frank-asthma']);
    const gpa = cases.find((c: { id: string }) => c.id === 'alex');
    expect(gpa).toMatchObject({ title: 'Nasal congestion, 4 months', personaId: 'reserved', personaName: 'Frank Becker', blurb: '54 M · nasal congestion, 4 months' });
    expect(gpa.personas.map((p: { name: string }) => p.name)).toEqual(['Frank Becker', 'Mia Hoffmann']);
    expect(gpa.personas[1].blurb).toMatch(/^46 F · primary-school teacher · /);
    for (const c of cases) expect(c.personas).toHaveLength(2);
    const names = cases.flatMap((c: { personas: { name: string }[] }) => c.personas.map(p => p.name));
    expect(new Set(names).size).toBe(names.length);
    // ids are fixed by the existing contract (frank-asthma); every displayed field must stay neutral.
    expect(JSON.stringify(cases.map(({ id: _id, ...shown }: { id: string }) => shown))).not.toMatch(/granulomatosis|vasculitis|asthma|fabry|amlodipine|streak|checklist|diagnos/i);
  });
});

it('plays the same case as a different person when a persona is chosen, and 404s an unknown persona', async () => {
  const model = fixturePatientModel();
  setPatientModel(model);
  await withApp(async (app, login) => {
    const headers = await login();
    const mia = await app.inject({ method: 'POST', url: '/api/trainee/sessions', headers, payload: { caseId: 'alex', personaId: 'anxious' } });
    expect(mia.json().persona).toEqual({ id: 'anxious', name: 'Mia Hoffmann', voice: 'coral' });
    expect(mia.json().opening.emotion).toBe('anxious');
    const { system, emotions } = model.calls[0];
    expect(system).toMatch(/Mia Hoffmann, 46, female, primary-school teacher/);
    expect(system).not.toMatch(/Frank|Petra/);
    // Same clinical brief as Frank.
    expect(system).toMatch(/streaks of blood/);
    expect(emotions).toContain('tearful');
    const history = (await app.inject({ url: `/api/trainee/sessions/${mia.json().sessionId}/history`, headers })).json();
    expect(history.context).toEqual({ ageYears: 46, sex: 'female', reportingStyle: 'amplifies' });
    expect((await app.inject({ method: 'POST', url: '/api/trainee/sessions', headers, payload: { caseId: 'alex', personaId: 'nobody' } })).statusCode).toBe(404);
    const fabry = await app.inject({ method: 'POST', url: '/api/trainee/sessions', headers, payload: { caseId: 'fabry' } });
    expect(fabry.json().persona.name).toBe('Lukas Brandt');
    expect(model.calls.at(-1)!.system).not.toMatch(/fabry|galactosidase/i);
  });
});
