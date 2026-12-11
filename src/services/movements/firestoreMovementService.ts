// src/services/movements/firestoreMovementService.ts
import {
  firestoreRestClient,
  type FirestoreDbClient,
  type FirestoreWriteOp,
} from '@/src/services/firebase/firestoreRestClient';
import { AuthHttpError } from '@/src/services/auth/firebaseServerAuth';
import type { AuthenticatedEsticaSession } from '@/src/types/auth';
import type { SheetIntegrationConfig } from '@/src/types/integrations';
import type {
  MovementRecord,
  MovementSyncSummary,
  MovimentoPeriodo,
  SaveMovementInput,
  SaveMovementResult,
} from '@/src/types/movements';
import {
  calculateMovementTotals,
  sortMovementsMostRecentFirst,
} from './movementRepository';
import {
  isGoogleSheetsOAuthConfigured,
  syncMovementToGoogleSheet,
} from '@/src/services/integrations/googleSheetsApiClient';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function buildMovementId(
  unidadeId: string,
  dataMovimento: string,
  periodo: MovimentoPeriodo
): string {
  const cleanDate = dataMovimento.replace(/-/g, '');
  const periodCode = periodo === 'Matutino' ? 'M' : 'V';
  return `MOV-${unidadeId}-${cleanDate}-${periodCode}`;
}

function buildSlotKey(
  unidadeId: string,
  dataMovimento: string,
  periodo: MovimentoPeriodo
): string {
  return `${unidadeId}__${dataMovimento}__${periodo}`;
}

function validateNonNegativeInteger(value: unknown, fieldLabel: string): number {
  const num = Number(value);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) {
    throw new AuthHttpError(
      400,
      'INVALID_FIELD',
      `O campo "${fieldLabel}" deve ser um número inteiro não negativo.`
    );
  }
  return num;
}

function validateIsoDate(value: string): string {
  if (!ISO_DATE_REGEX.test(value)) {
    throw new AuthHttpError(
      400,
      'INVALID_DATE',
      'Data do movimento inválida. Use o formato YYYY-MM-DD.'
    );
  }
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new AuthHttpError(400, 'INVALID_DATE', 'Data do movimento inexistente.');
  }
  return value;
}

export async function listAuthorizedMovementsFromFirestore(
  session: AuthenticatedEsticaSession,
  idToken: string,
  filters?: {
    unidade_id?: string | null;
    status?: 'Rascunho' | 'Enviado' | null;
    periodo?: MovimentoPeriodo | null;
    start_date?: string | null;
    end_date?: string | null;
  },
  db: FirestoreDbClient = firestoreRestClient
): Promise<MovementRecord[]> {
  const allowedIds = session.authorized_units.map((u) => u.unidade_id);

  if (allowedIds.length === 0) {
    return [];
  }

  let targetUnitIds = allowedIds;

  if (session.user.role === 'franqueado') {
    if (
      filters?.unidade_id &&
      filters.unidade_id !== 'ALL' &&
      filters.unidade_id !== session.user.unidade_id
    ) {
      throw new AuthHttpError(
        403,
        'FORBIDDEN_UNIT',
        'Acesso negado: franqueado só pode consultar a própria unidade.'
      );
    }
    targetUnitIds = session.user.unidade_id ? [session.user.unidade_id] : [];
  } else if (filters?.unidade_id && filters.unidade_id !== 'ALL') {
    if (!allowedIds.includes(filters.unidade_id)) {
      throw new AuthHttpError(
        403,
        'UNIT_NOT_AUTHORIZED',
        'Unidade não autorizada para este administrador.'
      );
    }
    targetUnitIds = [filters.unidade_id];
  }

  if (targetUnitIds.length === 0) {
    return [];
  }

  const allRecords: MovementRecord[] = [];

  if (targetUnitIds.length === 1) {
    const rows = await db.runQuery<MovementRecord>(
      'movements',
      [{ field: 'unidade_id', op: 'EQUAL', value: targetUnitIds[0] }],
      idToken
    );
    for (const row of rows) {
      allRecords.push(row.data);
    }
  } else {
    // Firestore 'IN' suporta até 30 valores por consulta
    for (let i = 0; i < targetUnitIds.length; i += 30) {
      const chunk = targetUnitIds.slice(i, i + 30);
      const rows = await db.runQuery<MovementRecord>(
        'movements',
        [{ field: 'unidade_id', op: 'IN', value: chunk }],
        idToken
      );
      for (const row of rows) {
        allRecords.push(row.data);
      }
    }
  }

  const filtered = allRecords.filter((item) => {
    if (filters?.status && item.status !== filters.status) return false;
    if (filters?.periodo && item.periodo !== filters.periodo) return false;
    if (filters?.start_date && item.data_movimento < filters.start_date) return false;
    if (filters?.end_date && item.data_movimento > filters.end_date) return false;
    return true;
  });

  return sortMovementsMostRecentFirst(filtered);
}

export async function findAuthorizedMovementByIdFromFirestore(
  movementId: string,
  session: AuthenticatedEsticaSession,
  idToken: string,
  db: FirestoreDbClient = firestoreRestClient
): Promise<MovementRecord | null> {
  const snap = await db.getDocument<MovementRecord>(
    `movements/${movementId}`,
    idToken
  );
  if (!snap.exists || !snap.data) {
    return null;
  }

  const record = snap.data;
  const allowed = session.authorized_units.some(
    (u) => u.unidade_id === record.unidade_id
  );
  if (!allowed) {
    throw new AuthHttpError(
      403,
      'FORBIDDEN_MOVEMENT',
      'Acesso negado a este movimento.'
    );
  }
  return record;
}

async function syncMovementAfterSave(
  record: MovementRecord,
  session: AuthenticatedEsticaSession,
  idToken: string,
  db: FirestoreDbClient
): Promise<MovementSyncSummary> {
  if (!isGoogleSheetsOAuthConfigured()) {
    return {
      triggered: false,
      total_active_integrations: 0,
      synced_count: 0,
      failed_count: 0,
      details:
        'Movimento salvo no Firestore. Integração com Google Sheets aguardando configuração Google OAuth 2.0 no servidor.',
    };
  }

  // Somente admin possui acesso direto à coleção integrations pelas regras restritivas;
  // na Etapa 2, o envio automático para franqueados utilizará o token OAuth seguro de servidor.
  if (session.user.role !== 'admin') {
    return {
      triggered: false,
      total_active_integrations: 0,
      synced_count: 0,
      failed_count: 0,
      details:
        'Movimento salvo no Firestore. Sincronização automática de unidade aguarda ativação do fluxo OAuth 2.0 no servidor.',
    };
  }

  const now = new Date().toISOString();
  const rows = await db.runQuery<SheetIntegrationConfig>(
    'integrations',
    [
      { field: 'unidade_id', op: 'EQUAL', value: record.unidade_id },
      { field: 'integration_type', op: 'EQUAL', value: 'movimentos_diarios' },
      { field: 'integration_status', op: 'EQUAL', value: 'ativa' },
    ],
    idToken
  );

  const activeIntegrations = rows.map((r) => r.data);
  if (activeIntegrations.length === 0) {
    return {
      triggered: false,
      total_active_integrations: 0,
      synced_count: 0,
      failed_count: 0,
      details: 'Nenhuma integração ativa configurada para esta unidade.',
    };
  }

  let synced = 0;
  let failed = 0;

  for (const integration of activeIntegrations) {
    const log = await syncMovementToGoogleSheet(integration, record);
    if (log.status === 'success') {
      synced += 1;
      await db.updateFields(
        `integrations/${integration.integration_id}`,
        { last_sync_at: now, last_error: null },
        idToken
      );
    } else if (log.status === 'error') {
      failed += 1;
      await db.updateFields(
        `integrations/${integration.integration_id}`,
        { last_error: log.error_message || 'Erro de sincronização' },
        idToken
      );
    }
  }

  return {
    triggered: true,
    total_active_integrations: activeIntegrations.length,
    synced_count: synced,
    failed_count: failed,
    last_sync_at: now,
    details:
      failed > 0
        ? `Movimento salvo no Firestore; ${failed} integração(ões) falharam na sincronização.`
        : `${synced} integração(ões) sincronizada(s) com sucesso.`,
  };
}

export async function saveMovementTransactional(
  rawInput: SaveMovementInput,
  session: AuthenticatedEsticaSession,
  idToken: string,
  db: FirestoreDbClient = firestoreRestClient
): Promise<SaveMovementResult> {
  if (
    session.user.role === 'franqueado' &&
    rawInput.unidade_id &&
    rawInput.unidade_id !== session.user.unidade_id
  ) {
    return {
      ok: false,
      statusCode: 403,
      code: 'FORBIDDEN_UNIT',
      error: 'Acesso negado: franqueado não pode gravar movimento para outra unidade.',
    };
  }

  const targetUnitId =
    session.user.role === 'franqueado'
      ? session.user.unidade_id ?? ''
      : rawInput.unidade_id || session.unit?.unidade_id || '';

  const targetUnit = session.authorized_units.find(
    (u) => u.unidade_id === targetUnitId
  );

  if (!targetUnit) {
    return {
      ok: false,
      statusCode: 403,
      code: 'UNIT_NOT_AUTHORIZED',
      error: 'Acesso negado: unidade não autorizada para este usuário.',
    };
  }

  let dataMovimento: string;
  let s25: number;
  let s50: number;
  let sExp: number;
  let fExp: number;
  let fCli: number;
  let canc: number;

  try {
    dataMovimento = validateIsoDate(String(rawInput.data_movimento || '').trim());
    s25 = validateNonNegativeInteger(rawInput.sessoes_25, 'Sessões de 25 minutos');
    s50 = validateNonNegativeInteger(rawInput.sessoes_50, 'Sessões de 50 minutos');
    sExp = validateNonNegativeInteger(
      rawInput.sessoes_experimentais,
      'Sessões experimentais'
    );
    fExp = validateNonNegativeInteger(
      rawInput.faltas_experimentais,
      'Faltas experimentais'
    );
    fCli = validateNonNegativeInteger(
      rawInput.faltas_clientes,
      'Faltas de clientes'
    );
    canc = validateNonNegativeInteger(
      rawInput.cancelamentos,
      'Cancelamentos'
    );
  } catch (err) {
    if (err instanceof AuthHttpError) {
      return {
        ok: false,
        statusCode: err.statusCode,
        code: err.code,
        error: err.message,
      };
    }
    throw err;
  }

  if (rawInput.periodo !== 'Matutino' && rawInput.periodo !== 'Vespertino') {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_PERIOD',
      error: 'Período deve ser Matutino ou Vespertino.',
    };
  }

  if (rawInput.status !== 'Rascunho' && rawInput.status !== 'Enviado') {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_STATUS',
      error: 'Status inválido.',
    };
  }

  const observacoes = String(rawInput.observacoes ?? '').trim().slice(0, 2000);
  const totals = calculateMovementTotals(s25, s50, sExp, fExp);
  const now = new Date().toISOString();

  const newSlotKey = buildSlotKey(
    targetUnit.unidade_id,
    dataMovimento,
    rawInput.periodo
  );
  const newSlotPath = `movement_locks/${newSlotKey}`;

  try {
    const txId = await db.beginTransaction(idToken);
    const writes: FirestoreWriteOp[] = [];
    const existingId = rawInput.movement_id?.trim() || null;
    let savedRecord: MovementRecord;

    if (existingId) {
      const movementPath = `movements/${existingId}`;
      const [existingSnap, newSlotSnap] = await Promise.all([
        db.getDocument<MovementRecord>(movementPath, idToken, txId),
        db.getDocument<{ movement_id?: string }>(newSlotPath, idToken, txId),
      ]);

      if (!existingSnap.exists || !existingSnap.data) {
        throw new AuthHttpError(
          404,
          'MOVEMENT_NOT_FOUND',
          'Movimento não encontrado.'
        );
      }

      const existing = existingSnap.data;
      const unitAllowed = session.authorized_units.some(
        (u) => u.unidade_id === existing.unidade_id
      );
      if (!unitAllowed) {
        throw new AuthHttpError(
          403,
          'FORBIDDEN_MOVEMENT',
          'Acesso negado a este registro.'
        );
      }

      if (existing.status === 'Enviado') {
        throw new AuthHttpError(
          403,
          'SENT_IMMUTABLE',
          'Movimentos com status Enviado estão bloqueados para edição.'
        );
      }

      if (
        newSlotSnap.exists &&
        newSlotSnap.data?.movement_id !== existingId
      ) {
        const conflictingId = newSlotSnap.data?.movement_id;
        throw new AuthHttpError(
          409,
          'DUPLICATE_MOVEMENT',
          `Já existe um movimento (${conflictingId}) para esta unidade, data e período.`
        );
      }

      const oldSlotKey = buildSlotKey(
        existing.unidade_id,
        existing.data_movimento,
        existing.periodo
      );

      if (oldSlotKey !== newSlotKey) {
        const oldSlotPath = `movement_locks/${oldSlotKey}`;
        const oldSlotSnap = await db.getDocument<{ movement_id?: string }>(
          oldSlotPath,
          idToken,
          txId
        );
        if (
          oldSlotSnap.exists &&
          oldSlotSnap.data?.movement_id === existingId
        ) {
          writes.push({ type: 'delete', path: oldSlotPath });
        }
      }

      savedRecord = {
        ...existing,
        unidade_id: targetUnit.unidade_id,
        unidade_nome: targetUnit.nome_unidade,
        data_movimento: dataMovimento,
        periodo: rawInput.periodo,
        sessoes_25: s25,
        sessoes_50: s50,
        sessoes_experimentais: sExp,
        faltas_experimentais: fExp,
        faltas_clientes: fCli,
        cancelamentos: canc,
        observacoes,
        total_atendimentos: totals.total_atendimentos,
        no_show_percentual: totals.no_show_percentual,
        status: rawInput.status,
        responsavel_uid: session.user.user_id,
        responsavel_email: session.user.email,
        revisao: (existing.revisao || 1) + 1,
        updated_at: now,
      };

      writes.push({
        type: 'update',
        path: movementPath,
        data: savedRecord as unknown as Record<string, unknown>,
      });
      writes.push({
        type: 'set',
        path: newSlotPath,
        data: {
          movement_id: existingId,
          unidade_id: targetUnit.unidade_id,
          data_movimento: dataMovimento,
          periodo: rawInput.periodo,
          status: rawInput.status,
          updated_at: now,
        },
      });
    } else {
      const candidateId = buildMovementId(
        targetUnit.unidade_id,
        dataMovimento,
        rawInput.periodo
      );
      const movementPath = `movements/${candidateId}`;
      const [slotSnap, movementSnap] = await Promise.all([
        db.getDocument<{ status?: string }>(newSlotPath, idToken, txId),
        db.getDocument<MovementRecord>(movementPath, idToken, txId),
      ]);

      if (slotSnap.exists || movementSnap.exists) {
        const existingStatus =
          slotSnap.data?.status || movementSnap.data?.status;
        throw new AuthHttpError(
          409,
          'DUPLICATE_MOVEMENT',
          existingStatus === 'Enviado'
            ? `Já existe um movimento Enviado (${candidateId}) para esta unidade, data e período.`
            : `Já existe um Rascunho (${candidateId}) para esta unidade, data e período. Edite-o pela tela Histórico.`
        );
      }

      savedRecord = {
        movement_id: candidateId,
        unidade_id: targetUnit.unidade_id,
        unidade_nome: targetUnit.nome_unidade,
        data_movimento: dataMovimento,
        periodo: rawInput.periodo,
        sessoes_25: s25,
        sessoes_50: s50,
        sessoes_experimentais: sExp,
        faltas_experimentais: fExp,
        faltas_clientes: fCli,
        cancelamentos: canc,
        observacoes,
        total_atendimentos: totals.total_atendimentos,
        no_show_percentual: totals.no_show_percentual,
        status: rawInput.status,
        responsavel_uid: session.user.user_id,
        responsavel_email: session.user.email,
        revisao: 1,
        created_at: now,
        updated_at: now,
      };

      writes.push({
        type: 'set',
        path: movementPath,
        data: savedRecord as unknown as Record<string, unknown>,
      });
      writes.push({
        type: 'set',
        path: newSlotPath,
        data: {
          movement_id: candidateId,
          unidade_id: targetUnit.unidade_id,
          data_movimento: dataMovimento,
          periodo: rawInput.periodo,
          status: rawInput.status,
          updated_at: now,
        },
      });
    }

    await db.commitTransaction(txId, writes, idToken);

    if (savedRecord.status === 'Enviado') {
      const syncSummary = await syncMovementAfterSave(
        savedRecord,
        session,
        idToken,
        db
      );
      savedRecord.sync_summary = syncSummary;
    }

    return { ok: true, statusCode: 200, record: savedRecord };
  } catch (err) {
    if (err instanceof AuthHttpError) {
      return {
        ok: false,
        statusCode: err.statusCode,
        code: err.code,
        error: err.message,
      };
    }
    throw err;
  }
}

export async function calculateIndicadoresFromFirestore(
  session: AuthenticatedEsticaSession,
  idToken: string,
  filters?: {
    unidade_id?: string | null;
    periodo?: MovimentoPeriodo | null;
    start_date?: string | null;
    end_date?: string | null;
  },
  db: FirestoreDbClient = firestoreRestClient
) {
  // REGRA OBRIGATÓRIA: somente movimentos com status 'Enviado' entram nos indicadores oficiais
  const sentMovements = await listAuthorizedMovementsFromFirestore(
    session,
    idToken,
    {
      ...filters,
      status: 'Enviado',
    },
    db
  );

  const totals = sentMovements.reduce(
    (acc, item) => {
      acc.sessoes_25 += item.sessoes_25;
      acc.sessoes_50 += item.sessoes_50;
      acc.sessoes_experimentais += item.sessoes_experimentais;
      acc.faltas_experimentais += item.faltas_experimentais;
      acc.faltas_clientes += item.faltas_clientes;
      acc.cancelamentos += item.cancelamentos;
      acc.total_atendimentos +=
        item.sessoes_25 + item.sessoes_50 + item.sessoes_experimentais;
      return acc;
    },
    {
      sessoes_25: 0,
      sessoes_50: 0,
      sessoes_experimentais: 0,
      faltas_experimentais: 0,
      faltas_clientes: 0,
      cancelamentos: 0,
      total_atendimentos: 0,
    }
  );

  const expDenom = totals.sessoes_experimentais + totals.faltas_experimentais;
  const noShowExperimental =
    expDenom > 0
      ? Number(((totals.faltas_experimentais / expDenom) * 100).toFixed(1))
      : null;

  const comparecimentoExp =
    expDenom > 0
      ? Number(((totals.sessoes_experimentais / expDenom) * 100).toFixed(1))
      : null;

  const regularDenom = totals.sessoes_25 + totals.sessoes_50 + totals.faltas_clientes;
  const taxaComparecimento =
    regularDenom > 0
      ? Number(
          (((totals.sessoes_25 + totals.sessoes_50) / regularDenom) * 100).toFixed(1)
        )
      : null;

  return {
    scope_unidade_id:
      session.user.role === 'admin'
        ? filters?.unidade_id || 'ALL'
        : session.user.unidade_id,
    movements_count: sentMovements.length,
    kpis: {
      total_atendimentos: totals.total_atendimentos,
      sessoes_25: totals.sessoes_25,
      sessoes_50: totals.sessoes_50,
      sessoes_experimentais: totals.sessoes_experimentais,
      faltas_experimentais: totals.faltas_experimentais,
      faltas_clientes: totals.faltas_clientes,
      cancelamentos: totals.cancelamentos,
      no_show_experimental: noShowExperimental,
      comparecimento_experimental: comparecimentoExp,
      taxa_comparecimento: taxaComparecimento,
    },
  };
}
