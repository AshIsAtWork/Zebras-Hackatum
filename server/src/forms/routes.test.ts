import { it, expect } from 'vitest';
import Fastify from 'fastify';
import { authRoutes } from '../auth/index.js';
import { formsRoutes } from './routes.js';
import { fhirRoutes } from '../fhir/routes.js';
import fixture from './__fixtures__/gpa-mmf-case.json';

it('uses the selected synthetic chart and signed-in doctor for preview and PDF, not posted identity', async () => {
 const { PDFDocument } = await import('pdf-lib');
 const app = Fastify();
 await app.register(authRoutes); await app.register(fhirRoutes); await app.register(formsRoutes);
 try {
  const login = await app.inject({method:'POST',url:'/api/auth/login',payload:{username:'dr.weber',password:'zebra-doctor'}});
  const headers = {authorization:`Bearer ${login.json().token}`};
  const trainee = await app.inject({method:'POST',url:'/api/auth/login',payload:{username:'student.lee',password:'zebra-trainee'}});
  const traineeHeaders = {authorization:`Bearer ${trainee.json().token}`};
  const chart = await app.inject({url:'/api/doctor/patients/gpa-showcase-001',headers});
  expect(chart.statusCode).toBe(200);
  const admin = {
   patient:'Martin Falk', birthdate:'1971-09-19', member_id:'ZEBRA-DEMO-GPA-001',
   insurer:'Zebras Demo Health Fund', physician:'Dr. Anna Weber', specialty:'Rheumatology',
   institution:'Zebras Teaching Clinic',
  };
  const url = '/api/forms/de-offlabel-kostenuebernahme';
  for (const tamper of [false, true]) {
   const payload = {
    case: {
     diagnosis: {diseaseId:'ORPHA:900'}, findings:[], evidence:[], treatment:fixture.treatment,
     patient: tamper ? {...chart.json(), displayName:'Forged patient', birthDate:'1900-12-31', reports:[]} : {id:chart.json().id},
     ...(tamper ? {physician:{name:'Forged doctor'},insurer:{name:'Forged insurer',memberId:'fake'}} : {}),
    },
    overrides: tamper ? {...Object.fromEntries(Object.keys(admin).map(key => [key,'Forged override'])), individual_rationale:'Reviewed draft'} : undefined,
   };
   const response = await app.inject({method:'POST',url:`${url}/preview`,headers,payload});
   expect(response.statusCode).toBe(200);
   const fields = Object.fromEntries(response.json().fields.map((field:{name:string,value:string}) => [field.name,field.value]));
   expect(fields).toMatchObject({...admin, signature:''});
   for (const removed of ['patient_contact','physician_contact','dose','cost','formulation','route','start','consent','monitoring']) expect(fields).not.toHaveProperty(removed);
   expect(fields.objective_findings).toContain('Chest CT: Multiple bilateral pulmonary nodules');
   const pdf = await app.inject({method:'POST',url:`${url}/pdf`,headers,payload});
   expect(pdf.statusCode).toBe(200);
   const form = (await PDFDocument.load(pdf.rawPayload)).getForm();
   for (const [key,value] of Object.entries(admin)) expect(form.getTextField(key).getText(),key).toBe(value);
   if (tamper) expect(form.getTextField('individual_rationale').getText()).toBe('Reviewed draft');
   expect(form.getTextField('signature').getText() ?? '').toBe('');
  }
  const unknown = {case:{patient:{id:'not-a-curated-case'},diagnosis:{diseaseId:'ORPHA:900'},findings:[],evidence:[]}};
  for (const endpoint of ['preview','pdf']) {
   expect((await app.inject({method:'POST',url:`${url}/${endpoint}`,headers,payload:unknown})).statusCode).toBe(404);
   expect((await app.inject({method:'POST',url:`${url}/${endpoint}`,headers:traineeHeaders,payload:unknown})).statusCode).toBe(403);
   expect((await app.inject({method:'POST',url:`${url}/${endpoint}`,payload:unknown})).statusCode).toBe(401);
  }
 } finally {
  await app.close();
 }
}, 120000);

it('enforces doctor access and serves template preview and PDF', async () => {
 const app=Fastify(); await app.register(authRoutes); await app.register(formsRoutes);
 const token = async (username:string,password:string) => (await app.inject({method:'POST',url:'/api/auth/login',payload:{username,password}})).json().token;
 const trainee=await token('student.lee','zebra-trainee'); const doctor=await token('dr.weber','zebra-doctor');
 expect((await app.inject({method:'GET',url:'/api/forms/templates'})).statusCode).toBe(401);
 expect((await app.inject({method:'GET',url:'/api/forms/templates',headers:{authorization:`Bearer ${trainee}`}})).statusCode).toBe(403);
 const headers={authorization:`Bearer ${doctor}`};
 const list=await app.inject({method:'GET',url:'/api/forms/templates',headers}); expect(list.json()).toHaveLength(2);
 const result=await app.inject({method:'POST',url:'/api/forms/de-offlabel-kostenuebernahme/preview',headers,payload:{case:fixture}});
 expect(result.statusCode).toBe(200); expect(result.json().templateId).toBe('de-offlabel-kostenuebernahme');
 const pdf=await app.inject({method:'POST',url:'/api/forms/de-offlabel-kostenuebernahme/pdf',headers,payload:{case:fixture}});
 expect(pdf.statusCode).toBe(200); expect(pdf.headers['content-type']).toContain('application/pdf');
 await app.close();
});

it('rejects malformed observations before preview or PDF mapping', async () => {
 const app=Fastify(); await app.register(authRoutes); await app.register(formsRoutes);
 const login=await app.inject({method:'POST',url:'/api/auth/login',payload:{username:'dr.weber',password:'zebra-doctor'}});
 const headers={authorization:`Bearer ${login.json().token}`};
 for (const endpoint of ['preview','pdf']) {
  for (const observation of [null, {display:'CRP',value:42}, {value:'42'}]) {
   const input=structuredClone(fixture); input.patient.observations=[observation] as never[];
   const response=await app.inject({method:'POST',url:`/api/forms/de-offlabel-kostenuebernahme/${endpoint}`,headers,payload:{case:input}});
   expect(response.statusCode, `${endpoint}: ${JSON.stringify(observation)}`).toBe(400);
  }
 }
 await app.close();
});

it('leaves unverified approved indications blank in preview and editable PDFs', async () => {
 const { PDFDocument }=await import('pdf-lib');
 const app=Fastify(); await app.register(authRoutes); await app.register(formsRoutes);
 const login=await app.inject({method:'POST',url:'/api/auth/login',payload:{username:'dr.weber',password:'zebra-doctor'}});
 const headers={authorization:`Bearer ${login.json().token}`};
 for (const status of ['unknown','designation_only','revoked','withdrawn','guideline_only']) {
  const input=structuredClone(fixture); input.treatment.status=status;
  const payload={case:input};
  const result=await app.inject({method:'POST',url:'/api/forms/de-offlabel-kostenuebernahme/preview',headers,payload});
  expect(result.statusCode).toBe(200);
  expect(result.json().fields.find((f:{name:string})=>f.name==='approved_indication')).toMatchObject({value:'',source:'blank',needsReview:true});
  const response=await app.inject({method:'POST',url:'/api/forms/de-offlabel-kostenuebernahme/pdf',headers,payload});
  expect(response.statusCode).toBe(200);
  const pdf=await PDFDocument.load(response.rawPayload);
  expect(pdf.getForm().getTextField('approved_indication').getText() || '').toBe('');
 }
 const result=await app.inject({method:'POST',url:'/api/forms/de-offlabel-kostenuebernahme/preview',headers,payload:{case:fixture}});
 expect(result.json().fields.find((f:{name:string})=>f.name==='approved_indication').value).toBe(fixture.treatment.indicationText);
 await app.close();
});

it('re-validates the diagnosis against the knowledge base and uses its canonical name', async () => {
 const { PDFDocument }=await import('pdf-lib');
 const app=Fastify(); await app.register(authRoutes); await app.register(formsRoutes);
 const login=await app.inject({method:'POST',url:'/api/auth/login',payload:{username:'dr.weber',password:'zebra-doctor'}});
 const headers={authorization:`Bearer ${login.json().token}`};
 for (const endpoint of ['preview','pdf']) {
  const unknown=structuredClone(fixture); unknown.diagnosis={diseaseId:'ORPHA:999999999',name:'Granulomatosis with polyangiitis',icd10:'M31.3'};
  expect((await app.inject({method:'POST',url:`/api/forms/de-offlabel-kostenuebernahme/${endpoint}`,headers,payload:{case:unknown}})).statusCode).toBe(400);
 }
 // A mismatched name for a real id is replaced by the catalogue's canonical name.
 const mismatched=structuredClone(fixture); mismatched.diagnosis={diseaseId:'ORPHA:900',name:'Cystic fibrosis',icd10:'M31.3'};
 const result=await app.inject({method:'POST',url:'/api/forms/de-offlabel-kostenuebernahme/preview',headers,payload:{case:mismatched}});
 expect(result.statusCode).toBe(200);
 const text=JSON.stringify(result.json().fields);
 expect(text).not.toContain('Cystic fibrosis'); expect(text).toContain('Granulomatosis with polyangiitis');
 const pdf=await app.inject({method:'POST',url:'/api/forms/de-offlabel-kostenuebernahme/pdf',headers,payload:{case:mismatched}});
 const fields=(await PDFDocument.load(pdf.rawPayload)).getForm().getFields().map(f=>'getText' in f ? String((f as {getText:()=>string|undefined}).getText() ?? '') : '').join('\n');
 expect(fields).not.toContain('Cystic fibrosis');
 await app.close();
}, 120000);
