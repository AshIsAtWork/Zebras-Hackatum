import { describe, it, expect } from 'vitest';
import fixture from './__fixtures__/gpa-mmf-case.json';
import { preview } from './mapping.js';
import { identityFields, templates } from './templates.js';
import type { FinalisedCase } from '@zebra/shared';

describe('paperwork mapping', () => {
  it('maps supported facts and flags missing required information without inventing it', async () => {
    const result = await preview(templates[0], fixture as FinalisedCase);
    const field = (name: string) => result.fields.find(f => f.name === name)!;
    expect(field('diagnosis').value).toBe('Granulomatose mit Polyangiitis');
    expect(field('icd10').value).toBe('M31.3');
    expect(field('place_date')).toMatchObject({ value: '', source: 'blank', needsReview: true });
    expect(result.stats.filled + result.stats.blank).toBe(result.fields.length);
  });

  // Demo forms carry only what the chart, profile, diagnosis, treatment and evidence can fill,
  // plus place/date, signature and the insurer's decision box.
  it('keeps only auto-fillable fields plus sign-off on both templates', () => {
    const names = (id: string) => templates.find(t => t.id === id)!.fields.map(f => f.name);
    expect(names('de-offlabel-kostenuebernahme')).toEqual([
      'insurer', 'patient', 'birthdate', 'member_id', 'physician', 'specialty', 'institution',
      'diagnosis', 'icd10', 'course', 'manifestations', 'objective_findings',
      'substance', 'approved_indication', 'requested_indication', 'individual_rationale',
      'prior_treatments', 'evidence',
      'place_date', 'signature', 'decision',
    ]);
    expect(names('de-krankengeld-arztanfrage')).toEqual([
      'patient', 'member_id', 'diagnosis', 'icd10', 'history', 'findings', 'therapy', 'medication',
      'physician', 'place_date', 'signature',
    ]);
  });

  // Identity fields come from the signed-in profile in the route, not the case.
  it('leaves at most sign-off fields blank for a complete GPA case', async () => {
    const input = structuredClone(fixture) as FinalisedCase;
    input.patient.medications = [{ display: 'Prednisolon 20 mg', status: 'active' }];
    const result = await preview(templates[0], input);
    expect(result.fields.find(f => f.name === 'prior_treatments')?.value).toBe('Prednisolon 20 mg — active');
    const blank = result.fields.filter(f => !f.value && !identityFields.has(f.name)).map(f => f.name);
    expect(blank.filter(n => !['place_date', 'signature', 'decision', 'birthdate', 'course'].includes(n))).toEqual([]);
  });
});

it('uses GPA ICD fallback, does not fabricate unknown codes, and excludes absent findings', async () => {
 const base = structuredClone(fixture) as FinalisedCase;
 delete base.diagnosis.icd10;
 base.findings.push({id:'absent',hpoId:'HP:0000001',label:'Nicht vorhanden',assertion:'absent',source:'history',reliability:1});
 let result=await preview(templates[0],base);
 expect(result.fields.find(f=>f.name==='icd10')?.value).toBe('M31.3');
 expect(result.fields.find(f=>f.name==='manifestations')?.value).not.toContain('Nicht vorhanden');
 base.diagnosis.diseaseId='ORPHA:123';
 result=await preview(templates[0],base);
 expect(result.fields.find(f=>f.name==='icd10')).toMatchObject({value:'',source:'blank',needsReview:true});
});
