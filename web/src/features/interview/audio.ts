// Patient voice playback: one shared <audio> element, full-MP3 blob downloads cached per turn.
// No streaming, no Web Speech API. Played slightly faster than recorded (TTS reads slowly), pitch preserved.
export const SPEEDS = { slow: 1.1, normal: 1.3, fast: 1.5 } as const;
export type Speed = keyof typeof SPEEDS;
const SPEED_KEY = 'zebras-voice-speed';
export function savedSpeed(): Speed {
  try {
    const v = localStorage.getItem(SPEED_KEY);
    if (v === 'slow' || v === 'fast') return v;
  } catch { /* Storage is optional. */ }
  return 'normal';
}
export function saveSpeed(speed: Speed) { try { localStorage.setItem(SPEED_KEY, speed); } catch { /* private mode */ } }

const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
let shared: HTMLAudioElement | null = null;

export function patientAudio(): HTMLAudioElement {
  if (!shared) {
    shared = new Audio();
    shared.preload = 'auto';
    shared.preservesPitch = true;
  }
  return shared;
}

/** Call synchronously inside a user gesture (e.g. the "Start interview" click) so later programmatic play() is allowed. */
export function unlockAudio() {
  const audio = patientAudio();
  audio.src = SILENT_WAV;
  audio.play().catch(() => { /* Unlock is best-effort; playback falls back to text. */ });
}

export type TtsCache = { load: (turnId: string) => Promise<string | null>; dispose: () => void };

/** Fetches each turn's complete MP3 once (bearer auth) and returns an object URL, or null when voice is unavailable. */
export function createTtsCache(token: string, sessionId: string, timeoutMs = 25000): TtsCache {
  const entries = new Map<string, Promise<string | null>>();
  const urls: string[] = [];
  let disposed = false;
  async function fetchTurn(turnId: string): Promise<string | null> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`/api/trainee/sessions/${encodeURIComponent(sessionId)}/tts/${encodeURIComponent(turnId)}`, {
        headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
      });
      if (!response.ok) return null;
      const blob = await response.blob(); // resolves only once the whole file has arrived
      if (!blob.size || disposed) return null;
      const url = URL.createObjectURL(blob.type.startsWith('audio/') ? blob : new Blob([blob], { type: 'audio/mpeg' }));
      urls.push(url);
      return url;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }
  return {
    load(turnId) {
      let entry = entries.get(turnId);
      if (!entry) {
        entry = fetchTurn(turnId).then(url => {
          if (!url) entries.delete(turnId);
          return url;
        });
        entries.set(turnId, entry);
      }
      return entry;
    },
    dispose() {
      disposed = true;
      urls.forEach(url => URL.revokeObjectURL(url));
      entries.clear();
    },
  };
}
