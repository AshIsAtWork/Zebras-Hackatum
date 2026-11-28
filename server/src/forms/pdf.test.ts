import { it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import fixture from './__fixtures__/gpa-mmf-case.json';
import type { FinalisedCase } from '@zebra/shared';
import { templates } from './templates.js';
import { preview } from './mapping.js';
import { renderPdf } from './pdf.js';

it('generates editable German AcroForms with mapped and blank values for both templates', async () => {
 for (const template of templates) {
  const input = structuredClone(fixture) as FinalisedCase; input.patient.displayName = 'Jörg Müller-Straße';
  const mapped = await preview(template, input);
  const bytes = await renderPdf(template, mapped.fields, {patient:'Do not replace', place_date:'Köln, 12.02.2026'});
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBeGreaterThan(1);
  expect(pdf.getForm().getTextField('diagnosis').getText()).toBe('Granulomatose mit Polyangiitis');
  expect(pdf.getForm().getTextField('patient').getText()).toBe('Jörg Müller-Straße');
  expect(pdf.getForm().getTextField('patient').isReadOnly()).toBe(true);
  expect(pdf.getForm().getTextField('place_date').getText()).toBe('Köln, 12.02.2026');
  expect(pdf.getForm().getTextField('place_date').isReadOnly()).toBe(false);
  expect(pdf.getForm().getTextField('icd10').getText()).toBe('M31.3');
  expect(pdf.getForm().getFields()).toHaveLength(template.fields.length);
 }
});
