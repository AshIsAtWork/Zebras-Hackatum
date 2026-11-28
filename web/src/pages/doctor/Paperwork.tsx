import { useEffect, useState } from 'react';
import type { FinalisedCase, FormPreview, FormTemplateInfo } from '@zebra/shared';
import { doctorApi } from '../../api/doctor';
import { RequestStatus, useRequest } from '../../ui';

const statusText: Record<string, string> = {
  authorised: 'authorised', off_label: 'off-label', guideline_only: 'guideline only', revoked: 'revoked',
  withdrawn: 'withdrawn', designation_only: 'orphan designation only', unknown: 'status unknown',
};
const profileFields = new Set(['patient', 'birthdate', 'member_id', 'insurer', 'physician', 'specialty', 'institution']);

export function Paperwork({ draft, onClearCitations, onGenerated }: { draft: FinalisedCase; onClearCitations: () => void; onGenerated?: () => void }) {
  const templates = useRequest<FormTemplateInfo[]>();
  const preview = useRequest<FormPreview>();
  const pdf = useRequest<Blob>();
  const [templateId, setTemplate] = useState('');
  const [confirmedFor, setConfirmedFor] = useState('');
  // Keep corrections separate from generated values, scoped to the disease and template.
  const [overrides, setOverrides] = useState<Record<string, Record<string, string>>>({});
  const [preparedFor, setPreparedFor] = useState('');
  const [download, setDownload] = useState<{ url: string; blob: Blob }>();
  const template = templates.data?.find(item => item.id === templateId);
  const draftKey = JSON.stringify(draft);
  const scope = JSON.stringify([draft.diagnosis.diseaseId, draft.diagnosis.name, templateId]);
  const corrections = overrides[scope] ?? {};
  const previewKey = JSON.stringify([templateId, draftKey]);
  const confirmationKey = JSON.stringify([previewKey, corrections]);
  const confirmed = confirmedFor === confirmationKey && preparedFor === previewKey;
  useEffect(() => { void templates.run(doctorApi.templates); }, []);
  useEffect(() => {
    if (!templateId && templates.data?.length) setTemplate(templates.data[0].id);
  }, [templateId, templates.data]);
  useEffect(() => {
    setConfirmedFor('');
    setDownload(undefined);
    pdf.reset();
    if (templateId) void prepare();
    else preview.reset();
  }, [previewKey]);
  useEffect(() => {
    if (!pdf.data) return;
    const url = URL.createObjectURL(pdf.data);
    setDownload({ url, blob: pdf.data });
    return () => URL.revokeObjectURL(url);
  }, [pdf.data]);

  async function prepare() {
    setConfirmedFor('');
    setDownload(undefined);
    pdf.reset();
    setPreparedFor('');
    const result = await preview.run(signal => doctorApi.preview(templateId, draft, signal));
    if (result) setPreparedFor(previewKey);
  }

  const previewData = preparedFor === previewKey && preview.data?.templateId === templateId ? preview.data : undefined;
  const fields = Object.fromEntries((previewData?.fields ?? []).map(field =>
    [field.name, !profileFields.has(field.name) && Object.hasOwn(corrections, field.name) ? corrections[field.name] : field.value]));
  const hiddenCorrections = previewData && Object.keys(corrections).filter(name => !previewData.fields.some(field => field.name === name && !profileFields.has(name)));
  return <div className="z-panel">
    <div className="z-selected">
      <strong>{draft.diagnosis.name}</strong>
      {' '}<small>{draft.diagnosis.diseaseId}</small>
      {draft.treatment ? <p>Treatment: <strong>{draft.treatment.activeSubstance}</strong>
        {' · '}{draft.treatment.region} · <span className="z-status" data-status={draft.treatment.status}>{statusText[draft.treatment.status] ?? draft.treatment.status}</span>
        {draft.treatment.indicationText && <><br /><small>Indication: {draft.treatment.indicationText}</small></>}</p>
        : <p className="z-meta">No treatment selected</p>}
      {!!draft.evidence.length && <p>{draft.evidence.length} citations · <button type="button" className="z-link-button" onClick={onClearCitations}>Clear</button></p>}
    </div>
    <RequestStatus pending={templates.pending} error={templates.error} label="Loading…" />
    {templates.error && <button className="z-button" onClick={() => void templates.run(doctorApi.templates)}>Retry</button>}
    {templates.data?.length === 0 && <p className="z-meta">No templates.</p>}
    {!!templates.data?.length && <form className="z-actions z-inner" onSubmit={event => { event.preventDefault(); void prepare(); }}>
      <label className="z-grow">Template<select required value={templateId} disabled={preview.pending || pdf.pending} onChange={event => {
        setTemplate(event.target.value); setConfirmedFor(''); setDownload(undefined); preview.reset(); pdf.reset();
      }}>
        <option value="">Choose a template</option>
        {templates.data.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select></label>
      {preview.error && <button className="z-button" disabled={!template || preview.pending || pdf.pending}>Retry</button>}
    </form>}
    <RequestStatus pending={preview.pending} error={preview.error} label="Preparing…" />
    {previewData && <div className="z-result">
      <p className="z-meta">{previewData.stats.blank} blank · nothing invented · review generated text</p>
      {Object.keys(corrections).length > 0 && <p className="z-meta" role="status">Your corrections are kept for this disease and template while this case is open; they are not saved on reload. Review them against the updated case before generating a PDF.</p>}
      {!!hiddenCorrections?.length && <p className="z-meta" role="status">Some saved corrections are not present in this preview: {hiddenCorrections.join(', ')}. They remain available if those fields return.</p>}
      <div className="z-draft-fields">{[...new Set(previewData.fields.map(field => field.section))].map((section, index) => <details key={section} open={index === 0 || undefined}>
        <summary>{section}</summary>
        <div className="z-stack z-inner">{previewData.fields.filter(field => field.section === section).map(field => <label key={field.name}>
          {field.label}<small>{profileFields.has(field.name) ? 'Profile' : field.source === 'ai' ? 'Generated · review' : field.source === 'blank' ? 'Blank' : field.needsReview ? 'Review' : 'Case'}</small>
          <textarea rows={fields[field.name]?.length > 95 ? 4 : 2} readOnly={profileFields.has(field.name)} disabled={pdf.pending} maxLength={12000} value={fields[field.name] ?? ''} onChange={event => {
            const value = event.target.value;
            setOverrides(current => ({ ...current, [scope]: { ...current[scope], [field.name]: value } }));
            setConfirmedFor(''); setDownload(undefined); pdf.reset();
          }} />
        </label>)}</div>
      </details>)}</div>
      <label className="z-check"><input type="checkbox" checked={confirmed} disabled={pdf.pending} onChange={e => {
        setConfirmedFor(e.target.checked ? confirmationKey : ''); if (!e.target.checked) { setDownload(undefined); pdf.reset(); }
      }} /> Fields reviewed · demo draft, not an official form</label>
      <div className="z-actions z-inner">
        <button className="z-button z-primary" disabled={!confirmed || pdf.pending}
          onClick={() => void pdf.run(signal => doctorApi.pdf(templateId, draft, Object.fromEntries(Object.entries(fields).filter(([name]) => !profileFields.has(name))), signal)).then(blob => { if (blob) onGenerated?.(); })}>Generate PDF</button>
        {confirmed && download && download.blob === pdf.data &&
          <><a className="z-button" href={download.url} target="_blank" rel="noreferrer">Open</a>
            <a className="z-button" download={`zebra-${templateId}-draft.pdf`} href={download.url}>Download</a></>}
      </div>
      <RequestStatus pending={pdf.pending} error={pdf.error} label="Generating…" />
    </div>}
  </div>;
}
