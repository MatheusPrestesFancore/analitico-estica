// src/types/auth.ts

/** Perfis de acesso à aplicação. 'sync_service' é exclusivo do backend e não faz login na interface. */
export type EsticaRole = 'admin' | 'franqueado';

export interface EsticaUnitRecord {
  unidade_id: string;
  nome_unidade: string;
  cidade: string;
  uf: string;
  active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface EsticaUserRecord {
  user_id: string;
  email: string;
  nome: string;
  role: EsticaRole;
  unidade_id: string | null;
  authorized_unidade_ids?: string[];
  active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface AuthenticatedEsticaSession {
  user: EsticaUserRecord;
  unit: EsticaUnitRecord | null;
  authorized_units: EsticaUnitRecord[];
  /** true quando o admin está limitado a users/{uid}.authorized_unidade_ids */
  admin_restricted?: boolean;
  auth_mode: 'firebase_auth';
}
