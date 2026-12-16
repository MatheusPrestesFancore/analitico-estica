// Testes das regras do Firestore no Firebase Local Emulator (NÃO é o Firestore real).
// Execução: npm run test:rules   (requer firebase-tools via npx e Java 11+)
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';

let env: RulesTestEnvironment;
const NOW = '2026-12-10T12:00:00.000Z';
const firestoreByUid = new Map<string, Firestore>();

function movement(id: string, over: Record<string, unknown> = {}, uid = 'franq-a') {
  const base = {
    movement_id: id,
    unidade_id: 'UNI-A',
    unidade_nome: 'Unidade A',
    data_movimento: '2026-12-10',
    periodo: 'Matutino',
    sessoes_25: 4,
    sessoes_50: 3,
    sessoes_experimentais: 2,
    faltas_experimentais: 1,
    faltas_clientes: 0,
    cancelamentos: 0,
    observacoes: '',
    total_atendimentos: 9,
    no_show_percentual: 33.3,
    status: 'Rascunho',
    responsavel_uid: uid,
    responsavel_email: `${uid}@x`,
    updated_by_uid: uid,
    updated_by_email: `${uid}@x`,
    revisao: 1,
    created_at: NOW,
    updated_at: NOW,
    ...over,
  } as Record<string, unknown>;
  if (base.status === 'Enviado' && !('enviado_at' in over)) {
    base.enviado_at = NOW;
    base.enviado_by_uid = base.updated_by_uid;
  }
  return base;
}

function slot(m: Record<string, unknown>) {
  return `${m.unidade_id}__${m.data_movimento}__${m.periodo}`;
}

function lock(m: Record<string, unknown>) {
  return {
    movement_id: m.movement_id,
    unidade_id: m.unidade_id,
    data_movimento: m.data_movimento,
    periodo: m.periodo,
    status: m.status,
    updated_at: NOW,
  };
}

async function createMovement(db: Firestore, m: Record<string, unknown>) {
  const b = writeBatch(db);
  b.set(doc(db, 'movements', m.movement_id as string), m);
  b.set(doc(db, 'movement_locks', slot(m)), lock(m));
  return b.commit();
}

function as(uid: string): Firestore {
  const existing = firestoreByUid.get(uid);
  if (existing) return existing;
  const db = env.authenticatedContext(uid).firestore() as unknown as Firestore;
  firestoreByUid.set(uid, db);
  return db;
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-analito-estica',
    firestore: { rules: readFileSync(path.resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

afterAll(async () => {
  firestoreByUid.clear();
  await env?.cleanup();
});

beforeEach(async () => {
  firestoreByUid.clear();
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const seedDb = ctx.firestore();
    await setDoc(doc(seedDb, 'units/UNI-A'), { nome_unidade: 'A', active: true });
    await setDoc(doc(seedDb, 'units/UNI-B'), { nome_unidade: 'B', active: true });
    await setDoc(doc(seedDb, 'units/UNI-OFF'), { nome_unidade: 'Off', active: false });
    await setDoc(doc(seedDb, 'users/franq-a'), { role: 'franqueado', active: true, unidade_id: 'UNI-A' });
    await setDoc(doc(seedDb, 'users/franq-b'), { role: 'franqueado', active: true, unidade_id: 'UNI-B' });
    await setDoc(doc(seedDb, 'users/franq-off'), { role: 'franqueado', active: true, unidade_id: 'UNI-OFF' });
    await setDoc(doc(seedDb, 'users/inativo'), { role: 'franqueado', active: false, unidade_id: 'UNI-A' });
    await setDoc(doc(seedDb, 'users/admin'), { role: 'admin', active: true });
    await setDoc(doc(seedDb, 'users/admin-b'), { role: 'admin', active: true, authorized_unidade_ids: ['UNI-B'] });
    await setDoc(doc(seedDb, 'users/svc'), { role: 'sync_service', active: true });
    await setDoc(doc(seedDb, 'reservas/r1'), { titulo: 'legado' });
    await setDoc(doc(seedDb, 'integrations/int-a'), {
      integration_id: 'int-a',
      unidade_id: 'UNI-A',
      integration_status: 'ativa',
      spreadsheet_id: 'x',
    });
    await setDoc(doc(seedDb, 'system_config/google_oauth'), { refresh_token_enc: 'v1:...' });
  });
});

describe('users / units', () => {
  it('ninguém se promove a admin nem altera active/unidade_id', async () => {
    const franqADb = as('franq-a');
    const adminDb = as('admin');
    await assertSucceeds(getDoc(doc(franqADb, 'users/franq-a')));
    await assertFails(updateDoc(doc(franqADb, 'users/franq-a'), { role: 'admin' }));
    await assertFails(updateDoc(doc(franqADb, 'users/franq-a'), { unidade_id: 'UNI-B' }));
    await assertFails(setDoc(doc(franqADb, 'users/novo'), { role: 'admin', active: true }));
    await assertFails(updateDoc(doc(adminDb, 'users/franq-a'), { active: false }));
    await assertFails(getDoc(doc(franqADb, 'users/franq-b')));
  });

  it('não autenticado não lê nada', async () => {
    const db = env.unauthenticatedContext().firestore() as unknown as Firestore;
    await assertFails(getDoc(doc(db, 'units/UNI-A')));
    await assertFails(getDocs(collection(db, 'movements')));
  });

  it('franqueado lê só a própria unidade; admin restrito só as autorizadas', async () => {
    const franqADb = as('franq-a');
    const adminBDb = as('admin-b');
    const adminDb = as('admin');
    await assertSucceeds(getDoc(doc(franqADb, 'units/UNI-A')));
    await assertFails(getDoc(doc(franqADb, 'units/UNI-B')));
    await assertFails(getDocs(collection(franqADb, 'units')));
    await assertSucceeds(getDoc(doc(adminBDb, 'units/UNI-B')));
    await assertFails(getDoc(doc(adminBDb, 'units/UNI-A')));
    await assertFails(getDocs(collection(adminBDb, 'units')));
    await assertSucceeds(getDocs(collection(adminDb, 'units')));
  });

  it('coleções legadas do sistema de reservas ficam bloqueadas', async () => {
    await assertFails(getDoc(doc(as('admin'), 'reservas/r1')));
  });
});

describe('movements + movement_locks', () => {
  it('cria movimento com trava na mesma gravação', async () => {
    await assertSucceeds(createMovement(as('franq-a'), movement('M1')));
  });

  it('recusa movimento sem trava', async () => {
    const m = movement('M1');
    await assertFails(setDoc(doc(as('franq-a'), 'movements/M1'), m));
  });

  it('recusa trava sem movimento correspondente', async () => {
    const m = movement('M1');
    await assertFails(setDoc(doc(as('franq-a'), 'movement_locks', slot(m)), lock(m)));
  });

  it('recusa segundo movimento no mesmo slot (duplicidade)', async () => {
    const franqADb = as('franq-a');
    await assertSucceeds(createMovement(franqADb, movement('M1')));
    await assertFails(createMovement(franqADb, movement('M2')));
    // nem sobrescrevendo a trava com outro movement_id
    const m2 = movement('M2');
    const b = writeBatch(franqADb);
    b.set(doc(franqADb, 'movements/M2'), m2);
    b.set(doc(franqADb, 'movement_locks', slot(m2)), lock(m2));
    await assertFails(b.commit());
  });

  it('franqueado não grava/lê outra unidade; usuário inativo e unidade inativa bloqueados', async () => {
    const franqADb = as('franq-a');
    const franqBDb = as('franq-b');
    const franqOffDb = as('franq-off');
    const inativoDb = as('inativo');
    await assertFails(createMovement(franqADb, movement('MB', { unidade_id: 'UNI-B' })));
    await assertFails(createMovement(inativoDb, movement('MI', {}, 'inativo')));
    await assertFails(createMovement(franqOffDb, movement('MO', { unidade_id: 'UNI-OFF' }, 'franq-off')));
    await assertSucceeds(createMovement(franqBDb, movement('MB', { unidade_id: 'UNI-B' }, 'franq-b')));
    await assertFails(getDoc(doc(franqADb, 'movements/MB')));
    await assertFails(getDocs(collection(franqADb, 'movements')));
    await assertSucceeds(getDocs(query(collection(franqADb, 'movements'), where('unidade_id', '==', 'UNI-A'))));
    await assertFails(getDocs(query(collection(franqADb, 'movements'), where('unidade_id', '==', 'UNI-B'))));
  });

  it('valida payload: campos extras, total incoerente, negativos, responsável forjado', async () => {
    const franqADb = as('franq-a');
    await assertFails(createMovement(franqADb, movement('M1', { hack: true })));
    await assertFails(createMovement(franqADb, movement('M1', { total_atendimentos: 999 })));
    await assertFails(createMovement(franqADb, movement('M1', { sessoes_25: -1, total_atendimentos: 4 })));
    await assertFails(createMovement(franqADb, movement('M1', { responsavel_uid: 'outro' })));
    await assertFails(createMovement(franqADb, movement('M1', { data_movimento: '10/12/2026' })));
  });

  it('edita rascunho preservando responsável; admin pode editar', async () => {
    const franqADb = as('franq-a');
    const adminDb = as('admin');
    const m = movement('M1');
    await assertSucceeds(createMovement(franqADb, m));
    const edit = movement('M1', { sessoes_25: 5, total_atendimentos: 10, revisao: 2, updated_by_uid: 'admin', updated_by_email: 'admin@x' });
    const b = writeBatch(adminDb);
    b.set(doc(adminDb, 'movements/M1'), edit);
    b.set(doc(adminDb, 'movement_locks', slot(edit)), lock(edit));
    await assertSucceeds(b.commit());

    const forged = movement('M1', { revisao: 3, responsavel_uid: 'franq-b' });
    const b2 = writeBatch(franqADb);
    b2.set(doc(franqADb, 'movements/M1'), forged);
    b2.set(doc(franqADb, 'movement_locks', slot(forged)), lock(forged));
    await assertFails(b2.commit());
  });

  it('troca de slot exige liberar a trava antiga na mesma gravação', async () => {
    const franqADb = as('franq-a');
    const m = movement('M1');
    await assertSucceeds(createMovement(franqADb, m));
    const moved = movement('M1', { data_movimento: '2026-12-11', revisao: 2 });

    const withoutRelease = writeBatch(franqADb);
    withoutRelease.set(doc(franqADb, 'movements/M1'), moved);
    withoutRelease.set(doc(franqADb, 'movement_locks', slot(moved)), lock(moved));
    await assertFails(withoutRelease.commit());

    const ok = writeBatch(franqADb);
    ok.set(doc(franqADb, 'movements/M1'), moved);
    ok.set(doc(franqADb, 'movement_locks', slot(moved)), lock(moved));
    ok.delete(doc(franqADb, 'movement_locks', slot(m)));
    await assertSucceeds(ok.commit());

    // slot antigo pode receber um novo movimento
    await assertSucceeds(createMovement(franqADb, movement('M2')));
  });

  it('não é possível apagar trava de rascunho para burlar a duplicidade', async () => {
    const franqADb = as('franq-a');
    const adminDb = as('admin');
    const m = movement('M1');
    await assertSucceeds(createMovement(franqADb, m));
    await assertFails(deleteDoc(doc(franqADb, 'movement_locks', slot(m))));
    await assertFails(deleteDoc(doc(adminDb, 'movement_locks', slot(m))));
  });

  it('movimento enviado é imutável e indelével (inclusive a trava)', async () => {
    const franqADb = as('franq-a');
    const adminDb = as('admin');
    const m = movement('M1', { status: 'Enviado' });
    await assertSucceeds(createMovement(franqADb, m));
    const edit = movement('M1', { status: 'Enviado', revisao: 2, sessoes_25: 5, total_atendimentos: 10 });
    const b = writeBatch(adminDb);
    b.set(doc(adminDb, 'movements/M1'), edit);
    b.set(doc(adminDb, 'movement_locks', slot(edit)), lock(edit));
    await assertFails(b.commit());
    await assertFails(deleteDoc(doc(adminDb, 'movements/M1')));
    await assertFails(deleteDoc(doc(franqADb, 'movement_locks', slot(m))));
    await assertFails(updateDoc(doc(franqADb, 'movement_locks', slot(m)), { status: 'Rascunho' }));
  });

  it('envio de rascunho exige trava com status Enviado e autor do envio', async () => {
    const franqADb = as('franq-a');
    const m = movement('M1');
    await assertSucceeds(createMovement(franqADb, m));
    const sent = movement('M1', { status: 'Enviado', revisao: 2 });
    const lockStale = writeBatch(franqADb);
    lockStale.set(doc(franqADb, 'movements/M1'), sent);
    await assertFails(lockStale.commit()); // trava continua 'Rascunho'
    const ok = writeBatch(franqADb);
    ok.set(doc(franqADb, 'movements/M1'), sent);
    ok.set(doc(franqADb, 'movement_locks', slot(sent)), lock(sent));
    await assertSucceeds(ok.commit());
  });

  it('admin restrito não acessa unidade fora da lista', async () => {
    const franqADb = as('franq-a');
    const adminBDb = as('admin-b');
    const adminDb = as('admin');
    await assertSucceeds(createMovement(franqADb, movement('M1')));
    await assertFails(getDoc(doc(adminBDb, 'movements/M1')));
    await assertFails(createMovement(adminBDb, movement('MA', {}, 'admin-b')));
    await assertSucceeds(getDoc(doc(adminDb, 'movements/M1')));
  });

  it('identidade de serviço lê movimentos mas não grava', async () => {
    const franqADb = as('franq-a');
    const svcDb = as('svc');
    await assertSucceeds(createMovement(franqADb, movement('M1')));
    await assertSucceeds(getDoc(doc(svcDb, 'movements/M1')));
    await assertFails(createMovement(svcDb, movement('MS', {}, 'svc')));
  });
});

describe('integrações, logs e credenciais', () => {
  it('franqueado não acessa integrações, logs nem credenciais', async () => {
    const db = as('franq-a');
    await assertFails(getDoc(doc(db, 'integrations/int-a')));
    await assertFails(getDocs(collection(db, 'integrations')));
    await assertFails(getDoc(doc(db, 'system_config/google_oauth')));
    await assertFails(setDoc(doc(db, 'integration_sync_logs/l1'), { unidade_id: 'UNI-A' }));
  });

  it('admin gerencia integrações mas não lê o token OAuth', async () => {
    const adminDb = as('admin');
    const adminBDb = as('admin-b');
    await assertSucceeds(getDoc(doc(adminDb, 'integrations/int-a')));
    await assertSucceeds(updateDoc(doc(adminDb, 'integrations/int-a'), { integration_status: 'desativada' }));
    await assertFails(getDoc(doc(adminDb, 'system_config/google_oauth')));
    await assertFails(getDoc(doc(adminBDb, 'integrations/int-a')));
    await assertFails(deleteDoc(doc(adminDb, 'integrations/int-a')));
  });

  it('identidade de serviço só altera campos de status de sincronização', async () => {
    const db = as('svc');
    await assertSucceeds(getDoc(doc(db, 'system_config/google_oauth')));
    await assertSucceeds(updateDoc(doc(db, 'integrations/int-a'), { last_sync_at: NOW, last_error: null, last_sync_status: 'success' }));
    await assertFails(updateDoc(doc(db, 'integrations/int-a'), { integration_status: 'ativa', spreadsheet_id: 'outra' }));
    await assertSucceeds(setDoc(doc(db, 'integration_sync_logs/l1'), { unidade_id: 'UNI-A', status: 'success' }));
    await assertFails(updateDoc(doc(db, 'integration_sync_logs/l1'), { status: 'error' }));
    await assertSucceeds(setDoc(doc(db, 'integration_sync_state/s1'), { unidade_id: 'UNI-A', status: 'success' }));
  });
});
