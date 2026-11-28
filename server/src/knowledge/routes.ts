import type { FastifyInstance } from 'fastify';
import type { DiseaseFit, DiseaseInfo, Finding } from '@zebra/shared';
import { requireRole } from '../auth/index.js';
import { getKnowledgeBase, type Disease, type KnowledgeBase } from './store.js';
import { extract } from '../engine/extract.js';
import { catalogueDisease, catalogueReferences, commonDiseases } from './catalogue.js';

function findingsFor(kb: KnowledgeBase, disease: Disease) {
  return disease.annotations.filter(a => !a.not).sort((a, b) => b.freq - a.freq).map(a => ({
    hpoId: kb.termIds[a.term], label: kb.labels[a.term], ...(a.freqLabel ? { frequency: a.freqLabel } : {}),
  }));
}

export async function knowledgeRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireRole('doctor', 'trainee') };
  app.get('/api/knowledge/version', auth, async () => (await getKnowledgeBase()).version);
  app.get('/api/knowledge/hpo/search', auth, async req => {
    const q = String((req.query as { q?: string }).q ?? '').trim().toLowerCase().slice(0, 160);
    if (!q) return [];
    const kb = await getKnowledgeBase();
    const literal = kb.termIds.map((id, i) => {
      const label = kb.labels[i];
      const l = label.toLowerCase();
      const strong = kb.synonyms[i].some(s => s.toLowerCase().includes(q));
      const weak = kb.weakSynonyms[i].some(s => s.toLowerCase().includes(q));
      const rank = id.toLowerCase() === q || l === q ? 0 : l.startsWith(q) ? 1 : l.includes(q) ? 2 : strong ? 3 : weak ? 4 : 5;
      return { hpoId: id, label, rank };
    }).filter(x => x.rank < 5).sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label)).slice(0, 30).map(({ hpoId, label }) => ({ hpoId, label }));
    if (literal.some(item => item.label.toLowerCase() === q || item.hpoId.toLowerCase() === q)) return literal;
    const suggested = (await extract(kb, q, 'patient_reported')).findings.map(({ hpoId, label }) => ({ hpoId, label }));
    return [...new Map([...suggested, ...literal].map(item => [item.hpoId, item])).values()].slice(0, 30);
  });
  app.get('/api/knowledge/diseases', auth, async req => {
    const q = String((req.query as { q?: string }).q ?? '').trim().toLowerCase().slice(0, 160);
    if (q.length < 2) return [];
    const { diseases } = await getKnowledgeBase();
    return [...commonDiseases, ...diseases].flatMap(d => {
      const name = d.name.toLowerCase();
      const aliases = d.synonyms.map(s => s.toLowerCase());
      const rank = name === q || d.id.toLowerCase() === q ? 0 : aliases.includes(q) ? 1
        : name.startsWith(q) ? 2 : aliases.some(s => s.startsWith(q)) ? 3
        : name.includes(q) || aliases.some(s => s.includes(q)) ? 4 : -1;
      return rank < 0 ? [] : [{ diseaseId: d.id, name: d.name, rank }];
    }).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name)).slice(0, 12)
      .map(({ diseaseId, name }) => ({ diseaseId, name }));
  });
  app.get('/api/knowledge/disease/:id', auth, async (req, reply) => {
    const kb = await getKnowledgeBase();
    const d = catalogueDisease(kb, (req.params as { id: string }).id);
    if (!d) return reply.code(404).send({ error: 'Disease not found' });
    const result: DiseaseInfo = {
      diseaseId: d.id, name: d.name, synonyms: d.synonyms, summary: d.definition || 'No description available in the local Orphanet dataset.',
      prevalence: d.prevalence, onset: d.onset, typicalFindings: findingsFor(kb, d), images: [],
      sources: catalogueReferences(d, kb.version.orphadata),
    };
    return result;
  });
  app.post('/api/knowledge/disease/:id/fit', auth, async (req, reply) => {
    const kb = await getKnowledgeBase();
    const d = catalogueDisease(kb, (req.params as { id: string }).id);
    if (!d) return reply.code(404).send({ error: 'Disease not found' });
    const body = req.body as { findings?: Finding[] } | null;
    if (!Array.isArray(body?.findings)) return reply.code(400).send({ error: 'findings must be an array' });
    const recorded = body.findings.filter(f => f && typeof f.hpoId === 'string').map(f => ({ ...f, term: kb.termIdx(f.hpoId) })).filter(f => f.term !== undefined);
    const expected = findingsFor(kb, d);
    const related = (a: number, b: number) => kb.isAncestorOrSelf(a, b) || kb.isAncestorOrSelf(b, a);
    const missing = expected.filter(a => !recorded.some(f => related(kb.termIdx(a.hpoId)!, f.term!)));
    const contradictions = recorded.filter(f => f.assertion === 'absent' && d.annotations.some(a => !a.not && related(a.term, f.term!)) || f.assertion === 'present' && d.idx >= 0 && kb.diseaseExcludes(d.idx, f.term!)).map(f => ({ hpoId: f.hpoId, label: f.label || kb.labels[f.term!] }));
    const result: DiseaseFit = { diseaseId: d.id, missingFindings: missing, contradictingFindings: contradictions, likelyNext: [] };
    return result;
  });
}
