// Consolidado semanal → Google Sheets (planilha simulada com a estrutura da "Media Geral").
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  hasActiveSheetsIntegration,
  retryPendingSyncs,
  syncSentMovementToSheets,
  type SyncDeps,
} from '@/src/services/integrations/integrationSyncService';
import {
  listIntegrationsForAdmin,
  runIntegrationLifecycleAction,
  saveIntegrationForAdmin,
  validateFieldMapping,
} from '@/src/services/integrations/firestoreIntegrationService';
import {
  consolidateWeek,
  isoWeekInfo,
  sheetCellToIsoDate,
} from '@/src/services/integrations/weeklyConsolidation';
import { suggestColumnsFromHeaders } from '@/src/services/integrations/spreadsheetUtils';
import { saveMovementTransactional } from '@/src/services/movements/firestoreMovementService';
import type { SheetIntegrationConfig } from '@/src/types/integrations';
import type { MovementRecord } from '@/src/types/movements';
import { FakeFirestore } from './helpers/fakeFirestore';
import { FakeSheet } from './helpers/fakeSheets';
import { adminSession, baseInput, franqueadoSession } from './helpers/sessions';

const TAB = 'Media Geral';

function weeklyIntegration(over: Partial<SheetIntegrationConfig> = {}): SheetIntegrationConfig {
  return {
    integration_id: 'int-uni-a-sem',
    unidade_id: 'UNI-A',
    unidade_nome: 'Unidade A',
    spreadsheet_url: 'https://docs.google.com/spreadsheets/d/abcdefghijklmnop/edit',
    spreadsheet_id: 'abcdefghijklmnop',
    sheet_name: TAB,
    integration_type: 'indicadores_consolidados',
    field_mapping: {
      semana: { field_key: 'semana', column_letter: 'B', sheet_header: 'Semana #', preserve_formula: true },
      periodo_semana: { field_key: 'periodo_semana', column_letter: 'C', sheet_header: 'Período', preserve_formula: true },
      data_final: { field_key: 'data_final', column_letter: 'D', sheet_header: 'Data Final', preserve_formula: true },
      sessoes_realizadas: { field_key: 'sessoes_realizadas', column_letter: 'H', sheet_header: 'Sessões Realizadas', preserve_formula: true },
    },
    preserve_unmapped_columns: true,
    integration_status: 'ativa',
    active_since: '2026-01-01T00:00:00.000Z',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

let seq = 0;
function sent(date: string, total: number, over: Partial<MovementRecord> = {}): MovementRecord {
  seq += 1;
  return {
    movement_id: `MOV-UNI-A-${date.replace(/-/g, '')}-M-${String(seq).padStart(8, '0')}`,
    unidade_id: 'UNI-A',
    unidade_nome: 'Unidade A',
    data_movimento: date,
    periodo: 'Matutino',
    sessoes_25: total,
    sessoes_50: 0,
    sessoes_experimentais: 0,
    faltas_experimentais: 0,
    faltas_clientes: 0,
    cancelamentos: 0,
    observacoes: '',
    total_atendimentos: total,
    no_show_percentual: null,
    status: 'Enviado',
    responsavel_uid: 'franq-a',
    responsavel_email: 'f@x',
    enviado_at: `${date}T20:00:00.000Z`,
    revisao: 1,
    created_at: `${date}T19:00:00.000Z`,
    updated_at: `${date}T20:00:00.000Z`,
    ...over,
  };
}

/** Estrutura da aba Media Geral: linha 1 com títulos de grupo, linha 2 com cabeçalhos. */
function mediaGeralSheet(): FakeSheet {
  const sheet = new FakeSheet();
  sheet.tabs = [TAB, 'LEIA-ME'];
  sheet.set('A1', 'Campos de entrada');
  sheet.set('L1', 'Campos analíticos');
  const headers: Record<string, string> = {
    A: 'Unidade', B: 'Semana #', C: 'Período', D: 'Data Final', E: 'Investimento',
    F: 'Conversas', G: 'Agendamentos', H: 'Sessões Realizadas', I: 'Vendas',
    J: 'Faturamento Real', K: 'S/Resposta', L: 'Custo por Conversa', O: 'Show-up Sessão/Agendada',
  };
  for (const [col, h] of Object.entries(headers)) sheet.set(`${col}2`, h);
  return sheet;
}

function setup(integration = weeklyIntegration()) {
  const db = new FakeFirestore();
  const sheet = mediaGeralSheet();
  db.seed(`integrations/${integration.integration_id}`, integration as unknown as Record<string, unknown>);
  const deps: SyncDeps = {
    db,
    getToken: async () => 'service-token',
    isOAuthConfigured: async () => true,
    isServiceConfigured: () => true,
    sheetsClient: async () => sheet.client(),
    sleep: async () => {},
  };
  /** Simula o fluxo real: o movimento já está no Firestore quando a sincronização roda. */
  const send = async (m: MovementRecord) => {
    db.seed(`movements/${m.movement_id}`, m as unknown as Record<string, unknown>);
    return syncSentMovementToSheets(m, deps);
  };
  return { db, sheet, deps, send };
}

describe('Semana ISO e consolidação', () => {
  it('calcula semana, período e data final (ISO, segunda a domingo)', () => {
    expect(isoWeekInfo('2026-12-14')).toMatchObject({
      iso_year: 2026,
      iso_week: 51,
      week_start: '2026-12-14',
      week_end: '2026-12-20',
      periodo_label: '14/12 a 20/12',
    });
    expect(isoWeekInfo('2026-12-20').iso_week).toBe(51); // domingo ainda é a semana 51
    // Virada do ano: 01/01/2027 (sexta) pertence à semana 53 de 2026
    expect(isoWeekInfo('2027-01-01')).toMatchObject({ iso_year: 2026, iso_week: 53, week_end: '2027-01-03' });
    expect(isoWeekInfo('2027-01-04')).toMatchObject({ iso_year: 2027, iso_week: 1 });
  });

  it('soma total_atendimentos (não conta movimentos) e ignora rascunhos e outras unidades', () => {
    const c = consolidateWeek(
      [
        sent('2026-12-14', 3),
        sent('2026-12-15', 5),
        sent('2026-12-16', 4),
        sent('2026-12-16', 99, { status: 'Rascunho' }),
        sent('2026-12-16', 50, { unidade_id: 'UNI-B' }),
        sent('2026-12-21', 7), // semana seguinte
      ],
      { unidade_id: 'UNI-A', unidade_nome: 'Unidade A' },
      '2026-12-16'
    );
    expect(c.sessoes_realizadas).toBe(12);
    expect(c.movements_count).toBe(3);
    expect(c.week_key).toBe('UNI-A-2026-51');
  });

  it('lê datas da planilha em serial, ISO ou dd/mm/aaaa', () => {
    expect(sheetCellToIsoDate(46376)).toBe('2026-12-20');
    expect(sheetCellToIsoDate('2026-12-20')).toBe('2026-12-20');
    expect(sheetCellToIsoDate('20/12/2026')).toBe('2026-12-20');
    expect(sheetCellToIsoDate('Data Final')).toBeNull();
  });
});

describe('Consolidado semanal → Google Sheets (planilha simulada)', () => {
  it('Cenário 1: um movimento na semana gera uma linha abaixo do cabeçalho', async () => {
    const { sheet, send, db } = setup();
    const summary = await send(sent('2026-12-14', 3));
    expect(summary).toMatchObject({ sync_status: 'synced', synced_count: 1, failed_count: 0 });
    expect(sheet.rowsWithValue('B', '51')).toEqual([3]);
    expect(sheet.cells.get('C3')).toBe('14/12 a 20/12');
    expect(sheet.cells.get('D3')).toBe('2026-12-20');
    expect(sheet.cells.get('H3')).toBe(3);
    expect(db.get('integration_sync_state/int-uni-a-sem__WEEK__UNI-A-2026-51')).toMatchObject({
      status: 'success',
      row_number: 3,
      sessoes_realizadas: 3,
      week_key: 'UNI-A-2026-51',
    });
  });

  it('Cenário 2: três movimentos da mesma semana continuam em uma linha, com total recalculado', async () => {
    const { sheet, send } = setup();
    await send(sent('2026-12-14', 3));
    await send(sent('2026-12-15', 5));
    await send(sent('2026-12-16', 4));
    expect(sheet.rowsWithValue('B', '51')).toEqual([3]);
    expect(sheet.cells.get('H3')).toBe(12);
    await send(sent('2026-12-17', 6)); // quinta
    expect(sheet.rowsWithValue('B', '51')).toEqual([3]);
    expect(sheet.cells.get('H3')).toBe(18);
  });

  it('Cenário 3: movimento da semana seguinte cria uma nova linha', async () => {
    const { sheet, send } = setup();
    await send(sent('2026-12-14', 3));
    await send(sent('2026-12-21', 7));
    expect(sheet.rowsWithValue('B', '51')).toEqual([3]);
    expect(sheet.rowsWithValue('B', '52')).toEqual([4]);
    expect(sheet.cells.get('D4')).toBe('2026-12-27');
    expect(sheet.cells.get('H4')).toBe(7);
  });

  it('Cenário 4: sincronizar duas vezes (envio + reenvio) não duplica nem soma em dobro', async () => {
    const { sheet, send, deps, db } = setup();
    const m = sent('2026-12-14', 3);
    await send(m);
    await syncSentMovementToSheets(m, deps);
    await syncSentMovementToSheets(m, deps);
    // Reenvio com estado apagado (ex.: perda do registro) também encontra a linha existente
    db.docs.delete('integration_sync_state/int-uni-a-sem__WEEK__UNI-A-2026-51');
    const report = await retryPendingSyncs({ trigger: 'reenvio_manual' }, deps);
    expect(report.synced).toBe(1);
    const again = await retryPendingSyncs({ trigger: 'reenvio_manual' }, deps);
    expect(again.synced).toBe(0); // já atualizado: nada a fazer
    expect(sheet.rowsWithValue('B', '51')).toEqual([3]);
    expect(sheet.cells.get('H3')).toBe(3);
  });

  it('Cenário 5: linha já existente com Investimento/Vendas/Faturamento é atualizada sem tocar nesses dados', async () => {
    const { sheet, send } = setup();
    // Administrador já lançou os dados de marketing da semana 51 (Data Final como serial do Sheets)
    sheet.set('B3', 50);
    sheet.set('D3', 46369); // 13/12/2026 (semana 50)
    sheet.set('B4', 51);
    sheet.set('C4', '14/12 a 20/12');
    sheet.set('D4', 46376); // 20/12/2026
    sheet.set('E4', 1500);
    sheet.set('I4', 4);
    sheet.set('J4', 3200);
    sheet.set('O4', 'manual');
    const summary = await send(sent('2026-12-15', 8));
    expect(summary.sync_status).toBe('synced');
    expect(sheet.rowsWithValue('B', '51')).toEqual([4]);
    expect(sheet.cells.get('H4')).toBe(8);
    expect(sheet.cells.get('E4')).toBe(1500);
    expect(sheet.cells.get('I4')).toBe(4);
    expect(sheet.cells.get('J4')).toBe(3200);
    expect(sheet.cells.get('O4')).toBe('manual'); // No-show NÃO é gravado em Show-up
    expect(sheet.cells.get('H3')).toBeUndefined(); // semana 50 intocada
    // Somente as 4 colunas mapeadas foram escritas
    const writes = sheet.calls.filter((c) => c.startsWith('batchUpdate'));
    expect(writes).toEqual(['batchUpdate 4']);
  });

  it('Cenário 6: célula com fórmula não é sobrescrita', async () => {
    const { sheet, send } = setup();
    sheet.set('B3', 51);
    sheet.set('D3', '2026-12-20');
    sheet.set('H3', '=SUM(X3:Y3)');
    sheet.set('L3', '=E3/F3');
    await send(sent('2026-12-14', 3));
    expect(sheet.cells.get('H3')).toBe('=SUM(X3:Y3)');
    expect(sheet.cells.get('L3')).toBe('=E3/F3');
    expect(sheet.cells.get('C3')).toBe('14/12 a 20/12');
  });

  it('Cenário 7: Google Sheets indisponível → movimento continua salvo e a sincronização fica com erro até o reenvio', async () => {
    const { db, sheet, deps } = setup();
    sheet.failWith = { status: 503, message: 'The service is currently unavailable.' };
    const res = await saveMovementTransactional(
      { ...baseInput, data_movimento: '2026-12-14', status: 'Enviado' },
      franqueadoSession(),
      'tok',
      db,
      (rec) => syncSentMovementToSheets(rec, deps)
    );
    expect(res.ok).toBe(true);
    expect(res.record!.sync_summary).toMatchObject({ sync_status: 'error', failed_count: 1 });
    expect(res.record!.sync_summary!.details).toMatch(/Movimento salvo com sucesso, mas não foi possível sincronizar/);
    const stored = db.get<MovementRecord>(`movements/${res.record!.movement_id}`);
    expect(stored).toMatchObject({ status: 'Enviado', total_atendimentos: 9 });
    expect(db.get('integration_sync_state/int-uni-a-sem__WEEK__UNI-A-2026-51')).toMatchObject({ status: 'error' });
    expect(db.get('integrations/int-uni-a-sem')).toMatchObject({ last_sync_status: 'error' });

    sheet.failWith = null;
    const report = await retryPendingSyncs({ trigger: 'reenvio_automatico' }, deps);
    expect(report).toMatchObject({ synced: 1, failed: 0 });
    expect(sheet.cells.get('H3')).toBe(9);
    expect(db.get('integration_sync_state/int-uni-a-sem__WEEK__UNI-A-2026-51')).toMatchObject({ status: 'success' });
  });

  it('Cenário 8: integração não configurada → movimento salva normalmente com aviso adequado', async () => {
    const db = new FakeFirestore();
    const deps: SyncDeps = {
      db,
      getToken: async () => 'service-token',
      isOAuthConfigured: async () => true,
      isServiceConfigured: () => true,
      sheetsClient: async () => null,
    };
    const res = await saveMovementTransactional(
      { ...baseInput, status: 'Enviado' },
      franqueadoSession(),
      'tok',
      db,
      (rec) => syncSentMovementToSheets(rec, deps)
    );
    expect(res.ok).toBe(true);
    expect(res.record!.sync_summary).toMatchObject({ sync_status: 'not_configured', triggered: false });
    expect(res.record!.sync_summary!.details).toMatch(/ainda não está ativa para esta unidade/);
    expect(await hasActiveSheetsIntegration('UNI-A', deps)).toBe(false);
    const noOauth = await syncSentMovementToSheets(res.record!, { ...deps, isOAuthConfigured: async () => false });
    expect(noOauth.sync_status).toBe('not_configured');
  });

  it('Cenário 9: integração ativa → popup não mostra "modo demonstrativo"', async () => {
    const { deps } = setup();
    expect(await hasActiveSheetsIntegration('UNI-A', deps)).toBe(true);
    expect(await hasActiveSheetsIntegration('UNI-B', deps)).toBe(false); // nunca usa a configuração de outra unidade
    const modal = readFileSync('src/components/estica/MovimentoConfirmModal.tsx', 'utf8');
    expect(modal).not.toMatch(/Modo demonstrativo/i);
    expect(modal).not.toMatch(/armazenamento persistente/i);
    expect(modal).toMatch(/sheetsActive === false/);
  });

  it('Cenário 10: configuração e status persistem (equivalente a atualizar a página)', async () => {
    const db = new FakeFirestore();
    const mapping = weeklyIntegration().field_mapping;
    const saved = await saveIntegrationForAdmin(
      {
        unidade_id: 'UNI-A',
        spreadsheet_url: 'https://docs.google.com/spreadsheets/d/abcdefghijklmnop/edit',
        sheet_name: TAB,
        integration_type: 'indicadores_consolidados',
        field_mapping: mapping,
        preserve_unmapped_columns: true,
      },
      adminSession(),
      'tok',
      db,
      async () => true
    );
    const okCheck = async () => ({ configured: true, ok: true, status: 'ativa' as const, message: 'Conexão realizada com sucesso.', write_test: 'ok' as const });
    await runIntegrationLifecycleAction(saved.integration_id, 'activate', adminSession(), 'tok', db, okCheck, () => true);
    const [reloaded] = await listIntegrationsForAdmin(adminSession(), 'tok', 'UNI-A', db);
    expect(reloaded).toMatchObject({
      integration_type: 'indicadores_consolidados',
      integration_status: 'ativa',
      sheet_name: TAB,
      preserve_unmapped_columns: true,
    });
    expect(reloaded.field_mapping.sessoes_realizadas?.column_letter).toBe('H');
    expect(reloaded.active_since).toBeTruthy();
  });
});

describe('Regras complementares do consolidado', () => {
  it('envios simultâneos da mesma semana: quem encontra o lease ocupado fica pendente, sem gravar', async () => {
    const { db, sheet, send } = setup();
    db.seed('integration_sync_state/int-uni-a-sem__WEEK__UNI-A-2026-51', {
      unidade_id: 'UNI-A',
      status: 'in_progress',
      attempts: 1,
      lease_until: new Date(Date.now() + 60000).toISOString(),
    });
    const summary = await send(sent('2026-12-14', 3));
    expect(summary.sync_status).toBe('pending');
    expect(sheet.calls.filter((c) => !c.startsWith('get'))).toHaveLength(0);
  });

  it('aba com várias unidades (coluna Unidade mapeada): uma linha por unidade + semana', async () => {
    const integrationA = weeklyIntegration({
      field_mapping: {
        ...weeklyIntegration().field_mapping,
        unidade: { field_key: 'unidade', column_letter: 'A', preserve_formula: true },
      },
    });
    const { sheet, send } = setup(integrationA);
    sheet.set('A3', 'Unidade B');
    sheet.set('B3', 51);
    sheet.set('D3', '2026-12-20');
    sheet.set('H3', 40);
    await send(sent('2026-12-14', 3));
    expect(sheet.cells.get('H3')).toBe(40); // linha da outra unidade intocada
    expect(sheet.cells.get('A4')).toBe('Unidade A');
    expect(sheet.cells.get('H4')).toBe(3);
  });

  it('aba inexistente retorna erro claro e não cria aba', async () => {
    const { sheet, send } = setup(weeklyIntegration({ sheet_name: 'Media Geral 2' }));
    const summary = await send(sent('2026-12-14', 3));
    expect(summary.sync_status).toBe('error');
    expect(sheet.tabs).toEqual([TAB, 'LEIA-ME']);
  });

  it('mapeamento do consolidado exige Semana #, Período, Data Final e Sessões Realizadas', () => {
    expect(() =>
      validateFieldMapping(
        { semana: { field_key: 'semana', column_letter: 'B', preserve_formula: true } },
        'indicadores_consolidados'
      )
    ).toThrow(/Período, Data Final, Sessões Realizadas/);
    // Campos diários que não existem no consolidado são recusados
    expect(() =>
      validateFieldMapping(
        { ...weeklyIntegration().field_mapping, movimento_id: { field_key: 'movimento_id', column_letter: 'Z', preserve_formula: true } },
        'indicadores_consolidados'
      )
    ).toThrow(/desconhecido/);
    expect(Object.keys(validateFieldMapping(weeklyIntegration().field_mapping, 'indicadores_consolidados'))).toHaveLength(4);
  });

  it('ativação exige identidade de serviço e mapeamento completo', async () => {
    const db = new FakeFirestore();
    db.seed('integrations/int-uni-a-sem', weeklyIntegration({ integration_status: 'aguardando_validacao' }) as unknown as Record<string, unknown>);
    const okCheck = async () => ({ configured: true, ok: true, status: 'ativa' as const, message: 'ok' });
    await expect(
      runIntegrationLifecycleAction('int-uni-a-sem', 'activate', adminSession(), 'tok', db, okCheck, () => false)
    ).rejects.toMatchObject({ code: 'SYNC_SERVICE_NOT_CONFIGURED' });
    expect(db.get('integrations/int-uni-a-sem')).toMatchObject({ integration_status: 'aguardando_validacao' });
  });

  it('sugere colunas pelo cabeçalho da linha 2 sem fixar letras no código', () => {
    const sheet = mediaGeralSheet();
    const suggestions = suggestColumnsFromHeaders(sheet.rows(1, 5), 'indicadores_consolidados');
    expect(suggestions.semana?.column_letter).toBe('B');
    expect(suggestions.periodo_semana?.column_letter).toBe('C');
    expect(suggestions.data_final?.column_letter).toBe('D');
    expect(suggestions.sessoes_realizadas?.column_letter).toBe('H');
    expect(suggestions.no_show_experimental).toBeUndefined(); // não confunde com "Show-up"
  });
});
