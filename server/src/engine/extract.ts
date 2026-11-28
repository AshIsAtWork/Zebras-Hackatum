// Free text (lay or clinical) → HPO findings with present/absent/uncertain assertions.
// Offline matcher: longest n-gram match against a lay-phrase dictionary and HPO labels/exact
// synonyms, with NegEx-style negation and hedging cues. When an OpenAI key is configured the text is
// sent to the model (synthetic demo data only), which segments it into phrases with candidate labels;
// every candidate is grounded through the local KB (model ids are never trusted) and any error falls
// back silently to the offline path.
import OpenAI from 'openai';
import type { EvidenceSource, Finding } from '@zebra/shared';
import { config, hasOpenAI } from '../config.js';
import type { KnowledgeBase } from '../knowledge/store.js';
import { LAY_PHRASES } from './lay-phrases.js';
import { DEFAULT_RELIABILITY } from './reliability.js';

export { LAY_PHRASES };

const NEGATION = new Set(['no', 'not', 'never', 'denies', 'denied', 'deny', 'without', 'nor', 'none', 'negative', "don't", "doesn't", "didn't", "haven't", "hasn't", "isn't", "aren't", "wasn't", 'absent']);
const HEDGE_1 = new Set(['maybe', 'perhaps', 'possibly', 'possible', 'might', 'suspected', 'uncertain', 'unsure', 'questionable', 'probably']);
const HEDGE_2 = new Set(['sort of', 'kind of', 'a bit', 'a little', 'i think', 'not sure']);
const TERMINATORS = new Set(['but', 'however', 'although', 'though', 'except', 'yet']);
/** single-word HPO synonyms that are ordinary English and too ambiguous to match in prose */
const AMBIGUOUS = new Set(['short', 'small', 'large', 'normal', 'other', 'tall', 'thin', 'weak', 'slow', 'clumsy', 'absent', 'abnormal', 'mild', 'severe', 'early', 'late']);
const MAX_NGRAM = 8;
const POST_NEGATION = /\b(not seen|not present|not found|not detected|absent|negative|ruled out|excluded|unremarkable)$/;

interface Lexicon { map: Map<string, number> }
const lexicons = new WeakMap<KnowledgeBase, Lexicon>();
const norm = (s: string) => s.toLowerCase().replace(/[’`]/g, "'").replace(/[^a-z0-9' -]+/g, ' ').replace(/\s+/g, ' ').trim();

function lexicon(kb: KnowledgeBase): Lexicon {
  let lex = lexicons.get(kb);
  if (lex) return lex;
  const map = new Map<string, number>();
  for (const [phrase, label] of Object.entries(LAY_PHRASES)) { const t = kb.termByLabel(label); if (t !== undefined) map.set(norm(phrase), t); }
  for (let i = 0; i < kb.termCount(); i++) {
    if (!kb.isPhenotype(i)) continue;
    for (const label of [kb.labels[i], ...kb.synonyms[i]]) {
      const key = norm(label);
      if (!key || map.has(key)) continue;
      if (!key.includes(' ') && (key.length < 5 || AMBIGUOUS.has(key))) continue;
      map.set(key, i);
    }
  }
  lex = { map };
  lexicons.set(kb, lex);
  return lex;
}

interface Match { term: number; assertion: Finding['assertion']; clause: string }

/** Offline matching of one sentence-like clause. */
function matchClause(kb: KnowledgeBase, clause: string): Match[] {
  const { map } = lexicon(kb);
  const tokens = norm(clause).split(' ').filter(Boolean);
  const out: Match[] = [];
  let negated = false, hedged = false;
  for (let i = 0; i < tokens.length;) {
    let hit: { term: number; len: number } | undefined;
    for (let n = Math.min(MAX_NGRAM, tokens.length - i); n >= 1 && !hit; n--) {
      const t = map.get(tokens.slice(i, i + n).join(' '));
      if (t !== undefined) hit = { term: t, len: n };
    }
    if (hit) {
      out.push({ term: hit.term, assertion: negated ? 'absent' : hedged ? 'uncertain' : 'present', clause: clause.trim() });
      i += hit.len; continue;
    }
    const tok = tokens[i], two = tokens.slice(i, i + 2).join(' ');
    if (TERMINATORS.has(tok)) { negated = false; hedged = false; }
    else if (two === 'not really') negated = true;
    else if (NEGATION.has(tok)) negated = true;
    else if (HEDGE_1.has(tok) || HEDGE_2.has(two)) hedged = true;
    i++;
  }
  // Post-negation: "saddle nose not seen", "ANCA negative", "rash ruled out".
  const post = POST_NEGATION.exec(norm(clause));
  if (post) for (const m of out) if (m.assertion === 'present') m.assertion = 'absent';
  return out;
}

function offline(kb: KnowledgeBase, text: string) {
  const matches: Match[] = [], unmapped: string[] = [];
  for (const clause of text.split(/[\n;.!?]+/).map(s => s.trim()).filter(Boolean)) {
    const m = matchClause(kb, clause);
    if (m.length) matches.push(...m); else unmapped.push(clause);
  }
  return { matches, unmapped };
}

// ---------- second-pass label search (token containment over labels + exact synonyms) ----------
const STOP = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'and', 'or', 'with', 'to', 'for', 'at', 'by', 'is', 'are', 'shows', 'show', 'showing', 'seen', 'positive', 'positivity', 'test', 'finding', 'findings', 'multiple', 'bilateral', 'left', 'right']);
/** lay/organ words → the adjective HPO labels use */
const ALIAS: Record<string, string> = { lung: 'pulmonary', lungs: 'pulmonary', kidney: 'renal', kidneys: 'renal', heart: 'cardiac', liver: 'hepatic', skin: 'cutaneous', blood: 'blood', nose: 'nasal', eye: 'ocular', eyes: 'ocular', ear: 'ear', brain: 'cerebral', bone: 'bone', bones: 'bone', joint: 'joint', joints: 'joint', high: 'elevated', raised: 'elevated', increased: 'elevated', low: 'decreased', reduced: 'decreased' };
const stem = (w: string) => { const a = ALIAS[w] ?? w; return a.length > 4 && a.endsWith('ies') ? `${a.slice(0, -3)}y` : a.length > 4 && a.endsWith('es') && /(ss|x|ch|sh)es$/.test(a) ? a.slice(0, -2) : a.length > 3 && a.endsWith('s') && !a.endsWith('ss') && !a.endsWith('is') && !a.endsWith('us') ? a.slice(0, -1) : a; };
const contentTokens = (s: string) => [...new Set(norm(s).split(/[ -]+/).filter(t => t && !STOP.has(t)).map(stem))];

interface SearchIndex { names: { term: number; tokens: Set<string> }[]; byToken: Map<string, number[]> }
const searchIndexes = new WeakMap<KnowledgeBase, SearchIndex>();
function searchIndex(kb: KnowledgeBase): SearchIndex {
  let idx = searchIndexes.get(kb);
  if (idx) return idx;
  const names: SearchIndex['names'] = [], byToken = new Map<string, number[]>();
  for (let i = 0; i < kb.termCount(); i++) {
    if (!kb.isPhenotype(i)) continue;
    for (const label of [kb.labels[i], ...kb.synonyms[i]]) {
      const tokens = new Set(contentTokens(label));
      if (!tokens.size) continue;
      const n = names.push({ term: i, tokens }) - 1;
      for (const t of tokens) { const list = byToken.get(t); if (list) list.push(n); else byToken.set(t, [n]); }
    }
  }
  idx = { names, byToken };
  searchIndexes.set(kb, idx);
  return idx;
}

/** Best phenotype whose label/synonym contains every content token of `q`; fewest extra tokens wins. */
export function searchTerm(kb: KnowledgeBase, q: string): number | undefined {
  const tokens = contentTokens(q);
  if (!tokens.length || (tokens.length === 1 && tokens[0].length < 5)) return undefined;
  const { names, byToken } = searchIndex(kb);
  const lists = tokens.map(t => byToken.get(t) ?? []);
  if (lists.some(l => !l.length)) return undefined;
  lists.sort((a, b) => a.length - b.length);
  let best: { term: number; extra: number; len: number } | undefined;
  for (const n of lists[0]) {
    const name = names[n];
    if (!tokens.every(t => name.tokens.has(t))) continue;
    const extra = name.tokens.size - tokens.length, len = kb.labels[name.term].length;
    if (!best || extra < best.extra || (extra === best.extra && len < best.len)) best = { term: name.term, extra, len };
  }
  // A one-word query matching a long label is too loose to trust.
  return best && best.extra <= Math.max(1, tokens.length) ? best.term : undefined;
}

// ---------- optional LLM segmentation ----------
const SOURCES = ['patient_reported', 'clinician_observed', 'lab', 'imaging', 'history'] as const;
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['phrases'],
  properties: { phrases: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['text', 'assertion', 'severity', 'source', 'candidateLabels'], properties: {
    text: { type: 'string' }, assertion: { type: 'string', enum: ['present', 'absent', 'uncertain'] },
    severity: { type: ['string', 'null'], enum: ['mild', 'moderate', 'severe', null] },
    source: { type: ['string', 'null'], enum: ['lab', 'imaging', 'clinician_observed', 'history', null] },
    candidateLabels: { type: 'array', items: { type: 'string' } },
  } } } },
} as const;
type LlmPhrase = { text: string; assertion: Finding['assertion']; severity: Finding['severity'] | null; source?: EvidenceSource | null; candidateLabels: string[] };

const INSTRUCTIONS = `You turn free text about a patient into Human Phenotype Ontology (HPO) findings for a rare-disease decision-support tool.
The text may be lay language, clinical shorthand, a lab or imaging report, or mixed German/English, with typos.
Return one entry per distinct finding (symptom, sign, lab result, imaging finding); split combined statements ("bloody, crusty nose" → two entries, the same span may be reused). For each entry:
- text: the exact span copied from the input (keep the original language).
- assertion: "present"; "absent" if negated or denied (no, denies, negative, ohne, kein/keine, nicht, verneint, ruled out, normal X for a finding of abnormal X); "uncertain" if hedged (maybe, possibly, ?, suspected, V.a., fraglich, vielleicht, not sure).
- severity: mild/moderate/severe only if stated, else null.
- source: "lab" for blood/urine/serology/antibody/biopsy-chemistry results, "imaging" for CT/MRI/X-ray/ultrasound/PET findings, "clinician_observed" for exam findings stated by a clinician, "history" only for resolved past events or prior procedures; current or ongoing symptoms told by the patient → null.
- candidateLabels: 2-4 official HPO term labels in English, most specific first, then a broader parent term (e.g. "PR3-ANCA positive" → ["Cytoplasmic antineutrophil antibody positivity"]; "CT shows cavitating nodules" → ["Cavitating pulmonary nodule", "Pulmonary nodule", "Pulmonary cavity"]; "Nasenbluten" → ["Epistaxis"]; "pee is foamy" → ["Proteinuria"]). Use exact HPO wording, not paraphrases.
Skip pure demographics, medications and diagnoses (do not diagnose). Skip filler. If nothing clinical is present, return an empty list.`;

/** gpt-5 family defaults to medium reasoning (~30 s here); extraction needs little. */
function reasoning(model: string) {
  if (/^gpt-5(?:-(?:mini|nano))?(?:-\d{4}-\d{2}-\d{2})?$/.test(model)) return { reasoning: { effort: 'minimal' as const } };
  if (/^(gpt-5\.\d+|o\d)/.test(model)) return { reasoning: { effort: 'low' as const } };
  return {};
}

async function llmPhrases(text: string): Promise<LlmPhrase[]> {
  const client = new OpenAI({ apiKey: config.openaiKey, baseURL: 'https://api.openai.com/v1', timeout: 30000, maxRetries: 0 });
  const res = await client.responses.create({
    model: config.textModel,
    ...reasoning(config.textModel),
    instructions: INSTRUCTIONS,
    input: text,
    store: false,
    text: { format: { type: 'json_schema', name: 'findings', schema: SCHEMA as unknown as Record<string, unknown>, strict: true } },
  });
  const parsed = JSON.parse(res.output_text) as { phrases: LlmPhrase[] };
  return Array.isArray(parsed.phrases) ? parsed.phrases : [];
}

/** Model label → local phenotype index: exact label, exact synonym/lay phrase, then token search. Never trusts ids. */
function ground(kb: KnowledgeBase, p: LlmPhrase): number | undefined {
  const { map } = lexicon(kb);
  const labels = (p.candidateLabels ?? []).filter((l): l is string => typeof l === 'string' && !/^HP:\d+$/i.test(l.trim()));
  const phen = (t: number | undefined) => (t !== undefined && kb.isPhenotype(t) ? t : undefined);
  for (const l of labels) { const t = phen(kb.termByLabel(l.trim()) ?? map.get(norm(l))); if (t !== undefined) return t; }
  const fromText = matchClause(kb, String(p.text ?? ''))[0]?.term;
  if (fromText !== undefined) return fromText;
  for (const l of labels) { const t = searchTerm(kb, l); if (t !== undefined) return t; }
  return undefined;
}

export async function extract(kb: KnowledgeBase, text: string, source: EvidenceSource, opts: { useOpenAI?: boolean } = {}) {
  const local = offline(kb, text);
  let matches: (Match & { severity?: Finding['severity']; source?: EvidenceSource })[] = local.matches;
  let unmapped = local.unmapped;
  if (opts.useOpenAI && hasOpenAI() && text.trim()) {
    try {
      const phrases = await llmPhrases(text);
      const fromModel: typeof matches = [], missed: string[] = [];
      for (const p of phrases) {
        if (typeof p.text !== 'string' || !p.text.trim() || !text.includes(p.text)) continue;
        const term = ground(kb, p);
        const assertion = (['present', 'absent', 'uncertain'] as const).includes(p.assertion) ? p.assertion : 'uncertain';
        if (term === undefined) { missed.push(String(p.text)); continue; }
        fromModel.push({
          term, assertion, clause: String(p.text),
          ...(p.severity && ['mild', 'moderate', 'severe'].includes(p.severity) ? { severity: p.severity } : {}),
          // An explicit caller source (e.g. "lab" for a pasted report) wins over the model's guess.
          ...(p.source && SOURCES.includes(p.source) && source === 'patient_reported' ? { source: p.source } : {}),
        });
      }
      // The model leads; offline matches it did not cover are kept.
      matches = [...fromModel, ...local.matches.filter(m => !fromModel.some(x => x.term === m.term))];
      unmapped = missed;
    } catch { /* fall back to the offline matcher */ }
  }
  const seen = new Set<string>(), findings: Finding[] = [];
  for (const m of matches) {
    const key = `${m.term}:${m.assertion}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const src = ('source' in m && m.source) || source;
    findings.push({ id: `extract-${findings.length + 1}`, hpoId: kb.termIds[m.term], label: kb.labels[m.term], assertion: m.assertion, source: src, reliability: DEFAULT_RELIABILITY[src], ...(m.severity ? { severity: m.severity } : {}), originalText: m.clause });
  }
  return { findings, unmapped };
}
