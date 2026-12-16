import { beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from 'jose';
import {
  resolveUserAndUnitsByUid,
  verifyFirebaseIdTokenWithPublicKeys,
} from '@/src/services/auth/firebaseServerAuth';
import { FakeFirestore } from './helpers/fakeFirestore';

const PROJECT = 'analito-estica';
let privateKey: CryptoKey;
let otherKey: CryptoKey;
let jwks: JWTVerifyGetKey;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey as CryptoKey;
  otherKey = (await generateKeyPair('RS256')).privateKey as CryptoKey;
  const jwk = await exportJWK(pair.publicKey);
  jwks = createLocalJWKSet({ keys: [{ ...jwk, kid: 'k1', alg: 'RS256', use: 'sig' }] });
});

async function token(opts: {
  aud?: string;
  iss?: string;
  sub?: string;
  exp?: number;
  key?: CryptoKey;
  kid?: string;
} = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ email: 'u@teste.local', auth_time: now - 10 })
    .setProtectedHeader({ alg: 'RS256', kid: opts.kid ?? 'k1' })
    .setIssuer(opts.iss ?? `https://securetoken.google.com/${PROJECT}`)
    .setAudience(opts.aud ?? PROJECT)
    .setSubject(opts.sub ?? 'uid-1')
    .setIssuedAt(now - 10)
    .setExpirationTime(opts.exp ?? now + 3600)
    .sign(opts.key ?? privateKey);
}

describe('Validação do ID Token Firebase (chaves públicas, sem Admin SDK)', () => {
  it('aceita token válido do projeto analito-estica', async () => {
    const res = await verifyFirebaseIdTokenWithPublicKeys(await token(), PROJECT, jwks);
    expect(res).toEqual({ uid: 'uid-1', email: 'u@teste.local' });
  });

  it.each([
    ['audiência de outro projeto (reservas-salas-empresa)', { aud: 'reservas-salas-empresa' }],
    ['emissor incorreto', { iss: 'https://securetoken.google.com/outro' }],
    ['expirado (sessão expirada)', { exp: Math.floor(Date.now() / 1000) - 3600 }],
    ['assinatura com chave não confiável', { key: undefined as unknown as CryptoKey, kid: 'k1', other: true }],
  ])('rejeita token com %s', async (_label, opts) => {
    const o = opts as { other?: boolean };
    const t = o.other ? await token({ key: otherKey }) : await token(opts as Parameters<typeof token>[0]);
    await expect(verifyFirebaseIdTokenWithPublicKeys(t, PROJECT, jwks)).rejects.toMatchObject({ statusCode: 401 });
  });

  it('rejeita alg "none" e token malformado', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', kid: 'k1' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ sub: 'x', aud: PROJECT })).toString('base64url');
    await expect(verifyFirebaseIdTokenWithPublicKeys(`${header}.${payload}.`, PROJECT, jwks)).rejects.toMatchObject({ code: 'INVALID_TOKEN_HEADER' });
    await expect(verifyFirebaseIdTokenWithPublicKeys('abc', PROJECT, jwks)).rejects.toMatchObject({ statusCode: 401 });
  });
});

describe('Perfil users/{uid} e unidades', () => {
  function db() {
    const f = new FakeFirestore();
    f.seed('units/UNI-A', { nome_unidade: 'A', cidade: 'X', uf: 'PR', active: true });
    f.seed('units/UNI-B', { nome_unidade: 'B', cidade: 'Y', uf: 'SP', active: true });
    f.seed('units/UNI-OFF', { nome_unidade: 'Off', cidade: 'Z', uf: 'SC', active: false });
    return f;
  }

  it('franqueado ativo recebe somente a própria unidade', async () => {
    const f = db();
    f.seed('users/u1', { role: 'franqueado', active: true, unidade_id: 'UNI-A', email: 'a@x' });
    const s = await resolveUserAndUnitsByUid('u1', undefined, 't', f);
    expect(s.authorized_units.map((u) => u.unidade_id)).toEqual(['UNI-A']);
  });

  it.each([
    ['sem perfil', null, 'USER_PROFILE_NOT_FOUND'],
    ['inativo', { role: 'franqueado', active: false, unidade_id: 'UNI-A' }, 'ACCOUNT_INACTIVE'],
    ['role inválida', { role: 'superuser', active: true }, 'INVALID_ROLE'],
    ['identidade de serviço tentando login', { role: 'sync_service', active: true }, 'INVALID_ROLE'],
    ['franqueado sem unidade', { role: 'franqueado', active: true }, 'UNIT_NOT_LINKED'],
    ['unidade inexistente', { role: 'franqueado', active: true, unidade_id: 'NAO-EXISTE' }, 'UNIT_NOT_FOUND'],
    ['unidade inativa', { role: 'franqueado', active: true, unidade_id: 'UNI-OFF' }, 'UNIT_INACTIVE'],
  ])('bloqueia usuário %s', async (_l, profile, code) => {
    const f = db();
    if (profile) f.seed('users/u1', profile as Record<string, unknown>);
    await expect(resolveUserAndUnitsByUid('u1', undefined, 't', f)).rejects.toMatchObject({ statusCode: 403, code });
  });

  it('admin geral vê todas as unidades ativas; admin restrito só as autorizadas', async () => {
    const f = db();
    f.seed('users/adm', { role: 'admin', active: true });
    f.seed('users/adm2', { role: 'admin', active: true, authorized_unidade_ids: ['UNI-B', 'UNI-OFF'] });
    const full = await resolveUserAndUnitsByUid('adm', undefined, 't', f);
    expect(full.authorized_units.map((u) => u.unidade_id).sort()).toEqual(['UNI-A', 'UNI-B']);
    expect(full.admin_restricted).toBe(false);
    const restricted = await resolveUserAndUnitsByUid('adm2', undefined, 't', f);
    expect(restricted.authorized_units.map((u) => u.unidade_id)).toEqual(['UNI-B']);
    expect(restricted.admin_restricted).toBe(true);
  });
});
