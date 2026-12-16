// src/services/auth/firebaseServerAuth.ts
import type { NextRequest } from 'next/server';
import {
  createRemoteJWKSet,
  decodeProtectedHeader,
  jwtVerify,
  type JWTVerifyGetKey,
} from 'jose';
import {
  firestoreRestClient,
  FirestoreRestError,
  getFirebaseProjectId,
  type FirestoreDbClient,
} from '@/src/services/firebase/firestoreRestClient';
import type {
  AuthenticatedEsticaSession,
  EsticaRole,
  EsticaUnitRecord,
  EsticaUserRecord,
} from '@/src/types/auth';

// Endpoint oficial das chaves públicas JWK do Firebase Secure Token Service
const FIREBASE_JWKS_URL = new URL(
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
);

const firebaseJwks: JWTVerifyGetKey = createRemoteJWKSet(FIREBASE_JWKS_URL);

export class AuthHttpError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'AuthHttpError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface VerifiedFirebaseToken {
  uid: string;
  email?: string;
  idToken: string;
}

export type VerifyTokenFn = (
  idToken: string
) => Promise<{ uid: string; email?: string }>;

export interface ServerAuthDeps {
  db: FirestoreDbClient;
  verifyToken?: VerifyTokenFn;
}

/**
 * Valida a assinatura e todas as declarações exigidas do ID Token Firebase
 * utilizando chaves públicas oficiais (sem chave privada do Admin SDK).
 *
 * Nota: a validação pública de JWT garante integridade criptográfica e expiração
 * (`exp`), mas não consulta revogação instantânea de sessão; por isso, o perfil
 * `active` no Firestore é validado em todas as requisições.
 */
export async function verifyFirebaseIdTokenWithPublicKeys(
  idToken: string,
  projectIdOverride?: string,
  keySet: JWTVerifyGetKey = firebaseJwks
): Promise<{ uid: string; email?: string }> {
  const projectId = projectIdOverride ?? getFirebaseProjectId();
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  // Suporte exclusivo a testes em Firebase Auth Emulator local (nunca em produção)
  if (
    process.env.NODE_ENV !== 'production' &&
    process.env.FIREBASE_AUTH_EMULATOR_HOST
  ) {
    const parts = idToken.split('.');
    if (parts.length !== 3) {
      throw new AuthHttpError(401, 'INVALID_TOKEN', 'Token malformado.');
    }
    const payload = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8')
    ) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      auth_time?: number;
      email?: string;
    };
    const now = Math.floor(Date.now() / 1000);
    if (
      payload.aud !== projectId ||
      payload.iss !== expectedIssuer ||
      !payload.sub ||
      typeof payload.exp !== 'number' ||
      payload.exp <= now ||
      typeof payload.iat !== 'number' ||
      payload.iat > now + 300 ||
      typeof payload.auth_time !== 'number' ||
      payload.auth_time > now + 300
    ) {
      throw new AuthHttpError(
        401,
        'SESSION_EXPIRED',
        'Token do emulador inválido ou expirado.'
      );
    }
    return { uid: payload.sub, email: payload.email };
  }

  let protectedHeader: { alg?: string; kid?: string };
  try {
    protectedHeader = decodeProtectedHeader(idToken);
  } catch {
    throw new AuthHttpError(401, 'INVALID_TOKEN', 'Cabeçalho JWT inválido.');
  }

  if (protectedHeader.alg !== 'RS256' || !protectedHeader.kid) {
    throw new AuthHttpError(
      401,
      'INVALID_TOKEN_HEADER',
      'Token rejeitado: algoritmo ou identificador de chave (kid) inválido.'
    );
  }

  try {
    const { payload } = await jwtVerify(idToken, keySet, {
      algorithms: ['RS256'],
      issuer: expectedIssuer,
      audience: projectId,
      clockTolerance: 60,
    });

    const now = Math.floor(Date.now() / 1000);
    const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
    const iat = payload.iat;
    const exp = payload.exp;
    const authTime = payload.auth_time;

    if (!sub) {
      throw new AuthHttpError(401, 'INVALID_TOKEN_SUB', 'Token sem identificador de usuário (sub).');
    }
    if (typeof exp !== 'number' || exp <= now - 60) {
      throw new AuthHttpError(401, 'SESSION_EXPIRED', 'Token expirado.');
    }
    if (typeof iat !== 'number' || iat > now + 300) {
      throw new AuthHttpError(401, 'INVALID_TOKEN_IAT', 'Declaração iat inválida.');
    }
    if (typeof authTime !== 'number' || authTime > now + 300) {
      throw new AuthHttpError(
        401,
        'INVALID_TOKEN_AUTH_TIME',
        'Declaração auth_time inválida.'
      );
    }

    return {
      uid: sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
    };
  } catch (err) {
    if (err instanceof AuthHttpError) throw err;
    const code = (err as { code?: string })?.code ?? '';
    if (code === 'ERR_JWT_EXPIRED') {
      throw new AuthHttpError(
        401,
        'SESSION_EXPIRED',
        'Sua sessão expirou. Faça login novamente.'
      );
    }
    throw new AuthHttpError(
      401,
      'INVALID_TOKEN',
      'Token de autenticação inválido ou não verificável.'
    );
  }
}

function mapUnitDoc(id: string, data: Record<string, unknown>): EsticaUnitRecord {
  return {
    // O ID do documento é a chave canônica (é o que as regras do Firestore consultam).
    unidade_id: String(id || data.unidade_id),
    nome_unidade: String(data.nome_unidade || data.nome || ''),
    cidade: String(data.cidade || ''),
    uf: String(data.uf || ''),
    active: data.active === true,
    created_at: typeof data.created_at === 'string' ? data.created_at : undefined,
    updated_at: typeof data.updated_at === 'string' ? data.updated_at : undefined,
  };
}

function normalizeRole(rawRole: unknown): EsticaRole | null {
  if (rawRole === 'admin' || rawRole === 'franqueado') {
    return rawRole;
  }
  return null;
}

export async function resolveUserAndUnitsByUid(
  uid: string,
  tokenEmail: string | undefined,
  idToken: string,
  db: FirestoreDbClient = firestoreRestClient
): Promise<AuthenticatedEsticaSession> {
  const userSnap = await db.getDocument<Record<string, unknown>>(
    `users/${uid}`,
    idToken
  );

  if (!userSnap.exists || !userSnap.data) {
    throw new AuthHttpError(
      403,
      'USER_PROFILE_NOT_FOUND',
      'Usuário autenticado sem perfil cadastrado em users/{uid}.'
    );
  }

  const rawUser = userSnap.data;
  if (rawUser.active !== true) {
    throw new AuthHttpError(
      403,
      'ACCOUNT_INACTIVE',
      'Esta conta está inativa. Contate a administração da franqueadora.'
    );
  }

  const role = normalizeRole(rawUser.role);
  if (!role) {
    throw new AuthHttpError(
      403,
      'INVALID_ROLE',
      'Perfil de usuário inválido. Esperado: admin ou franqueado.'
    );
  }

  const authorizedIds = Array.isArray(rawUser.authorized_unidade_ids)
    ? rawUser.authorized_unidade_ids.filter((v): v is string => typeof v === 'string')
    : undefined;

  const userRecord: EsticaUserRecord = {
    user_id: uid,
    email: String(rawUser.email || tokenEmail || ''),
    nome: String(rawUser.nome || rawUser.email || tokenEmail || 'Usuário'),
    role,
    unidade_id: typeof rawUser.unidade_id === 'string' ? rawUser.unidade_id : null,
    authorized_unidade_ids: authorizedIds,
    active: true,
    created_at:
      typeof rawUser.created_at === 'string' ? rawUser.created_at : undefined,
    updated_at:
      typeof rawUser.updated_at === 'string' ? rawUser.updated_at : undefined,
  };

  if (role === 'franqueado') {
    if (!userRecord.unidade_id) {
      throw new AuthHttpError(
        403,
        'UNIT_NOT_LINKED',
        'Franqueado sem unidade_id vinculada no cadastro.'
      );
    }

    const unitSnap = await db.getDocument<Record<string, unknown>>(
      `units/${userRecord.unidade_id}`,
      idToken
    );

    if (!unitSnap.exists || !unitSnap.data) {
      throw new AuthHttpError(
        403,
        'UNIT_NOT_FOUND',
        'Unidade vinculada não encontrada no cadastro.'
      );
    }

    const unit = mapUnitDoc(unitSnap.id, unitSnap.data);
    if (!unit.active) {
      throw new AuthHttpError(
        403,
        'UNIT_INACTIVE',
        'A unidade vinculada está inativa.'
      );
    }

    return {
      user: userRecord,
      unit,
      authorized_units: [unit],
      auth_mode: 'firebase_auth',
    };
  }

  // Perfil admin. Quando authorized_unidade_ids existe, o admin é restrito a essas
  // unidades (as regras do Firestore negam a listagem geral de units para ele):
  // cada unidade é lida individualmente. Sem a lista, consulta todas as unidades ativas.
  let authorizedUnits: EsticaUnitRecord[];
  if (authorizedIds && authorizedIds.length > 0) {
    const uniqueIds = Array.from(new Set(authorizedIds));
    const snaps = await Promise.all(
      uniqueIds.map((id) =>
        db
          .getDocument<Record<string, unknown>>(`units/${id}`, idToken)
          .catch(() => ({ id, exists: false, data: null }))
      )
    );
    authorizedUnits = snaps
      .filter((s) => s.exists && s.data)
      .map((s) => mapUnitDoc(s.id, s.data as Record<string, unknown>))
      .filter((u) => u.active);
  } else {
    const unitRows = await db.runQuery<Record<string, unknown>>(
      'units',
      [{ field: 'active', op: 'EQUAL', value: true }],
      idToken
    );
    authorizedUnits = unitRows.map((row) => mapUnitDoc(row.id, row.data));
  }

  authorizedUnits.sort((a, b) => a.nome_unidade.localeCompare(b.nome_unidade));

  const primaryUnit = userRecord.unidade_id
    ? authorizedUnits.find((u) => u.unidade_id === userRecord.unidade_id) ??
      authorizedUnits[0] ??
      null
    : authorizedUnits[0] ?? null;

  return {
    user: userRecord,
    unit: primaryUnit,
    authorized_units: authorizedUnits,
    admin_restricted: Boolean(authorizedIds && authorizedIds.length > 0),
    auth_mode: 'firebase_auth',
  };
}

export function requireAdminSession(session: AuthenticatedEsticaSession): void {
  if (session.user.role !== 'admin') {
    throw new AuthHttpError(
      403,
      'ADMIN_REQUIRED',
      'Acesso restrito aos administradores da franqueadora.'
    );
  }
}

export async function requireAuthenticatedSession(
  req: NextRequest,
  deps?: ServerAuthDeps
): Promise<{ session: AuthenticatedEsticaSession; idToken: string }> {
  const authHeader = req.headers.get('authorization');
  const bearerToken =
    authHeader && authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : null;

  if (!bearerToken) {
    throw new AuthHttpError(
      401,
      'UNAUTHENTICATED',
      'Cabeçalho Authorization: Bearer não informado.'
    );
  }

  const verifyFn = deps?.verifyToken ?? verifyFirebaseIdTokenWithPublicKeys;
  const decoded = await verifyFn(bearerToken);
  const db = deps?.db ?? firestoreRestClient;

  const session = await resolveUserAndUnitsByUid(
    decoded.uid,
    decoded.email,
    bearerToken,
    db
  );

  return { session, idToken: bearerToken };
}

export function handleAuthOrConfigError(err: unknown): {
  status: number;
  body: Record<string, unknown>;
} {
  if (err instanceof FirestoreRestError) {
    return {
      status: err.statusCode,
      body: { error: err.message, code: err.code },
    };
  }
  if (err instanceof AuthHttpError) {
    return {
      status: err.statusCode,
      body: { error: err.message, code: err.code },
    };
  }
  const named = err as { name?: string; code?: string; message?: string };
  if (named?.name === 'ServiceIdentityError' || named?.name === 'GoogleOAuthError') {
    return {
      status: 503,
      body: { error: named.message, code: named.code },
    };
  }
  console.error('Erro inesperado no backend:', err);
  return {
    status: 500,
    body: {
      error: 'Erro interno no servidor ao validar a operação.',
      code: 'INTERNAL_ERROR',
    },
  };
}
