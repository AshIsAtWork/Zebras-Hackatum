// Composition root only: register plugins and module routes. No business logic here.
import Fastify from 'fastify';
import { config, hasOpenAI } from './config.js';
import { authRoutes } from './auth/index.js';
import { knowledgeRoutes } from './knowledge/routes.js';
import { engineRoutes } from './engine/routes.js';
import { sourcesRoutes } from './sources/routes.js';
import { fhirRoutes } from './fhir/routes.js';
import { formsRoutes } from './forms/routes.js';
import { patientRoutes } from './patient/routes.js';

if (process.env.FHIR_BASE_URL) {
  throw new Error('External FHIR is disabled in this local research demo.');
}
const app = Fastify({ logger: { level: 'info' }, disableRequestLogging: true, bodyLimit: 20 * 1024 * 1024 });
app.get('/api/health', async () => ({ ok: true, openai: hasOpenAI() }));
for (const r of [authRoutes, knowledgeRoutes, engineRoutes, sourcesRoutes, fhirRoutes, formsRoutes, patientRoutes]) {
  await app.register(r);
}
await app.listen({ port: config.port, host: '127.0.0.1' });
