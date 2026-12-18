// src/services/integrations/weeklyConsolidation.ts
//
// Consolidação SEMANAL dos movimentos diários (integration_type = indicadores_consolidados).
// O Firestore continua sendo a origem: aqui só se calcula, a partir dos movimentos
// ENVIADOS de uma unidade, o total da semana ISO (segunda a domingo). Os valores são
// sempre recalculados do zero, nunca incrementados, para que reenvios e correções
// não acumulem erro.
import type { EsticaFieldKey, WeeklyConsolidation } from '@/src/types/integrations';
import type { MovementRecord } from '@/src/types/movements';
import { formatNoShowText } from '@/src/services/movements/movementRepository';
import { sanitizeSheetText } from './googleSheetsIntegrationService';

const DAY_MS = 24 * 60 * 60 * 1000;

function parseIsoDate(date: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`Data inválida (esperado AAAA-MM-DD): ${date}`);
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function ddmm(d: Date): string {
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export interface IsoWeekInfo {
  iso_year: number;
  iso_week: number;
  week_start: string;
  week_end: string;
  periodo_label: string;
}

/** Semana ISO-8601 (segunda a domingo; a semana 1 contém a primeira quinta-feira do ano). */
export function isoWeekInfo(date: string): IsoWeekInfo {
  const d = parseIsoDate(date);
  const weekday = d.getUTCDay() || 7; // 1 = segunda … 7 = domingo
  const monday = new Date(d.getTime() - (weekday - 1) * DAY_MS);
  const sunday = new Date(monday.getTime() + 6 * DAY_MS);
  const thursday = new Date(monday.getTime() + 3 * DAY_MS);
  const isoYear = thursday.getUTCFullYear();
  const jan1 = Date.UTC(isoYear, 0, 1);
  const isoWeek = Math.floor((thursday.getTime() - jan1) / DAY_MS / 7) + 1;
  return {
    iso_year: isoYear,
    iso_week: isoWeek,
    week_start: toIsoDate(monday),
    week_end: toIsoDate(sunday),
    periodo_label: `${ddmm(monday)} a ${ddmm(sunday)}`,
  };
}

/** Chave lógica da linha semanal: unidade_id + ano + semana (ex.: UNI-CURITIBA-2026-51). */
export function weeklyKey(unidadeId: string, isoYear: number, isoWeek: number): string {
  return `${unidadeId}-${isoYear}-${String(isoWeek).padStart(2, '0')}`;
}

function n(v: unknown): number {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}

/**
 * Consolida os movimentos de UMA unidade em UMA semana. Considera somente status
 * "Enviado" (rascunhos ficam de fora) e somente datas dentro da semana.
 */
export function consolidateWeek(
  movements: MovementRecord[],
  unidade: { unidade_id: string; unidade_nome: string },
  anyDateInWeek: string
): WeeklyConsolidation {
  const info = isoWeekInfo(anyDateInWeek);
  const valid = movements
    .filter(
      (m) =>
        m.status === 'Enviado' &&
        m.unidade_id === unidade.unidade_id &&
        m.data_movimento >= info.week_start &&
        m.data_movimento <= info.week_end
    )
    .sort(
      (a, b) =>
        a.data_movimento.localeCompare(b.data_movimento) ||
        a.periodo.localeCompare(b.periodo) ||
        a.movement_id.localeCompare(b.movement_id)
    );

  const sum = (pick: (m: MovementRecord) => unknown) =>
    valid.reduce((acc, m) => acc + n(pick(m)), 0);

  const sessoesExp = sum((m) => m.sessoes_experimentais);
  const faltasExp = sum((m) => m.faltas_experimentais);
  const baseNoShow = sessoesExp + faltasExp;
  const noShow = baseNoShow > 0 ? Math.round((faltasExp / baseNoShow) * 1000) / 10 : null;

  const observacoes = valid
    .filter((m) => (m.observacoes || '').trim())
    .map((m) => {
      const [, mm, dd] = m.data_movimento.split('-');
      return `${dd}/${mm} ${m.periodo}: ${m.observacoes.trim()}`;
    })
    .join(' | ');

  const sessoesRealizadas = sum((m) => m.total_atendimentos);
  const movementIds = valid.map((m) => m.movement_id);
  const fingerprint = [
    sessoesRealizadas,
    valid.length,
    ...valid.map((m) => `${m.movement_id}:${m.revisao ?? 0}:${n(m.total_atendimentos)}`),
  ].join('|');

  return {
    unidade_id: unidade.unidade_id,
    unidade_nome: unidade.unidade_nome,
    iso_year: info.iso_year,
    iso_week: info.iso_week,
    week_key: weeklyKey(unidade.unidade_id, info.iso_year, info.iso_week),
    week_start: info.week_start,
    week_end: info.week_end,
    periodo_label: info.periodo_label,
    sessoes_realizadas: sessoesRealizadas,
    sessoes_25: sum((m) => m.sessoes_25),
    sessoes_50: sum((m) => m.sessoes_50),
    sessoes_experimentais: sessoesExp,
    faltas_experimentais: faltasExp,
    faltas_clientes: sum((m) => m.faltas_clientes),
    cancelamentos: sum((m) => m.cancelamentos),
    no_show_percentual: noShow,
    observacoes,
    movements_count: valid.length,
    movement_ids: movementIds,
    fingerprint,
  };
}

/**
 * Valores por campo do consolidado. Somente campos de significado idêntico ao da
 * coluna de destino; nada é inferido (ex.: no-show NÃO vira "Show-up").
 */
export function consolidationToFieldValues(
  c: WeeklyConsolidation
): Partial<Record<EsticaFieldKey, string | number>> {
  return {
    semana: c.iso_week,
    periodo_semana: c.periodo_label,
    // ISO (AAAA-MM-DD) é interpretado como data em qualquer localidade (USER_ENTERED)
    data_final: c.week_end,
    unidade: sanitizeSheetText(c.unidade_nome),
    sessoes_realizadas: c.sessoes_realizadas,
    sessoes_25_min: c.sessoes_25,
    sessoes_50_min: c.sessoes_50,
    sessoes_experimentais: c.sessoes_experimentais,
    faltas_experimentais: c.faltas_experimentais,
    faltas_clientes: c.faltas_clientes,
    cancelamentos: c.cancelamentos,
    no_show_experimental: c.no_show_percentual === null ? '' : formatNoShowText(c.no_show_percentual),
    observacoes: sanitizeSheetText(c.observacoes),
  };
}

// ---------------------------------------------------------------------------
// Leitura de células existentes para localizar a linha da semana
// ---------------------------------------------------------------------------

/** Converte o valor de uma célula de data (serial do Sheets, AAAA-MM-DD ou DD/MM/AAAA) em AAAA-MM-DD. */
export function sheetCellToIsoDate(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // Serial do Google Sheets/Excel: dias desde 30/12/1899
    const ms = Date.UTC(1899, 11, 30) + Math.round(value) * DAY_MS;
    return toIsoDate(new Date(ms));
  }
  const s = String(value ?? '').trim();
  if (!s) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s);
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

/** Número da semana numa célula ("51", 51, "Semana 51", "S51"). */
export function sheetCellToWeekNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  const m = /(\d{1,2})/.exec(String(value ?? ''));
  return m ? Number(m[1]) : null;
}

function normText(v: unknown): string {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export interface WeekRowColumns {
  semana: unknown[];
  periodo: unknown[] | null;
  dataFinal: unknown[];
  unidade: unknown[] | null;
}

export function cellMatchesUnit(cell: unknown, c: WeeklyConsolidation): boolean {
  const v = normText(cell);
  if (!v) return false;
  return (
    v === normText(c.unidade_nome) ||
    v === normText(c.unidade_id) ||
    v.includes(normText(c.unidade_id))
  );
}

/**
 * Procura a linha (1-based) da semana nas colunas já lidas da planilha.
 * Critério principal: Data Final == domingo da semana (inclui o ano, então é única).
 * Alternativo (Data Final ainda vazia): Semana # == semana ISO e Período idêntico.
 * Quando a coluna Unidade está mapeada (aba com várias unidades), ela também precisa bater.
 */
export function findWeekRow(cols: WeekRowColumns, c: WeeklyConsolidation, firstDataRow: number): number | null {
  const total = Math.max(
    cols.semana.length,
    cols.dataFinal.length,
    cols.periodo?.length ?? 0,
    cols.unidade?.length ?? 0
  );
  for (let i = firstDataRow - 1; i < total; i += 1) {
    if (cols.unidade && !cellMatchesUnit(cols.unidade[i], c)) continue;
    const dataFinal = sheetCellToIsoDate(cols.dataFinal[i]);
    if (dataFinal) {
      if (dataFinal === c.week_end) return i + 1;
      continue;
    }
    const semana = sheetCellToWeekNumber(cols.semana[i]);
    if (semana !== c.iso_week) continue;
    if (cols.periodo && normText(cols.periodo[i]) !== normText(c.periodo_label)) continue;
    return i + 1;
  }
  return null;
}
