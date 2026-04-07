import { timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';

export function requireAdminToken(adminToken: string | undefined): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!adminToken) {
      return reply.code(403).send({ error: 'Admin endpoints are disabled (ADMIN_TOKEN not configured)' });
    }

    const authHeader = request.headers.authorization;

    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      return reply.code(401).send({ error: 'Missing or malformed Authorization header' });
    }

    const provided = authHeader.slice('Bearer '.length);

    if (!safeEqual(provided, adminToken)) {
      return reply.code(401).send({ error: 'Invalid admin token' });
    }
  };
}

function safeEqual(a: string, b: string): boolean {
  const aBuffer = Buffer.from(a, 'utf8');
  const bBuffer = Buffer.from(b, 'utf8');
  const maxLen = Math.max(aBuffer.length, bBuffer.length);
  const aPadded = Buffer.alloc(maxLen);
  const bPadded = Buffer.alloc(maxLen);
  aBuffer.copy(aPadded);
  bBuffer.copy(bPadded);
  return timingSafeEqual(aPadded, bPadded) && aBuffer.length === bBuffer.length;
}
