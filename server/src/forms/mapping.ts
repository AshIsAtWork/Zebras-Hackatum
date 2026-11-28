import type { FormFieldPreview, FormPreview } from '@zebra/shared';
import type { PaperworkCase, Template } from './templates.js';
import { draft } from './draft.js';
export type MappedField = FormFieldPreview;
export async function preview(template: Template, c: PaperworkCase): Promise<FormPreview> {
 const start = performance.now();
 const fields: MappedField[] = template.fields.map(f => { const value = f.mapping(c)?.trim() || ''; return {name:f.name,label:f.label,section:f.section,value,source:value ? 'data' : 'blank',needsReview: !value && f.required}; });
 await draft(template,c,fields);
 return {templateId:template.id,fields, stats:{filled: fields.filter(f=>!!f.value).length, blank:fields.filter(f=>!f.value).length, ai:fields.filter(f=>f.source==='ai').length, ms:Math.round(performance.now()-start)}};
}
