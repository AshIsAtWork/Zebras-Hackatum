import type { FastifyRequest } from 'fastify';
import type { FinalisedCase, Role } from '@zebra/shared';

interface AuthenticatedUser { username: string; role: Role; name: string }
const affiliations = new Map([
  ['dr.weber', { specialty: 'Rheumatology', institution: 'Zebras Teaching Clinic' }],
]);

/** Uses only the server session attached by requireRole, never the submitted draft. */
export function doctorProfile(req: FastifyRequest): FinalisedCase['physician'] {
  const user = (req as FastifyRequest & { user?: AuthenticatedUser }).user;
  if (user?.role !== 'doctor') return undefined;
  const affiliation = affiliations.get(user.username);
  return affiliation && { name: user.name, ...affiliation };
}
