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
import {
  firestoreRestClient,
  FirestoreRestError,
  type FirestoreDbClient,
} from '@/src/services/firebase/firestoreRestClient';
import {
  getServiceIdToken,
  isServiceIdentityConfigured,
} from '@/src/services/auth/serviceIdentity';
import type { SheetIntegrationConfig } from '@/src/types/integrations';
import type { MovementRecord, MovementSyncSummary } from '@/src/types/movements';
import {
  createSheetsOAuthClient,
  isGoogleSheetsOAuthConfigured,
  syncMovementToGoogleSheet,
  type SheetsClient,
} from './googleSheetsApiClient';

const LEASE_MS = 2 * 60 * 1000;

export interface SyncDeps {
  db?: FirestoreDbClient;
  getToken?: () => Promise<string>;
  isOAuthConfigured?: () => Promise<boolean>;
  isServiceConfigured?: () => boolean;
  sheetsClient?: () => Promise<SheetsClient | null>;
  now?: () => number;
}

interface ResolvedDeps {
  db: FirestoreDbClient;
  getToken: () => Promise<string>;
  isOAuthConfigured: () => Promise<boolean>;
  isServiceConfigured: () => boolean;
  sheetsClient: () => Promise<SheetsClient | null>;
  now: () => number;
}

function resolveDeps(deps?: SyncDeps): ResolvedDeps {
  return {
    db: deps?.db ?? firestoreRestClient,
    getToken: deps?.getToken ?? (async () => (await getServiceIdToken()).idToken),
    isOAuthConfigured: deps?.isOAuthConfigured ?? isGoogleSheetsOAuthConfigured,
    isServiceConfigured: deps?.isServiceConfigured ?? isServiceIdentityConfigured,
    sheetsClient: deps?.sheetsClient ?? createSheetsOAuthClient,
    now: deps?.now ?? Date.now,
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
  try {
    await d.db.commitWrites(
      [
        {
          type: 'create',
          path: `integration_sync_logs/${log.sync_id}`,
          data: {
            ...log,
            trigger,
            attempt: claim.attempts,
            error_message: errorMessage,
            row_number: log.row_number ?? null,
          },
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

  return ok ? { outcome: 'success' } : { outcome: 'error', error: errorMessage ?? undefined };
}

async function listActiveMovementIntegrations(
  d: ResolvedDeps,
  token: string,
  unidadeId?: string
): Promise<SheetIntegrationConfig[]> {
  const filters = [
    { field: 'integration_type', op: 'EQUAL' as const, value: 'movimentos_diarios' },
    { field: 'integration_status', op: 'EQUAL' as const, value: 'ativa' },
  ];
  if (unidadeId) {
    filters.unshift({ field: 'unidade_id', op: 'EQUAL' as const, value: unidadeId });
  }
  const rows = await d.db.runQuery<SheetIntegrationConfig>('integrations', filters, token);
  return rows.map((r) => r.data);
}

/**
 * Chamado após o envio de um movimento (admin ou franqueado). Nunca lança exceção:
 * o movimento já está gravado e falhas ficam registradas para reenvio.
 */
export async function syncSentMovementToSheets(
  record: MovementRecord,
  deps?: SyncDeps
): Promise<MovementSyncSummary> {
  const d = resolveDeps(deps);
  const pending = (details: string): MovementSyncSummary => ({
    triggered: false,
    total_active_integrations: 0,
    synced_count: 0,
    failed_count: 0,
    details,
  });

  try {
    if (!d.isServiceConfigured()) {
      return pending(
        'Movimento salvo no Firestore. Sincronização com Google Sheets aguardando a identidade de serviço do servidor (SYNC_SERVICE_EMAIL/SYNC_SERVICE_PASSWORD).'
      );
    }
    if (!(await d.isOAuthConfigured())) {
      return pending(
        'Movimento salvo no Firestore. Integração com Google Sheets aguardando autorização Google OAuth 2.0.'
      );
    }

    const token = await d.getToken();
    const integrations = await listActiveMovementIntegrations(d, token, record.unidade_id);
    if (integrations.length === 0) {
      return pending('Movimento salvo no Firestore. Nenhuma planilha ativa para esta unidade.');
    }

    let synced = 0;
    let failed = 0;
    for (const integration of integrations) {
      try {
        const res = await syncOneIntegration(integration, record, 'envio', deps);
        if (res.outcome === 'success' || res.outcome === 'already_synced') synced += 1;
        else if (res.outcome === 'error') failed += 1;
      } catch (err) {
        console.error('Erro ao sincronizar integração:', integration.integration_id, err);
        failed += 1;
      }
    }

    return {
      triggered: true,
      total_active_integrations: integrations.length,
      synced_count: synced,
      failed_count: failed,
      last_sync_at: new Date(d.now()).toISOString(),
      details:
        failed > 0
          ? `Movimento salvo no Firestore; ${failed} planilha(s) falharam e serão reenviadas automaticamente.`
          : `Movimento salvo e enviado para ${synced} planilha(s).`,
    };
  } catch (err) {
    console.error('Falha geral na sincronização pós-envio:', err);
    return {
      triggered: true,
      total_active_integrations: 0,
      synced_count: 0,
      failed_count: 1,
      details:
        'Movimento salvo no Firestore. A sincronização com o Google Sheets falhou e será reenviada automaticamente.',
    };
  }
}

export interface RetryReport {
  configured: boolean;
  integrations_checked: number;
  movements_checked: number;
  synced: number;
  failed: number;
  skipped: number;
  message: string;
}

/**
 * Reenvia movimentos Enviados ainda não sincronizados (sem estado ou com erro) das
 * integrações ativas. Considera apenas envios a partir da ativação da integração.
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

  let integrations = await listActiveMovementIntegrations(d, token);
  if (options.unitIds) {
    const allowed = new Set(options.unitIds);
    integrations = integrations.filter((i) => allowed.has(i.unidade_id));
  }

  let processed = 0;
  for (const integration of integrations) {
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
    const candidates = rows
      .map((r) => r.data)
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
        const res = await syncOneIntegration(integration, movement, trigger, deps);
        if (res.outcome === 'success') report.synced += 1;
        else if (res.outcome === 'error') report.failed += 1;
        else report.skipped += 1;
      } catch (err) {
        console.error('Falha no reenvio:', integration.integration_id, movement.movement_id, err);
        report.failed += 1;
      }
    }
    if (processed >= budget) break;
  }

  report.message = `Reenvio concluído: ${report.synced} sincronizado(s), ${report.failed} com falha, ${report.skipped} ignorado(s).`;
  return report;
}
