// Reprodução ponta a ponta do salvamento com o cliente REST REAL contra o Firebase Emulator.
// Fluxo: rota POST /api/movements -> requireAuthenticatedSession -> saveMovementTransactional
//        -> RestFirestoreClient (beginTransaction / get / commit) -> firestore.rules
// Execução: npm run test:rules (o emulators:exec define FIRESTORE_EMULATOR_HOST e FIREBASE_AUTH_EMULATOR_HOST)
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';

const PROJECT = 'demo-analito-estica';
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = PROJECT;

const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const DOCS = `http://${FS_HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;

type RouteModule = typeof import('@/src/app/api/movements/route');
let route: RouteModule;

async function seedDoc(path: string, fields: Record<string, unknown>) {
  const toVal = (v: unknown): unknown =>
    typeof v === 'boolean'
      ? { booleanValue: v }
      : typeof v === 'number'
      ? { integerValue: String(v) }
      : Array.isArray(v)
      ? { arrayValue: { values: v.map(toVal) } }
      : { stringValue: String(v) };
  const body = { fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, toVal(v)])) };
  const res = await fetch(`${DOCS}/${path}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`seed ${path}: ${res.status} ${await res.text()}`);
}

async function readDocAsOwner(path: string) {
  const res = await fetch(`${DOCS}/${path}`, { headers: { Authorization: 'Bearer owner' } });
  return res.status === 404 ? null : ((await res.json()) as { fields: Record<string, Record<string, unknown>> });
}

async function signUp(email: string): Promise<{ uid: string; idToken: string }> {
  const res = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'senha-teste-123', returnSecureToken: true }),
    }
  );
  const json = (await res.json()) as { localId: string; idToken: string };
  if (!res.ok) throw new Error(`signUp: ${JSON.stringify(json)}`);
  return { uid: json.localId, idToken: json.idToken };
}

function post(idToken: string, body: Record<string, unknown>) {
  const req = new NextRequest('http://localhost/api/movements', {
    method: 'POST',
    headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return route.POST(req);
}

function get(idToken: string, qs = '') {
  const req = new NextRequest(`http://localhost/api/movements${qs}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  return route.GET(req);
}

const FORM = {
  unidade_id: 'UNI-TESTE',
  data_movimento: '2026-12-17',
  periodo: 'Matutino',
  sessoes_25: 1,
  sessoes_50: 2,
  sessoes_experimentais: 2,
  faltas_experimentais: 1,
  faltas_clientes: 1,
  cancelamentos: 0,
  observacoes: '',
  status: 'Rascunho',
};

let admin: { uid: string; idToken: string };
let franq: { uid: string; idToken: string };

if (process.env.TRACE_REST) {
  const orig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, '');
    const t = Date.now();
    console.log(`>> ${init?.method ?? 'GET'} ${url.slice(0, 160)}`);
    const res = await orig(input, init);
    console.log(`<< ${res.status} ${Date.now() - t}ms ${url.slice(0, 80)}`);
    if (!res.ok && res.status !== 404) console.log('   body:', (await res.clone().text()).slice(0, 600));
    return res;
  }) as typeof fetch;
}

beforeAll(async () => {
  route = await import('@/src/app/api/movements/route');
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
  admin = await signUp('admin.rest@teste.local');
  franq = await signUp('franq.rest@teste.local');
});

beforeEach(async () => {
  await fetch(`http://${FS_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, {
    method: 'DELETE',
  });
  await seedDoc('units/UNI-TESTE', { nome_unidade: 'TESTE', cidade: 'Curitiba', uf: 'PR', active: true });
  await seedDoc(`users/${admin.uid}`, { role: 'admin', active: true, email: 'admin.rest@teste.local' });
  await seedDoc(`users/${franq.uid}`, {
    role: 'franqueado',
    active: true,
    unidade_id: 'UNI-TESTE',
    email: 'franq.rest@teste.local',
  });
});

describe.each([
  ['administrador', () => admin],
  ['franqueado', () => franq],
])('Salvamento via REST real — %s', (_label, who) => {
  it('salva rascunho, persiste (F5), edita, envia e bloqueia duplicidade/edição', async () => {
    const { idToken } = who();

    // 1. Salvar rascunho
    const r1 = await post(idToken, FORM);
    const b1 = (await r1.json()) as { record?: { movement_id: string; revisao: number }; error?: string; code?: string };
    expect(b1.error, `rascunho: ${b1.code} ${b1.error}`).toBeUndefined();
    expect(r1.status).toBe(200);
    const id = b1.record!.movement_id;

    // 2. Persistência após F5 (nova leitura pela API)
    const g = await get(idToken, `?movement_id=${encodeURIComponent(id)}`);
    expect(g.status).toBe(200);
    const gb = (await g.json()) as { record: { status: string; sessoes_50: number } };
    expect(gb.record.status).toBe('Rascunho');
    expect(gb.record.sessoes_50).toBe(2);

    // 3. Editar rascunho (revisão 2)
    const r2 = await post(idToken, { ...FORM, movement_id: id, sessoes_50: 5 });
    const b2 = (await r2.json()) as { record?: { revisao: number }; error?: string };
    expect(b2.error).toBeUndefined();
    expect(b2.record!.revisao).toBe(2);

    // 4. Enviar
    const r3 = await post(idToken, { ...FORM, movement_id: id, sessoes_50: 5, status: 'Enviado' });
    const b3 = (await r3.json()) as { record?: { status: string }; error?: string };
    expect(b3.error).toBeUndefined();
    expect(b3.record!.status).toBe('Enviado');
    const lock = await readDocAsOwner('movement_locks/UNI-TESTE__2026-12-17__Matutino');
    expect(lock?.fields.status).toEqual({ stringValue: 'Enviado' });

    // 5. Duplicidade bloqueada (novo movimento no mesmo slot)
    const r4 = await post(idToken, FORM);
    expect(r4.status).toBe(409);
    expect(((await r4.json()) as { code: string }).code).toBe('DUPLICATE_MOVEMENT');

    // 6. Movimento enviado não pode ser editado
    const r5 = await post(idToken, { ...FORM, movement_id: id });
    expect(r5.status).toBe(403);
    expect(((await r5.json()) as { code: string }).code).toBe('SENT_IMMUTABLE');
  });
});
