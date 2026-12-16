import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createOAuthState,
  decryptSecret,
  encryptSecret,
  verifyOAuthState,
} from '@/src/services/integrations/googleOAuthService';
import { encodeDocPath, mapHttpFailure } from '@/src/services/firebase/firestoreRestClient';

const key = randomBytes(32);

describe('Cofre do refresh token (AES-256-GCM)', () => {
  it('criptografa e descriptografa', () => {
    const enc = encryptSecret('1//refresh-token', key);
    expect(enc).not.toContain('refresh-token');
    expect(decryptSecret(enc, key)).toBe('1//refresh-token');
  });

  it('detecta adulteração e chave errada', () => {
    const enc = encryptSecret('segredo', key);
    const parts = enc.split(':');
    const ct = Buffer.from(parts[3], 'base64');
    ct[0] ^= 0xff;
    parts[3] = ct.toString('base64');
    expect(() => decryptSecret(parts.join(':'), key)).toThrow();
    expect(() => decryptSecret(enc, randomBytes(32))).toThrow();
  });
});

describe('state OAuth (CSRF)', () => {
  it('aceita state íntegro com o cookie nonce correspondente', () => {
    const { state, nonce } = createOAuthState('admin-1', key);
    expect(verifyOAuthState(state, nonce, key)).toEqual({ uid: 'admin-1' });
  });

  it('rejeita state adulterado, expirado ou de outro navegador', () => {
    const { state, nonce } = createOAuthState('admin-1', key);
    const [body, sig] = state.split('.');
    const forged = Buffer.from(JSON.stringify({ uid: 'atacante', nonce, exp: Date.now() + 1e6 })).toString('base64url');
    expect(() => verifyOAuthState(`${forged}.${sig}`, nonce, key)).toThrow(/Assinatura/);
    expect(() => verifyOAuthState(`${body}.${sig}`, 'outro-nonce', key)).toThrow(/navegador/);
    expect(() => verifyOAuthState(state, nonce, key, Date.now() + 11 * 60 * 1000)).toThrow(/expirou/);
    expect(() => verifyOAuthState(state, nonce, randomBytes(32))).toThrow();
  });
});

describe('Cliente REST do Firestore', () => {
  it('codifica IDs e bloqueia path traversal', () => {
    expect(encodeDocPath('movement_locks/UNI-A__2026-12-10__Matutino')).toBe('movement_locks/UNI-A__2026-12-10__Matutino');
    expect(encodeDocPath('units/Unidade Centro')).toBe('units/Unidade%20Centro');
    expect(() => encodeDocPath('movements/..')).toThrow();
    expect(() => encodeDocPath('movements/../users/x')).toThrow();
    expect(() => encodeDocPath('movements/__name__')).toThrow();
    expect(() => encodeDocPath('movements')).toThrow();
  });

  it('mapeia erros da API em códigos de negócio', () => {
    expect(mapHttpFailure(403, 'PERMISSION_DENIED', '').code).toBe('FIRESTORE_PERMISSION_DENIED');
    expect(mapHttpFailure(409, 'ALREADY_EXISTS', '').code).toBe('ALREADY_EXISTS');
    expect(mapHttpFailure(409, 'ABORTED', '').code).toBe('TRANSACTION_CONFLICT');
    expect(mapHttpFailure(400, 'FAILED_PRECONDITION', 'The query requires an index').code).toBe('FIRESTORE_INDEX_REQUIRED');
    expect(mapHttpFailure(400, 'FAILED_PRECONDITION', 'no such document').statusCode).toBe(409);
    expect(mapHttpFailure(401, 'UNAUTHENTICATED', '').statusCode).toBe(401);
  });
});
