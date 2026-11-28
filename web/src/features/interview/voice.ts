// Microphone capture for the interview: push-to-talk and hands-free (energy VAD).
import { useCallback, useEffect, useRef, useState } from 'react';

export type VoiceMode = 'ptt' | 'handsfree';
export type MicState = 'idle' | 'listening' | 'recording';

const MIN_UTTERANCE_MS = 350;
const SILENCE_TO_SEND_MS = 800;
const TICK_MS = 30;

function pickMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
}

export const voiceSupported = () => Boolean(navigator.mediaDevices?.getUserMedia) && Boolean(pickMime());

type Options = {
  /** False while a question is in flight; hands-free stops listening and push-to-talk is ignored. */
  canCapture: boolean;
  handsFreeActive: boolean;
  /** True while the patient's audio plays: VAD requires stronger, longer speech before treating it as barge-in. */
  patientSpeaking: () => boolean;
  onBargeIn: () => void;
  onUtterance: (audio: Blob, mime: string) => void;
  onError: (message: string) => void;
};

export function useVoiceInput(options: Options) {
  const [mode, setModeState] = useState<VoiceMode>(() => {
    try { return localStorage.getItem('zebra.voiceMode') === 'handsfree' ? 'handsfree' : 'ptt'; } catch { return 'ptt'; }
  });
  const [state, setState] = useState<MicState>('idle');
  const opts = useRef(options);
  opts.current = options;
  const stream = useRef<Promise<MediaStream> | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const voicedMs = useRef(0);
  const vad = useRef<{ ctx: AudioContext; timer: number } | null>(null);
  const levelSink = useRef<HTMLElement | null>(null);
  const alive = useRef(true);
  const generation = useRef(0);

  const getStream = useCallback(() => {
    if (!stream.current) {
      stream.current = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const pending = stream.current;
      pending.catch(() => { if (stream.current === pending) stream.current = null; });
    }
    return stream.current;
  }, []);

  const start = useCallback(async () => {
    if (recorder.current || !opts.current.canCapture) return;
    const ticket = generation.current;
    const mime = pickMime();
    if (!mime) { opts.current.onError('Recording is not supported in this browser. Type your question.'); return; }
    opts.current.onBargeIn();
    let media: MediaStream;
    try { media = await getStream(); } catch { if (ticket === generation.current) opts.current.onError('Microphone blocked. Allow access or type your question.'); return; }
    if (!alive.current || ticket !== generation.current || !opts.current.canCapture || recorder.current) return;
    const rec = new MediaRecorder(media, { mimeType: mime });
    const chunks: BlobPart[] = [];
    const startedAt = performance.now();
    rec.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    rec.onstop = () => {
      const keep = (rec as MediaRecorder & { keep?: boolean }).keep !== false;
      const duration = performance.now() - startedAt;
      if (keep && alive.current && opts.current.canCapture && (mode !== 'handsfree' || opts.current.handsFreeActive) && duration >= MIN_UTTERANCE_MS && chunks.length) opts.current.onUtterance(new Blob(chunks, { type: mime }), mime.split(';')[0]);
    };
    recorder.current = rec;
    voicedMs.current = 0;
    rec.start();
    setState('recording');
  }, [getStream, mode]);

  const stop = useCallback((send = true) => {
    generation.current++;
    const rec = recorder.current;
    if (rec) {
      recorder.current = null;
      (rec as MediaRecorder & { keep?: boolean }).keep = send;
      if (rec.state !== 'inactive') rec.stop();
      setState(vad.current ? 'listening' : 'idle');
    }
    if (!vad.current) {
      const pending = stream.current;
      stream.current = null;
      void pending?.then(media => media.getTracks().forEach(track => track.stop())).catch(() => undefined);
    }
  }, []);

  const stopVad = useCallback(() => {
    if (!vad.current) return;
    window.clearInterval(vad.current.timer);
    void vad.current.ctx.close().catch(() => undefined);
    vad.current = null;
    levelSink.current?.style.setProperty('--level', '0');
  }, []);

  const startVad = useCallback(async () => {
    if (vad.current) return;
    const ticket = generation.current;
    let media: MediaStream;
    try { media = await getStream(); } catch { if (ticket === generation.current) opts.current.onError('Microphone blocked. Allow access or type your question.'); return; }
    if (!alive.current || ticket !== generation.current || !opts.current.canCapture || !opts.current.handsFreeActive || vad.current) return;
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(media).connect(analyser);
    const buffer = new Float32Array(analyser.fftSize);
    let noise = 0.008;
    let aboveMs = 0;
    let silenceMs = 0;
    const timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buffer);
      let sum = 0;
      for (const sample of buffer) sum += sample * sample;
      const rms = Math.sqrt(sum / buffer.length);
      levelSink.current?.style.setProperty('--level', Math.min(1, rms * 12).toFixed(3));
      const speaking = opts.current.patientSpeaking();
      if (!recorder.current) {
        if (!opts.current.canCapture) { aboveMs = 0; return; }
        const on = Math.max(0.015, noise * 3) * (speaking ? 2 : 1);
        if (rms > on) aboveMs += TICK_MS;
        else { aboveMs = 0; noise = noise * 0.95 + rms * 0.05; }
        if (aboveMs >= (speaking ? 210 : 90)) { aboveMs = 0; silenceMs = 0; void start(); }
        return;
      }
      const off = Math.max(0.01, noise * 2);
      if (rms < off) silenceMs += TICK_MS;
      else { silenceMs = 0; voicedMs.current += TICK_MS; }
      if (silenceMs >= SILENCE_TO_SEND_MS) { silenceMs = 0; stop(voicedMs.current >= 250); }
    }, TICK_MS);
    vad.current = { ctx, timer };
    setState(current => current === 'recording' ? current : 'listening');
  }, [getStream, start, stop]);

  const setMode = useCallback((next: VoiceMode) => {
    setModeState(next);
    try { localStorage.setItem('zebra.voiceMode', next); } catch { /* Preference only. */ }
  }, []);

  const release = useCallback(() => {
    stop(false);
    stopVad();
    const pending = stream.current;
    stream.current = null;
    void pending?.then(media => media.getTracks().forEach(track => track.stop())).catch(() => undefined);
    setState('idle');
  }, [stop, stopVad]);

  // A saved preference is not permission to activate the microphone.
  useEffect(() => {
    if (mode !== 'handsfree' || !options.handsFreeActive || !options.canCapture) { release(); return; }
    void startVad();
    return release;
  }, [mode, options.handsFreeActive, options.canCapture, startVad, release]);

  // Leaving the room releases the microphone.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stop(false);
      stopVad();
      void stream.current?.then(media => media.getTracks().forEach(track => track.stop())).catch(() => undefined);
      stream.current = null;
    };
  }, [stop, stopVad]);

  // Release a stuck recording when the window loses focus mid-hold.
  useEffect(() => {
    const blur = () => { if (mode === 'ptt') stop(false); };
    window.addEventListener('blur', blur);
    return () => window.removeEventListener('blur', blur);
  }, [mode, stop]);

  return { mode, setMode, state, start, stop, release, levelSink };
}
