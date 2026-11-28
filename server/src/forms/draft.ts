import type { FinalisedCase } from '@zebra/shared';
import type { MappedField } from './mapping.js';
import type { Template } from './templates.js';

// Keep free-text paperwork in the local demo process.
export async function draft(template: Template, c: FinalisedCase, fields: MappedField[]) {
 const target = fields.find(f=>f.name==='individual_rationale');
 if (!target || !c.treatment?.name || !c.diagnosis?.name) return;
 const facts = { diagnosis: c.diagnosis.name, treatment: c.treatment.activeSubstance, indication: c.treatment.indicationText, citations: c.evidence.map(e=>({title:e.title,url:e.url})) };
 target.value = `Beantragt: ${facts.treatment} bei ${facts.diagnosis}. Die medizinische Einzelfallbegründung ist ärztlich zu ergänzen.`;
 target.source='data'; target.needsReview=true;
}
