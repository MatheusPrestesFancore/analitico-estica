import type { AuthenticatedEsticaSession, EsticaUnitRecord } from '@/src/types/auth';
import type { SaveMovementInput } from '@/src/types/movements';

export const UNIT_A: EsticaUnitRecord = {
  unidade_id: 'UNI-A',
  nome_unidade: 'Unidade A',
  cidade: 'Curitiba',
  uf: 'PR',
  active: true,
};

export const UNIT_B: EsticaUnitRecord = {
  unidade_id: 'UNI-B',
  nome_unidade: 'Unidade B',
  cidade: 'Londrina',
  uf: 'PR',
  active: true,
};

export function franqueadoSession(unit: EsticaUnitRecord = UNIT_A, uid = 'franq-a'): AuthenticatedEsticaSession {
  return {
    user: {
      user_id: uid,
      email: `${uid}@teste.local`,
      nome: uid,
      role: 'franqueado',
      unidade_id: unit.unidade_id,
      active: true,
    },
    unit,
    authorized_units: [unit],
    auth_mode: 'firebase_auth',
  };
}

export function adminSession(
  units: EsticaUnitRecord[] = [UNIT_A, UNIT_B],
  restricted = false
): AuthenticatedEsticaSession {
  return {
    user: {
      user_id: 'admin-1',
      email: 'admin@teste.local',
      nome: 'Admin',
      role: 'admin',
      unidade_id: null,
      active: true,
      authorized_unidade_ids: restricted ? units.map((u) => u.unidade_id) : undefined,
    },
    unit: units[0] ?? null,
    authorized_units: units,
    admin_restricted: restricted,
    auth_mode: 'firebase_auth',
  };
}

export const baseInput: SaveMovementInput = {
  movement_id: null,
  unidade_id: 'UNI-A',
  data_movimento: '2026-12-10',
  periodo: 'Matutino',
  sessoes_25: 4,
  sessoes_50: 3,
  sessoes_experimentais: 2,
  faltas_experimentais: 1,
  faltas_clientes: 1,
  cancelamentos: 0,
  observacoes: 'ok',
  status: 'Rascunho',
};
