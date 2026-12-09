import type { FastifyReply, FastifyRequest } from 'fastify';
import { getAuth } from 'firebase-admin/auth';

export interface AuthUser {
  uid: string;
  tenantId: string;
  role: string;
}

export interface TokenVerifier {
  verifyIdToken(token: string): Promise<AuthUser>;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
  }
}

export class FirebaseTokenVerifier implements TokenVerifier {
  async verifyIdToken(token: string): Promise<AuthUser> {
    const decoded = await getAuth().verifyIdToken(token);
    const tenantId = decoded.tenantId;
    const role = decoded.role;
    if (typeof tenantId !== 'string' || !tenantId) {
      throw new Error('Token sin custom claim tenantId');
    }
    return {
      uid: decoded.uid,
      tenantId,
      role: typeof role === 'string' ? role : 'member',
    };
  }
}

export function createRequireTenantAuth(verifier: TokenVerifier) {
  return async function requireTenantAuth(request: FastifyRequest, reply: FastifyReply) {
    const header = request.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      return reply.code(401).send({ error: 'Missing Bearer token' });
    }
    const token = header.slice('Bearer '.length).trim();
    try {
      request.authUser = await verifier.verifyIdToken(token);
    } catch {
      return reply.code(401).send({ error: 'Invalid or unauthorized token' });
    }
  };
}
