import { PDFDocument, StandardFonts, rgb, type PDFPage, type PDFFont } from 'pdf-lib';
import { identityFields, type Template } from './templates.js';
import type { MappedField } from './mapping.js';

const legal = 'Rechtsgrundlagen (zur Prüfung): § 2 Abs. 1a SGB V; Kriterien der BSG-Rechtsprechung zum Off-Label-Use (schwerwiegende Erkrankung, keine zugelassene Alternative, begründete Aussicht auf Behandlungserfolg); Prüfung G-BA AM-RL Anlage VI; ggf. Begutachtung durch den Medizinischen Dienst. Muster 16 ist die Verordnung, nicht dieser Antrag. Ein Off-Label-Antrag ist nicht in jedem Fall gesetzlich vorgeschrieben, aber bei unsicherer Kostenübernahme empfehlenswert.';
// Standard PDF fonts use WinAnsi. Preserve supported German text and degrade unsupported symbols safely.
function safe(text: string, font: PDFFont) { return [...text].map(ch => { try { font.encodeText(ch); return ch; } catch { return '?'; } }).join(''); }
function wrap(text: string, font: PDFFont, size: number, width: number) {
 const lines: string[] = []; let line = '';
 for (const word of text.split(/\s+/)) { const next = line ? `${line} ${word}` : word; if (line && font.widthOfTextAtSize(next,size) > width) { lines.push(line); line = word; } else line = next; } if (line) lines.push(line); return lines;
}
export async function renderPdf(template: Template, fields: MappedField[], overrides: Record<string,string> = {}) {
 const pdf = await PDFDocument.create(); const font = await pdf.embedFont(StandardFonts.Helvetica); const bold = await pdf.embedFont(StandardFonts.HelveticaBold); const form = pdf.getForm();
 let page: PDFPage; let y = 0; let section = ''; const stamp = new Date().toISOString();
 const newPage = () => { page = pdf.addPage([595,842]); y=758;
  page.drawText('ENTWURF – Demo – ärztliche Prüfung erforderlich', {x:35,y:815,size:9,font:bold,color:rgb(.66,.18,.13)});
  page.drawText('DRAFT – physician must review', {x:35,y:802,size:9,font:bold,color:rgb(.66,.18,.13)});
  page.drawText(safe(template.title,bold),{x:35,y:780,size:13,font:bold,color:rgb(.08,.15,.2)});
  page.drawText(`Erstellt mit Zebras (Forschungsprototyp) · ${stamp}`,{x:35,y:22,size:8,font,color:rgb(.35,.4,.42)});
 };
 newPage();
 if (template.notice) { page!.drawText(safe(template.notice,bold),{x:35,y:y-5,size:9,font:bold,color:rgb(.65,.15,.12)}); y-=25; }
 if (template.id === 'de-offlabel-kostenuebernahme') { const lines=wrap(legal,font,8,510); for(const l of lines) {page!.drawText(l,{x:40,y,size:8,font,color:rgb(.25,.3,.32)});y-=11;} y-=12; }
 for (const spec of template.fields) {
  const mapped = fields.find(f=>f.name===spec.name)!; const identity = identityFields.has(spec.name);
  const value = !identity && Object.hasOwn(overrides,spec.name) ? overrides[spec.name] : mapped.value;
  const height = spec.type === 'multiline' ? 64 : 23;
  const header = section !== spec.section;
  if (y < height + 90 + (header?24:0)) { newPage(); section=''; }
  if (section !== spec.section) { section=spec.section; page!.drawText(safe(section,bold),{x:35,y,size:11,font:bold,color:rgb(.08,.26,.3)}); y-=20; }
  page!.drawText(safe(spec.label,font),{x:38,y,size:9,font,color:rgb(.15,.19,.2)}); y-=height+5;
  const input = form.createTextField(spec.name); if (spec.type==='multiline') input.enableMultiline();
  if (value) input.setText(safe(value,font));
  if (identity) input.enableReadOnly();
  input.addToPage(page!,{x:38,y,width:519,height,font,borderWidth:0.7,borderColor:rgb(.65,.7,.7),backgroundColor:!value && spec.required ? rgb(1,.96,.75) : rgb(.97,.98,.98),textColor:rgb(.1,.12,.14)});
  input.setFontSize(spec.type==='multiline' ? 8 : 10);
  if (!value && spec.required) { page!.drawText('Bitte ergänzen / Please complete',{x:400,y:y+height+5,size:7,font,color:rgb(.55,.31,.05)}); }
  else if (mapped.needsReview && value) {page!.drawText('Ärztlich prüfen / Review',{x:410,y:y+height+5,size:7,font,color:rgb(.55,.31,.05)});}
  y-=19;
 }
 form.updateFieldAppearances(font); return pdf.save();
}
