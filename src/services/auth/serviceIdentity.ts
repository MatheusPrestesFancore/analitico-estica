// src/services/auth/serviceIdentity.ts
//
// Identidade de serviço do backend (Vercel) SEM chave privada do Firebase Admin SDK.
//
// Um usuário dedicado do Firebase Authentication (e-mail/senha guardados apenas em
// variáveis de ambiente privadas da Vercel) possui users/{uid}.role == 'sync_service'.
// O backend obtém um ID Token desse usuário pela API REST do Identity Toolkit e o usa
// no Firestore REST. Todas as operações continuam submetidas ao firestore.rules, que
// concedem a esse perfil apenas: ler integrações/movimentos/unidades, gravar logs e
// estado de sincronização e o documento de credenciais OAuth criptografadas.
//
// Assim, a sincronização com o Google Sheets acontece para envios de franqueados sem
// que o franqueado tenha acesso às configurações ou credenciais.

export class ServiceIdentityError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ServiceIdentityError';
    this.code = code;
  }
}

interface CachedToken {
  idToken: string;
  uid: string;
  expiresAt: number; // epoch ms
}

let cached: CachedToken | null = null;
let inflight: Promise<CachedToken> | null = null;

export function isServiceIdentityConfigured(): boolean {
  return Boolean(
    process.env.SYNC_SERVICE_EMAIL &&
      process.env.SYNC_SERVICE_PASSWORD &&
      process.env.NEXT_PUBLIC_FIREBASE_API_KEY
  );
}

function identityToolkitBase(): string {
  const emulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  if (emulator && process.env.NODE_ENV !== 'production') {
    return `http://${emulator.replace(/^https?:\/\//, '')}/identitytoolkit.googleapis.com`;
  }
  return 'https://identitytoolkit.googleapis.com';
}

async function signIn(): Promise<CachedToken> {
  const email = process.env.SYNC_SERVICE_EMAIL;
  const password = process.env.SYNC_SERVICE_PASSWORD;
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  if (!email || !password || !apiKey) {
    throw new ServiceIdentityError(
      'SERVICE_IDENTITY_NOT_CONFIGURED',
      'Identidade de serviço não configurada (SYNC_SERVICE_EMAIL / SYNC_SERVICE_PASSWORD).'
    );
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  // Permite API key restrita por referenciador HTTP
  if (process.env.APP_BASE_URL) {
    headers.Referer = process.env.APP_BASE_URL;
  }

  const res = await fetch(
    `${identityToolkitBase()}/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ email, password, returnSecureToken: true }),
      cache: 'no-store',
    }
  );

  if (!res.ok) {
    let reason = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      reason = body.error?.message || reason;
    } catch {
      /* ignore */
    }
    throw new ServiceIdentityError(
      'SERVICE_IDENTITY_LOGIN_FAILED',
      `Falha ao autenticar a identidade de serviço no Firebase Authentication (${reason}).`
    );
  }

  const body = (await res.json()) as {
    idToken: string;
    localId: string;
    expiresIn: string;
  };
  const ttlMs = Math.max(60, Number(body.expiresIn) || 3600) * 1000;
  return {
    idToken: body.idToken,
    uid: body.localId,
    // renova 5 minutos antes da expiração
    expiresAt: Date.now() + ttlMs - 5 * 60 * 1000,
  };
}

/** Retorna um ID Token válido da identidade de serviço (com cache por instância). */
export async function getServiceIdToken(): Promise<{ idToken: string; uid: string }> {
  if (cached && cached.expiresAt > Date.now()) {
    return { idToken: cached.idToken, uid: cached.uid };
  }
  if (!inflight) {
    inflight = signIn()
      .then((tok) => {
        cached = tok;
        return tok;
      })
      .finally(() => {
        inflight = null;
      });
  }
  const tok = await inflight;
  return { idToken: tok.idToken, uid: tok.uid };
}

/** Uso exclusivo em testes. */
export function __resetServiceIdentityCacheForTests(): void {
  cached = null;
  inflight = null;
}
