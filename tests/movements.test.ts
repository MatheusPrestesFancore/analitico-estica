import { describe, expect, it, vi } from 'vitest';
import {
  calculateIndicadoresFromFirestore,
  listAuthorizedMovementsFromFirestore,
  findAuthorizedMovementByIdFromFirestore,
  saveMovementTransactional,
} from '@/src/services/movements/firestoreMovementService';
import { calculateIndicadores } from '@/src/services/movements/movementRepository';
import type { MovementRecord, MovementSyncSummary } from '@/src/types/movements';
import { FakeFirestore } from './helpers/fakeFirestore';
import { adminSession, baseInput, franqueadoSession, UNIT_A, UNIT_B } from './helpers/sessions';

const noSync = vi.fn(async (): Promise<MovementSyncSummary> => ({
  triggered: false,
  total_active_integrations: 0,
  synced_count: 0,
  failed_count: 0,
  details: 'sem integração',
}));

function save(db: FakeFirestore, input: Partial<typeof baseInput>, session = franqueadoSession()) {
  return saveMovementTransactional({ ...baseInput, ...input }, session, 'tok', db, noSync);
}

describe('Movimento diário — rascunho e edição', () => {
  it('salva rascunho com trava do slot e responsável', async () => {
    const db = new FakeFirestore();
    const res = await save(db, {});
    expect(res.ok).toBe(true);
    const rec = res.record!;
    expect(rec.movement_id).toMatch(/^MOV-UNI-A-20261210-M-[0-9A-F]{8}$/);
    expect(rec.status).toBe('Rascunho');
    expect(rec.total_atendimentos).toBe(9);
    expect(rec.no_show_percentual).toBe(33.3);
    expect(rec.responsavel_uid).toBe('franq-a');
    const lock = db.get<Record<string, unknown>>('movement_locks/UNI-A__2026-12-10__Matutino');
    expect(lock).toMatchObject({ movement_id: rec.movement_id, status: 'Rascunho' });
    // Nada de sync_summary persistido; enviado_* ausente no rascunho
    const stored = db.get<Record<string, unknown>>(`movements/${rec.movement_id}`)!;
    expect(stored.sync_summary).toBeUndefined();
    expect('enviado_at' in stored).toBe(false);
  });

  it('recupera o rascunho persistido (equivalente a atualizar a página)', async () => {
    const db = new FakeFirestore();
    const res = await save(db, {});
    const found = await findAuthorizedMovementByIdFromFirestore(res.record!.movement_id, franqueadoSession(), 'tok', db);
    expect(found?.sessoes_25).toBe(4);
    const list = await listAuthorizedMovementsFromFirestore(franqueadoSession(), 'tok', {}, db);
    expect(list).toHaveLength(1);
  });

  it('edita rascunho preservando responsável, unidade e incrementando revisão', async () => {
    const db = new FakeFirestore();
    const first = await save(db, {});
    const adminEdit = await saveMovementTransactional(
      { ...baseInput, movement_id: first.record!.movement_id, sessoes_25: 10 },
      adminSession(),
      'tok',
      db,
      noSync
    );
    expect(adminEdit.ok).toBe(true);
    expect(adminEdit.record!.responsavel_uid).toBe('franq-a');
    expect(adminEdit.record!.updated_by_uid).toBe('admin-1');
    expect(adminEdit.record!.unidade_id).toBe('UNI-A');
    expect(adminEdit.record!.revisao).toBe(2);
    expect(adminEdit.record!.created_at).toBe(first.record!.created_at);
  });

  it('recusa trocar a unidade de um rascunho existente', async () => {
    const db = new FakeFirestore();
    const first = await save(db, {});
    const res = await saveMovementTransactional(
      { ...baseInput, movement_id: first.record!.movement_id, unidade_id: 'UNI-B' },
      adminSession(),
      'tok',
      db,
      noSync
    );
    expect(res.ok).toBe(false);
    expect(res.code).toBe('UNIT_CHANGE_NOT_ALLOWED');
  });

  it('troca data/período movendo a trava e liberando o slot antigo', async () => {
    const db = new FakeFirestore();
    const first = await save(db, {});
    const id = first.record!.movement_id;
    const moved = await save(db, { movement_id: id, data_movimento: '2026-12-11', periodo: 'Vespertino' });
    expect(moved.ok).toBe(true);
    expect(db.get('movement_locks/UNI-A__2026-12-10__Matutino')).toBeUndefined();
    expect(db.get('movement_locks/UNI-A__2026-12-11__Vespertino')).toMatchObject({ movement_id: id });
    // Slot original volta a ficar livre para um NOVO movimento (antes colidia pelo ID determinístico)
    const again = await save(db, {});
    expect(again.ok).toBe(true);
    expect(again.record!.movement_id).not.toBe(id);
  });

  it('recusa mover rascunho para slot ocupado', async () => {
    const db = new FakeFirestore();
    await save(db, { data_movimento: '2026-12-11' });
    const other = await save(db, {});
    const res = await save(db, { movement_id: other.record!.movement_id, data_movimento: '2026-12-11' });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('DUPLICATE_MOVEMENT');
  });
});

describe('Movimento diário — envio, imutabilidade e duplicidade', () => {
  it('envia rascunho, grava enviado_at e trava status Enviado', async () => {
    const db = new FakeFirestore();
    const draft = await save(db, {});
    const sent = await save(db, { movement_id: draft.record!.movement_id, status: 'Enviado' });
    expect(sent.ok).toBe(true);
    expect(sent.record!.enviado_by_uid).toBe('franq-a');
    expect(typeof sent.record!.enviado_at).toBe('string');
    expect(db.get('movement_locks/UNI-A__2026-12-10__Matutino')).toMatchObject({ status: 'Enviado' });
  });

  it('bloqueia edição após envio', async () => {
    const db = new FakeFirestore();
    const sent = await save(db, { status: 'Enviado' });
    const res = await save(db, { movement_id: sent.record!.movement_id, sessoes_25: 99 });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('SENT_IMMUTABLE');
    expect(db.get<MovementRecord>(`movements/${sent.record!.movement_id}`)!.sessoes_25).toBe(4);
  });

  it('impede segundo movimento para mesma unidade/data/período', async () => {
    const db = new FakeFirestore();
    expect((await save(db, { status: 'Enviado' })).ok).toBe(true);
    const dup = await save(db, { status: 'Enviado' });
    expect(dup.ok).toBe(false);
    expect(dup.code).toBe('DUPLICATE_MOVEMENT');
    expect(db.docsIn('movements')).toHaveLength(1);
  });

  it('envios simultâneos: a pré-condição "create" da trava rejeita o segundo', async () => {
    const db = new FakeFirestore();
    // Simula outro envio gravado entre a leitura e o commit desta transação
    let injected = false;
    db.beforeCommit = (writes) => {
      if (injected) return;
      injected = true;
      const lockWrite = writes.find((w) => w.path.startsWith('movement_locks/'))!;
      db.seed(lockWrite.path, { movement_id: 'MOV-CONCORRENTE', status: 'Enviado' });
    };
    const res = await save(db, { status: 'Enviado' });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('DUPLICATE_MOVEMENT');
    expect(db.docsIn('movements')).toHaveLength(0);
  });

  it('edição concorrente: pré-condição updateTime rejeita o commit e a nova tentativa usa a versão atual', async () => {
    const db = new FakeFirestore();
    const first = await save(db, {});
    const id = first.record!.movement_id;
    let injected = false;
    db.beforeCommit = (writes) => {
      if (injected) return;
      injected = true;
      // Outro usuário grava o mesmo rascunho entre a leitura e o commit
      const mvPath = writes.find((w) => w.path.startsWith('movements/'))!.path;
      db.seed(mvPath, { ...db.get<MovementRecord>(mvPath)!, revisao: 2, sessoes_25: 9 });
    };
    const res = await save(db, { movement_id: id, sessoes_25: 1 });
    expect(res.ok).toBe(true);
    expect(res.record!.revisao).toBe(3);
    expect(db.get<MovementRecord>(`movements/${id}`)!.sessoes_25).toBe(1);
  });

  it('repete a transação em caso de ABORTED e conclui', async () => {
    const db = new FakeFirestore();
    db.abortNextCommits = 2;
    const res = await save(db, { status: 'Enviado' });
    expect(res.ok).toBe(true);
    expect(db.docsIn('movements')).toHaveLength(1);
  });

  it('falha da integração não perde o movimento nem retorna erro', async () => {
    const db = new FakeFirestore();
    const failingSync = vi.fn(async () => {
      throw new Error('Google fora do ar');
    });
    const res = await saveMovementTransactional({ ...baseInput, status: 'Enviado' }, franqueadoSession(), 'tok', db, failingSync);
    expect(res.ok).toBe(true);
    expect(res.record!.sync_summary?.failed_count).toBe(1);
    expect(db.docsIn('movements')).toHaveLength(1);
  });

  it('sincronização só é chamada para movimentos Enviados', async () => {
    const db = new FakeFirestore();
    const spy = vi.fn(noSync);
    await saveMovementTransactional({ ...baseInput }, franqueadoSession(), 'tok', db, spy);
    expect(spy).not.toHaveBeenCalled();
    await saveMovementTransactional({ ...baseInput, data_movimento: '2026-12-12', status: 'Enviado' }, franqueadoSession(), 'tok', db, spy);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('Movimento diário — validação e permissões', () => {
  it.each([
    [{ sessoes_25: -1 }, 'INVALID_FIELD'],
    [{ sessoes_25: 1.5 }, 'INVALID_FIELD'],
    [{ sessoes_25: 'abc' as unknown as number }, 'INVALID_FIELD'],
    [{ sessoes_25: 100001 }, 'INVALID_FIELD'],
    [{ data_movimento: '2026-02-30' }, 'INVALID_DATE'],
    [{ data_movimento: '10/12/2026' }, 'INVALID_DATE'],
    [{ periodo: 'Noturno' as 'Matutino' }, 'INVALID_PERIOD'],
  ])('rejeita entrada inválida %o', async (patch, code) => {
    const db = new FakeFirestore();
    const res = await save(db, patch as Partial<typeof baseInput>);
    expect(res.ok).toBe(false);
    expect(res.code).toBe(code);
    expect(db.docs.size).toBe(0);
  });

  it('franqueado não grava em outra unidade', async () => {
    const res = await save(new FakeFirestore(), { unidade_id: 'UNI-B' });
    expect(res.code).toBe('FORBIDDEN_UNIT');
  });

  it('franqueado não lê nem lista outra unidade', async () => {
    const db = new FakeFirestore();
    const b = await save(db, { unidade_id: 'UNI-B' }, franqueadoSession(UNIT_B, 'franq-b'));
    await expect(
      findAuthorizedMovementByIdFromFirestore(b.record!.movement_id, franqueadoSession(), 'tok', db)
    ).rejects.toMatchObject({ code: 'FORBIDDEN_MOVEMENT' });
    await expect(
      listAuthorizedMovementsFromFirestore(franqueadoSession(), 'tok', { unidade_id: 'UNI-B' }, db)
    ).rejects.toMatchObject({ code: 'FORBIDDEN_UNIT' });
    expect(await listAuthorizedMovementsFromFirestore(franqueadoSession(), 'tok', {}, db)).toHaveLength(0);
  });

  it('admin restrito só consulta unidades autorizadas', async () => {
    const db = new FakeFirestore();
    await save(db, {});
    await save(db, { unidade_id: 'UNI-B' }, franqueadoSession(UNIT_B, 'franq-b'));
    const restricted = adminSession([UNIT_A], true);
    const list = await listAuthorizedMovementsFromFirestore(restricted, 'tok', {}, db);
    expect(list.map((m) => m.unidade_id)).toEqual(['UNI-A']);
    await expect(
      listAuthorizedMovementsFromFirestore(restricted, 'tok', { unidade_id: 'UNI-B' }, db)
    ).rejects.toMatchObject({ code: 'UNIT_NOT_AUTHORIZED' });
  });

  it('rejeita IDs com path traversal', async () => {
    const db = new FakeFirestore();
    expect(await findAuthorizedMovementByIdFromFirestore('../users/x', franqueadoSession(), 'tok', db)).toBeNull();
    const res = await save(db, { movement_id: '../users/x' });
    expect(res.ok).toBe(false);
  });
});

describe('Histórico e Indicadores', () => {
  async function seedMixed(db: FakeFirestore) {
    await save(db, { data_movimento: '2026-12-01', status: 'Enviado', sessoes_25: 10, sessoes_50: 5, sessoes_experimentais: 3, faltas_experimentais: 1, faltas_clientes: 5 });
    await save(db, { data_movimento: '2026-12-01', periodo: 'Vespertino', status: 'Rascunho', sessoes_25: 1000 });
    await save(db, { data_movimento: '2026-12-05', status: 'Enviado', sessoes_25: 0, sessoes_50: 0, sessoes_experimentais: 1, faltas_experimentais: 3, faltas_clientes: 0 });
    await save(db, { unidade_id: 'UNI-B', data_movimento: '2026-12-02', status: 'Enviado', sessoes_25: 50 }, franqueadoSession(UNIT_B, 'franq-b'));
  }

  it('Indicadores ignoram rascunhos e outras unidades (franqueado)', async () => {
    const db = new FakeFirestore();
    await seedMixed(db);
    const res = await calculateIndicadoresFromFirestore(franqueadoSession(), 'tok', {}, db);
    expect(res.movements_count).toBe(2);
    expect(res.kpis.sessoes_25).toBe(10);
    expect(res.kpis.total_atendimentos).toBe(10 + 5 + 3 + 1);
    expect(res.kpis.no_show_experimental).toBe(50); // 4 faltas / (4 sessões + 4 faltas)
    expect(res.kpis.comparecimento_experimental).toBe(50);
    expect(res.kpis.taxa_comparecimento).toBe(75); // 15 / (15 + 5)
  });

  it('Indicadores do admin consolidam unidades e respeitam filtros de data/período', async () => {
    const db = new FakeFirestore();
    await seedMixed(db);
    const all = await calculateIndicadoresFromFirestore(adminSession(), 'tok', {}, db);
    expect(all.movements_count).toBe(3);
    expect(all.kpis.sessoes_25).toBe(60);
    const ranged = await calculateIndicadoresFromFirestore(adminSession(), 'tok', { start_date: '2026-12-02', end_date: '2026-12-05' }, db);
    expect(ranged.movements_count).toBe(2);
    const vesp = await calculateIndicadoresFromFirestore(adminSession(), 'tok', { periodo: 'Vespertino' }, db);
    expect(vesp.movements_count).toBe(0);
  });

  it('Histórico lista rascunhos e enviados ordenados do mais recente', async () => {
    const db = new FakeFirestore();
    await seedMixed(db);
    const list = await listAuthorizedMovementsFromFirestore(franqueadoSession(), 'tok', {}, db);
    expect(list.map((m) => `${m.data_movimento}/${m.periodo}/${m.status}`)).toEqual([
      '2026-12-05/Matutino/Enviado',
      '2026-12-01/Vespertino/Rascunho',
      '2026-12-01/Matutino/Enviado',
    ]);
  });

  it('calculateIndicadores descarta rascunhos mesmo se recebidos e trata base zero', () => {
    const k = calculateIndicadores([
      { status: 'Rascunho', sessoes_25: 99 } as MovementRecord,
    ]);
    expect(k.total_atendimentos).toBe(0);
    expect(k.no_show_experimental).toBeNull();
    expect(k.taxa_comparecimento).toBeNull();
  });
});
