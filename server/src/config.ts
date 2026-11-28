// Central config. All model names are env-overridable; verify against GET /v1/models.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '../..');
export const DATA_DIR = path.join(ROOT, 'data');
export const RAW_DIR = path.join(DATA_DIR, 'raw'); // downloaded upstream files (gitignored)
export const CACHE_DIR = path.join(DATA_DIR, 'cache'); // HTTP/API caches (gitignored)

export const config = {
  port: Number(process.env.PORT ?? 8787),
  openaiKey: process.env.OPENAI_API_KEY ?? '',
  textModel: process.env.OPENAI_TEXT_MODEL ?? 'gpt-5-mini',
  ttsModel: process.env.OPENAI_TTS_MODEL ?? 'gpt-4o-mini-tts',
  sttModel: process.env.OPENAI_STT_MODEL ?? 'gpt-4o-transcribe',
  ncbiKey: process.env.NCBI_API_KEY ?? '',
};
export const hasOpenAI = () => config.openaiKey.length > 0;
