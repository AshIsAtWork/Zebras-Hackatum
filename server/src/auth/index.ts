// Demo auth: in-memory tokens. Role is enforced server-side on every route via requireRole().
import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Role } from '@zebra/shared';

const USERS: Record<string, { password: string; role: Role; name: string }> = {
  'dr.weber': { password: 'zebra-doctor', role: 'doctor', name: 'Dr. Anna Weber' },
  'student.lee': { password: 'zebra-trainee', role: 'trainee', name: 'Sam Lee' },
};
const sessions = new Map<string, { username: string; role: Role; name: string }>();

export function requireRole(...roles: Role[]) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const s = sessions.get(token);
    if (!s) return reply.code(401).send({ error: 'unauthenticated' });
    if (!roles.includes(s.role)) return reply.code(403).send({ error: 'forbidden for role ' + s.role });
    (req as any).user = s;
  };
}

export async function authRoutes(app: FastifyInstance) {
  app.post('/api/auth/login', async (req, reply) => {
    const { username, password } = (req.body ?? {}) as { username?: string; password?: string };
    const u = username ? USERS[username] : undefined;
    if (!u || u.password !== password) return reply.code(401).send({ error: 'invalid credentials' });
    const token = crypto.randomBytes(24).toString('hex');
    sessions.set(token, { username: username!, role: u.role, name: u.name });
    return { token, role: u.role, name: u.name };
  });
  app.get('/api/auth/me', { preHandler: requireRole('doctor', 'trainee') }, async (req) => (req as any).user);
}
