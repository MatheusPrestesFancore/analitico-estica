// src/services/movements/firestoreMovementService.ts
import { randomBytes } from 'node:crypto';
import {
  firestoreRestClient,
  FirestoreRestError,
  isSafeDocId,
  type FirestoreDbClient,
  type FirestoreFilter,
  type FirestoreWriteOp,
} from '@/src/services/firebase/firestoreRestClient';
import { AuthHttpError } from '@/src/services/auth/firebaseServerAuth';
import type { AuthenticatedEsticaSession } from '@/src/types/auth';
import type {
  MovementRecord,
  MovementSyncSummary,
  MovimentoPeriodo,
  SaveMovementInput,
  SaveMovementResult,
} from '@/src/types/movements';
import {
  calculateIndicadores,
  calculateMovementTotals,
  sortMovementsMostRecentFirst,
} from './movementRepository';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_FIELD_VALUE = 100000;
const MAX_TX_ATTEMPTS = 3;

/** Sincronização pós-envio injetável (testes). Nunca deve lançar exceção. */
export type SentMovementSyncFn = (
  record: MovementRecord
) => Promise<MovementSyncSummary>;

/**
 * ID único e imutável do movimento. O sufixo aleatório evita colisão quando um
 * rascunho muda de data/período e o slot original volta a ser usado.
 * A unicidade por unidade+data+período é garantida pela trava (movement_locks).
 */
export function buildMovementId(
  unidadeId: string,
  dataMovimento: string,
  periodo: MovimentoPeriodo
): string {
  const cleanDate = dataMovimento.replace(/-/g, '');
  const periodCode = periodo === 'Matutino' ? 'M' : 'V';
  const suffix = randomBytes(4).toString('hex').toUpperCase();
  return `MOV-${unidadeId}-${cleanDate}-${periodCode}-${suffix}`;
}

export function buildSlotKey(
  unidadeId: string,
  dataMovimento: string,
  periodo: MovimentoPeriodo
): string {
  return `${unidadeId}__${dataMovimento}__${periodo}`;
}

function validateNonNegativeInteger(value: unknown, fieldLabel: string): number {
  const num = Number(value);
  if (
    typeof value === 'boolean' ||
    value === null ||
    value === '' ||
    !Number.isFinite(num) ||
    !Number.isInteger(num) ||
    num < 0 ||
    num > MAX_FIELD_VALUE
  ) {
    throw new AuthHttpError(
      400,
      'INVALID_FIELD',
      `O campo "${fieldLabel}" deve ser um número inteiro entre 0 e ${MAX_FIELD_VALUE}.`
    );
  }
  return num;
}

export function validateIsoDate(value: string): string {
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

function resolveTargetUnitIds(
  session: AuthenticatedEsticaSession,
  requestedUnitId?: string | null
): string[] {
  const allowedIds = session.authorized_units.map((u) => u.unidade_id);

  if (session.user.role === 'franqueado') {
    if (
      requestedUnitId &&
      requestedUnitId !== 'ALL' &&
      requestedUnitId !== session.user.unidade_id
    ) {
      throw new AuthHttpError(
        403,
        'FORBIDDEN_UNIT',
        'Acesso negado: franqueado só pode consultar a própria unidade.'
      );
    }
    return session.user.unidade_id ? [session.user.unidade_id] : [];
  }

  if (session.user.role !== 'admin') {
    throw new AuthHttpError(403, 'INVALID_ROLE', 'Perfil sem acesso a movimentos.');
  }

  if (requestedUnitId && requestedUnitId !== 'ALL') {
    if (!allowedIds.includes(requestedUnitId)) {
      throw new AuthHttpError(
        403,
        'UNIT_NOT_AUTHORIZED',
        'Unidade não autorizada para este administrador.'
      );
    }
    return [requestedUnitId];
  }
  return allowedIds;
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
  const targetUnitIds = resolveTargetUnitIds(session, filters?.unidade_id);
  if (targetUnitIds.length === 0) {
    return [];
  }

  const startDate =
    filters?.start_date && ISO_DATE_REGEX.test(filters.start_date)
      ? filters.start_date
      : null;
  const endDate =
    filters?.end_date && ISO_DATE_REGEX.test(filters.end_date)
      ? filters.end_date
      : null;

  // Filtros aplicados no próprio Firestore (reduz leituras); índices compostos em firestore.indexes.json
  const extraFilters: FirestoreFilter[] = [];
  if (filters?.status) {
    extraFilters.push({ field: 'status', op: 'EQUAL', value: filters.status });
  }
  if (startDate) {
    extraFilters.push({ field: 'data_movimento', op: 'GREATER_THAN_OR_EQUAL', value: startDate });
  }
  if (endDate) {
    extraFilters.push({ field: 'data_movimento', op: 'LESS_THAN_OR_EQUAL', value: endDate });
  }

  const allRecords: MovementRecord[] = [];
  // Admin restrito e franqueado: uma consulta de igualdade por unidade (comprovável pelas regras).
  // Admin geral: consulta IN em lotes de 30 (limite do Firestore).
  const useInQueries =
    session.user.role === 'admin' && !session.admin_restricted && targetUnitIds.length > 1;

  if (useInQueries) {
    for (let i = 0; i < targetUnitIds.length; i += 30) {
      const chunk = targetUnitIds.slice(i, i + 30);
      const rows = await db.runQuery<MovementRecord>(
        'movements',
        [{ field: 'unidade_id', op: 'IN', value: chunk }, ...extraFilters],
        idToken
      );
      for (const row of rows) allRecords.push(row.data);
    }
  } else {
    const results = await Promise.all(
      targetUnitIds.map((unitId) =>
        db.runQuery<MovementRecord>(
          'movements',
          [{ field: 'unidade_id', op: 'EQUAL', value: unitId }, ...extraFilters],
          idToken
        )
      )
    );
    for (const rows of results) {
      for (const row of rows) allRecords.push(row.data);
    }
  }

  const allowedSet = new Set(targetUnitIds);
  const filtered = allRecords.filter((item) => {
    if (!allowedSet.has(item.unidade_id)) return false;
    if (filters?.status && item.status !== filters.status) return false;
    if (filters?.periodo && item.periodo !== filters.periodo) return false;
    if (startDate && item.data_movimento < startDate) return false;
    if (endDate && item.data_movimento > endDate) return false;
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
  if (!isSafeDocId(movementId)) {
    return null;
  }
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

/** Monta o documento persistido apenas com os campos permitidos pelas regras. */
function toPersistedMovement(record: MovementRecord): Record<string, unknown> {
  const out: Record<string, unknown> = {
    movement_id: record.movement_id,
    unidade_id: record.unidade_id,
    unidade_nome: record.unidade_nome,
    data_movimento: record.data_movimento,
    periodo: record.periodo,
    sessoes_25: record.sessoes_25,
    sessoes_50: record.sessoes_50,
    sessoes_experimentais: record.sessoes_experimentais,
    faltas_experimentais: record.faltas_experimentais,
    faltas_clientes: record.faltas_clientes,
    cancelamentos: record.cancelamentos,
    observacoes: record.observacoes,
    total_atendimentos: record.total_atendimentos,
    no_show_percentual: record.no_show_percentual,
    status: record.status,
    responsavel_uid: record.responsavel_uid,
    responsavel_email: record.responsavel_email,
    updated_by_uid: record.updated_by_uid,
    updated_by_email: record.updated_by_email,
    revisao: record.revisao,
    created_at: record.created_at,
    updated_at: record.updated_at,
  };
  if (record.status === 'Enviado') {
    out.enviado_at = record.enviado_at;
    out.enviado_by_uid = record.enviado_by_uid;
  }
  return out;
}

function lockDoc(record: MovementRecord, now: string): Record<string, unknown> {
  return {
    movement_id: record.movement_id,
    unidade_id: record.unidade_id,
    data_movimento: record.data_movimento,
    periodo: record.periodo,
    status: record.status,
    updated_at: now,
  };
}

interface ValidatedMovementInput {
  dataMovimento: string;
  periodo: MovimentoPeriodo;
  status: 'Rascunho' | 'Enviado';
  s25: number;
  s50: number;
  sExp: number;
  fExp: number;
  fCli: number;
  canc: number;
  observacoes: string;
}

function validateInput(rawInput: SaveMovementInput): ValidatedMovementInput {
  const dataMovimento = validateIsoDate(String(rawInput.data_movimento || '').trim());
  if (rawInput.periodo !== 'Matutino' && rawInput.periodo !== 'Vespertino') {
    throw new AuthHttpError(400, 'INVALID_PERIOD', 'Período deve ser Matutino ou Vespertino.');
  }
  if (rawInput.status !== 'Rascunho' && rawInput.status !== 'Enviado') {
    throw new AuthHttpError(400, 'INVALID_STATUS', 'Status inválido.');
  }
  return {
    dataMovimento,
    periodo: rawInput.periodo,
    status: rawInput.status,
    s25: validateNonNegativeInteger(rawInput.sessoes_25, 'Sessões de 25 minutos'),
    s50: validateNonNegativeInteger(rawInput.sessoes_50, 'Sessões de 50 minutos'),
    sExp: validateNonNegativeInteger(rawInput.sessoes_experimentais, 'Sessões experimentais'),
    fExp: validateNonNegativeInteger(rawInput.faltas_experimentais, 'Faltas experimentais'),
    fCli: validateNonNegativeInteger(rawInput.faltas_clientes, 'Faltas de clientes'),
    canc: validateNonNegativeInteger(rawInput.cancelamentos, 'Cancelamentos'),
    observacoes: String(rawInput.observacoes ?? '').trim().slice(0, 2000),
  };
}

/** Etapa atual da gravação, registrada nos logs de diagnóstico (sem dados sensíveis). */
interface SaveTrace {
  stage: string;
  movement_id?: string;
  unidade_id?: string;
  slot?: string;
  writes?: string[];
}

/**
 * Gravação atômica com concorrência OTIMISTA — o mesmo modelo usado pelos SDKs
 * oficiais do Firebase: leituras comuns (que retornam updateTime) seguidas de um
 * único commit atômico com pré-condições (exists=false nas criações e
 * updateTime nos documentos lidos). Se outro usuário gravar entre a leitura e o
 * commit, o Firestore rejeita o commit inteiro (FAILED_PRECONDITION) e a
 * operação é repetida a partir de novas leituras.
 *
 * Não usamos beginTransaction/leituras transacionais via REST com o token do
 * usuário final: esse caminho (transação pessimista do lado do servidor) não é o
 * usado pelos SDKs, não é coberto pelos testes de regras e, no Emulator, as
 * leituras transacionais nem chegam a responder.
 */
async function runSaveTransaction(
  input: ValidatedMovementInput,
  rawInput: SaveMovementInput,
  session: AuthenticatedEsticaSession,
  idToken: string,
  db: FirestoreDbClient,
  trace: SaveTrace
): Promise<MovementRecord> {
  const totals = calculateMovementTotals(input.s25, input.s50, input.sExp, input.fExp);
  const now = new Date().toISOString();
  const existingId = rawInput.movement_id?.trim() || null;

  const writes: FirestoreWriteOp[] = [];

  if (existingId) {
    if (!isSafeDocId(existingId)) {
      throw new AuthHttpError(400, 'INVALID_MOVEMENT_ID', 'Identificador de movimento inválido.');
    }
    const movementPath = `movements/${existingId}`;
    trace.stage = 'read_existing_movement';
    trace.movement_id = existingId;
    const existingSnap = await db.getDocument<MovementRecord>(movementPath, idToken);
    if (!existingSnap.exists || !existingSnap.data) {
      throw new AuthHttpError(404, 'MOVEMENT_NOT_FOUND', 'Movimento não encontrado.');
    }
    const existing = existingSnap.data;

    if (!session.authorized_units.some((u) => u.unidade_id === existing.unidade_id)) {
      throw new AuthHttpError(403, 'FORBIDDEN_MOVEMENT', 'Acesso negado a este registro.');
    }
    if (existing.status === 'Enviado') {
      throw new AuthHttpError(
        403,
        'SENT_IMMUTABLE',
        'Movimentos com status Enviado estão bloqueados para edição.'
      );
    }
    // A unidade do movimento é preservada: não é permitido mover um rascunho de unidade.
    if (rawInput.unidade_id && rawInput.unidade_id !== existing.unidade_id) {
      throw new AuthHttpError(
        400,
        'UNIT_CHANGE_NOT_ALLOWED',
        'A unidade de um movimento já salvo não pode ser alterada. Crie um novo movimento para a outra unidade.'
      );
    }

    const unit = session.authorized_units.find((u) => u.unidade_id === existing.unidade_id)!;
    const newSlotKey = buildSlotKey(existing.unidade_id, input.dataMovimento, input.periodo);
    const oldSlotKey = buildSlotKey(existing.unidade_id, existing.data_movimento, existing.periodo);
    const newSlotPath = `movement_locks/${newSlotKey}`;
    trace.unidade_id = existing.unidade_id;
    trace.slot = newSlotKey;

    trace.stage = 'read_lock';
    const newSlotSnap = await db.getDocument<{ movement_id?: string; status?: string }>(
      newSlotPath,
      idToken
    );
    if (newSlotSnap.exists && newSlotSnap.data?.movement_id !== existingId) {
      throw new AuthHttpError(
        409,
        'DUPLICATE_MOVEMENT',
        newSlotSnap.data?.status === 'Enviado'
          ? 'Já existe um movimento Enviado para esta unidade, data e período.'
          : 'Já existe outro Rascunho para esta unidade, data e período. Edite-o pela tela Histórico.'
      );
    }

    if (oldSlotKey !== newSlotKey) {
      const oldSlotPath = `movement_locks/${oldSlotKey}`;
      trace.stage = 'read_old_lock';
      const oldSlotSnap = await db.getDocument<{ movement_id?: string }>(oldSlotPath, idToken);
      if (oldSlotSnap.exists && oldSlotSnap.data?.movement_id === existingId) {
        writes.push({ type: 'delete', path: oldSlotPath, ifUpdateTime: oldSlotSnap.updateTime });
      }
    }

    const saved: MovementRecord = {
      movement_id: existingId,
      unidade_id: existing.unidade_id,
      unidade_nome: existing.unidade_nome || unit.nome_unidade,
      data_movimento: input.dataMovimento,
      periodo: input.periodo,
      sessoes_25: input.s25,
      sessoes_50: input.s50,
      sessoes_experimentais: input.sExp,
      faltas_experimentais: input.fExp,
      faltas_clientes: input.fCli,
      cancelamentos: input.canc,
      observacoes: input.observacoes,
      total_atendimentos: totals.total_atendimentos,
      no_show_percentual: totals.no_show_percentual,
      status: input.status,
      // Responsável original preservado; o editor fica em updated_by_*
      responsavel_uid: existing.responsavel_uid,
      responsavel_email: existing.responsavel_email,
      updated_by_uid: session.user.user_id,
      updated_by_email: session.user.email,
      enviado_at: input.status === 'Enviado' ? now : null,
      enviado_by_uid: input.status === 'Enviado' ? session.user.user_id : null,
      revisao: (Number(existing.revisao) || 1) + 1,
      created_at: existing.created_at,
      updated_at: now,
    };

    writes.push({
      type: 'set',
      path: movementPath,
      data: toPersistedMovement(saved),
      ifUpdateTime: existingSnap.updateTime,
    });
    writes.push(
      newSlotSnap.exists
        ? { type: 'set', path: newSlotPath, data: lockDoc(saved, now), ifUpdateTime: newSlotSnap.updateTime }
        : { type: 'create', path: newSlotPath, data: lockDoc(saved, now) }
    );

    trace.stage = 'commit_update';
    trace.writes = writes.map((w) => `${w.type} ${w.path}`);
    await db.commitWrites(writes, idToken);
    return saved;
  }

  // Novo movimento
  const targetUnitId =
    session.user.role === 'franqueado'
      ? session.user.unidade_id ?? ''
      : rawInput.unidade_id || session.unit?.unidade_id || '';
  const targetUnit = session.authorized_units.find((u) => u.unidade_id === targetUnitId);
  if (!targetUnit) {
    throw new AuthHttpError(
      403,
      'UNIT_NOT_AUTHORIZED',
      'Acesso negado: unidade não autorizada para este usuário.'
    );
  }

  const slotKey = buildSlotKey(targetUnit.unidade_id, input.dataMovimento, input.periodo);
  const slotPath = `movement_locks/${slotKey}`;
  trace.unidade_id = targetUnit.unidade_id;
  trace.slot = slotKey;
  trace.stage = 'read_lock';
  const slotSnap = await db.getDocument<{ status?: string }>(slotPath, idToken);
  if (slotSnap.exists) {
    throw new AuthHttpError(
      409,
      'DUPLICATE_MOVEMENT',
      slotSnap.data?.status === 'Enviado'
        ? 'Já existe um movimento Enviado para esta unidade, data e período.'
        : 'Já existe um Rascunho para esta unidade, data e período. Edite-o pela tela Histórico.'
    );
  }

  const movementId = buildMovementId(targetUnit.unidade_id, input.dataMovimento, input.periodo);
  const saved: MovementRecord = {
    movement_id: movementId,
    unidade_id: targetUnit.unidade_id,
    unidade_nome: targetUnit.nome_unidade,
    data_movimento: input.dataMovimento,
    periodo: input.periodo,
    sessoes_25: input.s25,
    sessoes_50: input.s50,
    sessoes_experimentais: input.sExp,
    faltas_experimentais: input.fExp,
    faltas_clientes: input.fCli,
    cancelamentos: input.canc,
    observacoes: input.observacoes,
    total_atendimentos: totals.total_atendimentos,
    no_show_percentual: totals.no_show_percentual,
    status: input.status,
    responsavel_uid: session.user.user_id,
    responsavel_email: session.user.email,
    updated_by_uid: session.user.user_id,
    updated_by_email: session.user.email,
    enviado_at: input.status === 'Enviado' ? now : null,
    enviado_by_uid: input.status === 'Enviado' ? session.user.user_id : null,
    revisao: 1,
    created_at: now,
    updated_at: now,
  };

  // 'create' = pré-condição "não existe": uma segunda gravação concorrente para o
  // mesmo slot é rejeitada pelo Firestore (e pelas regras, via !exists da trava).
  writes.push({ type: 'create', path: `movements/${movementId}`, data: toPersistedMovement(saved) });
  writes.push({ type: 'create', path: slotPath, data: lockDoc(saved, now) });

  trace.stage = 'commit_create';
  trace.movement_id = movementId;
  trace.writes = writes.map((w) => `${w.type} ${w.path}`);
  await db.commitWrites(writes, idToken);
  return saved;
}

/**
 * Log diagnóstico seguro da gravação: identifica a etapa/operação exata que falhou e o
 * retorno do Firestore. NUNCA registra token, senha, credenciais ou o corpo do formulário.
 */
function logSaveFailure(
  kind: 'retry' | 'fail',
  err: unknown,
  trace: SaveTrace,
  session: AuthenticatedEsticaSession,
  input: ValidatedMovementInput,
  attempt: number
): void {
  const base = {
    kind,
    attempt,
    stage: trace.stage,
    uid: session.user.user_id,
    role: session.user.role,
    profile_unidade_id: session.user.unidade_id,
    authorized_unit_ids: session.authorized_units.map((u) => u.unidade_id),
    unidade_id: trace.unidade_id,
    movement_id: trace.movement_id,
    slot: trace.slot,
    writes: trace.writes,
    status: input.status,
    data_movimento: input.dataMovimento,
    periodo: input.periodo,
  };
  if (err instanceof FirestoreRestError) {
    const log = kind === 'retry' ? console.warn : console.error;
    log('[movements.save]', {
      ...base,
      code: err.code,
      http_status: err.statusCode,
      firestore_status: err.firestoreStatus,
      firestore_message: err.firestoreMessage,
      operation: err.operation,
    });
  } else if (err instanceof AuthHttpError) {
    // Recusas de negócio (duplicidade, enviado, unidade): informativas.
    console.info('[movements.save]', { ...base, code: err.code, http_status: err.statusCode });
  } else {
    console.error('[movements.save]', { ...base, error: (err as Error)?.message });
  }
}

function toFailure(err: unknown): SaveMovementResult | null {
  if (err instanceof AuthHttpError) {
    return { ok: false, statusCode: err.statusCode, code: err.code, error: err.message };
  }
  if (err instanceof FirestoreRestError) {
    if (err.code === 'ALREADY_EXISTS' || err.code === 'PRECONDITION_FAILED') {
      return {
        ok: false,
        statusCode: 409,
        code: 'DUPLICATE_MOVEMENT',
        error:
          'Outro envio para esta unidade, data e período foi gravado ao mesmo tempo. Consulte o Histórico.',
      };
    }
    if (err.code === 'FIRESTORE_PERMISSION_DENIED') {
      return {
        ok: false,
        statusCode: 403,
        code: err.code,
        error:
          'Gravação recusada pelas regras de segurança (unidade inativa, sem permissão ou movimento já enviado).',
      };
    }
    return { ok: false, statusCode: err.statusCode, code: err.code, error: err.message };
  }
  return null;
}

export async function saveMovementTransactional(
  rawInput: SaveMovementInput,
  session: AuthenticatedEsticaSession,
  idToken: string,
  db: FirestoreDbClient = firestoreRestClient,
  syncFn?: SentMovementSyncFn
): Promise<SaveMovementResult> {
  if (session.user.role !== 'admin' && session.user.role !== 'franqueado') {
    return { ok: false, statusCode: 403, code: 'INVALID_ROLE', error: 'Perfil sem permissão de gravação.' };
  }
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

  let input: ValidatedMovementInput;
  try {
    input = validateInput(rawInput);
  } catch (err) {
    const failure = toFailure(err);
    if (failure) return failure;
    throw err;
  }

  let saved: MovementRecord | null = null;
  for (let attempt = 1; attempt <= MAX_TX_ATTEMPTS; attempt += 1) {
    const trace: SaveTrace = { stage: 'start' };
    try {
      saved = await runSaveTransaction(input, rawInput, session, idToken, db, trace);
      break;
    } catch (err) {
      // Conflito (ABORTED) ou pré-condição violada por gravação concorrente: repete a
      // partir de novas leituras. A próxima leitura enxerga a trava/versão gravada pelo
      // concorrente e devolve DUPLICATE_MOVEMENT ou SENT_IMMUTABLE conforme o caso.
      if (
        err instanceof FirestoreRestError &&
        ['TRANSACTION_CONFLICT', 'PRECONDITION_FAILED', 'ALREADY_EXISTS'].includes(err.code) &&
        attempt < MAX_TX_ATTEMPTS
      ) {
        logSaveFailure('retry', err, trace, session, input, attempt);
        continue;
      }
      logSaveFailure('fail', err, trace, session, input, attempt);
      const failure = toFailure(err);
      if (failure) return failure;
      throw err;
    }
  }

  if (!saved) {
    return { ok: false, statusCode: 409, code: 'TRANSACTION_CONFLICT', error: 'Conflito de gravação. Tente novamente.' };
  }

  // O movimento JÁ está gravado. Qualquer falha da integração é apenas informativa.
  if (saved.status === 'Enviado') {
    const runSync = syncFn ?? (await loadDefaultSyncFn());
    try {
      saved.sync_summary = await runSync(saved);
    } catch (err) {
      console.error('Falha na sincronização pós-envio (movimento preservado):', err);
      saved.sync_summary = {
        triggered: true,
        total_active_integrations: 0,
        synced_count: 0,
        failed_count: 1,
        sync_status: 'error',
        details:
          'Movimento salvo com sucesso, mas não foi possível sincronizar com o Google Sheets. Tente sincronizar novamente.',
      };
    }
  }

  return { ok: true, statusCode: 200, record: saved };
}

async function loadDefaultSyncFn(): Promise<SentMovementSyncFn> {
  const mod = await import('@/src/services/integrations/integrationSyncService');
  return mod.syncSentMovementToSheets;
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
    { ...filters, status: 'Enviado' },
    db
  );

  return {
    scope_unidade_id:
      session.user.role === 'admin'
        ? filters?.unidade_id || 'ALL'
        : session.user.unidade_id,
    movements_count: sentMovements.length,
    kpis: calculateIndicadores(sentMovements),
  };
}
