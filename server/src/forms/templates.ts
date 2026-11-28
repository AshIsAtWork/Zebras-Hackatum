import type { FinalisedCase, FormTemplateInfo } from '@zebra/shared';

export type PaperworkCase = FinalisedCase & { birthDate?: string };
export interface FieldSpec { name: string; label: string; section: string; type: 'text' | 'multiline' | 'checkbox' | 'date'; required: boolean; mapping: (c: PaperworkCase) => string | undefined; aiDraft?: boolean }
export interface Template extends FormTemplateInfo { fields: FieldSpec[]; notice?: string }
export const identityFields: ReadonlySet<string> = new Set(['insurer', 'patient', 'birthdate', 'member_id', 'physician', 'specialty', 'institution']);
const field = (section: string, name: string, label: string, mapping: FieldSpec['mapping'] = () => undefined, type: FieldSpec['type'] = 'text', aiDraft = false): FieldSpec => ({section, name, label, type, required: true, mapping, aiDraft});
const findings = (c: FinalisedCase) => c.findings?.filter(f => f.assertion === 'present').map(f => `${f.label} (${f.source})`).join('; ') || undefined;
const reports = (c: FinalisedCase) => c.patient.reports?.map(r => `${r.title}: ${r.text}`).join('; ') || undefined;
const objective = (c: FinalisedCase) => [c.findings?.filter(f => f.assertion === 'present' && (f.source === 'lab' || f.source === 'imaging')).map(f => `${f.label} (${f.source})`).join('; '), c.patient.observations?.filter(o => o.value).map(o => `${o.display}: ${o.value}${o.unit ? ` ${o.unit}` : ''}`).join('; '), reports(c)].filter(Boolean).join('\n') || undefined;
const citations = (c: FinalisedCase) => [...(c.evidence || []), ...(c.treatment?.evidence || [])].map(x => `${x.title} — ${x.url}`).join('\n') || undefined;
const diagnosis = (c: FinalisedCase) => c.diagnosis?.name;
const icd = (c: FinalisedCase) => c.diagnosis?.icd10 || ({'ORPHA:900':'M31.3'} as Record<string,string>)[c.diagnosis?.diseaseId];
const patient = (c: FinalisedCase) => c.patient?.displayName;
const med = (c: FinalisedCase) => c.patient.medications?.map(m => [m.display,m.status].filter(Boolean).join(' — ')).join('; ') || undefined;
const prior = (c: FinalisedCase) => c.priorTreatments?.map(p => `${p.name}: ${p.outcome}`).join('; ') || undefined;
// Demo scope: only fields the chart, profile, diagnosis, treatment or evidence can fill, plus
// place/date, signature and the insurer's decision box. Unfillable detail (contacts, formulation,
// route, dose, cost, monitoring, consent, workplace/rehab…) is left to the real insurer form.
const s1 = '1 Empfänger / Antragsteller'; const s2 = '2 Diagnose & Befunde'; const s3 = '3 Beantragte Therapie & Off-Label-Abgrenzung'; const s4 = '4 Vortherapien & Evidenz'; const s5 = '5 Abschluss';
const offlabel: Template = { id:'de-offlabel-kostenuebernahme', title:'Antrag auf Kostenübernahme für einen Off-Label-Use', country:'DE', description:'Generischer Entwurf für die gesetzliche Krankenversicherung.', fields:[
 field(s1,'insurer','Krankenkasse / Insurer', c=>c.insurer?.name), field(s1,'patient','Versicherte Person / Patient',patient), field(s1,'birthdate','Geburtsdatum / Date of birth',c=>c.birthDate,'date'), field(s1,'member_id','Versichertennummer / Member ID',c=>c.insurer?.memberId), field(s1,'physician','Behandelnde Ärztin / Arzt / Physician',c=>c.physician?.name), field(s1,'specialty','Fachrichtung / Specialty',c=>c.physician?.specialty), field(s1,'institution','Einrichtung / Institution',c=>c.physician?.institution),
 field(s2,'diagnosis','Diagnose / Diagnosis',diagnosis), field(s2,'icd10','ICD-10-GM / ICD-10',icd), field(s2,'course','Erstdiagnose und Verlauf / Onset and course',c=>c.patient.conditions?.map(x=>x.onset ? `${x.display}: ${x.onset}` : '').filter(Boolean).join('; ') || undefined,'multiline'), field(s2,'manifestations','Manifestationen / Manifestations',findings,'multiline'), field(s2,'objective_findings','Objektive Befunde / Objective findings',objective,'multiline'),
 field(s3,'substance','Wirkstoff (generisch) / Active substance (generic name)',c=>c.treatment?.activeSubstance), field(s3,'approved_indication','Zugelassene Indikation / Approved indication',c=>c.treatment && (c.treatment.status === 'authorised' || c.treatment.status === 'off_label') ? c.treatment.indicationText : undefined,'multiline'), field(s3,'requested_indication','Beantragte Anwendung / Requested indication',diagnosis,'multiline'), field(s3,'individual_rationale','Begründung Einzelfallentscheidung / Individual rationale',undefined,'multiline',true),
 field(s4,'prior_treatments','Vortherapien und Medikation / Prior treatments and medication',c=>prior(c) ?? med(c),'multiline'), field(s4,'evidence','Leitlinien und Studien / Evidence',citations,'multiline'),
 field(s5,'place_date','Ort und Datum / Place and date'), field(s5,'signature','Unterschrift / Signature'), field(s5,'decision','Entscheidung der Kasse / Insurer decision')
]};
const au = 'Ärztliche Auskunft zur Arbeitsunfähigkeit';
const k1 = '1 Versicherte Person'; const k2 = '2 Medizinische Angaben'; const k3 = '3 Abschluss';
const krank: Template = {id:'de-krankengeld-arztanfrage',title:au,country:'DE',description:'Generische Rekonstruktion; kein offizielles Kassenformular.',notice:'KEIN offizielles Formular einer Krankenkasse / Not an official insurer form.',fields:[
 field(k1,'patient','Versicherte Person / Patient',patient), field(k1,'member_id','Versichertennummer / Member ID',c=>c.insurer?.memberId),
 field(k2,'diagnosis','Diagnose / Diagnosis',diagnosis), field(k2,'icd10','ICD-10-GM / ICD-10',icd), field(k2,'history','Anamnese und Beschwerden / History',c=>c.patient.narrative,'multiline'), field(k2,'findings','Befunde / Findings',c=>[findings(c),reports(c)].filter(Boolean).join('\n') || undefined,'multiline'), field(k2,'therapy','Bisherige und geplante Therapie / Treatment',c=>[prior(c),c.treatment?.activeSubstance].filter(Boolean).join('; ') || undefined,'multiline'), field(k2,'medication','Medikation / Medication',med,'multiline'),
 field(k3,'physician','Behandelnde Ärztin / Arzt / Physician',c=>c.physician?.name), field(k3,'place_date','Ort und Datum / Place and date'), field(k3,'signature','Unterschrift / Signature') ]};
export const templates: Template[] = [offlabel, krank];
