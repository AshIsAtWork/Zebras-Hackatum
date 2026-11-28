import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { ExtractedHistory, PatientTurn } from '@zebra/shared';
import { createTtsCache, patientAudio, saveSpeed, savedSpeed, SPEEDS, unlockAudio, type Speed, type TtsCache } from './audio';
import { useVoiceInput, voiceSupported } from './voice';
import './interview.css';

export { unlockAudio } from './audio';

type Props = {
  token: string;
  caseId: string;
  personaId?: string;
  caseTitle?: string;
  personaName?: string;
  onFinished: (sessionId: string) => void;
};
type Phase = 'loading' | 'playing' | 'done';
type Message = {
  id: string;
  role: 'clinician' | 'patient';
  text: string;
  pending?: boolean;
  turnId?: string;
  emotion?: string;
  roundTripMs?: number;
  modelMs?: number;
  phase?: Phase;
};
type StartResult = { sessionId: string; persona?: { name?: string }; opening: PatientTurn };

async function api<T>(token: string, path: string, body?: BodyInit, contentType?: string, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, ...(contentType ? { 'Content-Type': contentType } : {}) }, body, signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Server unreachable. Try again.');
  }
  if (!response.ok) {
    let message = `Request failed (${response.status}). Try again.`;
    try {
      const data: unknown = await response.json();
      if (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string') message = data.error;
    } catch { /* Keep the fallback. */ }
    if (response.status === 401) window.dispatchEvent(new Event('zebra:unauthorized'));
    throw new Error(message);
  }
  return response.json() as Promise<T>;
}

const seconds = (ms?: number) => ms === undefined ? '' : `${(ms / 1000).toFixed(1)} s`;
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const isTypingTarget = (target: EventTarget | null) => target instanceof HTMLElement &&
  (target.isContentEditable || target.closest('input, textarea, select, button, a[href], summary, [role="button"], [contenteditable]') !== null);

function MicIcon() {
  return <svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
  </svg>;
}

/** Patient text revealed word by word; `shown` = number of words visible. */
function RevealText({ text, shown }: { text: string; shown: number }) {
  const parts = useMemo(() => text.split(/(\s+)/), [text]);
  let word = 0;
  return <p className="iv-text">{parts.map((part, i) => {
    if (/^\s+$/.test(part) || !part) return part;
    const visible = word++ < shown;
    return <span key={i} className={visible ? 'iv-w iv-w-on' : 'iv-w'}>{part}</span>;
  })}</p>;
}

export function InterviewRoom({ token, caseId, personaId, caseTitle, personaName, onFinished }: Props) {
  const [speed, setSpeed] = useState<Speed>(savedSpeed);
  const speedRef = useRef<Speed>(speed);
  const [sessionId, setSessionId] = useState('');
  const [patientName, setPatientName] = useState(personaName ?? '');
  const [messages, setMessages] = useState<Message[]>([]);
  const [reveal, setReveal] = useState<{ id: string; shown: number } | null>(null);
  const [announce, setAnnounce] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [needsUnlock, setNeedsUnlock] = useState(false);
  const [voiceOk, setVoiceOk] = useState<boolean | null>(null);
  const [paused, setPaused] = useState(true);
  const [history, setHistory] = useState<ExtractedHistory['facts']>([]);
  const [historyOpen] = useState(() => window.matchMedia?.('(min-width: 900px)').matches ?? true);
  const [coarsePointer] = useState(() => window.matchMedia?.('(pointer: coarse)').matches ?? false);
  const tts = useRef<TtsCache | null>(null);
  const playToken = useRef(0);
  const speaking = useRef<string | null>(null);
  const loadingAudio = useRef<string | null>(null);
  const live = useRef(true);
  const threadEnd = useRef<HTMLLIElement | null>(null);
  const textInput = useRef<HTMLInputElement | null>(null);
  const base = `/api/trainee/sessions/${encodeURIComponent(sessionId)}`;

  const setPhase = useCallback((id: string, phase: Phase) => {
    setMessages(current => current.map(m => m.id === id ? { ...m, phase } : m));
  }, []);

  /** Stops patient audio immediately and shows the rest of its text. */
  const stopPlayback = useCallback(() => {
    playToken.current++;
    const audio = patientAudio();
    audio.onended = null;
    audio.pause();
    const id = speaking.current;
    speaking.current = null;
    if (id) setPhase(id, 'done');
    if (loadingAudio.current) setPhase(loadingAudio.current, 'done');
    loadingAudio.current = null;
    setReveal(null);
  }, [setPhase]);

  /** Fetches the full MP3, then plays it while revealing the reply word by word in step with the audio clock. */
  const playTurn = useCallback(async (message: Message) => {
    if (!message.turnId || !tts.current) { setPhase(message.id, 'done'); return; }
    stopPlayback();
    const ticket = ++playToken.current;
    loadingAudio.current = message.id;
    const url = await tts.current.load(message.turnId);
    if (ticket !== playToken.current || !live.current) return;
    const words = message.text.split(/\s+/).filter(Boolean).length;
    if (!url) { loadingAudio.current = null; setPhase(message.id, 'done'); setAnnounce(`Patient: ${message.text}`); return; }
    const audio = patientAudio();
    audio.src = url;
    audio.defaultPlaybackRate = 1;
    audio.preservesPitch = true;
    audio.playbackRate = SPEEDS[speedRef.current];
    try {
      await audio.play();
    } catch (err) {
      if (ticket !== playToken.current) return;
      loadingAudio.current = null;
      setPhase(message.id, 'done');
      setAnnounce(`Patient: ${message.text}`);
      if (err instanceof DOMException && err.name === 'NotAllowedError') setNeedsUnlock(true);
      return;
    }
    if (ticket !== playToken.current) { audio.pause(); return; }
    loadingAudio.current = null;
    setNeedsUnlock(false);
    speaking.current = message.id;
    setPhase(message.id, 'playing');
    setAnnounce(`Patient: ${message.text}`);
    const finish = () => {
      if (ticket !== playToken.current) return;
      speaking.current = null;
      setPhase(message.id, 'done');
      setReveal(null);
    };
    audio.onended = finish;
    if (reducedMotion()) { setReveal({ id: message.id, shown: Infinity }); return; }
    const startedAt = performance.now();
    const estimate = Math.max(1.2, words * 0.36);
    let last = -1;
    const frame = () => {
      if (ticket !== playToken.current) return;
      const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : estimate;
      const elapsed = audio.currentTime > 0 ? audio.currentTime : (performance.now() - startedAt) / 1000;
      const shown = Math.min(words, Math.ceil(words * Math.min(1, (elapsed + 0.12) / duration)));
      if (shown !== last) { last = shown; setReveal({ id: message.id, shown }); }
      if (!audio.ended && !audio.paused) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, [setPhase, stopPlayback]);

  const refreshHistory = useCallback(async (id: string) => {
    try {
      const data = await api<ExtractedHistory>(token, `/api/trainee/sessions/${encodeURIComponent(id)}/history`);
      if (live.current) setHistory(data.facts);
    } catch { /* The panel keeps its last state. */ }
  }, [token]);

  const addPatientTurn = useCallback((turn: PatientTurn, roundTripMs: number) => {
    const message: Message = {
      id: turn.turnId, role: 'patient', text: turn.reply, turnId: turn.turnId, emotion: turn.emotion,
      roundTripMs, modelMs: turn.latencyMs, phase: 'loading',
    };
    void tts.current?.load(turn.turnId); // prefetch at once
    setMessages(current => [...current, message]);
    void playTurn(message);
  }, [playTurn]);

  // Health: hide the microphone when the server has no speech service.
  useEffect(() => {
    const controller = new AbortController();
    api<{ openai?: boolean }>(token, '/api/health', undefined, undefined, controller.signal)
      .then(health => setVoiceOk(health.openai === true && voiceSupported()))
      .catch(err => { if ((err as Error).name !== 'AbortError') setVoiceOk(false); });
    return () => controller.abort();
  }, [token]);

  // Session start; the user's "Start interview" click already unlocked audio.
  useEffect(() => {
    live.current = true;
    const controller = new AbortController();
    setSessionId(''); setMessages([]); setError(''); setHistory([]);
    const t0 = performance.now();
    api<StartResult>(token, '/api/trainee/sessions', JSON.stringify({ caseId, ...(personaId ? { personaId } : {}) }), 'application/json', controller.signal)
      .then(result => {
        if (!live.current) return;
        tts.current?.dispose();
        tts.current = createTtsCache(token, result.sessionId);
        if (result.persona?.name) setPatientName(result.persona.name);
        setSessionId(result.sessionId);
        addPatientTurn(result.opening, performance.now() - t0);
        void refreshHistory(result.sessionId);
      })
      .catch(err => { if (live.current && (err as Error).name !== 'AbortError') setError((err as Error).message || 'Could not start the interview.'); });
    return () => {
      live.current = false;
      controller.abort();
      stopPlayback();
      tts.current?.dispose();
      tts.current = null;
    };
  }, [token, caseId, personaId, attempt]);

  useEffect(() => { threadEnd.current?.scrollIntoView({ block: 'end', behavior: reducedMotion() ? 'auto' : 'smooth' }); }, [messages.length, busy]);

  async function ask(question: string) {
    const trimmed = question.trim();
    if (!trimmed || !sessionId || busy) return;
    stopPlayback();
    setBusy(true); setError('');
    const id = `q-${crypto.randomUUID()}`;
    setMessages(current => [...current, { id, role: 'clinician', text: trimmed }]);
    setText(current => current.trim() === trimmed ? '' : current);
    const t0 = performance.now();
    try {
      const turn = await api<PatientTurn>(token, `${base}/turn`, JSON.stringify({ text: trimmed }), 'application/json');
      if (!live.current) return;
      addPatientTurn(turn, performance.now() - t0);
      void refreshHistory(sessionId);
    } catch (err) {
      if (!live.current) return;
      setMessages(current => current.filter(m => m.id !== id));
      setText(current => current || trimmed);
      setError((err as Error).message || 'Could not send. Try again.');
    } finally { if (live.current) setBusy(false); }
  }

  async function sendAudio(blob: Blob, mime: string) {
    if (!sessionId) return;
    setBusy(true); setError('');
    const id = `q-${crypto.randomUUID()}`;
    setMessages(current => [...current, { id, role: 'clinician', text: '', pending: true }]);
    const t0 = performance.now();
    try {
      const result = await api<{ transcript: string; turn: PatientTurn }>(token, `${base}/audio`, blob, mime);
      if (!live.current) return;
      setMessages(current => current.map(m => m.id === id ? { ...m, text: result.transcript, pending: false } : m));
      addPatientTurn(result.turn, performance.now() - t0);
      void refreshHistory(sessionId);
    } catch (err) {
      if (!live.current) return;
      setMessages(current => current.filter(m => m.id !== id));
      setError((err as Error).message || 'Could not send the recording. Try again or type.');
    } finally { if (live.current) setBusy(false); }
  }

  const voice = useVoiceInput({
    canCapture: Boolean(sessionId) && !busy && voiceOk === true,
    handsFreeActive: !paused,
    patientSpeaking: () => speaking.current !== null,
    onBargeIn: stopPlayback,
    onUtterance: (blob, mime) => void sendAudio(blob, mime),
    onError: setError,
  });

  // Push-to-talk on Space, never while typing in a field.
  useEffect(() => {
    if (voice.mode !== 'ptt' || voiceOk !== true) return;
    let held = false;
    const down = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || isTypingTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      if (!event.repeat) { held = true; void voice.start(); }
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || !held) return;
      held = false;
      event.preventDefault();
      voice.stop(true);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { if (held) voice.stop(false); window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, [voice.mode, voice.start, voice.stop, voiceOk]);

  function finish() {
    stopPlayback();
    voice.release();
    onFinished(sessionId);
  }

  function enableAudio() {
    unlockAudio();
    setNeedsUnlock(false);
    const last = [...messages].reverse().find(m => m.role === 'patient');
    if (last) void playTurn(last);
  }

  const recording = voice.state === 'recording';
  const handsFree = voice.mode === 'handsfree';
  const waiting = busy && !messages.some(m => m.pending);
  const micLabel = handsFree ? (paused ? 'Resume listening' : 'Pause listening') : 'Hold to talk';
  const micStatus = !sessionId ? '' : busy ? (messages.some(m => m.pending) ? 'Transcribing…' : '') : recording ? (handsFree ? 'Hearing you…' : 'Release to send')
    : handsFree ? (paused ? 'Paused' : 'Listening') : coarsePointer ? 'Hold to talk' : 'Hold Space to talk';
  const opening = !sessionId && !error;
  const categories = [...new Set(history.map(f => f.category))];

  return <section className="iv" aria-labelledby="iv-title">
    <header className="iv-bar">
      <div className="iv-who">
        <h1 id="iv-title">{patientName || 'Patient'}</h1>
        {caseTitle && <span>{caseTitle}</span>}
      </div>
      <div className="iv-bar-actions">
        <div className="iv-seg" role="group" aria-label="Patient voice speed">
          {(['slow', 'normal', 'fast'] as Speed[]).map(s => <button key={s} type="button" aria-pressed={speed === s}
            onClick={() => { setSpeed(s); speedRef.current = s; saveSpeed(s); patientAudio().playbackRate = SPEEDS[s]; }}>{s[0].toUpperCase() + s.slice(1)}</button>)}
        </div>
        {voiceOk && <div className="iv-seg" role="group" aria-label="Voice input">
          <button type="button" aria-pressed={!handsFree} onClick={() => { voice.setMode('ptt'); setPaused(false); }}>Push to talk</button>
          <button type="button" aria-pressed={handsFree} disabled={!sessionId || busy} onClick={() => { voice.setMode('handsfree'); setPaused(false); }}>Hands-free</button>
        </div>}
        <button className="tr-secondary iv-end" type="button" disabled={!sessionId || busy} onClick={finish}>End interview</button>
      </div>
    </header>

    <div className="iv-body">
      <div className="iv-main">
        <ol className="iv-thread" aria-label="Conversation">
          {messages.map(message => {
            const isReveal = reveal?.id === message.id;
            const loading = message.role === 'patient' && message.phase === 'loading';
            return <li key={message.id} className={`iv-msg iv-msg-${message.role}`}>
              <div className="iv-meta">
                <span className="iv-who-label">{message.role === 'patient' ? patientName || 'Patient' : 'You'}</span>
                {message.emotion && <span>{message.emotion}</span>}
                {message.roundTripMs !== undefined && <span className="iv-latency" title={`Round trip ${seconds(message.roundTripMs)} · model ${seconds(message.modelMs)}`}>{seconds(message.roundTripMs)}</span>}
                {message.role === 'patient' && message.phase === 'done' && message.turnId && voiceOk &&
                  <button type="button" className="iv-replay" onClick={() => void playTurn(message)} aria-label="Replay patient audio">Replay</button>}
              </div>
              {message.pending ? <p className="iv-typing" aria-label="Transcribing"><i /><i /><i /></p>
                : loading ? <p className="iv-typing" aria-label="Patient is answering"><i /><i /><i /></p>
                : message.role === 'patient' && message.phase === 'playing'
                  ? <RevealText text={message.text} shown={isReveal ? reveal.shown : 0} />
                  : <p className="iv-text">{message.text}</p>}
            </li>;
          })}
          {(opening || waiting) && <li className="iv-msg iv-msg-patient">
            <div className="iv-meta"><span className="iv-who-label">{patientName || 'Patient'}</span></div>
            <p className="iv-typing" aria-label="Patient is answering"><i /><i /><i /></p>
          </li>}
          <li ref={threadEnd} className="iv-end-anchor" aria-hidden="true" />
        </ol>
        <div className="iv-sr" aria-live="polite" aria-atomic="true">{announce}</div>

        <div className="iv-controls">
          {error && <p className="iv-error" role="alert">{error}{!sessionId && <> <button type="button" className="tr-text-button" onClick={() => setAttempt(n => n + 1)}>Retry</button></>}</p>}
          {needsUnlock && <button type="button" className="tr-secondary iv-unlock" onClick={enableAudio}>Play audio</button>}
          <div className="iv-compose">
            {voiceOk && <div className="iv-mic-wrap">
              <button type="button" ref={el => { voice.levelSink.current = el; }}
                className={`iv-mic${recording ? ' iv-mic-rec' : ''}${handsFree && !paused ? ' iv-mic-live' : ''}`}
                aria-label={micLabel} aria-pressed={handsFree ? !paused : recording} disabled={!sessionId || (busy && !handsFree)}
                onPointerDown={event => {
                  if (handsFree || event.button !== 0) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  void voice.start();
                }}
                onPointerUp={() => { if (!handsFree) voice.stop(true); }}
                onPointerCancel={() => { if (!handsFree) voice.stop(false); }}
                onLostPointerCapture={() => { if (!handsFree) voice.stop(false); }}
                onBlur={() => { if (!handsFree) voice.stop(false); }}
                onKeyDown={event => {
                  if (!handsFree && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    if (!event.repeat) void voice.start();
                  }
                }}
                onKeyUp={event => { if (!handsFree && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); voice.stop(true); } }}
                onClick={() => { if (handsFree) setPaused(p => !p); }}
                onContextMenu={event => event.preventDefault()}>
                <MicIcon />
              </button>
              <span className="iv-mic-status" role="status">{micStatus}</span>
            </div>}
            <form className="iv-type" onSubmit={(event: FormEvent) => { event.preventDefault(); void ask(text); }}>
              <label htmlFor="iv-question" className="iv-sr">Question</label>
              <input id="iv-question" ref={textInput} value={text} onChange={event => setText(event.target.value)} autoComplete="off"
                placeholder={voiceOk ? 'Or type a question' : 'Type a question'} maxLength={2000} disabled={!sessionId} />
              <button className="tr-button" type="submit" disabled={!sessionId || !text.trim() || busy}>Send</button>
            </form>
          </div>
        </div>
      </div>

      <aside className="iv-history" aria-labelledby="iv-history-title">
        <details open={historyOpen || undefined}>
          <summary><h2 id="iv-history-title">History <span>{history.length}</span></h2></summary>
          {history.length === 0 ? <p className="iv-empty">Nothing elicited yet.</p> : categories.map(category => <div key={category} className="iv-hcat">
            <h3>{category.replace(/_/g, ' ')}</h3>
            <ul>{history.filter(f => f.category === category).map(f => <li key={f.factId} title={`“${f.patientWords}”`}>
              <span>{f.label}</span><small>T{f.turn}</small>
            </li>)}</ul>
          </div>)}
        </details>
      </aside>
    </div>
  </section>;
}
