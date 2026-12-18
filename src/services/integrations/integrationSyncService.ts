// src/services/integrations/integrationSyncService.ts
//
// Sincronização Firestore → Google Sheets executada no backend com a identidade de
// serviço (role 'sync_service'). Funciona para envios de franqueados sem expor a eles
// configurações ou credenciais, e é idempotente por (integração, movimento):
//   integration_sync_state/{integration_id}__{movement_id}
//     status 'in_progress' (com lease) → impede duas gravações simultâneas da mesma linha
//     status 'success'                 → movimento já está na planilha (não reenvia)
//     status 'error'                   → elegível para reenvio (manual ou Vercel Cron)
//   integration_sync_logs/{sync_id}    → trilha de cada tentativa
//
// Integrações de CONSOLIDADO SEMANAL (indicadores_consolidados) usam um estado por
// semana: integration_sync_state/{integration_id}__WEEK__{unidade_id}-{ano}-{semana}.
// O lease desse documento serializa envios simultâneos da mesma semana (nunca duas
// linhas para a mesma unidade + ano + semana) e a impressão digital (fingerprint) do
// consolidado indica se a linha da planilha está atualizada.
import {
  firestoreRestClient,
  FirestoreRestError,
  type FirestoreDbClient,
} from '@/src/services/firebase/firestoreRestClient';
import {
  getServiceIdToken,
  isServiceIdentityConfigured,
} from '@/src/services/auth/serviceIdentity';
import type {
  IntegrationSyncLog,
  SheetIntegrationConfig,
  WeeklyConsolidation,
} from '@/src/types/integrations';
import type { MovementRecord, MovementSyncSummary } from '@/src/types/movements';
import {
  createSheetsOAuthClient,
  isGoogleSheetsOAuthConfigured,
  syncMovementToGoogleSheet,
  syncWeeklyConsolidationToGoogleSheet,
  type SheetsClient,
} from './googleSheetsApiClient';
import { consolidateWeek, isoWeekInfo } from './weeklyConsolidation';

const LEASE_MS = 2 * 60 * 1000;

export interface SyncDeps {
  db?: FirestoreDbClient;
  getToken?: () => Promise<string>;
  isOAuthConfigured?: () => Promise<boolean>;
  isServiceConfigured?: () => boolean;
  sheetsClient?: () => Promise<SheetsClient | null>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

interface ResolvedDeps {
  db: FirestoreDbClient;
  getToken: () => Promise<string>;
  isOAuthConfigured: () => Promise<boolean>;
  isServiceConfigured: () => boolean;
  sheetsClient: () => Promise<SheetsClient | null>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

function resolveDeps(deps?: SyncDeps): ResolvedDeps {
  return {
    db: deps?.db ?? firestoreRestClient,
    getToken: deps?.getToken ?? (async () => (await getServiceIdToken()).idToken),
    isOAuthConfigured: deps?.isOAuthConfigured ?? isGoogleSheetsOAuthConfigured,
    isServiceConfigured: deps?.isServiceConfigured ?? isServiceIdentityConfigured,
    sheetsClient: deps?.sheetsClient ?? createSheetsOAuthClient,
    now: deps?.now ?? Date.now,
    sleep: deps?.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
  };
}

export interface SyncStateDoc {
  state_id: string;
  integration_id: string;
  unidade_id: string;
  movement_id: string;
  status: 'in_progress' | 'success' | 'error';
  attempts: number;
  lease_until: string | null;
  row_number: number | null;
  last_error: string | null;
  synced_at: string | null;
  updated_at: string;
  // Somente no estado semanal (consolidado)
  week_key?: string;
  iso_year?: number;
  iso_week?: number;
  week_end?: string;
  fingerprint?: string | null;
  sessoes_realizadas?: number;
  movements_count?: number;
}

export function weekSyncStateId(integrationId: string, weekKey: string): string {
  return `${integrationId}__WEEK__${weekKey}`;
}

export function syncStateId(integrationId: string, movementId: string): string {
  return `${integrationId}__${movementId}`;
}

type ClaimResult =
  | { claimed: true; attempts: number }
  | { claimed: false; reason: 'already_synced' | 'in_progress' | 'concurrent' };

async function claimSync(
  d: ResolvedDeps,
  token: string,
  integration: SheetIntegrationConfig,
  movement: MovementRecord
): Promise<ClaimResult> {
  const stateId = syncStateId(integration.integration_id, movement.movement_id);
  const path = `integration_sync_state/${stateId}`;
  const nowMs = d.now();
  try {
    // Concorrência otimista (mesmo modelo dos SDKs): leitura comum + commit com
    // pré-condição (exists=false ou updateTime). Sem transação REST do lado do servidor.
    const snap = await d.db.getDocument<SyncStateDoc>(path, token);
    if (snap.exists && snap.data) {
      if (snap.data.status === 'success') {
        return { claimed: false, reason: 'already_synced' };
      }
      if (
        snap.data.status === 'in_progress' &&
        snap.data.lease_until &&
        Date.parse(snap.data.lease_until) > nowMs
      ) {
        return { claimed: false, reason: 'in_progress' };
      }
    }
    const attempts = (snap.data?.attempts ?? 0) + 1;
    const doc: SyncStateDoc = {
      state_id: stateId,
      integration_id: integration.integration_id,
      unidade_id: integration.unidade_id,
      movement_id: movement.movement_id,
      status: 'in_progress',
      attempts,
      lease_until: new Date(nowMs + LEASE_MS).toISOString(),
      row_number: snap.data?.row_number ?? null,
      last_error: snap.data?.last_error ?? null,
      synced_at: null,
      updated_at: new Date(nowMs).toISOString(),
    };
    const data = doc as unknown as Record<string, unknown>;
    await d.db.commitWrites(
      [
        snap.exists
          ? { type: 'set', path, data, ifUpdateTime: snap.updateTime }
          : { type: 'create', path, data },
      ],
      token
    );
    return { claimed: true, attempts };
  } catch (err) {
    if (
      err instanceof FirestoreRestError &&
      ['TRANSACTION_CONFLICT', 'ALREADY_EXISTS', 'PRECONDITION_FAILED'].includes(err.code)
    ) {
      return { claimed: false, reason: 'concurrent' };
    }
    throw err;
  }
}

export type SingleSyncOutcome =
  | 'success'
  | 'error'
  | 'already_synced'
  | 'in_progress'
  | 'concurrent'
  | 'skipped';

/** Sincroniza um movimento em uma integração, com claim, log e atualização de status. */
export async function syncOneIntegration(
  integration: SheetIntegrationConfig,
  movement: MovementRecord,
  trigger: 'envio' | 'reenvio_manual' | 'reenvio_automatico',
  deps?: SyncDeps
): Promise<{ outcome: SingleSyncOutcome; error?: string }> {
  const d = resolveDeps(deps);
  if (movement.status !== 'Enviado') {
    return { outcome: 'skipped', error: 'Somente movimentos enviados são sincronizados.' };
  }
  if (movement.unidade_id !== integration.unidade_id) {
    return { outcome: 'skipped', error: 'Movimento de outra unidade.' };
  }
  const token = await d.getToken();
  const claim = await claimSync(d, token, integration, movement);
  if (!claim.claimed) {
    return { outcome: claim.reason };
  }

  const sheets = await d.sheetsClient();
  const log = await syncMovementToGoogleSheet(integration, movement, sheets);
  const nowIso = new Date(d.now()).toISOString();
  const ok = log.status === 'success';
  const errorMessage = ok ? null : log.error_message || `Sincronização não concluída (${log.status}).`;

  const statePath = `integration_sync_state/${syncStateId(integration.integration_id, movement.movement_id)}`;
  const state: SyncStateDoc = {
    state_id: syncStateId(integration.integration_id, movement.movement_id),
    integration_id: integration.integration_id,
    unidade_id: integration.unidade_id,
    movement_id: movement.movement_id,
    status: ok ? 'success' : 'error',
    attempts: claim.attempts,
    lease_until: null,
    row_number: log.row_number ?? null,
    last_error: errorMessage,
    synced_at: ok ? nowIso : null,
    updated_at: nowIso,
  };

  // Registro do resultado: falhas aqui não podem mascarar o resultado da planilha.
  try {
    await d.db.setDocument(statePath, state as unknown as Record<string, unknown>, token);
  } catch (err) {
    console.error('Falha ao gravar integration_sync_state:', err);
  }
  await recordSyncResult(d, token, integration, log, trigger, claim.attempts, errorMessage, ok, nowIso);

  return ok ? { outcome: 'success' } : { outcome: 'error', error: errorMessage ?? undefined };
}

// ---------------------------------------------------------------------------
// Consolidado semanal
// ---------------------------------------------------------------------------

const WEEK_LEASE_WAIT_MS = 1500;
const WEEK_LEASE_WAIT_ATTEMPTS = 4;

type WeekClaim =
  | { claimed: true; attempts: number; knownRow: number | null; updateTime?: string }
  | { claimed: false; reason: 'in_progress' };

async function claimWeek(
  d: ResolvedDeps,
  token: string,
  integration: SheetIntegrationConfig,
  weekKey: string,
  triggerMovementId: string
): Promise<WeekClaim> {
  const stateId = weekSyncStateId(integration.integration_id, weekKey);
  const path = `integration_sync_state/${stateId}`;
  for (let attempt = 0; attempt <= WEEK_LEASE_WAIT_ATTEMPTS; attempt += 1) {
    const nowMs = d.now();
    const snap = await d.db.getDocument<SyncStateDoc>(path, token);
    const leased =
      snap.exists &&
      snap.data?.status === 'in_progress' &&
      snap.data.lease_until &&
      Date.parse(snap.data.lease_until) > nowMs;
    if (!leased) {
      const attempts = (snap.data?.attempts ?? 0) + 1;
      const doc: SyncStateDoc = {
        ...(snap.data ?? {}),
        state_id: stateId,
        integration_id: integration.integration_id,
        unidade_id: integration.unidade_id,
        movement_id: triggerMovementId,
        status: 'in_progress',
        attempts,
        lease_until: new Date(nowMs + LEASE_MS).toISOString(),
        row_number: snap.data?.row_number ?? null,
        last_error: snap.data?.last_error ?? null,
        synced_at: snap.data?.synced_at ?? null,
        updated_at: new Date(nowMs).toISOString(),
        week_key: weekKey,
      };
      try {
        await d.db.commitWrites(
          [
            snap.exists
              ? { type: 'set', path, data: doc as unknown as Record<string, unknown>, ifUpdateTime: snap.updateTime }
              : { type: 'create', path, data: doc as unknown as Record<string, unknown> },
          ],
          token
        );
        return { claimed: true, attempts, knownRow: snap.data?.row_number ?? null };
      } catch (err) {
        if (
          !(err instanceof FirestoreRestError) ||
          !['TRANSACTION_CONFLICT', 'ALREADY_EXISTS', 'PRECONDITION_FAILED'].includes(err.code)
        ) {
          throw err;
        }
        // Outro envio pegou o lease no mesmo instante: aguarda e tenta de novo.
      }
    }
    if (attempt < WEEK_LEASE_WAIT_ATTEMPTS) await d.sleep(WEEK_LEASE_WAIT_MS);
  }
  return { claimed: false, reason: 'in_progress' };
}

async function loadWeekMovements(
  d: ResolvedDeps,
  token: string,
  unidadeId: string,
  weekStart: string,
  weekEnd: string
): Promise<MovementRecord[]> {
  const rows = await d.db.runQuery<MovementRecord>(
    'movements',
    [
      { field: 'unidade_id', op: 'EQUAL', value: unidadeId },
      { field: 'status', op: 'EQUAL', value: 'Enviado' },
      { field: 'data_movimento', op: 'GREATER_THAN_OR_EQUAL', value: weekStart },
      { field: 'data_movimento', op: 'LESS_THAN_OR_EQUAL', value: weekEnd },
    ],
    token
  );
  return rows.map((r) => r.data);
}

/**
 * Recalcula a semana a partir do Firestore (somente movimentos Enviados) e grava a
 * linha única da semana na planilha. Idempotente: repetir não cria linhas nem soma
 * em dobro, porque o valor é sempre o total recalculado.
 */
export async function syncWeekForIntegration(
  integration: SheetIntegrationConfig,
  anyDateInWeek: string,
  trigger: 'envio' | 'reenvio_manual' | 'reenvio_automatico',
  deps?: SyncDeps,
  triggerMovementId?: string
): Promise<{ outcome: SingleSyncOutcome; error?: string; consolidation?: WeeklyConsolidation }> {
  const d = resolveDeps(deps);
  if (integration.integration_type !== 'indicadores_consolidados') {
    return { outcome: 'skipped', error: 'Integração não é de consolidado semanal.' };
  }
  const info = isoWeekInfo(anyDateInWeek);
  const unidade = { unidade_id: integration.unidade_id, unidade_nome: integration.unidade_nome };
  const weekKey = consolidateWeek([], unidade, anyDateInWeek).week_key;
  const token = await d.getToken();
  const claim = await claimWeek(d, token, integration, weekKey, triggerMovementId || weekKey);
  if (!claim.claimed) {
    return { outcome: 'in_progress' };
  }

  const sheets = await d.sheetsClient();
  let consolidation = consolidateWeek(
    await loadWeekMovements(d, token, integration.unidade_id, info.week_start, info.week_end),
    unidade,
    anyDateInWeek
  );
  let log = await syncWeeklyConsolidationToGoogleSheet(integration, consolidation, sheets, {
    knownRow: claim.knownRow,
    triggerMovementId,
  });
  // Um envio concluído durante a gravação muda o total: recalcula e regrava uma vez.
  if (log.status === 'success') {
    const again = consolidateWeek(
      await loadWeekMovements(d, token, integration.unidade_id, info.week_start, info.week_end),
      unidade,
      anyDateInWeek
    );
    if (again.fingerprint !== consolidation.fingerprint) {
      consolidation = again;
      log = await syncWeeklyConsolidationToGoogleSheet(integration, consolidation, sheets, {
        knownRow: log.row_number ?? claim.knownRow,
        triggerMovementId,
      });
    }
  }

  const nowIso = new Date(d.now()).toISOString();
  const ok = log.status === 'success';
  const errorMessage = ok ? null : log.error_message || `Sincronização não concluída (${log.status}).`;
  const stateId = weekSyncStateId(integration.integration_id, weekKey);
  const state: SyncStateDoc = {
    state_id: stateId,
    integration_id: integration.integration_id,
    unidade_id: integration.unidade_id,
    movement_id: triggerMovementId || weekKey,
    status: ok ? 'success' : 'error',
    attempts: claim.attempts,
    lease_until: null,
    row_number: log.row_number ?? claim.knownRow ?? null,
    last_error: errorMessage,
    synced_at: ok ? nowIso : null,
    updated_at: nowIso,
    week_key: weekKey,
    iso_year: consolidation.iso_year,
    iso_week: consolidation.iso_week,
    week_end: consolidation.week_end,
    fingerprint: ok ? consolidation.fingerprint : null,
    sessoes_realizadas: consolidation.sessoes_realizadas,
    movements_count: consolidation.movements_count,
  };

  try {
    await d.db.setDocument(`integration_sync_state/${stateId}`, state as unknown as Record<string, unknown>, token);
  } catch (err) {
    console.error('Falha ao gravar integration_sync_state (semana):', err);
  }
  await recordSyncResult(d, token, integration, log, trigger, claim.attempts, errorMessage, ok, nowIso);

  return ok
    ? { outcome: 'success', consolidation }
    : { outcome: 'error', error: errorMessage ?? undefined, consolidation };
}

async function recordSyncResult(
  d: ResolvedDeps,
  token: string,
  integration: SheetIntegrationConfig,
  log: IntegrationSyncLog & { row_number?: number },
  trigger: string,
  attempt: number,
  errorMessage: string | null,
  ok: boolean,
  nowIso: string
): Promise<void> {
  try {
    await d.db.commitWrites(
      [
        {
          type: 'create',
          path: `integration_sync_logs/${log.sync_id}`,
          data: { ...log, trigger, attempt, error_message: errorMessage, row_number: log.row_number ?? null },
        },
      ],
      token
    );
  } catch (err) {
    console.error('Falha ao gravar integration_sync_logs:', err);
  }
  try {
    await d.db.updateFields(
      `integrations/${integration.integration_id}`,
      ok
        ? { last_sync_at: nowIso, last_error: null, last_sync_status: 'success' }
        : { last_error: errorMessage, last_sync_status: 'error' },
      token
    );
  } catch (err) {
    console.error('Falha ao atualizar status da integração:', err);
  }
}

async function listActiveIntegrations(
  d: ResolvedDeps,
  token: string,
  unidadeId?: string
): Promise<SheetIntegrationConfig[]> {
  const byType = await Promise.all(
    (['movimentos_diarios', 'indicadores_consolidados'] as const).map(async (type) => {
      const filters = [
        { field: 'integration_type', op: 'EQUAL' as const, value: type },
        { field: 'integration_status', op: 'EQUAL' as const, value: 'ativa' },
      ];
      if (unidadeId) {
        filters.unshift({ field: 'unidade_id', op: 'EQUAL' as const, value: unidadeId });
      }
      const rows = await d.db.runQuery<SheetIntegrationConfig>('integrations', filters, token);
      return rows.map((r) => r.data);
    })
  );
  // Nunca usa a configuração de uma unidade em outra.
  return byType.flat().filter((i) => !unidadeId || i.unidade_id === unidadeId);
}

/**
 * Chamado após o envio de um movimento (admin ou franqueado), DEPOIS de o movimento
 * já estar gravado no Firestore. Nunca lança exceção: falhas da planilha ficam
 * registradas (sync_status = error/pending) para reenvio, sem perder o movimento.
 */
export async function syncSentMovementToSheets(
  record: MovementRecord,
  deps?: SyncDeps
): Promise<MovementSyncSummary> {
  const d = resolveDeps(deps);
  const notConfigured = (details: string): MovementSyncSummary => ({
    triggered: false,
    total_active_integrations: 0,
    synced_count: 0,
    failed_count: 0,
    sync_status: 'not_configured',
    details,
  });

  try {
    if (!d.isServiceConfigured()) {
      return notConfigured(
        'Movimento salvo no sistema. A sincronização com o Google Sheets aguarda a identidade de serviço do servidor.'
      );
    }
    if (!(await d.isOAuthConfigured())) {
      return notConfigured(
        'Movimento salvo no sistema. A integração com o Google Sheets aguarda a autorização da conta Google.'
      );
    }

    const token = await d.getToken();
    const integrations = await listActiveIntegrations(d, token, record.unidade_id);
    if (integrations.length === 0) {
      return notConfigured(
        'Movimento salvo no sistema. A integração com o Google Sheets ainda não está ativa para esta unidade.'
      );
    }

    let synced = 0;
    let failed = 0;
    let pendingCount = 0;
    for (const integration of integrations) {
      try {
        const res =
          integration.integration_type === 'indicadores_consolidados'
            ? await syncWeekForIntegration(integration, record.data_movimento, 'envio', deps, record.movement_id)
            : await syncOneIntegration(integration, record, 'envio', deps);
        if (res.outcome === 'success' || res.outcome === 'already_synced') synced += 1;
        else if (res.outcome === 'error') failed += 1;
        else if (res.outcome === 'in_progress' || res.outcome === 'concurrent') pendingCount += 1;
      } catch (err) {
        console.error('Erro ao sincronizar integração:', integration.integration_id, err);
        failed += 1;
      }
    }

    const sync_status: MovementSyncSummary['sync_status'] =
      failed > 0 ? 'error' : pendingCount > 0 ? 'pending' : 'synced';
    return {
      triggered: true,
      total_active_integrations: integrations.length,
      synced_count: synced,
      failed_count: failed,
      sync_status,
      last_sync_at: new Date(d.now()).toISOString(),
      details:
        sync_status === 'error'
          ? 'Movimento salvo com sucesso, mas não foi possível sincronizar com o Google Sheets. Tente sincronizar novamente.'
          : sync_status === 'pending'
            ? 'Movimento salvo com sucesso. A sincronização com o Google Sheets está pendente e será concluída no próximo reenvio.'
            : 'Movimento enviado com sucesso e sincronizado com o Google Sheets.',
    };
  } catch (err) {
    console.error('Falha geral na sincronização pós-envio:', err);
    return {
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

export interface RetryReport {
  configured: boolean;
  integrations_checked: number;
  movements_checked: number;
  weeks_checked: number;
  synced: number;
  failed: number;
  skipped: number;
  message: string;
}

/**
 * Reenvia o que ainda não está na planilha, a partir da ativação de cada integração:
 *  - movimentos_diarios: movimentos Enviados sem estado 'success';
 *  - indicadores_consolidados: semanas com movimento enviado após a ativação cuja linha
 *    está com erro, pendente ou desatualizada (consolidado recalculado ≠ último gravado).
 */
export async function retryPendingSyncs(
  options: { unitIds?: string[] | null; maxMovements?: number; trigger?: 'reenvio_manual' | 'reenvio_automatico' } = {},
  deps?: SyncDeps
): Promise<RetryReport> {
  const d = resolveDeps(deps);
  const report: RetryReport = {
    configured: false,
    integrations_checked: 0,
    movements_checked: 0,
    weeks_checked: 0,
    synced: 0,
    failed: 0,
    skipped: 0,
    message: '',
  };
  if (!d.isServiceConfigured() || !(await d.isOAuthConfigured())) {
    report.message = 'Sincronização indisponível: identidade de serviço ou autorização Google OAuth pendente.';
    return report;
  }
  report.configured = true;
  const budget = options.maxMovements ?? 50;
  const trigger = options.trigger ?? 'reenvio_automatico';
  const token = await d.getToken();

  let integrations = await listActiveIntegrations(d, token);
  if (options.unitIds) {
    const allowed = new Set(options.unitIds);
    integrations = integrations.filter((i) => allowed.has(i.unidade_id));
  }

  let processed = 0;
  const tally = (outcome: SingleSyncOutcome) => {
    if (outcome === 'success') report.synced += 1;
    else if (outcome === 'error') report.failed += 1;
    else report.skipped += 1;
  };

  for (const integration of integrations) {
    if (processed >= budget) break;
    report.integrations_checked += 1;
    const since = integration.active_since || integration.last_validated_at || '';
    const rows = await d.db.runQuery<MovementRecord>(
      'movements',
      [
        { field: 'unidade_id', op: 'EQUAL', value: integration.unidade_id },
        { field: 'status', op: 'EQUAL', value: 'Enviado' },
      ],
      token
    );
    const sent = rows.map((r) => r.data).filter((m) => m.unidade_id === integration.unidade_id);

    if (integration.integration_type === 'indicadores_consolidados') {
      const weeks = new Map<string, string>(); // week_end → uma data da semana
      for (const m of sent) {
        if ((m.enviado_at || m.updated_at || '') < since) continue;
        const info = isoWeekInfo(m.data_movimento);
        if (!weeks.has(info.week_end)) weeks.set(info.week_end, m.data_movimento);
      }
      const unidade = { unidade_id: integration.unidade_id, unidade_nome: integration.unidade_nome };
      for (const [, date] of [...weeks.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        if (processed >= budget) break;
        report.weeks_checked += 1;
        const fresh = consolidateWeek(sent, unidade, date);
        const stateSnap = await d.db.getDocument<SyncStateDoc>(
          `integration_sync_state/${weekSyncStateId(integration.integration_id, fresh.week_key)}`,
          token
        );
        if (
          stateSnap.exists &&
          stateSnap.data?.status === 'success' &&
          stateSnap.data.fingerprint === fresh.fingerprint
        ) {
          continue;
        }
        processed += 1;
        try {
          tally((await syncWeekForIntegration(integration, date, trigger, deps)).outcome);
        } catch (err) {
          console.error('Falha no reenvio semanal:', integration.integration_id, fresh.week_key, err);
          report.failed += 1;
        }
      }
      continue;
    }

    const candidates = sent
      .filter((m) => (m.enviado_at || m.updated_at || '') >= since)
      .sort((a, b) => (a.enviado_at || a.updated_at || '').localeCompare(b.enviado_at || b.updated_at || ''));

    for (const movement of candidates) {
      if (processed >= budget) break;
      report.movements_checked += 1;
      const stateSnap = await d.db.getDocument<SyncStateDoc>(
        `integration_sync_state/${syncStateId(integration.integration_id, movement.movement_id)}`,
        token
      );
      if (stateSnap.exists && stateSnap.data?.status === 'success') {
        continue;
      }
      processed += 1;
      try {
        tally((await syncOneIntegration(integration, movement, trigger, deps)).outcome);
      } catch (err) {
        console.error('Falha no reenvio:', integration.integration_id, movement.movement_id, err);
        report.failed += 1;
      }
    }
  }

  report.message = `Reenvio concluído: ${report.synced} sincronizado(s), ${report.failed} com falha, ${report.skipped} ignorado(s).`;
  return report;
}

/**
 * Indica apenas SE a unidade tem integração ativa com o Google Sheets (sem expor
 * planilha, mapeamento ou credenciais). Usado no popup de envio, inclusive pelo
 * franqueado, que não tem leitura das configurações de integração.
 */
export async function hasActiveSheetsIntegration(unidadeId: string, deps?: SyncDeps): Promise<boolean> {
  const d = resolveDeps(deps);
  if (!d.isServiceConfigured() || !(await d.isOAuthConfigured())) return false;
  const token = await d.getToken();
  return (await listActiveIntegrations(d, token, unidadeId)).length > 0;
}
