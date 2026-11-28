import { useState } from 'react';
import type { Contribution, CriteriaResult, DifferentialResult, DiseaseCandidate, Finding, NextStep, PatientContext } from '@zebra/shared';
import { doctorApi, type ResearchDiagnosis } from '../../api/doctor';
import { ExternalLink, RequestStatus, useLiveRequest } from '../../ui';

// Owner: doctor-UI slice (brief v2, approved). Shows relative likelihood % from the engine's softmax with an
// explicit "not calibrated" label; falls back to evidence points only when the engine returns no probabilities.
const CALIBRATION_NOTE = 'Relative likelihood among the candidates considered — not calibrated, not a diagnosis. Missing annotation is not evidence of absence.';
const signed = (value: number) => `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(2)}`;
const percent = (p: number) => p >= 0.995 ? '>99%' : p > 0 && p < 0.01 ? '<1%' : `${Math.round(p * 100)}%`;
/** Stable key so the live queries refire only when the evidence that is sent actually changes. */
export const evidenceKey = (findings: Finding[], context: PatientContext) =>
  JSON.stringify([findings.map(f => [f.hpoId, f.assertion, f.source, f.reliability]), context]);

function ContributionRow({ item }: { item: Contribution }) {
  const scored = item.kind !== 'neutral' && item.logLR !== 0;
  return <li className="z-contrib" data-kind={item.kind}>
    <span className="z-contrib-value">{scored ? signed(item.logLR) : item.kind === 'neutral' ? '0.00' : item.kind === 'supports' ? '+' : '−'}</span>
    <span><strong>{item.label}</strong>{item.frequency && <small className="z-freq">{item.frequency}</small>}
      <small>{item.reason}</small></span>
  </li>;
}

function CandidateRow({ candidate, rank, usePercent, selected, onSelect }: {
  candidate: DiseaseCandidate; rank: number; usePercent: boolean; selected: boolean; onSelect: () => void;
}) {
  const contributions = [...candidate.contributions].sort((a, b) => Math.abs(b.logLR) - Math.abs(a.logLR) || a.kind.localeCompare(b.kind));
  const width = usePercent ? Math.max(candidate.probability * 100, candidate.probability > 0 ? 0.6 : 0) : 0;
  return <li className="z-candidate" aria-current={selected || undefined}>
    <div className="z-candidate-head">
      <span className="z-rank" aria-hidden="true">{rank}</span>
      <div className="z-candidate-name">
        <h3>{candidate.name}</h3>
        <small>{candidate.diseaseId}
          {' · '}<span className="z-pos">{candidate.matchedCount} supporting</span>
          {' · '}<span className={candidate.contradictedCount ? 'z-neg' : undefined}>{candidate.contradictedCount} contradicting</span>
          {candidate.prior.prevalence && <> · <span className="z-nowrap">prevalence {candidate.prior.prevalence}</span></>}</small>
      </div>
      {usePercent
        ? <span className="z-likelihood" title={CALIBRATION_NOTE} aria-describedby="calibration-note">{percent(candidate.probability)}</span>
        : typeof candidate.matchScore === 'number' && <span className="z-likelihood z-points" title="Evidence-match points; not a probability">{candidate.matchScore} pts</span>}
    </div>
    {usePercent && <div className="z-bar" aria-hidden="true"><span style={{ width: `${width}%` }} /></div>}
    <div className="z-candidate-actions">
      <details className="z-why">
        <summary>Why: {contributions.filter(c => c.kind !== 'neutral').length} scored findings</summary>
        {contributions.length ? <><p className="z-meta">Reliability-weighted log-LR per finding</p>
          <ul className="z-contribs">{contributions.map((c, i) => <ContributionRow key={`${c.findingId}:${i}`} item={c} />)}</ul></>
          : <p className="z-meta">None returned.</p>}
        {Number.isFinite(candidate.prior.logPrior) && candidate.prior.logPrior !== 0 &&
          <p className="z-meta">Prevalence prior {signed(candidate.prior.logPrior)} (log)</p>}
      </details>
      <button className="z-button z-small" aria-pressed={selected} onClick={onSelect}
        aria-label={`${selected ? 'Selected' : 'Select'} ${candidate.name} for criteria, sources and paperwork`}>
        {selected ? 'Selected' : 'Select'}
      </button>
    </div>
  </li>;
}

export function Differential({ findings, context, selected, onSelect }: {
  findings: Finding[]; context: PatientContext; selected?: ResearchDiagnosis; onSelect: (value: ResearchDiagnosis) => void;
}) {
  const hasEvidence = findings.some(f => f.assertion !== 'uncertain');
  const key = evidenceKey(findings, context);
  const ranking = useLiveRequest<DifferentialResult>(key, hasEvidence ? signal => doctorApi.differential(findings, context, signal) : null);
  const data = hasEvidence ? ranking.data : undefined;
  const usePercent = !!data?.candidates.some(c => c.probability > 0);
  const top = data?.candidates[0];
  const criteriaTarget = selected ?? (top && { diseaseId: top.diseaseId, name: top.name });
  return <section className="z-section" id="differential" aria-labelledby="differential-title" aria-busy={ranking.pending}>
    <div className="z-section-head z-row-head">
      <div><h2 id="differential-title">Differential</h2>
        <p id="calibration-note" className="z-caption" title={CALIBRATION_NOTE}>{usePercent ? 'Relative likelihood · not calibrated' : 'Match points · not probabilities'}</p></div>
      <p className="z-live" role="status">{ranking.pending ? 'Updating…' : data?.timingMs !== undefined ? `${Math.round(data.timingMs)} ms` : ''}</p>
    </div>
    <div className="z-panel">
      {!hasEvidence && <p className="z-meta">Needs a present or absent finding.</p>}
      <RequestStatus pending={ranking.pending && !data} error={ranking.error} label="Ranking…" />
      {data && <>
        {data.candidates.length ? <ol className="z-candidates">{data.candidates.map((candidate, i) =>
          <CandidateRow key={candidate.diseaseId} candidate={candidate} rank={i + 1} usePercent={usePercent}
            selected={selected?.diseaseId === candidate.diseaseId}
            onSelect={() => onSelect({ diseaseId: candidate.diseaseId, name: candidate.name })} />)}</ol>
          : <p className="z-meta">No candidates.</p>}
        <p className="z-meta">{data.consideredCount.toLocaleString()} considered
          {Object.entries(data.knowledgeVersion).map(([source, version]) => ` · ${source} ${version}`)}</p>
      </>}
      {criteriaTarget && hasEvidence && <CriteriaCard key={criteriaTarget.diseaseId} disease={criteriaTarget} findings={findings} context={context}
        isTop={!selected} />}
    </div>
  </section>;
}

export function CriteriaCard({ disease, findings, context, isTop }: {
  disease: ResearchDiagnosis; findings: Finding[]; context: PatientContext; isTop: boolean;
}) {
  const result = useLiveRequest<CriteriaResult | null>(evidenceKey(findings, context) + disease.diseaseId,
    signal => doctorApi.criteria(disease.diseaseId, findings, context, signal));
  const data = result.data;
  if (!data) return result.error ? <p className="z-meta">Classification criteria unavailable: {result.error}</p> : null;
  const max = data.items.reduce((sum, item) => sum + Math.max(item.points, 0), 0) || data.threshold;
  const unknown = data.items.filter(item => item.met === null).length;
  return <section className="z-criteria" aria-labelledby="criteria-title">
    <div className="z-row-head">
      <div><h3 id="criteria-title">{data.name}</h3>
        <small>{isTop ? 'Top' : 'Selected'}: {disease.name} · classification, not diagnosis</small></div>
       <p className="z-verdict">
         <strong>{data.score}</strong> / threshold {data.threshold}
      </p>
    </div>
    <div className="z-meter" aria-hidden="true">
      <span style={{ width: `${Math.min(100, Math.max(0, data.score) / max * 100)}%` }} />
      <i style={{ left: `${Math.min(100, data.threshold / max * 100)}%` }} />
    </div>
    {unknown > 0 && <p className="z-meta">{unknown} unverified</p>}
    <ul className="z-criteria-items">{data.items.map(item => {
      const state = item.met === null ? 'unknown' : item.met ? 'met' : 'unmet';
      return <li key={item.label} data-state={state}>
        <span className="z-points-badge">{item.points > 0 ? `+${item.points}` : `−${Math.abs(item.points)}`}</span>
        <span>{item.label}</span>
        <span className="z-state">{state === 'unknown' ? 'Unknown' : state === 'met' ? 'Met' : 'Not met'}</span>
      </li>;
    })}</ul>
    <p className="z-meta">{data.caveat} <ExternalLink url={data.citation.url}>{data.citation.title}</ExternalLink></p>
  </section>;
}

const kindLabels: Record<NonNullable<NextStep['test']>['kind'], string> = {
  question: 'Question', exam: 'Exam', lab: 'Lab', imaging: 'Imaging', biopsy: 'Biopsy', genetic: 'Genetic', functional: 'Functional',
};
const invasiveLabels = { none: 'non-invasive', low: 'minimally invasive', medium: 'moderately invasive', high: 'invasive' } as const;

function separates(names: string[]) {
  if (!names.length) return '';
  const shown = names.slice(0, 3).join(' vs ');
  return names.length > 3 ? `${shown} +${names.length - 3} more` : shown;
}

export function NextSteps({ findings, context }: {
  findings: Finding[]; context: PatientContext;
}) {
  const hasEvidence = findings.some(f => f.assertion !== 'uncertain');
  const steps = useLiveRequest<NextStep[]>(evidenceKey(findings, context), hasEvidence ? signal => doctorApi.nextSteps(findings, context, signal) : null);
  const data = hasEvidence ? steps.data : undefined;
  return <section className="z-section" id="next-steps" aria-labelledby="next-title" aria-busy={steps.pending}>
    <div className="z-section-head"><h2 id="next-title">Suggested tests</h2></div>
    <div className="z-panel">
      {!hasEvidence && <p className="z-meta">Needs a present or absent finding.</p>}
      <RequestStatus pending={steps.pending && !data} error={steps.error} label="Loading…" />
      {data?.length === 0 && <p className="z-meta">None returned.</p>}
      {!!data?.length && <ol className="z-steps">{data.map(step => <li key={step.hpoId}>
        <div className="z-step-main">
          <div className="z-step-title">
            <strong>{step.test?.name ?? `Check: ${step.label}`}</strong>
            {step.test && <span className="z-badge" data-kind={step.test.kind}>{kindLabels[step.test.kind]}</span>}
          </div>
          <small>{step.label} ({step.hpoId})
            {step.test && ` · ${invasiveLabels[step.test.invasiveness]} · ${step.test.costTier} cost`}</small>
          {!!step.discriminates.length && <small>Separates {separates(step.discriminates)}</small>}
        </div>
      </li>)}</ol>}
    </div>
  </section>;
}
