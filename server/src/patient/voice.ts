// Speech in and out. OpenAI client is pinned to the public API; raw audio is never persisted.
import { toFile } from 'openai';
import { config, hasOpenAI } from '../config.js';
import type { Persona } from '../cases/schema.js';
import { openAIClient } from './model.js';
import type { Interview } from './session.js';

export function voiceAvailable() { return hasOpenAI(); }

export async function transcribe(bytes: Buffer, contentType: string): Promise<string> {
  const extension = contentType.includes('wav') ? 'wav' : contentType.includes('mp4') ? 'mp4' : 'webm';
  const result = await openAIClient(20_000).audio.transcriptions.create({ model: config.sttModel, file: await toFile(bytes, `interview.${extension}`, { type: contentType }), prompt: 'A medical student interviewing a patient in English.' });
  return result.text;
}

/** TTS delivery instructions from the persona's voice + the turn's emotion. */
export function deliveryInstructions(persona: Persona, emotion: string): string {
  const now = persona.voice.emotionDelivery[emotion];
  return [
    persona.voice.instructions,
    now ? `Right now: ${now}` : '',
    'Natural conversational pace, not slow. Speak it as a real person in a GP consultation, not a narrator. Spoken fillers like "um", "er", "hm" are part of the line; "—" is a short break; "…" means trailing off.',
  ].filter(Boolean).join(' ');
}

export interface Speech { audio: Buffer; voice: string; instructions: string }
/** Complete mp3 for one patient turn (buffered so the client gets Content-Length and the whole file). */
export async function speak(session: Interview, turnId: string): Promise<Speech | undefined> {
  const turn = session.opening?.turnId === turnId ? session.opening : session.entries.find(e => e.turn.turnId === turnId)?.turn;
  if (!turn) return undefined;
  const { persona } = session;
  const instructions = deliveryInstructions(persona, turn.emotion);
  const response = await openAIClient(30_000).audio.speech.create({ model: config.ttsModel, voice: persona.voice.openaiVoice, input: turn.reply, instructions, response_format: 'mp3' });
  const audio = Buffer.from(await response.arrayBuffer());
  if (!audio.length) throw new Error('empty speech response');
  return { audio, voice: persona.voice.openaiVoice, instructions };
}
