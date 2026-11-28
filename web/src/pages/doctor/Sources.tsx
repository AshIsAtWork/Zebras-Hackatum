import { useEffect, useState } from 'react';
import type { Citation, DiseaseFit, DiseaseInfo, Finding, ImageRef, Treatment, TreatmentReport } from '@zebra/shared';
import { doctorApi, type ResearchDiagnosis } from '../../api/doctor';
import { Citations, ExternalLink, externalUrl, RequestStatus, useRequest } from '../../ui';

const treatmentStatus: Record<Treatment['status'], string> = {
  authorised: 'Authorised', off_label: 'Off-label', guideline_only: 'Guideline only',
  revoked: 'Revoked', withdrawn: 'Withdrawn', designation_only: 'Designation only · not authorisation', unknown: 'Status unknown',
};

const ORPHA_ID = /^ORPHA:\d+$/;

/** Manual entry resolves to exactly one catalogue record; the canonical id + name are what get selected. */
export function DiseaseSelection({ selected, onSelect }: {
  selected?: ResearchDiagnosis; onSelect: (diagnosis?: ResearchDiagnosis) => void;
}) {
  const [id, setId] = useState('');
  const [query, setQuery] = useState('');
  const search = useRequest<ResearchDiagnosis[]>();
  useEffect(() => {
    if (query.trim().length < 2) { search.reset(); return; }
    const timer = window.setTimeout(() => void search.run(signal => doctorApi.searchDiseases(query.trim(), signal)), 250);
    return () => { window.clearTimeout(timer); search.reset(); };
  }, [query]);
  const lookup = useRequest<DiseaseInfo>();
  const normalised = id.trim().toUpperCase();
  const valid = ORPHA_ID.test(normalised);
  const found = lookup.data?.diseaseId === normalised && lookup.data.name.trim() ? lookup.data : undefined;
  return <>
    {selected ? <div className="z-actions z-selected" role="status">
      <span><strong>{selected.name}</strong> <small>{selected.diseaseId}</small></span>
      <button type="button" className="z-link-button" onClick={() => onSelect()}>Clear</button>
    </div> : <p className="z-meta">No disease selected.</p>}
    <label>Disease<input value={query} onChange={event => setQuery(event.target.value)}
      placeholder="Search by name" autoComplete="off" /></label>
    <RequestStatus pending={search.pending} error={search.error} label="Searching…" />
    {search.data && !search.data.length && <p className="z-meta">No matches.</p>}
    {!!search.data?.length && <ul className="z-read-list" aria-label="Disease search results">{search.data.map(item =>
      <li key={item.diseaseId}><button type="button" className="z-link-button" onClick={() => {
        onSelect({ diseaseId: item.diseaseId, name: item.name }); setQuery('');
      }}>{item.name} · {item.diseaseId}</button></li>)}</ul>}
    <details className="z-details" open={!selected || undefined}>
      <summary>Orphanet ID</summary>
      <form className="z-actions z-inner" onSubmit={event => {
        event.preventDefault();
        if (valid) void lookup.run(signal => doctorApi.disease(normalised, signal)).then(result => {
          if (result?.diseaseId === normalised) {
            onSelect({ diseaseId: result.diseaseId, name: result.name });
            setId('');
            lookup.reset();
          }
        });
      }}>
        <label className="z-grow">Orphanet ID<input required maxLength={30} placeholder="ORPHA:900" value={id}
          aria-describedby="disease-id-hint" onChange={e => { setId(e.target.value); lookup.reset(); }} /></label>
        <button className="z-button" disabled={!valid || lookup.pending}>{lookup.pending ? 'Looking up…' : 'Look up'}</button>
      </form>
      <p id="disease-id-hint" className="z-meta">{id.trim() && !valid ? 'Format: ORPHA:900' : ''}</p>
      {lookup.error && <p className="z-error" role="alert">{lookup.error.includes('404') ? `No record for ${normalised}.` : lookup.error}</p>}
      {lookup.data && !found && <p className="z-error" role="alert">No matching record.</p>}
      {found && <div className="z-result z-actions" role="status">
        <span className="z-grow"><strong>{found.name}</strong> <small>{found.diseaseId}{found.synonyms.length ? ` · also: ${found.synonyms.slice(0, 3).join(', ')}` : ''}</small></span>
        <button type="button" className="z-button z-primary z-small" onClick={() => { onSelect({ diseaseId: found.diseaseId, name: found.name }); setId(''); lookup.reset(); }}>
          Select</button>
      </div>}
    </details>
  </>;
}

const LIVE_TITLE = /EMA medicine record|EMA orphan designation|FDA drug label/i;
/** Curated rows are team-reviewed files with guideline/label citations; live rows come straight from EMA/openFDA feeds. */
export function treatmentProvenance(item: Treatment) {
  const live = item.evidence.filter(e => LIVE_TITLE.test(e.title));
  const kind = live.length === 0 ? 'curated' : live.length === item.evidence.length ? 'live' : 'mixed';
  const dates = item.evidence.map(e => e.version ?? e.retrievedAt?.slice(0, 10)).filter((d): d is string => !!d);
  return { kind, date: dates[0] } as const;
}
const provenanceLabels = { curated: 'Curated', live: 'Live registry', mixed: 'Curated + live' };

// Evidence URLs identify source records even when generic names and statuses coincide.
const treatmentIdentity = (item: Treatment) => JSON.stringify([
  item.evidence.map(e => e.url).sort(), item.activeSubstance, item.indicationText ?? '',
]);

export function DiseaseSources({ disease, findings, age, selectedTreatment, onTreatment, onCitations }: {
  disease: ResearchDiagnosis; findings: Finding[]; age?: number; selectedTreatment?: Treatment;
  onTreatment: (value?: Treatment) => void; onCitations: (items: Citation[]) => void;
}) {
  const knowledge = useRequest<DiseaseInfo>();
  const summary = useRequest<Awaited<ReturnType<typeof doctorApi.summary>>>();
  const fit = useRequest<DiseaseFit>();
  const treatments = useRequest<TreatmentReport>();
  const evidence = useRequest<Citation[]>();
  const images = useRequest<ImageRef[]>();
  const [citationStatus, setCitationStatus] = useState('');
  const [trialFilter, setTrialFilter] = useState('');
  const [literatureFilter, setLiteratureFilter] = useState('');
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const reference = await knowledge.run(s => doctorApi.disease(disease.diseaseId, s));
      if (cancelled) return;
      const synonyms = reference?.synonyms ?? [];
      void treatments.run(s => doctorApi.treatments(disease, synonyms, age, s));
      void images.run(s => doctorApi.images(disease, synonyms, s));
    })();
    void summary.run(s => doctorApi.summary(disease.name, s));
    void evidence.run(s => doctorApi.evidence(disease.name, s));
    return () => { cancelled = true; };
  }, [disease.diseaseId, disease.name, age]);
  useEffect(() => { void fit.run(s => doctorApi.fit(disease.diseaseId, findings, s)); }, [disease.diseaseId, findings]);
  const dateValue = (value?: string) => {
    const year = value?.match(/^\d{4}/)?.[0];
    return year ? Date.parse(value!) || Date.parse(year) : 0;
  };
  const trials = [...(treatments.data?.trials ?? [])]
    .filter(item => `${item.title} ${item.status}`.toLowerCase().includes(trialFilter.toLowerCase().trim()))
    .sort((a, b) => dateValue(b.completionDate) - dateValue(a.completionDate) || dateValue(b.lastUpdate) - dateValue(a.lastUpdate));
  const literature = [...(evidence.data ?? [])]
    .filter(item => item.title.toLowerCase().includes(literatureFilter.toLowerCase().trim()))
    .sort((a, b) => dateValue(b.version) - dateValue(a.version));
  return <div className="z-source-list">
    <details className="z-details" open><summary>Reference and fit</summary>
      <div className="z-inner">
        <RequestStatus pending={knowledge.pending} error={knowledge.error} label="Loading…" />
        {knowledge.data && <>
          <p>{knowledge.data.summary}</p>
          {knowledge.data.mechanism && <p>{knowledge.data.mechanism}</p>}
          <Citations items={knowledge.data.sources} />
        </>}
        <RequestStatus pending={summary.pending} error={summary.error} label="Loading summary…" />
        
        {summary.data && <p>{summary.data.summary} <ExternalLink url={summary.data.url}>{summary.data.source}</ExternalLink></p>}
        <RequestStatus pending={fit.pending} error={fit.error} label="Comparing…" />
        {fit.data && <ul className="z-read-list">
          <li><strong>Not recorded:</strong> {fit.data.missingFindings.map(f => f.label).join(', ') || '—'}</li>
          <li><strong>Conflicting:</strong> {fit.data.contradictingFindings.map(f => f.label).join(', ') || '—'}</li>
        </ul>}
      </div>
    </details>
    <details className="z-details" open><summary>Treatments and trials</summary>
      <div className="z-inner">
        <RequestStatus pending={treatments.pending} error={treatments.error} label="Loading…" />
        {treatments.data && <>
          <p className="z-meta">Source records, not advice · retrieved {treatments.data.retrievedAt.slice(0, 10)} · trial region Germany</p>
          {!!treatments.data.warnings.length && <ul className="z-notice">{treatments.data.warnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul>}
          <h3>Treatments</h3>
          {!treatments.data.treatments.length && <p className="z-meta">None returned (not proof none exist).</p>}
          <ul className="z-read-list">{treatments.data.treatments.map((item, index) => {
            const identity = treatmentIdentity(item);
            const chosen = !!selectedTreatment && treatmentIdentity(selectedTreatment) === identity;
            const canReference = item.status === 'authorised' || item.status === 'off_label' || item.status === 'guideline_only';
            const provenance = treatmentProvenance(item);
            const conflict = item.notes?.match(/Potential status conflict[^.]*\.[^.]*\./)?.[0];
            const notes = conflict ? item.notes!.replace(conflict, '').trim() : item.notes;
            return <li key={`${identity}:${index}`} className="z-treatment" aria-current={chosen || undefined}>
              <div className="z-row-head"><strong>{item.name}</strong>
                <span className="z-tags">
                  <span className="z-status" data-status={item.status}>{treatmentStatus[item.status]}</span>
                  <span className="z-tag">{item.region}</span>
                  <span className="z-tag" data-provenance={provenance.kind}>{provenanceLabels[provenance.kind]}</span>
                </span></div>
              <small>{provenance.kind === 'curated' ? 'Curated' : 'Regulator feed'}
                {provenance.date ? ` · dated ${provenance.date}` : ''}
                {` · checked ${treatments.data!.retrievedAt.slice(0, 10)} · `}
                <ExternalLink url={item.evidence[0]?.url}>Source record {index + 1}</ExternalLink></small>
              {item.indicationText && (item.indicationText.length <= 260
                ? <p><strong>Indication:</strong> {item.indicationText}</p>
                : <details className="z-clamp"><summary>Indication</summary><p>{item.indicationText}</p></details>)}
              {notes && <p>{notes}</p>}
              {conflict && <p className="z-notice" role="note"><strong>Source conflict.</strong> {conflict}</p>}
              <Citations items={item.evidence} />
              {(canReference || chosen) && <button className="z-button z-small" aria-pressed={chosen} onClick={() => onTreatment(chosen ? undefined : item)}>
                {chosen ? 'Remove from draft' : 'Add to draft'}
              </button>}
            </li>;
          })}</ul>
          <h3>Trials</h3>
          <label>Filter<input value={trialFilter} onChange={event => setTrialFilter(event.target.value)} /></label>
          {trialFilter && !trials.length && <p className="z-meta">No matches.</p>}
          {!treatments.data.trials.length && <p className="z-meta">None returned.</p>}
          <ul className="z-read-list">{trials.map(trial => <li key={`${trial.registry}:${trial.id}`}>
            <ExternalLink url={trial.url}>{trial.title}</ExternalLink>
            <small>{trial.registry === 'ctgov' ? 'ClinicalTrials.gov' : 'CTIS'} · {trial.id} · {trial.status}{trial.phase && ` · ${trial.phase}`}{trial.completionDate && ` · ${trial.completionType === 'ESTIMATED' ? 'Estimated completion' : trial.completionType === 'ACTUAL' ? 'Completed' : 'Registry completion date'} ${trial.completionDate}`}{trial.lastUpdate && ` · Updated ${trial.lastUpdate}`}</small>
            {trial.matchNote && <p>{trial.matchNote}</p>}
            {trial.locations.some(location => Boolean(location.city || location.facility || location.country)) && <p>{trial.locations.map(location =>
              [location.facility, location.city, location.country, location.status].filter(Boolean).join(', ')).filter(Boolean).join(' · ')}</p>}
          </li>)}</ul>
        </>}
      </div>
    </details>
    <details className="z-details"><summary>Literature and figures</summary>
      <div className="z-inner">
        <RequestStatus pending={evidence.pending} error={evidence.error} label="Loading…" />
        {evidence.data?.length === 0 && <p className="z-meta">No citations.</p>}
        {!!evidence.data?.length && <label>Filter<input value={literatureFilter} onChange={event => setLiteratureFilter(event.target.value)} /></label>}
        {literatureFilter && evidence.data?.length && !literature.length ? <p className="z-meta">No matches.</p> : null}
        {!!literature.length && <ul className="z-read-list">{literature.map(item => <li key={item.url}>
          <Citations items={[item]} />
          <button className="z-button z-small" onClick={() => { onCitations([item]); setCitationStatus(`Added to draft: ${item.title}`); }}>Add to draft</button>
        </li>)}</ul>}
        <p className="z-inline-status" role="status">{citationStatus}</p>
        <RequestStatus pending={images.pending} error={images.error} label="Loading figures…" />
        {images.data?.length === 0 && <p className="z-meta">No licensed figures found.</p>}
        {!!images.data?.length && <ul className="z-read-list">{images.data.map(image => <li key={image.url}>
          {externalUrl(image.thumbUrl || image.url) && <img className="z-source-image" src={externalUrl(image.thumbUrl || image.url)}
            loading="lazy" referrerPolicy="no-referrer" alt={image.caption} />}
          <ExternalLink url={image.sourceUrl}>{image.caption || 'Figure source'}</ExternalLink>
          <small>{image.attribution} · {image.license}</small>
        </li>)}</ul>}
      </div>
    </details>
  </div>;
}
