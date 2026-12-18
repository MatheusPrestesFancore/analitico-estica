// src/services/integrations/googleOAuthService.ts
//
// Autorização Google OAuth 2.0 (sem chave privada de Service Account).
//
//  * O administrador clica em "Conectar conta Google"; o backend gera a URL de
//    consentimento com `state` assinado (HMAC) e um nonce em cookie httpOnly.
//  * O callback valida state + cookie, troca o código pelo refresh_token e o grava
//    CRIPTOGRAFADO (AES-256-GCM, chave GOOGLE_TOKEN_ENCRYPTION_KEY) em
//    system_config/google_oauth, documento legível apenas pela identidade de serviço.
//  * Alternativa manual: GOOGLE_OAUTH_REFRESH_TOKEN como variável privada da Vercel.
//
// Nada disso é exposto ao navegador: apenas status (conectado / e-mail da conta).
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { google } from 'googleapis';
import {
  firestoreRestClient,
  type FirestoreDbClient,
} from '@/src/services/firebase/firestoreRestClient';
import {
  getServiceIdToken,
  isServiceIdentityConfigured,
} from '@/src/services/auth/serviceIdentity';

export const GOOGLE_SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const OAUTH_SCOPES = [GOOGLE_SHEETS_SCOPE, 'openid', 'email'];
const OAUTH_DOC_PATH = 'system_config/google_oauth';
const STATE_TTL_MS = 10 * 60 * 1000;
export const OAUTH_NONCE_COOKIE = 'estica_google_oauth_nonce';

export type OAuth2Client = InstanceType<typeof google.auth.OAuth2>;

export class GoogleOAuthError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'GoogleOAuthError';
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Configuração
// ---------------------------------------------------------------------------

export function hasGoogleOAuthClientCredentials(): boolean {
  return Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET);
}

function getEncryptionKey(): Buffer | null {
  const raw = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
  if (!raw) return null;
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new GoogleOAuthError(
      'INVALID_ENCRYPTION_KEY',
      'GOOGLE_TOKEN_ENCRYPTION_KEY deve conter 32 bytes em Base64 (ex.: openssl rand -base64 32).'
    );
  }
  return key;
}

/** Fluxo "Conectar conta Google" disponível (client OAuth + cofre criptografado + identidade de serviço). */
export function isOAuthConnectFlowAvailable(): boolean {
  return Boolean(
    hasGoogleOAuthClientCredentials() &&
      process.env.GOOGLE_OAUTH_REDIRECT_URI &&
      process.env.GOOGLE_TOKEN_ENCRYPTION_KEY &&
      isServiceIdentityConfigured()
  );
}

export function createBaseOAuthClient(): OAuth2Client {
  if (!hasGoogleOAuthClientCredentials()) {
    throw new GoogleOAuthError(
      'OAUTH_CLIENT_NOT_CONFIGURED',
      'GOOGLE_OAUTH_CLIENT_ID e GOOGLE_OAUTH_CLIENT_SECRET não configurados no servidor.'
    );
  }
  return new google.auth.OAuth2(
    process.env.GOOGLE_OAUTH_CLIENT_ID,
    process.env.GOOGLE_OAUTH_CLIENT_SECRET,
    process.env.GOOGLE_OAUTH_REDIRECT_URI
  );
}

// ---------------------------------------------------------------------------
// Criptografia do refresh token (AES-256-GCM)
// ---------------------------------------------------------------------------

export function encryptSecret(plain: string, key: Buffer | null = getEncryptionKey()): string {
  if (!key) {
    throw new GoogleOAuthError('ENCRYPTION_KEY_MISSING', 'GOOGLE_TOKEN_ENCRYPTION_KEY não configurada.');
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64'), tag.toString('base64'), ct.toString('base64')].join(':');
}

export function decryptSecret(payload: string, key: Buffer | null = getEncryptionKey()): string {
  if (!key) {
    throw new GoogleOAuthError('ENCRYPTION_KEY_MISSING', 'GOOGLE_TOKEN_ENCRYPTION_KEY não configurada.');
  }
  const [version, ivB64, tagB64, ctB64] = payload.split(':');
  if (version !== 'v1' || !ivB64 || !tagB64 || !ctB64) {
    throw new GoogleOAuthError('INVALID_CIPHERTEXT', 'Token armazenado em formato inválido.');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(ctB64, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

// ---------------------------------------------------------------------------
// state assinado (CSRF + vínculo ao administrador que iniciou o fluxo)
// ---------------------------------------------------------------------------

function stateKey(key: Buffer | null = getEncryptionKey()): Buffer {
  if (!key) {
    throw new GoogleOAuthError('ENCRYPTION_KEY_MISSING', 'GOOGLE_TOKEN_ENCRYPTION_KEY não configurada.');
  }
  return createHmac('sha256', key).update('estica-google-oauth-state-v1').digest();
}

export function createOAuthState(
  adminUid: string,
  key?: Buffer | null,
  now: number = Date.now()
): { state: string; nonce: string } {
  const nonce = randomBytes(16).toString('base64url');
  const body = Buffer.from(
    JSON.stringify({ uid: adminUid, nonce, exp: now + STATE_TTL_MS })
  ).toString('base64url');
  const sig = createHmac('sha256', stateKey(key)).update(body).digest('base64url');
  return { state: `${body}.${sig}`, nonce };
}

export function verifyOAuthState(
  state: string,
  cookieNonce: string | undefined,
  key?: Buffer | null,
  now: number = Date.now()
): { uid: string } {
  const [body, sig] = String(state || '').split('.');
  if (!body || !sig) {
    throw new GoogleOAuthError('INVALID_STATE', 'Parâmetro state ausente ou malformado.');
  }
  const expected = createHmac('sha256', stateKey(key)).update(body).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new GoogleOAuthError('INVALID_STATE', 'Assinatura do state inválida.');
  }
  let parsed: { uid?: string; nonce?: string; exp?: number };
  try {
    parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw new GoogleOAuthError('INVALID_STATE', 'Conteúdo do state inválido.');
  }
  if (!parsed.uid || !parsed.nonce || typeof parsed.exp !== 'number') {
    throw new GoogleOAuthError('INVALID_STATE', 'Conteúdo do state incompleto.');
  }
  if (parsed.exp < now) {
    throw new GoogleOAuthError('STATE_EXPIRED', 'A autorização expirou. Inicie a conexão novamente.');
  }
  if (!cookieNonce || cookieNonce !== parsed.nonce) {
    throw new GoogleOAuthError(
      'STATE_NONCE_MISMATCH',
      'A autorização não foi iniciada neste navegador. Inicie a conexão novamente.'
    );
  }
  return { uid: parsed.uid };
}

export function buildGoogleConsentUrl(state: string): string {
  const client = createBaseOAuthClient();
  return client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: OAUTH_SCOPES,
    state,
    include_granted_scopes: false,
  });
}

// ---------------------------------------------------------------------------
// Cofre do token (Firestore, somente identidade de serviço)
// ---------------------------------------------------------------------------

export interface StoredGoogleOAuth {
  refresh_token_enc?: string | null;
  account_email?: string | null;
  scopes?: string[] | null;
  connected_at?: string | null;
  connected_by_uid?: string | null;
  disconnected_at?: string | null;
  disconnected_by_uid?: string | null;
}

let tokenCache: { value: string | null; source: 'firestore' | 'env' | null; at: number } | null = null;
const TOKEN_CACHE_MS = 60 * 1000;

export function __resetOAuthCacheForTests(): void {
  tokenCache = null;
}

async function readStoredOAuth(db: FirestoreDbClient): Promise<StoredGoogleOAuth | null> {
  if (!isServiceIdentityConfigured()) return null;
  const { idToken } = await getServiceIdToken();
  const snap = await db.getDocument<StoredGoogleOAuth>(OAUTH_DOC_PATH, idToken);
  return snap.exists ? snap.data : null;
}

export async function exchangeCodeAndStore(
  code: string,
  adminUid: string,
  db: FirestoreDbClient = firestoreRestClient
): Promise<{ account_email: string | null }> {
  const client = createBaseOAuthClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token) {
    throw new GoogleOAuthError(
      'NO_REFRESH_TOKEN',
      'O Google não retornou refresh_token. Remova o acesso do app em myaccount.google.com/permissions e conecte novamente.'
    );
  }
  const scopes = String(tokens.scope || '').split(/\s+/).filter(Boolean);
  if (!scopes.includes(GOOGLE_SHEETS_SCOPE)) {
    throw new GoogleOAuthError(
      'SCOPE_NOT_GRANTED',
      'A permissão de acesso às planilhas (Google Sheets) não foi concedida.'
    );
  }

  let email: string | null = null;
  if (tokens.id_token) {
    try {
      const ticket = await client.verifyIdToken({
        idToken: tokens.id_token,
        audience: process.env.GOOGLE_OAUTH_CLIENT_ID,
      });
      email = ticket.getPayload()?.email ?? null;
    } catch {
      email = null;
    }
  }

  const { idToken } = await getServiceIdToken();
  const doc: StoredGoogleOAuth = {
    refresh_token_enc: encryptSecret(tokens.refresh_token),
    account_email: email,
    scopes,
    connected_at: new Date().toISOString(),
    connected_by_uid: adminUid,
    disconnected_at: null,
    disconnected_by_uid: null,
  };
  await db.setDocument(OAUTH_DOC_PATH, doc as Record<string, unknown>, idToken);
  tokenCache = null;
  return { account_email: email };
}

export async function disconnectStoredOAuth(
  adminUid: string,
  db: FirestoreDbClient = firestoreRestClient
): Promise<{ revoked: boolean }> {
  const stored = await readStoredOAuth(db);
  let revoked = false;
  if (stored?.refresh_token_enc) {
    try {
      const token = decryptSecret(stored.refresh_token_enc);
      await createBaseOAuthClient().revokeToken(token);
      revoked = true;
    } catch (err) {
      console.error('Falha ao revogar token Google (o token local será descartado):', err);
    }
  }
  const { idToken } = await getServiceIdToken();
  await db.setDocument(
    OAUTH_DOC_PATH,
    {
      refresh_token_enc: null,
      account_email: stored?.account_email ?? null,
      scopes: null,
      connected_at: stored?.connected_at ?? null,
      connected_by_uid: stored?.connected_by_uid ?? null,
      disconnected_at: new Date().toISOString(),
      disconnected_by_uid: adminUid,
    },
    idToken
  );
  tokenCache = null;
  return { revoked };
}

/** Refresh token ativo: cofre do Firestore (preferencial) ou variável de ambiente. */
export async function getActiveRefreshToken(
  db: FirestoreDbClient = firestoreRestClient
): Promise<{ token: string | null; source: 'firestore' | 'env' | null }> {
  if (tokenCache && Date.now() - tokenCache.at < TOKEN_CACHE_MS) {
    return { token: tokenCache.value, source: tokenCache.source };
  }
  let token: string | null = null;
  let source: 'firestore' | 'env' | null = null;

  if (process.env.GOOGLE_TOKEN_ENCRYPTION_KEY && isServiceIdentityConfigured()) {
    try {
      const stored = await readStoredOAuth(db);
      if (stored?.refresh_token_enc) {
        token = decryptSecret(stored.refresh_token_enc);
        source = 'firestore';
      }
    } catch (err) {
      console.error('Falha ao ler o token Google armazenado:', err);
    }
  }
  if (!token && process.env.GOOGLE_OAUTH_REFRESH_TOKEN) {
    token = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
    source = 'env';
  }
  tokenCache = { value: token, source, at: Date.now() };
  return { token, source };
}

export async function createAuthorizedOAuthClient(
  db: FirestoreDbClient = firestoreRestClient
): Promise<OAuth2Client | null> {
  if (!hasGoogleOAuthClientCredentials()) return null;
  const { token } = await getActiveRefreshToken(db);
  if (!token) return null;
  const client = createBaseOAuthClient();
  client.setCredentials({ refresh_token: token });
  return client;
}

export interface GoogleOAuthStatus {
  client_configured: boolean;
  service_identity_configured: boolean;
  encryption_configured: boolean;
  connect_flow_available: boolean;
  connected: boolean;
  source: 'firestore' | 'env' | null;
  account_email: string | null;
  connected_at: string | null;
  /** Somente os NOMES das variáveis obrigatórias ausentes no servidor (nunca valores). */
  missing_env: string[];
}

/** Variáveis exigidas pela integração com o Google Sheets (validadas só no servidor). */
export const REQUIRED_SHEETS_ENV = [
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'GOOGLE_OAUTH_REDIRECT_URI',
  'GOOGLE_TOKEN_ENCRYPTION_KEY',
  'SYNC_SERVICE_EMAIL',
  'SYNC_SERVICE_PASSWORD',
] as const;

export function missingSheetsEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return REQUIRED_SHEETS_ENV.filter((name) => !String(env[name] ?? '').trim());
}

export async function getGoogleOAuthStatus(
  db: FirestoreDbClient = firestoreRestClient
): Promise<GoogleOAuthStatus> {
  const { token, source } = await getActiveRefreshToken(db);
  let stored: StoredGoogleOAuth | null = null;
  if (source === 'firestore') {
    try {
      stored = await readStoredOAuth(db);
    } catch {
      stored = null;
    }
  }
  return {
    client_configured: hasGoogleOAuthClientCredentials(),
    service_identity_configured: isServiceIdentityConfigured(),
    encryption_configured: Boolean(process.env.GOOGLE_TOKEN_ENCRYPTION_KEY),
    connect_flow_available: isOAuthConnectFlowAvailable(),
    connected: Boolean(token && hasGoogleOAuthClientCredentials()),
    source,
    account_email: stored?.account_email ?? null,
    connected_at: stored?.connected_at ?? null,
    missing_env: missingSheetsEnv(),
  };
}
